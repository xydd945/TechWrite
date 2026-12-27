//! Exact and display queries use a single, ordered time axis. A viewport
//! request never invalidates an unrelated cursor or analysis request.
use crate::column::{stride, Summary};
use crate::{Result, SignalId, Tick, Trace, TraceSource, Word, CANCELLED, STALE};
use serde::{Deserialize, Serialize};
use std::sync::{atomic::Ordering, Arc};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct RequestId(pub u32);
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReadKind {
    View,
    Raw,
    Value,
}
#[derive(Clone)]
pub struct Fetch {
    pub signals: Vec<SignalId>,
    pub from: Tick,
    pub to: Tick,
    pub mode: ReadKind,
    pub pixels: u32,
    pub request: RequestId,
}
impl Fetch {
    pub fn exact(signals: Vec<SignalId>, from: u64, to: u64) -> Self {
        Self {
            signals,
            from: Tick(from),
            to: Tick(to),
            mode: ReadKind::Raw,
            pixels: 0,
            request: RequestId(0),
        }
    }
}
#[derive(Debug)]
pub struct Snapshot {
    pub id: SignalId,
    pub bits: u32,
    pub at: Vec<u64>,
    pub packed: Vec<u8>,
    pub preceding: bool,
    pub total: u64,
}
impl Snapshot {
    pub fn value(&self, i: usize) -> Option<Word> {
        let n = stride(self.bits);
        if i >= self.at.len() {
            return None;
        }
        Some(Word(self.packed[i * n..(i + 1) * n].to_vec()))
    }
    pub fn at_time(&self, t: u64) -> Option<Word> {
        self.value(self.at.partition_point(|v| *v <= t).checked_sub(1)?)
    }
    #[inline]
    fn add(&mut self, t: u64, word: &[u8]) {
        self.at.push(t);
        self.packed.extend_from_slice(word);
    }
    fn start(&mut self, t: u64, word: &[u8]) {
        if self.at.is_empty() {
            self.add(t, word);
            self.preceding = true;
        }
    }
}
#[derive(Debug)]
pub struct Batch {
    pub from: Tick,
    pub to: Tick,
    pub mode: ReadKind,
    pub request: RequestId,
    pub signals: Vec<Snapshot>,
    pub more: Option<Tick>,
}
impl Batch {
    pub fn size(&self) -> usize {
        self.signals
            .iter()
            .map(|s| s.at.len() * 8 + s.packed.len() + 32)
            .sum::<usize>()
            + 56
    }
    /// DWV3, little endian. Each column header is followed by an aligned
    /// u64 time vector and two-bit words. The wire never casts time to f64.
    pub fn encode(self, query_us: u64) -> WireFrame {
        let mut out = Vec::with_capacity(self.size());
        out.extend_from_slice(b"DWV3");
        out.extend_from_slice(&self.request.0.to_le_bytes());
        out.extend_from_slice(&(self.signals.len() as u32).to_le_bytes());
        let flags: u32 = match self.mode {
            ReadKind::View => 1,
            ReadKind::Raw => 2,
            ReadKind::Value => 3,
        };
        out.extend_from_slice(&(flags | if self.more.is_some() { 256 } else { 0 }).to_le_bytes());
        for n in [
            self.from.0,
            self.to.0,
            self.more.unwrap_or_default().0,
            query_us,
        ] {
            out.extend_from_slice(&n.to_le_bytes());
        }
        for s in self.signals {
            for v in [s.id.0, s.bits, s.at.len() as u32, u32::from(s.preceding)] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&s.total.to_le_bytes());
            for t in s.at {
                out.extend_from_slice(&t.to_le_bytes());
            }
            out.extend_from_slice(&s.packed);
            out.resize(out.len().next_multiple_of(8), 0);
        }
        WireFrame(out)
    }
}
pub struct WireFrame(pub Vec<u8>);

