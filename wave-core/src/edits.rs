//! Sparse, versioned edits. The source file and on-disk cache are immutable.
//! Retain a small repeating pattern and inclusive sample indices, never an
//! expanded copy of the selected interval.
use crate::column::{stride, Column, Page, Summary};
use crate::{Result, SignalId, Tick, Trace, TraceSource, Word};
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub struct Edit {
    pub signal: SignalId,
    pub first: u64,
    pub last: u64,
    pub values: Vec<String>,
}
pub enum Action {
    Write(Edit),
    Undo,
    Redo,
}
pub(crate) struct Patch {
    net: u32,
    first: u64,
    last: u64,
    pattern: Vec<Word>,
}
impl Patch {
    fn sample(&self, index: u64) -> Option<&[u8]> {
        if index < self.first || index > self.last {
            return None;
        }
        Some(&self.pattern[((index - self.first) % self.pattern.len() as u64) as usize].0)
    }
}
#[derive(Default)]
pub(crate) struct History {
    pub version: u64,
    changes: Vec<Arc<Patch>>,
    count: usize,
}
impl History {
    pub fn snapshot(&self) -> Vec<Arc<Patch>> {
        self.changes[..self.count].to_vec()
    }
}
impl Trace {
    pub fn revision(&self) -> u64 {
        self.history.lock().unwrap().version
    }
    pub fn edit(&self, base: u64, action: Action) -> Result<u64> {
        self.check()?;
        let patch = if let Action::Write(value) = &action {
            let signal = self.catalog().get(value.signal)?;
            if value.first > value.last
                || value.last >= self.progress().ticks
                || value.values.is_empty()
            {
                return Err("请指定已索引范围内的采样点和输入值".into());
            }
            let pattern = value
                .values
                .iter()
                .map(|v| Word::parse(v.as_bytes(), signal.bits))
                .collect::<Result<Vec<_>>>()?;
            Some(Arc::new(Patch {
                net: signal.net,
                first: value.first,
                last: value.last,
                pattern,
            }))
        } else {
            None
        };
        let mut h = self.history.lock().unwrap();
        if base != h.version {
            return Err("编辑版本已更改".into());
        }
        let count = h.count;
        match action {
            Action::Write(_) => {
                h.changes.truncate(count);
                h.changes.push(patch.unwrap());
                h.count += 1;
            }
            Action::Undo if count > 0 => h.count -= 1,
            Action::Redo if count < h.changes.len() => h.count += 1,
            _ => return Err("没有可用的历史操作".into()),
        }
        h.version += 1;
        Ok(h.version)
    }
    pub fn sample_time(&self, index: u64) -> Result<Tick> {
        self.check()?;
        let blocks = self.pages.read().unwrap().clone();
        let mut base = 0;
        for (i, m) in blocks.iter().enumerate() {
            if index < base + m.ticks as u64 {
                let page = self.page(i, m, &|| self.stop.load(Ordering::Acquire))?;
                return Ok(Tick(page.times[(index - base) as usize]));
            }
            base += m.ticks as u64;
        }
        Err("采样序号超出已索引范围".into())
    }
    pub fn sample_index(&self, time: Tick) -> Result<u64> {
        self.check()?;
        let blocks = self.pages.read().unwrap().clone();
        let i = blocks.partition_point(|m| m.end < time.0);
        let m = blocks.get(i).ok_or("时刻超出已索引范围")?;
        let page = self.page(i, m, &|| self.stop.load(Ordering::Acquire))?;
        let count = page.times.partition_point(|t| *t <= time.0);
        let offset = blocks[..i].iter().map(|m| m.ticks as u64).sum::<u64>();
        (offset + count as u64)
            .checked_sub(1)
            .ok_or("早于第一个采样点".into())
    }
}
// Include the page immediately after an edit for restoration of the
// original signal when the physical signal itself did not change there.
pub(crate) fn relevant(changes: &[Arc<Patch>], net: u32, base: u64, ticks: u64) -> bool {
    changes
        .iter()
        .any(|p| p.net == net && p.first < base + ticks && p.last >= base.saturating_sub(1))
}
pub(crate) fn overlay(
    changes: &[Arc<Patch>],
    blocks: &[Arc<Summary>],
    i: usize,
    page: &Page,
    net: u32,
    width: u32,
    base: u64,
) -> Column {
    let n = stride(width);
    let value = |k| {
        changes
            .iter()
            .rev()
            .filter(|p| p.net == net)
            .find_map(|p| p.sample(k))
    };
    let previous = blocks[..i].iter().rev().find_map(|m| m.lane(net));
    let unknown = vec![0xaa; n];
    let mut original = previous
        .map(|d| d.5.as_slice())
        .unwrap_or(unknown.as_slice());
    let prior = base.checked_sub(1).and_then(value);
    let mut masked = prior.is_some();
    let mut result = Column::default();
    if let Some(index) = i.checked_sub(1) {
        if let Some(before) = prior {
            result.at.push(blocks[index].end);
            result.data.extend_from_slice(before);
        } else if let Some(before) = previous {
            result.at.push(before.3);
            result.data.extend_from_slice(&before.5);
        }
    }
    let col = page.columns.get(&net);
    let mut cursor = 0;
    for (k, &t) in page.times.iter().enumerate() {
        let edited = value(base + k as u64);
        let mut changed = false;
        if let Some(col) = col {
            while col.at.get(cursor) == Some(&t) {
                changed = true;
                original = col.word(cursor, n);
                cursor += 1;
                if edited.is_none() {
                    result.at.push(t);
                    result.data.extend_from_slice(original);
                }
            }
        }
        if let Some(v) = edited {
            if result.at.is_empty() || result.word(result.at.len() - 1, n) != v {
                result.at.push(t);
                result.data.extend_from_slice(v);
            }
        } else if masked && !changed {
            result.at.push(t);
            result.data.extend_from_slice(original);
        }
        masked = edited.is_some();
    }
    result
}
