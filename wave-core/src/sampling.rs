//! Select physical clock edges, qualified transfers or regularly spaced
//! samples from *exact* records. Directory entries store a time span and
//! ordinal count. No retained object or timestamp is needed for each beat.
use crate::column::stride;
use crate::{
    Batch, Fetch, ReadKind, RequestId, Result, SignalId, Snapshot, Tick, Trace, TraceSource,
    CANCELLED,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Copy, Clone, Default, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Edge {
    #[default]
    Rising,
    Falling,
    Both,
}
#[derive(Default, Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Sampling {
    pub clock: Option<SignalId>,
    pub edge: Edge,
    /// If clock is absent, sample every 'period' ticks from start.
    pub period: Option<u64>,
    pub tests: Vec<(SignalId, bool)>,
    pub exclude_start: bool,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Span {
    pub first: u64,
    pub last: u64,
    pub count: u64,
}
pub struct Sampled<'a> {
    pub time: u64,
    inputs: &'a [Snapshot],
    offsets: &'a [usize],
    columns: &'a [usize],
}
impl Sampled<'_> {
    pub fn word(&self, col: usize) -> Option<&[u8]> {
        let i = self.columns[col];
        let k = self.offsets[i].checked_sub(1)?;
        let width = stride(self.inputs[i].bits);
        Some(&self.inputs[i].packed[k * width..(k + 1) * width])
    }
}
fn record_width(trace: &Trace, signals: &[SignalId]) -> Result<usize> {
    if signals.len() > 4096 {
        return Err("请分批选择信号".into());
    }
    let mut result = 8;
    for &id in signals {
        result += 8 + stride(trace.catalog().get(id)?.bits);
    }
    Ok(result)
}

