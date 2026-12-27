//! Validate untrusted wire data before using it for local, cached reads.
use crate::column::stride;
use crate::{Batch, Fetch, ReadKind, RequestId, Result, SignalId, Snapshot, Tick};
use std::collections::HashSet;
struct Cursor<'a>(&'a [u8]);
impl<'a> Cursor<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8]> {
        let (h, r) = self.0.split_at_checked(count).ok_or("波形数据不完整")?;
        self.0 = r;
        Ok(h)
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.take(8)?.try_into().unwrap()))
    }
}
impl Batch {
    pub fn decode(bytes: &[u8]) -> Result<Self> {
        let mut data = Cursor(bytes);
        if data.take(4)? != b"DWV3" {
            return Err("传输格式无效".into());
        }
        let request = RequestId(data.u32()?);
        let count = data.u32()? as usize;
        if count > 4096 || count > bytes.len() / 24 {
            return Err("列数无效".into());
        }
        let flags = data.u32()?;
        let mode = match flags & 0xff {
            1 => ReadKind::View,
            2 => ReadKind::Raw,
            3 => ReadKind::Value,
            _ => return Err("请求类型无效".into()),
        };
        let from = Tick(data.u64()?);
        let to = Tick(data.u64()?);
        let next = data.u64()?;
        let _elapsed = data.u64()?;
        let more = (flags & 256 != 0).then_some(Tick(next));
        if flags & !511 != 0
            || to < from
            || mode == ReadKind::Value && to != from
            || more.is_some_and(|m| m <= to || mode != ReadKind::Raw)
        {
            return Err("时间窗无效".into());
        }
        let mut signals = Vec::with_capacity(count);
        let mut unique = HashSet::new();
        for _ in 0..count {
            let id = SignalId(data.u32()?);
            let bits = data.u32()?;
            let n = data.u32()? as usize;
            let flags = data.u32()?;
            if bits == 0 || flags > 1 || !unique.insert(id) {
                return Err("信号描述无效".into());
            }
            let preceding = flags == 1;
            let total = data.u64()?;
            if preceding && n == 0
                || total < (n.saturating_sub(usize::from(preceding))) as u64
                || mode != ReadKind::View && total > n as u64
                || mode == ReadKind::Value && n > 1
            {
                return Err("采样数量不一致".into());
            }
            let raw = data.take(n.checked_mul(8).ok_or("时间数组溢出")?)?;
            let mut at = Vec::with_capacity(n);
            for x in raw.chunks_exact(8) {
                let t = u64::from_le_bytes(x.try_into().unwrap());
                if t > to.0
                    || at.last().is_some_and(|p| *p > t)
                    || (mode != ReadKind::Value && (t < from.0) != (at.is_empty() && preceding))
                {
                    return Err("事件时间无效".into());
                }
                at.push(t);
            }
            let packed = data
                .take(n.checked_mul(stride(bits)).ok_or("数据列溢出")?)?
                .to_vec();
            let padding = (8 - (packed.len() % 8)) % 8;
            if data.take(padding)?.iter().any(|b| *b != 0) {
                return Err("无效的列填充".into());
            }
            signals.push(Snapshot {
                id,
                bits,
                at,
                packed,
                preceding,
                total,
            });
        }
        if !data.0.is_empty() {
            return Err("数据列超长".into());
        }
        Ok(Self {
            request,
            from,
            to,
            more,
            signals,
            mode,
        })
    }
    pub fn exact_columns(&self) -> bool {
        self.mode != ReadKind::Value
            && self
                .signals
                .iter()
                .all(|s| s.total == s.at.len().saturating_sub(usize::from(s.preceding)) as u64)
    }
    pub fn project(&self, q: &Fetch) -> Option<Self> {
        let to = if q.mode == ReadKind::Value {
            q.from
        } else {
            q.to
        };
        if q.from < self.from || to > self.to || to < q.from {
            return None;
        }
        if self.mode == ReadKind::Value && (q.mode != ReadKind::Value || q.from != self.from) {
            return None;
        }
        if self.mode == ReadKind::View && !self.exact_columns() {
            return None;
        }
        let mut signals = Vec::with_capacity(q.signals.len());
        for &id in &q.signals {
            let s = self.signals.iter().find(|s| s.id == id)?;
            let a = s.at.partition_point(|v| *v < q.from.0);
            let end = s.at.partition_point(|v| *v <= to.0);
            let value = q.mode == ReadKind::Value;
            let start = if value {
                end.saturating_sub(1)
            } else {
                a.saturating_sub(1)
            };
            let size = stride(s.bits);
            signals.push(Snapshot {
                id,
                bits: s.bits,
                preceding: !value && a != 0,
                total: if value {
                    (end - start) as u64
                } else {
                    (end - a) as u64
                },
                at: s.at[start..end].to_vec(),
                packed: s.packed[start * size..end * size].to_vec(),
            });
        }
        Some(Self {
            request: q.request,
            signals,
            mode: q.mode,
            from: q.from,
            to,
            more: None,
        })
    }
}