fn earlier(result: &mut Snapshot, net: u32, blocks: &[Arc<Summary>]) {
    for block in blocks.iter().rev() {
        if let Some(refs) = block.lane(net) {
            result.start(refs.3, &refs.5);
            break;
        }
    }
}
fn append(
    out: &mut Snapshot,
    lane: &crate::column::Column,
    start: usize,
    end: usize,
    bin: u64,
    base: u64,
) {
    if start == end {
        return;
    }
    let n = stride(out.bits);
    out.total += (end - start) as u64;
    if bin <= 1 || (end - start) < 16 {
        out.at.extend_from_slice(&lane.at[start..end]);
        out.packed.extend_from_slice(&lane.data[start * n..end * n]);
        return;
    }
    let mut i = start;
    while i < end {
        let tick = lane.at[i];
        let until = tick.saturating_add(bin - 1 - (tick - base) % bin);
        let mut j = i + 1;
        if j < end && lane.at[j] <= until {
            j += lane.at[j..end].partition_point(|t| *t <= until);
        }
        out.add(tick, lane.word(i, n));
        if j > i + 2 {
            if out.bits == 1 {
                // Keep low, high, X and Z evidence even if the signal
                // returns to its original level in the same physical pixel.
                let mut seen = 1u8 << (lane.data[i] & 3);
                for k in i + 1..j - 1 {
                    let bit = 1 << (lane.data[k] & 3);
                    if bit & seen == 0 {
                        out.add(lane.at[k], lane.word(k, n));
                        seen |= bit;
                    }
                    if seen == 15 {
                        break;
                    }
                }
            } else {
                // Keep the first distinct intermediate vector (including
                // glitches with equal endpoints), as well as both ends.
                if let Some(k) = (i + 1..j - 1).find(|&k| lane.word(k, n) != lane.word(i, n)) {
                    out.add(lane.at[k], lane.word(k, n));
                }
            }
        }
        if j > i + 1 {
            out.add(lane.at[j - 1], lane.word(j - 1, n));
        }
        i = j;
    }
}
impl Trace {
    pub fn supersede(&self, request: RequestId) {
        self.request.fetch_max(request.0 as u64, Ordering::AcqRel);
    }
}
pub(crate) fn fetch(trace: &Trace, q: &Fetch) -> Result<Batch> {
    trace.check()?;
    let from = q.from.0;
    let to = if q.mode == ReadKind::Value {
        from
    } else {
        q.to.0
    };
    if from > to {
        return Err("区间起点晚于终点".into());
    }
    if q.mode == ReadKind::View {
        trace.supersede(q.request);
    }
    let stopped = || trace.stop.load(Ordering::Relaxed);
    let stale = || {
        q.mode == ReadKind::View && u64::from(q.request.0) < trace.request.load(Ordering::Acquire)
    };
    let abort = || stopped() || stale();
    if stale() {
        return Err(STALE.into());
    }
    // Clone lightweight Arc references only. No block read or evaluation
    // runs with the directory lock held.
    let blocks = trace.pages.read().unwrap().clone();
    let tail = blocks.last().ok_or("尚未建立首个时间窗")?;
    if to > tail.end || from < blocks[0].start {
        return Err("此区间尚未完成索引".into());
    }
    let begin = blocks.partition_point(|m| m.end < from);
    let stop = blocks.partition_point(|m| m.start <= to);
    let bin = if q.mode == ReadKind::View {
        (to - from).div_ceil(u64::from(q.pixels.max(1))).max(1)
    } else {
        1
    };
    let cat = trace.catalog();
    let changes = trace.history.lock().unwrap().snapshot();
    let mut next_base = if changes.is_empty() {
        0
    } else {
        blocks[..begin].iter().map(|m| m.ticks as u64).sum()
    };
    let mut lanes = Vec::with_capacity(q.signals.len());
    let mut results = Vec::with_capacity(q.signals.len());
    for &id in &q.signals {
        let s = cat.get(id)?;
        lanes.push(s.net);
        results.push(Snapshot {
            id,
            bits: s.bits,
            at: Vec::new(),
            packed: Vec::new(),
            preceding: false,
            total: 0,
        });
    }
    let mut last = to;
    let mut more = None;
    let mut bytes = 0usize;
    for (i, m) in blocks.iter().enumerate().take(stop).skip(begin) {
        if abort() {
            return Err(if stopped() { CANCELLED } else { STALE }.into());
        }
        // Raw consumers request subsequent batches using the exact next
        // timestamp. Never discard a record to meet a display budget.
        if q.mode == ReadKind::Raw && i > begin && bytes >= 2 * 1024 * 1024 {
            more = Some(Tick(m.start));
            last = m.start - 1;
            break;
        }
        let mut cached = None;
        let base = next_base;
        next_base += m.ticks as u64;
        for (&net, out) in lanes.iter().zip(&mut results) {
            if !changes.is_empty() && crate::edits::relevant(&changes, net, base, m.ticks as u64) {
                if cached.is_none() {
                    cached = Some(trace.page(i, m, &abort)?);
                }
                let c = crate::edits::overlay(
                    &changes,
                    &blocks,
                    i,
                    cached.as_ref().unwrap(),
                    net,
                    out.bits,
                    base,
                );
                let start = c.at.partition_point(|t| *t < from.max(m.start));
                let end = c.at.partition_point(|t| *t <= to);
                let n = stride(out.bits);
                if q.mode == ReadKind::Value {
                    if end > 0 {
                        out.add(c.at[end - 1], c.word(end - 1, n));
                        out.total = 1;
                    }
                } else {
                    if i == begin && start > 0 {
                        out.start(c.at[start - 1], c.word(start - 1, n));
                    }
                    append(out, &c, start, end, bin, from);
                    bytes = bytes.saturating_add((end - start) * (n + 8));
                }
                continue;
            }
            let Some(desc) = m.lane(net) else {
                if i == begin {
                    earlier(out, net, &blocks[..i]);
                }
                continue;
            };
            if desc.3 < from {
                out.start(desc.3, &desc.5);
                continue;
            }
            if i == begin && desc.2 >= from {
                earlier(out, net, &blocks[..i]);
            }
            if desc.2 > to {
                continue;
            }
            if q.mode == ReadKind::Value && desc.3 <= from {
                out.at.clear();
                out.packed.clear();
                out.preceding = false;
                out.add(desc.3, &desc.5);
                out.total = 1;
                continue;
            }
            if q.mode == ReadKind::View
                && desc.2 >= from
                && desc.3 <= to
                && desc.3 - desc.2 < bin
                && desc.1 > 4
                && out.bits == 1
            {
                out.add(desc.2, &desc.4);
                for level in 0..4u8 {
                    if desc.6 & (1 << level) != 0 && desc.4[0] != level && desc.5[0] != level {
                        out.add(desc.2, &[level]);
                    }
                }
                out.add(desc.3, &desc.5);
                out.total += desc.1 as u64;
                continue;
            }
            if cached.is_none() {
                cached = Some(trace.page(i, m, &abort)?);
            }
            let c = cached
                .as_ref()
                .unwrap()
                .columns
                .get(&net)
                .ok_or("波形列与索引不符")?;
            let start = c.at.partition_point(|tick| *tick < from);
            let end = c.at.partition_point(|tick| *tick <= to);
            let stride = stride(out.bits);
            if q.mode == ReadKind::Value {
                if end > 0 {
                    out.at.clear();
                    out.packed.clear();
                    out.preceding = false;
                    out.add(c.at[end - 1], c.word(end - 1, stride));
                    out.total = 1;
                }
                continue;
            }
            if start > 0 && i == begin {
                out.start(c.at[start - 1], c.word(start - 1, stride));
            }
            append(out, c, start, end, bin, from);
            bytes = bytes.saturating_add((end - start) * (8 + stride));
        }
    }
    if abort() {
        return Err(if stopped() { CANCELLED } else { STALE }.into());
    }
    Ok(Batch {
        from: q.from,
        to: Tick(last),
        mode: q.mode,
        request: q.request,
        signals: results,
        more,
    })
}
