use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Copy, Clone, Default, Serialize, Deserialize, Eq, PartialEq, Ord, PartialOrd)]
#[serde(transparent)]
pub struct Tick(pub u64);
#[derive(Debug, Copy, Clone, Serialize, Deserialize, Eq, PartialEq, Ord, PartialOrd, Hash)]
#[serde(transparent)]
pub struct SignalId(pub u32);

/// Two bits per bit, MSB first. Codes 0,1,2,3 stand for 0,1,X,Z.
/// Width, including declared leading zeros, belongs to the signal.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Word(pub Vec<u8>);
impl Word {
    pub fn parse(input: &[u8], bits: u32) -> Result<Self> {
        let mut bytes = Vec::new();
        encode(&mut bytes, input, bits)?;
        Ok(Self(bytes))
    }
    pub fn text(&self, bits: u32) -> String {
        unpack(&self.0, bits)
    }
}
pub(crate) fn stride(bits: u32) -> usize {
    (bits as usize).div_ceil(4)
}
pub(crate) fn unpack(bytes: &[u8], bits: u32) -> String {
    (0..bits as usize)
        .rev()
        .map(|i| {
            let code = bytes[bytes.len() - 1 - i / 4] >> (i % 4 * 2);
            b"01xz"[(code & 3) as usize] as char
        })
        .collect()
}
const fn codes() -> [u8; 256] {
    let mut a = [255; 256];
    a[b'0' as usize] = 0;
    a[b'1' as usize] = 1;
    a[b'x' as usize] = 2;
    a[b'X' as usize] = 2;
    a[b'z' as usize] = 3;
    a[b'Z' as usize] = 3;
    a
}
const CODE: [u8; 256] = codes();
#[inline]
pub(crate) fn encode(dst: &mut Vec<u8>, value: &[u8], bits: u32) -> Result<()> {
    if bits == 0 || value.is_empty() {
        return Err("空值或位宽无效".into());
    }
    let n = stride(bits);
    // Validate the declared width before reserving memory for an external
    // record. Overlong vectors may only contain redundant extension digits.
    let head = CODE[value[0] as usize];
    let pad = if head >= 2 { head } else { 0 };
    let skip = value.len().saturating_sub(bits as usize);
    if head > 3 || value[..skip].iter().any(|b| CODE[*b as usize] != pad) {
        return Err("数字值与信号位宽不符".into());
    }
    let s = &value[skip..];
    if bits == 1 {
        dst.push(CODE[s[0] as usize]);
        return Ok(());
    }
    let begin = dst.len();
    dst.try_reserve(n).map_err(|_| "无法为波形向量分配空间")?;
    let left = n * 4 - s.len();
    let fill = pad * 0x55;
    dst.resize(begin + left / 4, fill);
    let mut i = 0;
    if left % 4 != 0 {
        let mut word = fill;
        while i < 4 - left % 4 {
            let code = CODE[s[i] as usize];
            if code > 3 {
                return Err("波形值含非法字符".into());
            }
            word = (word << 2) | code;
            i += 1;
        }
        dst.push(word);
    }
    for part in s[i..].chunks_exact(4) {
        let a = CODE[part[0] as usize];
        let b = CODE[part[1] as usize];
        let c = CODE[part[2] as usize];
        let d = CODE[part[3] as usize];
        if a | b | c | d > 3 {
            return Err("波形值含非法字符".into());
        }
        dst.push((a << 6) | (b << 4) | (c << 2) | d);
    }
    if bits % 4 != 0 {
        dst[begin] &= (1 << (2 * (bits % 4))) - 1;
    }
    Ok(())
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Signal {
    pub id: SignalId,
    pub net: u32,
    pub name: String,
    pub bits: u32,
    pub dimensions: Vec<[i64; 2]>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Catalog {
    pub unit: String,
    pub seconds: f64,
    pub signals: Vec<Signal>,
    #[serde(skip)]
    pub(crate) widths: Vec<u32>,
}
impl Catalog {
    pub fn get(&self, id: SignalId) -> Result<&Signal> {
        self.signals
            .get(id.0 as usize)
            .ok_or_else(|| "波形信号标识已过期".into())
    }
    pub(crate) fn add(
        &mut self,
        names: &mut HashSet<String>,
        net: u32,
        base: &str,
        width: u32,
        dims: &str,
    ) -> Result<()> {
        if width == 0 || base.is_empty() {
            return Err("无效的信号定义".into());
        }
        let idx = net as usize;
        if idx > self.signals.len() {
            return Err("内部信号编号不连续".into());
        }
        if self.widths.len() <= idx {
            self.widths.resize(idx + 1, 0);
        }
        if self.widths[idx] != 0 && self.widths[idx] != width {
            return Err(format!("信号别名位宽不同 {base}"));
        }
        self.widths[idx] = width;
        let dimensions = dims
            .split('[')
            .skip(1)
            .filter_map(|part| {
                let (left, right) = part.trim_end_matches(']').split_once(':')?;
                Some([left.parse().ok()?, right.parse().ok()?])
            })
            .collect();
        let full = if width == 1 || (!dims.contains(':') && dims.starts_with('[')) {
            format!("{base}{dims}")
        } else {
            base.to_owned()
        };
        let mut name = full.clone();
        let mut n = 1;
        while !names.insert(name.clone()) {
            n += 1;
            name = format!("{full}_{n}");
        }
        let id = SignalId(self.signals.len().try_into().map_err(|_| "信号目录过大")?);
        self.signals.push(Signal {
            id,
            net,
            bits: width,
            name,
            dimensions,
        });
        Ok(())
    }
    pub(crate) fn timescale(&mut self, unit: &str) -> Result<()> {
        let split = unit
            .find(|c: char| !c.is_ascii_digit())
            .ok_or("缺少时间单位")?;
        let n = unit[..split].parse::<u32>().map_err(|_| "时间单位无效")?;
        let scale = match &unit[split..] {
            "s" => 1.,
            "ms" => 1e-3,
            "us" => 1e-6,
            "ns" => 1e-9,
            "ps" => 1e-12,
            "fs" => 1e-15,
            _ => return Err("时间单位无效".into()),
        };
        if n == 0 {
            return Err("时间分辨率必须为正".into());
        }
        self.seconds = scale * n as f64;
        self.unit = unit.to_owned();
        Ok(())
    }
}

#[derive(Default, Debug)]
pub(crate) struct Column {
    pub at: Vec<u64>,
    pub data: Vec<u8>,
}
impl Column {
    pub fn word(&self, i: usize, n: usize) -> &[u8] {
        &self.data[i * n..i * n + n]
    }
    pub fn size(&self) -> usize {
        self.at.capacity() * 8 + self.data.capacity()
    }
}

#[derive(Default, Debug)]
pub(crate) struct Page {
    pub times: Vec<u64>,
    pub columns: HashMap<u32, Column>,
    pub events: usize,
    pub bytes: usize,
}
impl Page {
    pub fn new(t: u64) -> Self {
        Self {
            times: vec![t],
            ..Default::default()
        }
    }
    #[inline]
    pub fn push(&mut self, net: u32, width: u32, t: u64, bytes: &[u8]) -> Result<()> {
        let lane = self.columns.entry(net).or_default();
        encode(&mut lane.data, bytes, width)?;
        lane.at.push(t);
        self.events += 1;
        self.bytes += 8 + stride(width);
        Ok(())
    }
    pub fn size(&self) -> usize {
        self.times.capacity() * 8
            + self.columns.capacity() * 80
            + self.columns.values().map(Column::size).sum::<usize>()
    }
    pub fn summary(&self, offset: u64, limit: u64, cat: &Catalog) -> Summary {
        let mut lanes = Vec::with_capacity(self.columns.len());
        for (&id, col) in &self.columns {
            let n = stride(cat.widths[id as usize]);
            let count = col.at.len();
            let first = col.word(0, n).to_vec();
            let last = col.word(count - 1, n).to_vec();
            let flags = if cat.widths[id as usize] == 1 {
                col.data.iter().fold(0u8, |a, v| a | (1 << v))
            } else {
                0
            };
            lanes.push(Brief(
                id,
                count,
                col.at[0],
                col.at[count - 1],
                first,
                last,
                flags,
            ));
        }
        lanes.sort_by_key(|it| it.0);
        Summary {
            offset,
            limit,
            start: self.times[0],
            end: *self.times.last().unwrap(),
            ticks: self.times.len(),
            events: self.events,
            lanes,
            disk: None,
            preview: None,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Brief(
    pub u32,
    pub usize,
    pub u64,
    pub u64,
    pub Vec<u8>,
    pub Vec<u8>,
    pub u8,
);
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Summary {
    pub offset: u64,
    pub limit: u64,
    pub start: u64,
    pub end: u64,
    pub ticks: usize,
    pub events: usize,
    pub lanes: Vec<Brief>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<crate::preview::Preview>,
    pub disk: Option<(u64, usize, u32)>,
}
impl Summary {
    pub fn lane(&self, net: u32) -> Option<&Brief> {
        self.lanes
            .binary_search_by_key(&net, |l| l.0)
            .ok()
            .map(|i| &self.lanes[i])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn word_padding_and_four_state_roundtrip() {
        for n in 1..129 {
            let v = String::from_utf8(b"01zx".repeat(n as usize)[..n as usize].to_owned()).unwrap();
            let word = Word::parse(v.as_bytes(), n).unwrap();
            assert_eq!(word.text(n), v);
            assert_eq!(word.0.len(), stride(n));
            assert_eq!(
                Word::parse(b"x", n).unwrap().text(n),
                "x".repeat(n as usize)
            );
        }
        assert_eq!(Word::parse(b"1x", 6).unwrap().text(6), "00001x");
        assert!(Word::parse(b"2", 1).is_err());
    }
}
