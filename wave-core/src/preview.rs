//! A rendering-only level of detail. Cells are aligned to absolute powers
//! of two. A coarser cell is always a union of complete finer cells. We
//! only use cached representatives for blocks entirely inside the query.
//! All output events, including a subpixel pulse, carry a real timestamp.
use crate::column::{stride, Catalog, Column, Page, Summary};
use crate::Snapshot;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};

#[derive(Default)]
pub(crate) struct Reducer {
    first: usize,
    levels: u8,
    temporary: bool,
}
impl Reducer {
    #[inline]
    fn add(&mut self, dst: &mut Snapshot, t: u64, value: &[u8], shift: u32) {
        let n = dst.at.len();
        if self.levels == 0 || (dst.at[n - 1] >> shift) != (t >> shift) {
            self.first = n;
            self.levels = if dst.bits == 1 {
                1 << (value[0] & 3)
            } else {
                1
            };
            self.temporary = false;
        } else {
            // Keep the first visit to each scalar level. For a vector
            // preserve the first excursion (even if both endpoints agree).
            let keep = if dst.bits == 1 {
                let flag = 1 << (value[0] & 3);
                let new = self.levels & flag == 0;
                self.levels |= flag;
                new
            } else if self.levels == 1 {
                let start = self.first * value.len();
                if value != &dst.packed[start..start + value.len()] {
                    self.levels = 2;
                    true
                } else {
                    false
                }
            } else {
                false
            };
            // A repeated level may still be the last value of this cell.
            if self.temporary {
                dst.at.pop();
                dst.packed.truncate(dst.packed.len() - value.len());
            }
            self.temporary = !keep;
        }
        dst.at.push(t);
        dst.packed.extend_from_slice(value);
    }
    pub(crate) fn column(
        &mut self,
        dst: &mut Snapshot,
        src: &Column,
        start: usize,
        end: usize,
        shift: u32,
    ) {
        if start == end {
            return;
        }
        let width = stride(dst.bits);
        dst.total += (end - start) as u64;
        if shift == 0 {
            dst.at.extend_from_slice(&src.at[start..end]);
            dst.packed
                .extend_from_slice(&src.data[start * width..end * width]);
            return;
        }
        let mut i = start;
        while i < end {
            let t = src.at[i];
            self.add(dst, t, src.word(i, width), shift);
            i += 1;
            if i + 2 < end && (self.levels == 15 || (dst.bits > 1 && self.levels == 2)) {
                // Skip vector events after the first excursion, except
                // for the last record of this exact cell.
                let last = t | ((1u64 << shift) - 1);
                if src.at[i + 1] <= last {
                    i += src.at[i..end].partition_point(|x| *x <= last) - 1;
                }
            }
        }
    }
}

// Serialized as a single byte string per page, never an object per event.
// In memory data consists of u32 lane offsets followed by short relative
// timestamps and packed words. The first and last records already live
// in the primary directory and need no duplicate storage.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Preview {
    shift: u32,
    #[serde(serialize_with = "store", deserialize_with = "restore")]
    data: Vec<u8>,
}
fn store<S: serde::Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(&STANDARD.encode(bytes))
}
fn restore<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
    STANDARD
        .decode(<&str>::deserialize(d)?)
        .map_err(serde::de::Error::custom)
}
fn bytes(span: u64) -> usize {
    if span <= u16::MAX as u64 {
        2
    } else if span <= u32::MAX as u64 {
        4
    } else {
        8
    }
}
fn relative(time: &[u8]) -> u64 {
    match time.len() {
        2 => u16::from_le_bytes([time[0], time[1]]) as u64,
        4 => u32::from_le_bytes(time.try_into().unwrap()) as u64,
        _ => u64::from_le_bytes(time.try_into().unwrap()),
    }
}
impl Preview {
    pub fn create(page: &Page, m: &Summary, cat: &Catalog, limit: usize) -> Option<Self> {
        let span = m.end - m.start;
        let prefix = (m.lanes.len() + 1) * 4;
        if span < 32 || m.events < 128 || prefix > limit {
            return None;
        }
        let shift = (span / 8).ilog2().max(1);
        let step = bytes(span);
        let mut data = vec![0u8; prefix];
        let mut out = Snapshot {
            id: crate::SignalId(0),
            bits: 1,
            at: vec![],
            packed: vec![],
            preceding: false,
            total: 0,
        };
        for (j, lane) in m.lanes.iter().enumerate() {
            let at = data.len() as u32;
            data[j * 4..j * 4 + 4].copy_from_slice(&at.to_le_bytes());
            if lane.1 <= 2 {
                continue;
            }
            let col = page.columns.get(&lane.0)?;
            out.bits = cat.widths[lane.0 as usize];
            out.at.clear();
            out.packed.clear();
            out.total = 0;
            let n = stride(out.bits);
            Reducer::default().column(&mut out, col, 0, col.at.len(), shift);
            // Budget checks precede extending the retained buffers.
            let internal = out.at.len().saturating_sub(2);
            if data.len() + internal * (step + n) > limit {
                return None;
            }
            for k in 1..out.at.len() - 1 {
                data.extend_from_slice(&(out.at[k] - m.start).to_le_bytes()[..step]);
                data.extend_from_slice(&out.packed[k * n..(k + 1) * n]);
            }
        }
        let len = data.len() as u32;
        data[prefix - 4..prefix].copy_from_slice(&len.to_le_bytes());
        data.shrink_to_fit();
        (data.capacity() <= limit).then_some(Self { shift, data })
    }
    pub fn size(&self) -> usize {
        self.data.capacity()
    }
    fn offset(&self, index: usize) -> usize {
        u32::from_le_bytes(self.data[4 * index..4 * index + 4].try_into().unwrap()) as usize
    }
    pub fn validate(&self, m: &Summary, cat: &Catalog) -> bool {
        let prefix = (m.lanes.len() + 1) * 4;
        if !(1..=63).contains(&self.shift) || self.data.len() < prefix || self.offset(0) != prefix {
            return false;
        }
        let step = bytes(m.end - m.start);
        for (j, d) in m.lanes.iter().enumerate() {
            let at = self.offset(j);
            let end = self.offset(j + 1);
            let size = step + stride(cat.widths[d.0 as usize]);
            if end < at
                || end > self.data.len()
                || (end - at) % size != 0
                || (end - at) / size > d.1.saturating_sub(2)
            {
                return false;
            }
            let mut last = d.2 - m.start;
            for segment in self.data[at..end].chunks_exact(size) {
                let t = relative(&segment[..step]);
                if t < last || t > d.3 - m.start {
                    return false;
                }
                last = t;
            }
        }
        self.offset(m.lanes.len()) == self.data.len()
    }
    pub fn emit(
        &self,
        r: &mut Reducer,
        out: &mut Snapshot,
        m: &Summary,
        index: usize,
        shift: u32,
    ) -> bool {
        if shift < self.shift {
            return false;
        }
        let d = &m.lanes[index];
        out.total += d.1 as u64;
        r.add(out, d.2, &d.4, shift);
        if d.1 > 2 {
            let step = bytes(m.end - m.start);
            let data = &self.data[self.offset(index)..self.offset(index + 1)];
            for pair in data.chunks_exact(step + stride(out.bits)) {
                r.add(out, m.start + relative(&pair[..step]), &pair[step..], shift);
            }
        }
        if d.1 > 1 {
            r.add(out, d.3, &d.5, shift);
        }
        true
    }
}
