//! The parser commits at timestamp boundaries, never between simultaneous changes.
use crate::column::{Catalog, Page};
use crate::Result;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};

pub(crate) struct Vcd {
    pub cat: Catalog,
    ids: HashMap<Vec<u8>, u32>,
    short: [Option<u32>; 256],
    ignored: HashSet<Vec<u8>>,
    pub offset: u64,
}
pub(crate) struct Tokens<R> {
    source: R,
    buf: Vec<u8>,
    pos: usize,
    len: usize,
    base: u64,
}
impl<R: Read + Seek> Tokens<R> {
    pub fn new(mut source: R, at: u64) -> Result<Self> {
        source
            .seek(SeekFrom::Start(at))
            .map_err(|e| e.to_string())?;
        Ok(Self {
            source,
            buf: vec![0; 128 * 1024],
            pos: 0,
            len: 0,
            base: at,
        })
    }
}
impl<R: Read> Tokens<R> {
    pub fn offset(&self) -> u64 {
        self.base + self.pos as u64
    }
    fn more(&mut self, start: usize) -> Result<usize> {
        self.buf.copy_within(start..self.len, 0);
        self.base += start as u64;
        self.len -= start;
        self.pos -= start;
        if self.len == self.buf.len() {
            self.buf.try_reserve(self.len).map_err(|_| "VCD 标记过大")?;
            self.buf.resize(self.len * 2, 0);
        }
        let n = self
            .source
            .read(&mut self.buf[self.len..])
            .map_err(|e| e.to_string())?;
        self.len += n;
        Ok(n)
    }
    #[inline]
    fn next(&mut self) -> Result<Option<&[u8]>> {
        loop {
            while self.pos < self.len && self.buf[self.pos] <= b' ' {
                self.pos += 1;
            }
            if self.pos < self.len {
                break;
            }
            if self.more(self.pos)? == 0 {
                return Ok(None);
            }
        }
        let mut start = self.pos;
        loop {
            let tail = &self.buf[self.pos..self.len];
            let mut i = 0;
            while i < tail.len() && i < 16 && tail[i] > b' ' {
                i += 1;
            }
            if i == 16 {
                let rest = &tail[16..];
                if let Some(end) = memchr::memchr3(b' ', b'\n', b'\t', rest) {
                    i += end;
                    if tail[i - 1] == b'\r' {
                        i -= 1;
                    }
                } else {
                    i = tail.len();
                }
            }
            self.pos += i;
            if self.pos < self.len {
                return Ok(Some(&self.buf[start..self.pos]));
            }
            let n = self.more(start)?;
            start = 0;
            if n == 0 {
                return Ok(Some(&self.buf[..self.len]));
            }
        }
    }
    fn token(&mut self) -> Result<&[u8]> {
        self.next()?.ok_or_else(|| "VCD 意外结束".to_owned())
    }
    fn skip(&mut self) -> Result<()> {
        loop {
            if self.token()? == b"$end" {
                return Ok(());
            }
        }
    }
}
fn string(value: &[u8]) -> String {
    String::from_utf8_lossy(value).into_owned()
}
fn unsigned(s: &[u8]) -> Result<u64> {
    if s.is_empty() {
        return Err("缺少 VCD 时间或位宽".to_owned());
    }
    let mut v = 0u64;
    for &b in s {
        if !b.is_ascii_digit() {
            return Err("VCD 时间或位宽无效".to_owned());
        }
        v = v
            .checked_mul(10)
            .and_then(|v| v.checked_add((b - b'0') as u64))
            .ok_or("时间超出 u64 范围")?;
    }
    Ok(v)
}
impl Vcd {
    pub fn header<R: Read>(input: &mut Tokens<R>, cancel: &dyn Fn() -> bool) -> Result<Self> {
        let mut names = HashSet::new();
        let mut scope = Vec::<String>::new();
        let mut vcd = Self {
            cat: Catalog {
                unit: "tick".into(),
                ..Catalog::default()
            },
            ids: HashMap::new(),
            short: [None; 256],
            ignored: HashSet::new(),
            offset: 0,
        };
        loop {
            if cancel() {
                return Err(crate::CANCELLED.into());
            }
            let token = input.token()?;
            let label = token.strip_prefix(b"\xef\xbb\xbf").unwrap_or(token);
            match label {
                b"$timescale" => {
                    let mut s = String::new();
                    loop {
                        let word = input.token()?;
                        if word == b"$end" {
                            break;
                        }
                        s.push_str(&string(word));
                    }
                    vcd.cat.timescale(&s.to_ascii_lowercase())?;
                }
                b"$scope" => {
                    input.token()?;
                    scope.push(string(input.token()?));
                    input.skip()?;
                }
                b"$upscope" => {
                    scope.pop().ok_or("VCD 层级没有匹配的 scope")?;
                    input.skip()?;
                }
                b"$var" => {
                    let kind = input.token()?;
                    if matches!(
                        kind,
                        b"real" | b"realtime" | b"shortreal" | b"string" | b"event"
                    ) {
                        input.token()?;
                        vcd.ignored.insert(input.token()?.to_vec());
                        input.skip()?;
                        continue;
                    }
                    let width =
                        u32::try_from(unsigned(input.token()?)?).map_err(|_| "信号位宽无效")?;
                    let id = input.token()?.to_vec();
                    let name = string(input.token()?);
                    let mut dims = String::new();
                    loop {
                        let w = input.token()?;
                        if w == b"$end" {
                            break;
                        }
                        dims.push_str(&string(w));
                    }
                    let number = vcd.ids.len() as u32;
                    let single = if id.len() == 1 {
                        Some(id[0] as usize)
                    } else {
                        None
                    };
                    let net = *vcd.ids.entry(id).or_insert(number);
                    if let Some(i) = single {
                        vcd.short[i] = Some(net);
                    }
                    let base = if scope.is_empty() {
                        name
                    } else {
                        format!("{}.{}", scope.join("."), name)
                    };
                    vcd.cat.add(&mut names, net, &base, width, &dims)?;
                }
                b"$enddefinitions" => {
                    input.skip()?;
                    break;
                }
                _ if label.starts_with(b"$") => input.skip()?,
                _ => return Err("VCD 文件头无效".into()),
            }
        }
        if vcd.cat.signals.is_empty() {
            return Err("没有可读的数字信号".into());
        }
        vcd.offset = input.offset();
        Ok(vcd)
    }
    #[inline]
    fn id(&self, bytes: &[u8]) -> Option<u32> {
        if bytes.len() == 1 {
            self.short[bytes[0] as usize]
        } else {
            self.ids.get(bytes).copied()
        }
    }
    // The trailing timestamp belongs to the next page. Its value is
    // retained in the summary so any page can be reconstructed on its own.
    pub fn page<R: Read>(
        &self,
        input: &mut Tokens<R>,
        first: u64,
        threshold: u64,
        limit: u64,
        cancel: &dyn Fn() -> bool,
    ) -> Result<(Page, Option<u64>)> {
        let mut page = Page::new(first);
        let mut at = first;
        let mut vector = Vec::new();
        let mut count = 0u32;
        let mut next = None;
        while input.offset() < limit {
            if count & 1023 == 0 && cancel() {
                return Err(crate::CANCELLED.into());
            }
            count = count.wrapping_add(1);
            let Some(token) = input.next()? else {
                break;
            };
            match token[0] {
                b'#' => {
                    let t = unsigned(&token[1..])?;
                    if t < at {
                        return Err("VCD 时间戳倒退".into());
                    }
                    if t == at {
                        continue;
                    }
                    if input.offset() >= threshold || page.bytes >= 8 * 1024 * 1024 {
                        next = Some(t);
                        break;
                    }
                    at = t;
                    page.times.push(at);
                }
                b'0' | b'1' | b'x' | b'X' | b'z' | b'Z' => {
                    if let Some(k) = self.id(&token[1..]) {
                        page.push(k, self.cat.widths[k as usize], at, &token[..1])?;
                    } else if !self.ignored.contains(&token[1..]) {
                        return Err("未声明的标量标识".into());
                    }
                }
                b'b' | b'B' => {
                    vector.clear();
                    vector.extend_from_slice(&token[1..]);
                    let identifier = input.token()?;
                    if let Some(k) = self.id(identifier) {
                        page.push(k, self.cat.widths[k as usize], at, &vector)?;
                    } else if !self.ignored.contains(identifier) {
                        return Err("未声明的向量标识".into());
                    }
                }
                b'r' | b'R' | b's' | b'S' => {
                    input.token()?;
                }
                b'$' => match token {
                    b"$dumpvars" | b"$dumpall" | b"$dumpon" | b"$dumpoff" | b"$end" => {}
                    _ => input.skip()?,
                },
                _ => {
                    return Err(format!(
                        "VCD 数据段格式无效，位置约为 {} 字节",
                        input.offset()
                    ))
                }
            }
        }
        Ok((page, next))
    }
}
