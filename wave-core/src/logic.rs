//! Typed straight-line expressions. Only validated opcodes and references
//! to already defined signals are accepted, so dependencies are acyclic.
//! Scalar integer traces use a compact path. The alternate path retains
//! arbitrary widths, signed values, fixed-point shifts and X/Z.
use crate::column::{encode, stride, unpack};
use crate::{Result, SignalId, Word};
use num_bigint::BigInt;
use num_traits::{FromPrimitive, One, Signed, ToPrimitive, Zero};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Instruction {
    pub op: String,
    pub args: Vec<usize>,
    pub width: u32,
    pub signed: bool,
    pub pin: Option<SignalId>,
    pub literal: String,
    pub extend: bool,
    pub indices: Vec<u32>,
    pub shift: i32,
    pub fraction: u32,
    pub float: bool,
    pub real: bool,
}
#[derive(Debug)]
pub struct Program {
    steps: Vec<Instruction>,
    pub inputs: Vec<SignalId>,
    links: Vec<usize>,
    small: bool,
}
fn validate(inst: &Instruction, prior: &[Instruction]) -> bool {
    let width = inst.width;
    if !(1..=1048576).contains(&width)
        || inst.fraction > 1048576
        || inst.shift.unsigned_abs() > 1048576
        || inst.float && !matches!(width, 32 | 64)
        || inst.args.iter().any(|&id| id >= prior.len())
    {
        return false;
    }
    let n = inst.args.len();
    let size = |i: usize| prior[inst.args[i]].width;
    let arg = |i: usize| &prior[inst.args[i]];
    match inst.op.as_str() {
        "pin" => n == 0 && inst.pin.is_some(),
        "const" => {
            n == 0
                && inst.literal.len() == width as usize
                && inst.literal.bytes().all(|b| b"01xz".contains(&b))
        }
        "cast" | "align" | "sat" => n == 1,
        "float" => n == 1 && inst.float,
        "quant" => n == 1 && arg(0).float,
        "slice" => {
            n == 1
                && inst.indices.len() == width as usize
                && inst.indices.iter().all(|&i| i < size(0))
        }
        "join" => {
            n > 0
                && inst
                    .args
                    .iter()
                    .map(|&i| prior[i].width as u64)
                    .sum::<u64>()
                    == width as u64
        }
        "repl" => n == 1 && width % size(0) == 0,
        "!" => n == 1 && width == 1,
        "~" => n == 1 && width == size(0),
        "&&" | "||" | "eq" | "ne" | "===" | "!==" | "==" | "!=" => {
            n == 2
                && width == 1
                && (matches!(inst.op.as_str(), "&&" | "||") || inst.real || size(0) == size(1))
        }
        ">" | "<" | ">=" | "<=" => n == 2 && width == 1,
        "?:" => n == 3 && width == size(1) && width == size(2),
        "&" | "|" | "^" => {
            (n == 1 && width == 1) || (n == 2 && width == size(0) && width == size(1))
        }
        "abs" => n == 1,
        "-" => n == 1 || n == 2,
        "+" | "*" | "/" | "%" | "<<" | ">>" | ">>>" | "min" | "max" => n == 2,
        _ => false,
    }
}
fn numeric(s: &str, signed: bool) -> Option<BigInt> {
    let x = BigInt::parse_bytes(s.as_bytes(), 2)?;
    if signed && s.starts_with('1') {
        Some(x - (BigInt::one() << s.len()))
    } else {
        Some(x)
    }
}
fn binary(x: BigInt, width: u32) -> String {
    let mask = (BigInt::one() << width) - 1u32;
    let k = width as usize;
    format!("{:0>k$}", (x & mask).to_str_radix(2))
}
fn value(s: &str, info: &Instruction) -> Option<f64> {
    let y = if info.float {
        let x = u64::from_str_radix(s, 2).ok()?;
        if info.width == 32 {
            f32::from_bits(x as u32) as f64
        } else {
            f64::from_bits(x)
        }
    } else {
        numeric(s, info.signed)?.to_f64()? * 2f64.powi(-(info.fraction as i32))
    };
    y.is_finite().then_some(y)
}
fn float(x: f64, width: u32) -> Option<String> {
    if !x.is_finite() {
        return None;
    }
    Some(if width == 32 {
        format!("{:032b}", (x as f32).to_bits())
    } else {
        format!("{:064b}", x.to_bits())
    })
}
fn bit(c: bool) -> String {
    if c { "1" } else { "0" }.into()
}
fn invert(c: u8) -> char {
    match c {
        b'0' => '1',
        b'1' => '0',
        _ => 'x',
    }
}
fn truth(s: &str) -> u8 {
    if s.contains('1') {
        b'1'
    } else if s.contains(['x', 'z']) {
        b'x'
    } else {
        b'0'
    }
}
fn logic(op: u8, x: u8, y: u8) -> u8 {
    match (op, x, y) {
        (b'&', b'0', _) | (b'&', _, b'0') => b'0',
        (b'|', b'1', _) | (b'|', _, b'1') => b'1',
        (_, b'x' | b'z', _) | (_, _, b'x' | b'z') => b'x',
        (b'&', _, _) => x & y,
        (b'|', _, _) => x | y,
        _ => (x ^ y) + b'0',
    }
}
fn calculate(ins: &Instruction, previous: &[Instruction], data: &[String]) -> Option<String> {
    let op = ins.op.as_str();
    let read = |i: usize| data[ins.args[i]].as_str();
    let ty = |i: usize| &previous[ins.args[i]];
    let w = ins.width as usize;
    let a = read(0);
    let b = if ins.args.len() > 1 { read(1) } else { "" };
    Some(match op {
        "slice" => ins
            .indices
            .iter()
            .map(|&i| a.as_bytes()[a.len() - 1 - i as usize] as char)
            .collect(),
        "cast" => {
            if w > a.len() {
                let first = if ins.extend { &a[..1] } else { "0" };
                first.repeat(w - a.len()) + a
            } else {
                a[a.len() - w..].into()
            }
        }
        "join" => ins.args.iter().map(|&i| data[i].as_str()).collect(),
        "repl" => a.repeat(w / a.len()),
        "~" => a.bytes().map(invert).collect(),
        "!" => invert(truth(a)).to_string(),
        "&&" | "||" => (logic(op.as_bytes()[0], truth(a), truth(b)) as char).to_string(),
        "===" => bit(a == b),
        "!==" => bit(a != b),
        "eq" | "ne" => {
            let mut eq = b'1';
            for (x, y) in a.bytes().zip(b.bytes()) {
                if x > b'1' || y > b'1' {
                    eq = b'x';
                } else if x != y {
                    eq = b'0';
                    break;
                }
            }
            if op == "eq" {
                (eq as char).to_string()
            } else {
                invert(eq).to_string()
            }
        }
        "<<" | ">>" | ">>>" => {
            if a.len() != w {
                return None;
            }
            let shift = numeric(b, false)?.to_usize().unwrap_or(w).min(w);
            if op == "<<" {
                a[shift..].to_owned() + &"0".repeat(shift)
            } else {
                let fill = if op == ">>>" && ins.signed {
                    &a[..1]
                } else {
                    "0"
                };
                fill.repeat(shift) + &a[..w - shift]
            }
        }
        "?:" => match truth(a) {
            b'1' => b.into(),
            b'0' => read(2).into(),
            _ => b
                .bytes()
                .zip(read(2).bytes())
                .map(|(x, y)| if x == y { x as char } else { 'x' })
                .collect(),
        },
        "&" | "|" | "^" => {
            let kind = op.as_bytes()[0];
            if b.is_empty() {
                let init = if kind == b'&' { b'1' } else { b'0' };
                (a.bytes().fold(init, |v, x| logic(kind, v, x)) as char).to_string()
            } else {
                a.bytes()
                    .zip(b.bytes())
                    .map(|(x, y)| logic(kind, x, y) as char)
                    .collect()
            }
        }
        "float" => float(value(a, ty(0))?, ins.width)?,
        "quant" => binary(
            BigInt::from_f64((value(a, ty(0))? * 2f64.powi(ins.fraction as i32)).trunc())?,
            ins.width,
        ),
        _ if ins.float || ins.real => {
            let x = value(a, ty(0))?;
            let y = if b.is_empty() { 0. } else { value(b, ty(1))? };
            let v = match op {
                "+" => x + y,
                "-" if b.is_empty() => -x,
                "-" => x - y,
                "*" => x * y,
                "/" => x / y,
                "%" => x % y,
                "abs" => x.abs(),
                "min" => x.min(y),
                "max" => x.max(y),
                ">" => return Some(bit(x > y)),
                ">=" => return Some(bit(x >= y)),
                "<" => return Some(bit(x < y)),
                "<=" => return Some(bit(x <= y)),
                "==" => return Some(bit(x == y)),
                "!=" => return Some(bit(x != y)),
                _ => return None,
            };
            float(v, ins.width)?
        }
        _ => {
            let x = numeric(a, ty(0).signed)?;
            let y = if b.is_empty() {
                BigInt::zero()
            } else {
                numeric(b, ty(1).signed)?
            };
            let v = match op {
                "+" => x + y,
                "-" if b.is_empty() => -x,
                "-" => x - y,
                "*" => x * y,
                "/" if !y.is_zero() => x / y,
                "%" if !y.is_zero() => x % y,
                "abs" => x.abs(),
                "min" => x.min(y),
                "max" => x.max(y),
                ">" => return Some(bit(x > y)),
                ">=" => return Some(bit(x >= y)),
                "<" => return Some(bit(x < y)),
                "<=" => return Some(bit(x <= y)),
                "align" if ins.shift > 0 => x << ins.shift as usize,
                "align" => x >> ins.shift.unsigned_abs() as usize,
                "sat" => {
                    let top = BigInt::one() << (w - usize::from(ins.signed));
                    let low = if ins.signed { -&top } else { BigInt::zero() };
                    x.clamp(low, top - 1u32)
                }
                _ => return None,
            };
            binary(v, ins.width)
        }
    })
}
fn mask(w: u32) -> u64 {
    u64::MAX >> (64 - w)
}
fn unsigned(pack: &[u8], width: u32) -> Option<u64> {
    let mut v = 0;
    if pack.len() != stride(width) {
        return None;
    }
    for &b in pack {
        if b & 0xaa != 0 {
            return None;
        }
        let b = (b & 1) | ((b >> 1) & 2) | ((b >> 2) & 4) | ((b >> 3) & 8);
        v = (v << 4) | b as u64;
    }
    Some(v & mask(width))
}
fn pack_u64(mut x: u64, n: usize, dst: &mut Vec<u8>) {
    let start = dst.len();
    dst.resize(start + n, 0);
    for slot in dst[start..].iter_mut().rev() {
        *slot = ((x & 1) | ((x & 2) << 1) | ((x & 4) << 2) | ((x & 8) << 3)) as u8;
        x >>= 4;
    }
}
impl Program {
    pub fn compile(
        mut steps: Vec<Instruction>,
        width: impl Fn(SignalId) -> Result<u32>,
    ) -> Result<Self> {
        if steps.is_empty() || steps.len() > 65536 {
            return Err("表达式为空或太复杂".into());
        }
        let mut inputs = vec![];
        let mut links = Vec::with_capacity(steps.len());
        let mut small = true;
        let mut cost = 0u64;
        for i in 0..steps.len() {
            let ins = &steps[i];
            cost += ins.width as u64;
            if cost > 16 * 1024 * 1024 || !validate(ins, &steps[..i]) {
                return Err(format!("表达式第 {} 步的位宽、索引或参数无效", i + 1));
            }
            let mut link = 0;
            if ins.op == "pin" {
                let id = ins.pin.unwrap();
                if ins.width != width(id)? {
                    return Err("引用信号位宽已改变".into());
                }
                link = inputs.iter().position(|&v| v == id).unwrap_or_else(|| {
                    inputs.push(id);
                    inputs.len() - 1
                });
            }
            small &= !ins.signed
                && !ins.float
                && !ins.real
                && ins.width <= 64
                && ins.shift == 0
                && !matches!(ins.op.as_str(), "align" | "quant" | "float" | "==" | "!=")
                && (ins.op != "const" || !ins.literal.contains(['x', 'z']));
            links.push(link);
        }
        if inputs.len() > 4096 {
            return Err("表达式同时使用的信号过多".into());
        }
        steps.shrink_to_fit();
        Ok(Self {
            steps,
            inputs,
            links,
            small,
        })
    }
    pub fn width(&self) -> u32 {
        self.steps.last().unwrap().width
    }
    fn simple(&self, cols: &[&[u8]], data: &mut Vec<u64>) -> Option<u64> {
        data.clear();
        for (i, ins) in self.steps.iter().enumerate() {
            let w = ins.width;
            let a = ins.args.first().map_or(0, |&j| data[j]);
            let b = ins.args.get(1).map_or(0, |&j| data[j]);
            let v = match ins.op.as_str() {
                "pin" => unsigned(cols[self.links[i]], w)?,
                "const" => u64::from_str_radix(&ins.literal, 2).ok()?,
                "cast" if ins.extend && (a >> (self.steps[ins.args[0]].width - 1)) == 1 => {
                    a | !mask(self.steps[ins.args[0]].width)
                }
                "cast" | "abs" => a,
                "join" => ins
                    .args
                    .iter()
                    .fold(0u64, |x, &j| x.wrapping_shl(self.steps[j].width) | data[j]),
                "repl" => {
                    let n = self.steps[ins.args[0]].width;
                    (0..w / n).fold(0u64, |x, _| x.wrapping_shl(n) | a)
                }
                "slice" => ins
                    .indices
                    .iter()
                    .fold(0u64, |x, j| (x << 1) | ((a >> j) & 1)),
                "~" => !a,
                "!" => u64::from(a == 0),
                "&" if ins.args.len() == 1 => u64::from(a == mask(self.steps[ins.args[0]].width)),
                "|" if ins.args.len() == 1 => u64::from(a != 0),
                "^" if ins.args.len() == 1 => a.count_ones() as u64 & 1,
                "&" => a & b,
                "|" => a | b,
                "^" => a ^ b,
                "eq" | "===" => u64::from(a == b),
                "ne" | "!==" => u64::from(a != b),
                "&&" => u64::from(a != 0 && b != 0),
                "||" => u64::from(a != 0 || b != 0),
                "?:" => {
                    if a != 0 {
                        b
                    } else {
                        data[ins.args[2]]
                    }
                }
                "+" => a.wrapping_add(b),
                "-" if ins.args.len() == 1 => a.wrapping_neg(),
                "-" => a.wrapping_sub(b),
                "*" => a.wrapping_mul(b),
                "/" => a.checked_div(b)?,
                "%" => a.checked_rem(b)?,
                "<<" => {
                    if b >= 64 {
                        0
                    } else {
                        a << b
                    }
                }
                ">>" | ">>>" => {
                    if b >= 64 {
                        0
                    } else {
                        a >> b
                    }
                }
                "min" => a.min(b),
                "max" => a.max(b),
                "sat" => a.min(mask(w)),
                ">" => u64::from(a > b),
                "<" => u64::from(a < b),
                ">=" => u64::from(a >= b),
                "<=" => u64::from(a <= b),
                _ => return None,
            };
            data.push(v & mask(w));
        }
        data.last().copied()
    }
    pub fn emit(&self, inputs: &[&[u8]], scratch: &mut Vec<u64>, dst: &mut Vec<u8>) -> Result<()> {
        if inputs.len() != self.inputs.len() {
            return Err("表达式输入列数不符".into());
        }
        if self.small {
            if let Some(v) = self.simple(inputs, scratch) {
                pack_u64(v, stride(self.width()), dst);
                return Ok(());
            }
        }
        let mut words = Vec::with_capacity(self.steps.len());
        for (i, ins) in self.steps.iter().enumerate() {
            let width = ins.width;
            let value = match ins.op.as_str() {
                "const" => ins.literal.clone(),
                "pin" => {
                    let raw = inputs[self.links[i]];
                    if raw.is_empty() {
                        "x".repeat(width as usize)
                    } else if raw.len() != stride(width) {
                        return Err("信号编码不完整".into());
                    } else {
                        unpack(raw, width)
                    }
                }
                _ => calculate(ins, &self.steps[..i], &words)
                    .unwrap_or_else(|| "x".repeat(width as usize)),
            };
            if value.len() != width as usize {
                return Err("表达式结果位宽不一致".into());
            }
            words.push(value);
        }
        encode(dst, words.last().unwrap().as_bytes(), self.width())
    }
    pub fn evaluate(&self, inputs: &[&[u8]]) -> Result<Word> {
        let mut out = Word::default();
        self.emit(inputs, &mut vec![], &mut out.0)?;
        Ok(out)
    }
}
