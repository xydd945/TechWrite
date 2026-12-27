//! Sparse memory reconstruction for recorded write ports. No write is
//! sent to a live simulator or to the source file. Where the checkpoint
//! budget ends, queries replay the exact uncached tail for requested keys.
use crate::column::unpack;
use crate::{Result, Sampling, SignalId, Tick, Trace, TraceSource};
use num_bigint::BigUint;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WritePort {
    pub sampling: Sampling,
    pub address: SignalId,
    pub data: SignalId,
    pub mask: Option<SignalId>,
    pub base: String,
}
#[derive(Clone)]
struct Write {
    time: u64,
    data: Box<str>,
    mask: Option<Box<str>>,
}
struct Lane {
    history: Vec<Write>,
    state: String,
}
impl Lane {
    fn push(&mut self, t: u64, data: &str, mask: Option<&str>) {
        if let Some(en) = mask {
            merge(&mut self.state, data, en);
        } else {
            self.state.replace_range(.., data);
        }
        // At most 31 masked deltas follow a full checkpoint in a lane.
        let keep = mask.is_some() && self.history.len() % 32 != 0;
        self.history.push(Write {
            time: t,
            data: if keep {
                data.into()
            } else {
                self.state.as_str().into()
            },
            mask: if keep { mask.map(Into::into) } else { None },
        });
    }
    fn read(&self, t: u64) -> Cell {
        let n = self.history.partition_point(|x| x.time <= t);
        if n == 0 {
            return Cell::default();
        }
        let i = n - 1;
        let mut start = i;
        while self.history[start].mask.is_some() {
            start -= 1;
        }
        let mut value = self.history[start].data.to_string();
        for change in &self.history[start + 1..n] {
            merge(&mut value, &change.data, change.mask.as_deref().unwrap());
        }
        Cell {
            value: Some(value),
            event: Some(self.history[i].time.to_string()),
            ..Default::default()
        }
    }
}
fn merge(output: &mut String, word: &str, mask: &str) {
    // All strings originate in unpack or in an all-'?' placeholder. Each
    // replacement is a single ASCII digit, preserving the string length.
    let mut bytes = std::mem::take(output).into_bytes();
    for (i, b) in word.bytes().enumerate() {
        let enable = mask.as_bytes()[mask.len() - 1 - (word.len() - 1 - i) / 8];
        let next = match enable {
            b'0' => continue,
            b'1' => b,
            _ if bytes[i] == b => continue,
            _ => b'?',
        };
        bytes[i] = next;
    }
    *output = String::from_utf8(bytes).expect("only ASCII digits are written");
}
#[derive(Default, Clone, Debug, Serialize, PartialEq)]
pub struct Cell {
    pub value: Option<String>,
    pub event: Option<String>,
    pub uncertain: Option<String>,
}
impl Cell {
    fn invalidate(&mut self, at: u64) {
        self.value = None;
        self.uncertain = Some(at.to_string());
    }
    fn set(&mut self, at: u64, data: &str, mask: Option<&str>) {
        if let Some(enabled) = mask {
            let value = self.value.get_or_insert_with(|| "?".repeat(data.len()));
            merge(value, data, enabled);
        } else {
            self.value = Some(data.into());
        }
        self.event = Some(at.to_string());
        self.uncertain = None;
    }
}
#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub width: u32,
    pub first: Option<String>,
    pub last: Option<String>,
    pub writes: u64,
    pub unknown_address: u64,
    pub cached_bytes: usize,
    pub replay_from: Option<String>,
}
pub struct MemoryImage {
    port: WritePort,
    revision: u64,
    pub info: MemoryInfo,
    lanes: BTreeMap<BigUint, Lane>,
    through: Option<u64>,
    first: Tick,
    last: Tick,
}
pub fn address(text: &str) -> Result<BigUint> {
    let a = text.trim();
    let number = if let Some(hex) = a.strip_prefix("0x").or_else(|| a.strip_prefix("0X")) {
        BigUint::parse_bytes(hex.as_bytes(), 16)
    } else {
        BigUint::parse_bytes(a.as_bytes(), 10)
    };
    number.ok_or("地址应为非负十进制或十六进制整数".into())
}
impl WritePort {
    fn visit(
        &self,
        t: &Trace,
        from: Tick,
        to: Tick,
        abort: &dyn Fn() -> bool,
        progress: impl FnMut(Tick),
        mut f: impl FnMut(u64, Option<BigUint>, &str, Option<&str>),
    ) -> Result<()> {
        let offset = address(&self.base)?;
        let width = t.width(self.data)?;
        let addr_width = t.width(self.address)?;
        let bytes = width.div_ceil(8);
        let mut ids = vec![self.address, self.data];
        if let Some(s) = self.mask {
            if t.width(s)? != bytes {
                return Err("字节使能和数据位宽不匹配".into());
            }
            ids.push(s);
        }
        self.sampling
            .visit(t, from, to, &ids, abort, progress, |s| {
                let mask = self.mask.map(|_| {
                    s.word(2)
                        .map(|v| unpack(v, bytes))
                        .unwrap_or_else(|| "x".repeat(bytes as usize))
                });
                if mask.as_ref().is_some_and(|m| m.bytes().all(|b| b == b'0')) {
                    return Ok(true);
                }
                let a = s
                    .word(0)
                    .and_then(|v| BigUint::parse_bytes(unpack(v, addr_width).as_bytes(), 2))
                    .map(|v| v + &offset);
                let data = s
                    .word(1)
                    .map(|v| unpack(v, width))
                    .unwrap_or_else(|| "?".repeat(width as usize));
                f(s.time, a, &data, mask.as_deref());
                Ok(true)
            })
    }
}
impl MemoryImage {
    pub fn build(
        t: &Trace,
        port: WritePort,
        budget: usize,
        abort: &dyn Fn() -> bool,
        progress: impl FnMut(Tick),
    ) -> Result<Self> {
        let revision = t.revision();
        let status = t.progress();
        let first = Tick(status.first.parse().map_err(|_| "首个时间窗未就绪")?);
        let last = Tick(status.last.parse().map_err(|_| "时间轴未就绪")?);
        let mut info = MemoryInfo {
            width: t.width(port.data)?,
            ..Default::default()
        };
        let mut lanes = BTreeMap::new();
        let mut low: Option<BigUint> = None;
        let mut high: Option<BigUint> = None;
        let mut through = None;
        port.visit(t, first, last, abort, progress, |time, addr, data, mask| {
            let Some(a) = addr else {
                // An unknown address might have affected any cell. A compact
                // prefix plus replay keeps same-tick order unambiguous.
                info.unknown_address += 1;
                through.get_or_insert(time);
                return;
            };
            if low.as_ref().is_none_or(|v| &a < v) {
                low = Some(a.clone());
            }
            if high.as_ref().is_none_or(|v| &a > v) {
                high = Some(a.clone());
            }
            info.writes += 1;
            if through.is_some() {
                return;
            }
            let overhead = if lanes.contains_key(&a) {
                0
            } else {
                256 + data.len() + a.bits().div_ceil(8) as usize
            };
            let cost = overhead
                + 2 * std::mem::size_of::<Write>()
                + data.len()
                + mask.map_or(0, str::len)
                + 24;
            if info.cached_bytes.saturating_add(cost) > budget {
                through = Some(time);
                return;
            }
            info.cached_bytes += cost;
            let lane = lanes.entry(a).or_insert_with(|| Lane {
                history: Vec::new(),
                state: "?".repeat(data.len()),
            });
            lane.push(time, data, mask);
        })?;
        info.first = low.map(|k| k.to_string());
        info.last = high.map(|k| k.to_string());
        info.replay_from = through.map(|cut| cut.to_string());
        Ok(Self {
            port,
            revision,
            info,
            lanes,
            through,
            first,
            last,
        })
    }
    pub fn read(
        &self,
        t: &Trace,
        keys: &[BigUint],
        time: Tick,
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<Cell>> {
        if time < self.first || time > self.last {
            return Err("时刻已超出内存记录范围，请刷新索引".into());
        }
        if t.revision() != self.revision {
            return Err("波形已编辑，请刷新内存索引".into());
        }
        t.check()?;
        let cutoff = self.through.filter(|k| *k <= time.0);
        let mut result: Vec<_> = keys
            .iter()
            .map(|a| {
                let through = cutoff.map(|k| k.checked_sub(1)).unwrap_or(Some(time.0));
                through
                    .and_then(|end| self.lanes.get(a).map(|lane| lane.read(end)))
                    .unwrap_or_default()
            })
            .collect();
        if let Some(start) = cutoff {
            let mut lookup = BTreeMap::new();
            for (i, key) in keys.iter().enumerate() {
                lookup.entry(key).or_insert_with(Vec::new).push(i);
            }
            self.port.visit(
                t,
                Tick(start),
                time,
                stop,
                |_| {},
                |at, a, data, mask| {
                    if let Some(key) = a {
                        if let Some(slots) = lookup.get(&key) {
                            for &i in slots {
                                result[i].set(at, data, mask);
                            }
                        }
                    } else {
                        for cell in &mut result {
                            cell.invalidate(at);
                        }
                    }
                },
            )?;
        }
        if t.revision() != self.revision {
            return Err("波形已更改".into());
        }
        Ok(result)
    }
}

impl MemoryImage {
    /// Search recorded addresses only. The sparse fallback also bounds
    /// memory when a trace has no checkpoint budget.
    pub fn find(
        &self,
        t: &Trace,
        from: BigUint,
        to: BigUint,
        when: Tick,
        value: &str,
        stop: &dyn Fn() -> bool,
    ) -> Result<Option<BigUint>> {
        use std::collections::BTreeSet;
        if value.len() != self.info.width as usize
            || from > to
            || when < self.first
            || when > self.last
        {
            return Err("内存检索的值或范围无效".into());
        }
        if t.revision() != self.revision {
            return Err("内存索引已失效".into());
        }
        t.check()?;
        let max_keys = (4 * 1024 * 1024 / (value.len() + 16)).clamp(1, 2048);
        let mut low = from;
        loop {
            if stop() {
                return Err(crate::CANCELLED.into());
            }
            let mut keys: BTreeSet<BigUint> = self
                .lanes
                .range(low.clone()..=to.clone())
                .map(|(a, _)| a.clone())
                .take(max_keys)
                .collect();
            if let Some(cut) = self.through.filter(|n| *n <= when.0) {
                self.port.visit(
                    t,
                    Tick(cut),
                    when,
                    stop,
                    |_| {},
                    |_, a, _, _| {
                        if let Some(a) = a {
                            if a >= low
                                && a <= to
                                && (keys.len() < max_keys
                                    || keys.last().is_some_and(|last| a < *last))
                            {
                                keys.insert(a);
                                if keys.len() > max_keys {
                                    keys.pop_last();
                                }
                            }
                        }
                    },
                )?;
            }
            let items = keys.into_iter().collect::<Vec<_>>();
            if items.is_empty() {
                return Ok(None);
            }
            let values = self.read(t, &items, when, stop)?;
            if let Some(i) = values
                .iter()
                .position(|v| v.value.as_deref() == Some(value))
            {
                return Ok(Some(items[i].clone()));
            }
            if items.len() < max_keys || items.last() == Some(&to) {
                return Ok(None);
            }
            low = items.last().unwrap() + 1u8;
        }
    }
}
