//! Derived signals are immutable recipes appended to a particular trace.
//! Re-evaluate only requested time ranges and their dependency closure.
//! Dense output may split an exact batch, but never split a single tick.
use crate::column::{stride, Column};
use crate::logic::{Instruction, Program};
use crate::preview::Reducer;
use crate::{
    Batch, Fetch, ReadKind, Result, SignalId, Snapshot, Tick, Trace, TraceSource, CANCELLED, STALE,
};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{atomic::Ordering, Arc};

impl Trace {
    pub fn width(&self, id: SignalId) -> Result<u32> {
        let catalog = self.catalog();
        if let Some(entry) = catalog.signals.get(id.0 as usize) {
            return Ok(entry.bits);
        }
        self.derived
            .read()
            .unwrap()
            .get(id.0 as usize - catalog.signals.len())
            .map(|p| p.width())
            .ok_or_else(|| "派生信号已释放".into())
    }
    pub fn define(&self, steps: Vec<Instruction>) -> Result<SignalId> {
        self.check()?;
        let program = Arc::new(Program::compile(steps, |pin| self.width(pin))?);
        let mut list = self.derived.write().unwrap();
        let id = SignalId(
            (self.catalog().signals.len() + list.len())
                .try_into()
                .map_err(|_| "信号目录过大")?,
        );
        list.push(program);
        Ok(id)
    }
}
fn dependencies(
    trace: &Trace,
    targets: &[SignalId],
) -> Result<(Vec<SignalId>, BTreeMap<SignalId, Arc<Program>>)> {
    let count = trace.catalog().signals.len();
    let list = trace.derived.read().unwrap();
    let mut queue = targets.to_vec();
    let mut programs = BTreeMap::new();
    let mut original = BTreeSet::new();
    while let Some(id) = queue.pop() {
        if (id.0 as usize) < count {
            original.insert(id);
            continue;
        }
        if programs.contains_key(&id) {
            continue;
        }
        let program = list.get(id.0 as usize - count).ok_or("找不到派生信号")?;
        queue.extend_from_slice(&program.inputs);
        programs.insert(id, program.clone());
    }
    Ok((original.into_iter().collect(), programs))
}
fn empty(id: SignalId, bits: u32) -> Snapshot {
    Snapshot {
        id,
        bits,
        at: vec![],
        packed: vec![],
        total: 0,
        preceding: false,
    }
}
fn evaluate(
    id: SignalId,
    program: &Program,
    data: &HashMap<SignalId, Snapshot>,
    first: u64,
    from: u64,
    value: bool,
    abort: &dyn Fn() -> bool,
) -> Result<Snapshot> {
    let inputs = program.inputs.iter().map(|k| &data[k]).collect::<Vec<_>>();
    let sizes = inputs.iter().map(|s| stride(s.bits)).collect::<Vec<_>>();
    let mut pos = inputs
        .iter()
        .map(|s| {
            if value {
                s.at.len()
            } else {
                usize::from(s.preceding)
            }
        })
        .collect::<Vec<_>>();
    let mut output = empty(id, program.width());
    let stride = stride(program.width());
    let mut refs = vec![&[][..]; inputs.len()];
    let mut scratch = vec![];
    let mut emit = |at: u64, p: &[usize]| -> Result<()> {
        for (j, s) in inputs.iter().enumerate() {
            if p[j] > 0 {
                refs[j] = &s.packed[(p[j] - 1) * sizes[j]..p[j] * sizes[j]];
            }
        }
        let offset = output.packed.len();
        program.emit(&refs, &mut scratch, &mut output.packed)?;
        if offset >= stride && output.packed[offset - stride..offset] == output.packed[offset..] {
            output.packed.truncate(offset);
        } else {
            output.at.push(at);
            if at < from {
                output.preceding = true;
            } else {
                output.total += 1;
            }
        }
        Ok(())
    };
    if value {
        emit(from, &pos)?;
        return Ok(output);
    }
    let mut time = first;
    for (j, s) in inputs.iter().enumerate() {
        if pos[j] > 0 {
            time = time.max(s.at[pos[j] - 1]);
        }
    }
    let next = |p: &[usize]| {
        inputs
            .iter()
            .zip(p)
            .filter_map(|(s, k)| s.at.get(*k).copied())
            .min()
    };
    let mut cursor = next(&pos);
    if time < from || cursor != Some(time) {
        emit(time, &pos)?;
    }
    let mut i = 0;
    while let Some(t) = cursor {
        if i % 1024 == 0 && abort() {
            return Err(CANCELLED.into());
        }
        i += 1;
        // Preserve multiple updates of a lane at one tick. When more than
        // one column changes, combine matching delta ordinals in lockstep.
        for (s, k) in inputs.iter().zip(&mut pos) {
            if s.at.get(*k) == Some(&t) {
                *k += 1;
            }
        }
        emit(t, &pos)?;
        cursor = next(&pos);
    }
    Ok(output)
}
fn split(batch: &mut Batch, width: usize) {
    if width == 0 {
        return;
    }
    let available = batch.signals.iter().map(|s| s.at.len()).sum::<usize>();
    let cost = width.saturating_mul(available);
    if cost <= 8 << 20 {
        return;
    }
    let allowed = ((8 << 20) / width / batch.signals.len().max(1)).max(1);
    let next = batch
        .signals
        .iter()
        .filter_map(|s| {
            let k = allowed + usize::from(s.preceding);
            let t = *s.at.get(k)?;
            if t > batch.from.0 {
                Some(t)
            } else {
                s.at.get(s.at.partition_point(|x| *x <= t)).copied()
            }
        })
        .min();
    if let Some(t) = next {
        for sig in &mut batch.signals {
            let n = sig.at.partition_point(|x| *x < t);
            sig.at.truncate(n);
            sig.packed.truncate(n * stride(sig.bits));
            sig.total = (n - usize::from(sig.preceding)) as u64;
        }
        batch.more = Some(Tick(t));
        batch.to = Tick(t - 1);
    }
}
pub(crate) fn fetch(trace: &Trace, q: &Fetch, interrupt: &dyn Fn() -> bool) -> Result<Batch> {
    let (physical, plans) = dependencies(trace, &q.signals)?;
    let projected = plans.values().map(|p| 8 + stride(p.width())).sum::<usize>();
    if q.mode == ReadKind::View {
        trace.supersede(q.request);
    }
    let stale =
        || q.mode == ReadKind::View && (q.request.0 as u64) < trace.request.load(Ordering::Acquire);
    let abort = || interrupt() || stale() || trace.stop.load(Ordering::Relaxed);
    let version = trace.revision();
    let start = trace
        .pages
        .read()
        .unwrap()
        .first()
        .ok_or("波形目录尚未建立")?
        .start;
    let span = q.to.0.checked_sub(q.from.0).ok_or("波形时间区间无效")?;
    let shift = span.div_ceil(q.pixels.max(1) as u64).max(1).ilog2();
    let mut buffers = Vec::new();
    for &id in &q.signals {
        buffers.push((Reducer::default(), empty(id, trace.width(id)?)));
    }
    let mut at = q.from;
    loop {
        if stale() {
            return Err(STALE.into());
        }
        if abort() {
            return Err(CANCELLED.into());
        }
        let mut req = Fetch::exact(physical.clone(), at.0, q.to.0);
        if q.mode == ReadKind::Value {
            req.mode = ReadKind::Value;
        }
        let mut part = crate::query::fetch_cancellable(trace, &req, &abort)?;
        if q.mode != ReadKind::Value {
            split(&mut part, projected);
        }
        let mut data = part
            .signals
            .into_iter()
            .map(|s| (s.id, s))
            .collect::<HashMap<_, _>>();
        for (&id, program) in &plans {
            let out = evaluate(
                id,
                program,
                &data,
                start,
                at.0,
                q.mode == ReadKind::Value,
                &abort,
            )?;
            data.insert(id, out);
        }
        if version != trace.revision() {
            return Err("波形编辑版本已切换".into());
        }
        if q.mode != ReadKind::View {
            let signals = q
                .signals
                .iter()
                .map(|k| data.remove(k).ok_or_else(|| "重复的信号列".to_owned()))
                .collect::<Result<_>>()?;
            return Ok(Batch {
                signals,
                from: q.from,
                to: part.to,
                request: q.request,
                mode: q.mode,
                more: part.more,
            });
        }
        for (reducer, result) in &mut buffers {
            let s = data.remove(&result.id).ok_or("重复的信号列")?;
            let lo = usize::from(s.preceding);
            let hi = s.at.len();
            let col = Column {
                at: s.at,
                data: s.packed,
            };
            if lo == 1 && at == q.from {
                result.at.push(col.at[0]);
                result.packed.extend_from_slice(col.word(0, stride(s.bits)));
                result.preceding = true;
            }
            reducer.column(result, &col, lo, hi, shift);
        }
        let Some(next) = part.more else {
            break;
        };
        if next <= at {
            return Err("派生数据未按时间推进".into());
        }
        at = next;
    }
    Ok(Batch {
        signals: buffers.into_iter().map(|(_, s)| s).collect(),
        from: q.from,
        to: q.to,
        request: q.request,
        mode: q.mode,
        more: None,
    })
}