impl Sampling {
    /// (stamp, index into the original, ordered columns). Coincident edges
    /// are not merged. Non-clock pins use the final recorded value at this
    /// timestamp, matching the JS source. X/Z is never treated as true.
    pub fn visit(
        &self,
        trace: &Trace,
        first: Tick,
        last: Tick,
        signals: &[SignalId],
        stop: &dyn Fn() -> bool,
        mut progress: impl FnMut(Tick),
        mut emit: impl FnMut(Sampled<'_>) -> Result<bool>,
    ) -> Result<()> {
        if last < first {
            return Err("采样区间无效".into());
        }
        if self.tests.len() > 4096 {
            return Err("请减少同时判断的条件".into());
        }
        let mut ids = vec![];
        let mut column = |id: SignalId| -> usize {
            ids.iter().position(|x| *x == id).unwrap_or_else(|| {
                ids.push(id);
                ids.len() - 1
            })
        };
        let clock = self.clock.map(&mut column);
        let checks: Vec<_> = self
            .tests
            .iter()
            .map(|&(pin, expected)| (column(pin), u8::from(expected)))
            .collect();
        let values: Vec<_> = signals.iter().copied().map(column).collect();
        for id in self.clock.iter().chain(self.tests.iter().map(|t| &t.0)) {
            if trace.catalog().get(*id)?.bits != 1 {
                return Err("时钟与选通条件必须为一位".into());
            }
        }
        if clock.is_none() && self.period.unwrap_or(0) == 0 {
            return Err("请选择时钟或提供正整数采样间隔".into());
        }
        if self.period.is_some() && clock.is_some() {
            return Err("时钟边沿与固定间隔不能同时启用".into());
        }
        record_width(trace, signals)?;
        let revision = trace.revision();
        let mut at = first.0;
        let mut regular = Some(first.0);
        let mut seen = 0;
        loop {
            if stop() {
                return Err(CANCELLED.into());
            }
            let chunk = crate::query::fetch_cancellable(
                trace,
                &Fetch::exact(ids.clone(), at, last.0),
                stop,
            )?;
            if revision != trace.revision() {
                return Err("波形编辑版本已切换".into());
            }
            let mut offsets = vec![0usize; ids.len()];
            let mut qualify = |t: u64| -> Result<bool> {
                seen += 1;
                if seen % 4096 == 0 && stop() {
                    return Err(CANCELLED.into());
                }
                if t < first.0 || self.exclude_start && t == first.0 {
                    return Ok(true);
                }
                for (i, s) in chunk.signals.iter().enumerate() {
                    let mut k = offsets[i];
                    while k < s.at.len() && s.at[k] <= t {
                        k += 1;
                    }
                    offsets[i] = k;
                }
                for &(i, v) in &checks {
                    let k = offsets[i];
                    if k == 0 || chunk.signals[i].packed[k - 1] != v {
                        return Ok(true);
                    }
                }
                emit(Sampled {
                    time: t,
                    inputs: &chunk.signals,
                    offsets: &offsets,
                    columns: &values,
                })
            };
            if let Some(pin) = clock {
                let c = &chunk.signals[pin];
                for i in 1..c.at.len() {
                    let old = c.packed[i - 1];
                    let new = c.packed[i];
                    let active = match self.edge {
                        Edge::Rising => old == 0 && new == 1,
                        Edge::Falling => old == 1 && new == 0,
                        Edge::Both => (old == 0 && new == 1) || (old == 1 && new == 0),
                    };
                    if active && c.at[i] >= at && !qualify(c.at[i])? {
                        return Ok(());
                    }
                }
            } else {
                let step = self.period.unwrap();
                while let Some(t) = regular.filter(|&v| v <= chunk.to.0) {
                    if !qualify(t)? {
                        return Ok(());
                    }
                    regular = t.checked_add(step);
                }
            }
            progress(chunk.to);
            if let Some(next) = chunk.more {
                if next.0 <= at {
                    return Err("波形采样没有向前推进".into());
                }
                at = next.0;
            } else {
                break;
            }
        }
        if stop() {
            return Err(CANCELLED.into());
        }
        if revision != trace.revision() {
            return Err("波形编辑版本已切换".into());
        }
        Ok(())
    }
    /// Limit the projected batch by bytes, keeping repeated edges at one
    /// time together. Very sparse captures do not enumerate idle ticks.
    pub fn directory(
        &self,
        trace: &Trace,
        first: Tick,
        last: Tick,
        signals: &[SignalId],
        stop: &dyn Fn() -> bool,
        progress: impl FnMut(Tick),
    ) -> Result<Vec<Span>> {
        let rows = (1024 * 1024 / record_width(trace, signals)?).clamp(1, 2048) as u64;
        let mut output = Vec::<Span>::new();
        self.visit(trace, first, last, &[], stop, progress, |beat| {
            if let Some(page) = output.last_mut() {
                if page.count < rows || beat.time == page.last {
                    page.last = beat.time;
                    page.count += 1;
                    return Ok(true);
                }
            }
            output.push(Span {
                first: beat.time,
                last: beat.time,
                count: 1,
            });
            Ok(true)
        })?;
        Ok(output)
    }
    pub fn count(
        &self,
        trace: &Trace,
        first: Tick,
        last: Tick,
        stop: &dyn Fn() -> bool,
    ) -> Result<u64> {
        let mut count = 0;
        self.visit(
            trace,
            first,
            last,
            &[],
            stop,
            |_| {},
            |_| {
                count += 1;
                Ok(true)
            },
        )?;
        Ok(count)
    }
    pub fn sample(
        &self,
        trace: &Trace,
        first: Tick,
        last: Tick,
        signals: &[SignalId],
        stop: &dyn Fn() -> bool,
    ) -> Result<Batch> {
        if signals.is_empty() || signals.iter().collect::<HashSet<_>>().len() != signals.len() {
            return Err("采样列为空或重复".into());
        }
        let size = record_width(trace, signals)?;
        let mut output: Vec<_> = signals
            .iter()
            .map(|&id| -> Result<Snapshot> {
                Ok(Snapshot {
                    id,
                    bits: trace.catalog().get(id)?.bits,
                    at: Vec::new(),
                    packed: Vec::new(),
                    total: 0,
                    preceding: false,
                })
            })
            .collect::<Result<_>>()?;
        let mut total = 0usize;
        self.visit(
            trace,
            first,
            last,
            signals,
            stop,
            |_| {},
            |beat| {
                total += size;
                if total > 16 * 1024 * 1024 {
                    return Err("单批采样过大，请拆分时间窗".into());
                }
                for (i, dst) in output.iter_mut().enumerate() {
                    dst.total += 1;
                    dst.at.push(beat.time);
                    if let Some(word) = beat.word(i) {
                        dst.packed.extend_from_slice(word);
                    } else {
                        dst.packed.resize(dst.packed.len() + stride(dst.bits), 0xaa);
                    }
                }
                Ok(true)
            },
        )?;
        Ok(Batch {
            from: first,
            to: last,
            signals: output,
            mode: ReadKind::Raw,
            request: RequestId(0),
            more: None,
        })
    }
}
