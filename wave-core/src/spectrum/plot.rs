//! Immutable view of an FFT with an optional, disposable extrema index.
//! Exact bins remain the source for measurement, export and partial blocks.
use super::{Arc, Result, Spectrum};

const BLOCK: usize = 32;
const GROUP: usize = BLOCK * 8;
const MIN_BINS: usize = 1 << 15;

#[derive(Clone, Copy)]
struct Extrema {
    min: u32,
    max: u32,
}

impl Extrema {
    fn new(i: usize) -> Self {
        Self {
            min: i as u32,
            max: i as u32,
        }
    }
    #[inline]
    fn add(&mut self, bins: &[f64], other: Self) {
        if bins[other.min as usize] < bins[self.min as usize] {
            self.min = other.min;
        }
        if bins[other.max as usize] > bins[self.max as usize] {
            self.max = other.max;
        }
    }
    #[inline]
    fn scan(&mut self, bins: &[f64], from: usize, to: usize) {
        for i in from..to {
            self.add(bins, Self::new(i));
        }
    }
}

struct Index {
    blocks: Vec<Extrema>,
    groups: Vec<Extrema>,
}
impl Index {
    fn build(bins: &[f64]) -> Option<Self> {
        if bins.len() < MIN_BINS || bins.len() > u32::MAX as usize {
            return None;
        }
        let mut blocks = Vec::new();
        let mut groups = Vec::new();
        blocks.try_reserve_exact(bins.len() / BLOCK).ok()?;
        groups.try_reserve_exact(bins.len() / GROUP).ok()?;
        let mut group = Extrema::new(0);
        for i in 0..bins.len() / BLOCK {
            let start = i * BLOCK;
            let mut pair = Extrema::new(start);
            pair.scan(bins, start + 1, start + BLOCK);
            blocks.push(pair);
            if start % GROUP == 0 {
                group = pair;
            } else {
                group.add(bins, pair);
            }
            if (start + BLOCK) % GROUP == 0 {
                groups.push(group);
            }
        }
        Some(Self { blocks, groups })
    }

    /// Walk left-to-right so equal extrema keep the first occurrence.
    #[inline]
    fn range(&self, bins: &[f64], start: usize, end: usize) -> (usize, usize) {
        let mut pair = Extrema::new(start);
        let mut i = start.next_multiple_of(BLOCK).min(end);
        pair.scan(bins, start + 1, i);
        while i + BLOCK <= end {
            if i % GROUP == 0 && i + GROUP <= end {
                pair.add(bins, self.groups[i / GROUP]);
                i += GROUP;
            } else {
                pair.add(bins, self.blocks[i / BLOCK]);
                i += BLOCK;
            }
        }
        pair.scan(bins, i, end);
        (pair.min as usize, pair.max as usize)
    }
}

/// A query only clones two Arcs. Dropping a cache never invalidates an
/// in-flight reader or an exact raw bin, even with overlapping FFT traces.
#[derive(Clone)]
pub struct IndexedSpectrum {
    data: Arc<Spectrum>,
    index: Option<Arc<Index>>,
}
impl IndexedSpectrum {
    pub fn data(&self) -> &Spectrum {
        &self.data
    }
    pub fn discard_index(&mut self) {
        self.index = None;
    }
    pub fn index_bytes(&self) -> usize {
        self.index.as_ref().map_or(0, |index| {
            (index.blocks.capacity() + index.groups.capacity()) * size_of::<Extrema>()
        })
    }
    pub fn bytes(&self) -> usize {
        self.data.bins.capacity() * size_of::<f64>() + self.index_bytes()
    }
    pub fn plot(&self, lo: usize, hi: usize, pixels: usize) -> Result<Vec<(usize, f64)>> {
        self.data.plot_with(lo, hi, pixels, self.index.as_deref())
    }
}

impl Spectrum {
    pub fn indexed(self) -> IndexedSpectrum {
        let index = Index::build(&self.bins).map(Arc::new);
        IndexedSpectrum {
            data: Arc::new(self),
            index,
        }
    }

    /// Preserve extrema at their actual bin. The exact underlying array
    /// remains available for export, cursor readings and zoom.
    pub fn plot(&self, lo: usize, hi: usize, pixels: usize) -> Result<Vec<(usize, f64)>> {
        self.plot_with(lo, hi, pixels, None)
    }
    fn plot_with(
        &self,
        lo: usize,
        hi: usize,
        pixels: usize,
        index: Option<&Index>,
    ) -> Result<Vec<(usize, f64)>> {
        if lo >= hi || hi > self.bins.len() || pixels == 0 {
            return Err("频谱窗口无效".into());
        }
        let count = pixels.min(hi - lo);
        let mut out = Vec::with_capacity(count.saturating_mul(4).min(hi - lo));
        if count == hi - lo {
            out.extend((lo..hi).map(|j| (j, self.bins[j])));
            return Ok(out);
        }
        let index = index.filter(|_| (hi - lo) / count >= BLOCK * 2);
        for i in 0..count {
            let start = lo + i * (hi - lo) / count;
            let end = lo + (i + 1) * (hi - lo) / count;
            let (min, max) = if let Some(index) = index {
                index.range(&self.bins, start, end)
            } else {
                let (mut min, mut max) = (start, start);
                for j in start + 1..end {
                    if self.bins[j] < self.bins[min] {
                        min = j;
                    }
                    if self.bins[j] > self.bins[max] {
                        max = j;
                    }
                }
                (min, max)
            };
            let mut points = [start, min, max, end - 1];
            points.sort_unstable();
            for x in points {
                if out.last().is_none_or(|&(j, _)| x != j) {
                    out.push((x, self.bins[x]));
                }
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_scan_including_equal_extrema_incomplete_tiles_and_eviction() {
        let mut seed = 3527u32;
        let n = 131_073;
        let mut bins: Vec<_> = (0..n)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                ((seed >> 21) % 23) as f64
            })
            .collect();
        bins[..2049].fill(7.);
        bins[n - 1] = 333.;
        let mut indexed = Spectrum {
            bins,
            info: Default::default(),
        }
        .indexed();
        assert!(indexed.index_bytes() > 0 && indexed.index_bytes() < n * 8 / 25);
        for width in [1, 4, 64, 127, 512, 960, 1400, 2048, 8192] {
            for start in [0, 1, 31, 32, 33, 1023, 1024, 1025, 36_849, n - 72] {
                let end = if start < 32 || start > n - 1024 {
                    n
                } else {
                    n - start / 2
                };
                assert_eq!(
                    indexed.plot(start, end, width),
                    indexed.data().plot(start, end, width)
                );
            }
        }
        assert!(indexed.plot(42, 42, 2).is_err());
        assert!(indexed.plot(0, n + 1, 1).is_err());
        assert!(indexed.plot(0, n, 0).is_err());
        let reader = indexed.clone();
        indexed.discard_index();
        assert_eq!(indexed.index_bytes(), 0);
        assert_eq!(indexed.plot(25, n, 200), reader.plot(25, n, 200));
    }
}
