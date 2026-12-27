//! Reuse FST time blocks and handles. Aliases refer to the same column.
use crate::column::{Catalog, Page};
use crate::source::Input;
use crate::Result;
use fst_reader::{FstFilter, FstHierarchyEntry, FstReader, FstSignalValue};
use std::collections::{HashMap, HashSet};
use std::io::BufReader;
pub(crate) struct Fst {
    pub cat: Catalog,
    handles: HashMap<u32, u32>,
    pub start: u64,
    pub end: u64,
}
fn reader(stream: Input) -> Result<FstReader<BufReader<Input>>> {
    FstReader::open(BufReader::new(stream)).map_err(|e| format!("FST 读取失败 {e}"))
}
impl Fst {
    pub fn header(input: Input, cancel: &dyn Fn() -> bool) -> Result<Self> {
        let mut rdr = reader(input)?;
        let h = rdr.get_header();
        let exponent = h.timescale_exponent as i32;
        let factor = 10f64.powi(exponent);
        let (base, unit) = [
            (0, "s"),
            (-3, "ms"),
            (-6, "us"),
            (-9, "ns"),
            (-12, "ps"),
            (-15, "fs"),
        ]
        .into_iter()
        .find(|(n, _)| exponent >= *n)
        .unwrap_or((-15, "fs"));
        let mut cat = Catalog {
            unit: format!("{}{unit}", 10f64.powi(exponent - base)),
            seconds: factor,
            ..Default::default()
        };
        let mut handles = HashMap::new();
        let mut names = HashSet::new();
        let mut scopes = Vec::<String>::new();
        let mut error = None;
        rdr.read_hierarchy(|entry| {
            if error.is_some() {
                return;
            }
            if cancel() {
                error = Some(crate::CANCELLED.to_owned());
                return;
            }
            match entry {
                FstHierarchyEntry::Scope { name, .. } => scopes.push(name),
                FstHierarchyEntry::UpScope => {
                    scopes.pop();
                }
                FstHierarchyEntry::Var {
                    tpe,
                    length,
                    name,
                    handle,
                    ..
                } if length > 0 && !tpe.is_real() => {
                    let index = handles.len() as u32;
                    let net = *handles.entry(handle.get_index() as u32).or_insert(index);
                    let mut parts = name.split_whitespace();
                    let first = parts.next().unwrap_or_default();
                    let mut reference = first;
                    let mut dims = parts.collect::<String>();
                    if let Some(k) = first
                        .find('[')
                        .filter(|_| dims.is_empty() && first.contains(':'))
                    {
                        reference = &first[..k];
                        dims = first[k..].to_string();
                    }
                    let base = if scopes.is_empty() {
                        reference.to_owned()
                    } else {
                        format!("{}.{}", scopes.join("."), reference)
                    };
                    if let Err(err) = cat.add(&mut names, net, &base, length, &dims) {
                        error = Some(err);
                    }
                }
                _ => {}
            }
        })
        .map_err(|e| format!("FST 层级无效 {e}"))?;
        if let Some(error) = error {
            return Err(error);
        }
        if cat.signals.is_empty() {
            return Err("FST 中没有数字信号".into());
        }
        Ok(Self {
            cat,
            handles,
            start: h.start_time,
            end: h.end_time,
        })
    }
    pub fn visit(
        &self,
        input: Input,
        start: u64,
        end: u64,
        cancel: &dyn Fn() -> bool,
        mut submit: impl FnMut(Page) -> Result<()>,
    ) -> Result<()> {
        let mut rdr = reader(input)?;
        let mut page = Page::new(start);
        let mut issue = None;
        let result = rdr.read_signals(&FstFilter::filter_time(start, end), |t, k, val| {
            if t < start || t > end {
                return Ok(());
            }
            if cancel() {
                issue = Some(crate::CANCELLED.to_owned());
                return Err(());
            }
            let Some(&id) = self.handles.get(&(k.get_index() as u32)) else {
                return Ok(());
            };
            let FstSignalValue::String(v) = val else {
                return Ok(());
            };
            if t != *page.times.last().unwrap() {
                if page.bytes >= 2 * 1024 * 1024 {
                    if let Err(e) = submit(std::mem::replace(&mut page, Page::new(t))) {
                        issue = Some(e);
                        return Err(());
                    }
                } else {
                    page.times.push(t);
                }
            }
            if let Err(e) = page.push(id, self.cat.widths[id as usize], t, v) {
                issue = Some(e);
                return Err(());
            }
            Ok(())
        });
        if let Some(e) = issue {
            return Err(e);
        }
        result.map_err(|e| format!("FST 波形段损坏 {e:?}"))?;
        if page.times.last() != Some(&end) {
            page.times.push(end);
        }
        submit(page)
    }
}
