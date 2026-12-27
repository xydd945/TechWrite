//! Real one-sided and complex baseband FFTs on uniformly spaced samples.
//! Input rate belongs to the ADC stream. A ready/valid stall does not
//! change the spacing between two samples of that stream.
use crate::{Result, Sampling, SignalId, Tick, Trace, TraceSource, CANCELLED};
pub use rustfft::num_complex::Complex64;
use rustfft::{Fft, FftPlanner};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::f64::consts::TAU;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Window {
    Rect,
    #[default]
    Hann,
    Hamming,
    Blackman,
    BlackmanHarris,
    FlatTop,
}
impl Window {
    fn radius(self) -> usize {
        match self {
            Self::Rect => 0,
            Self::Hann | Self::Hamming => 1,
            Self::Blackman => 2,
            Self::BlackmanHarris => 3,
            Self::FlatTop => 4,
        }
    }
    pub fn weight(self, i: usize, len: usize) -> f64 {
        let phi = TAU * (i as f64) / (len as f64);
        match self {
            Self::Rect => 1.,
            Self::Hann => 0.5 - 0.5 * phi.cos(),
            Self::Hamming => 0.54 - 0.46 * phi.cos(),
            Self::Blackman => 0.42 - 0.5 * phi.cos() + 0.08 * (2. * phi).cos(),
            Self::BlackmanHarris => {
                0.35875 - 0.48829 * phi.cos() + 0.14128 * (2. * phi).cos()
                    - 0.01168 * (3. * phi).cos()
            }
            Self::FlatTop => {
                0.21557895 - 0.41663158 * phi.cos() + 0.277263158 * (2. * phi).cos()
                    - 0.083578947 * (3. * phi).cos()
                    + 0.006947368 * (4. * phi).cos()
            }
        }
    }
}
#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Encoding {
    #[default]
    Unsigned,
    Signed,
    Float,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: SignalId,
    #[serde(default)]
    pub lsb: u32,
    pub width: u32,
    #[serde(default)]
    pub encoding: Encoding,
    #[serde(default)]
    pub fraction: u32,
}
impl Channel {
    pub fn validate(&self, trace: &Trace) -> Result<()> {
        let input = trace.catalog().get(self.id)?;
        if self.width == 0
            || self
                .lsb
                .checked_add(self.width)
                .is_none_or(|n| n > input.bits)
            || self.fraction > self.width
        {
            return Err("频谱位段或小数位超出信号范围".into());
        }
        if self.encoding == Encoding::Float
            && (!matches!(self.width, 32 | 64) || self.fraction != 0)
        {
            return Err("IEEE 浮点需要 32 或 64 位，不再指定定点小数位".into());
        }
        Ok(())
    }
    /// Read a little-endian slice number from a big-endian 2-bit word.
    /// X and Z cause a diagnostic at that timestamp, never implicit zero.
    pub fn number(&self, word: &[u8]) -> Result<f64> {
        if self.width == 0 || u64::from(self.lsb) + u64::from(self.width) > word.len() as u64 * 4 {
            return Err("位段越界".into());
        }
        let bit = |i: u32| (word[word.len() - 1 - (i as usize) / 4] >> ((i % 4) * 2)) & 3;
        let bad = || "采样中存在 X 或 Z".to_owned();
        let hi = self.lsb + self.width - 1;
        let v = if self.encoding == Encoding::Float {
            if !matches!(self.width, 32 | 64) {
                return Err("浮点输入需要 32 或 64 位".to_owned());
            }
            let mut x = 0u64;
            for i in (self.lsb..=hi).rev() {
                let b = bit(i);
                if b >= 2 {
                    return Err(bad());
                }
                x = (x << 1) + b as u64;
            }
            if self.width == 32 {
                f32::from_bits(x as u32) as f64
            } else {
                f64::from_bits(x)
            }
        } else {
            let mut x = if self.encoding == Encoding::Signed && bit(hi) == 1 {
                -1.
            } else {
                0.
            };
            for i in (self.lsb..=hi).rev() {
                let b = bit(i);
                if b >= 2 {
                    return Err(bad());
                }
                x = x * 2. + b as f64;
            }
            x * 2f64.powi(-(self.fraction as i32))
        };
        if !v.is_finite() {
            return Err("采样中含无穷、NaN 或数值超出范围".into());
        }
        Ok(v)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub rate: f64,
    pub window: Window,
    pub remove_dc: bool,
    /// Zero means round up to the next power of two.
    pub length: usize,
    /// Highest retained harmonic including the fundamental.
    pub harmonics: usize,
    pub guard: Option<usize>,
    pub tone: Option<f64>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            rate: 1.,
            window: Window::Hann,
            remove_dc: true,
            length: 0,
            harmonics: 5,
            guard: None,
            tone: None,
        }
    }
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub snr: Option<f64>,
    pub sfdr: Option<f64>,
    pub thd: Option<f64>,
    pub sinad: Option<f64>,
    pub enob: Option<f64>,
    pub spur: Option<usize>,
    pub harmonic_bins: Vec<(usize, usize)>,
    pub guard: usize,
    pub crowded: bool,
}
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpectrumInfo {
    pub count: usize,
    pub points: usize,
    pub complex: bool,
    pub rate: f64,
    pub first: f64,
    pub step: f64,
    pub peak: Option<usize>,
    pub peaks: Vec<usize>,
    pub metrics: Metrics,
    pub gain: f64,
    pub enbw: f64,
    pub mean: [f64; 2],
    pub precision: bool,
    pub cached: bool,
    pub samples_us: u64,
    pub window_us: u64,
    pub plan_us: u64,
    pub fft_us: u64,
    pub metrics_us: u64,
}
pub struct Spectrum {
    pub info: SpectrumInfo,
    pub bins: Vec<f64>,
}
impl Spectrum {
    pub fn power(&self, i: usize) -> f64 {
        let amp = self.bins[i];
        if self.info.complex || i == 0 || 2 * i == self.info.points {
            amp * amp
        } else {
            amp * amp * 0.5
        }
    }
    pub fn frequency(&self, i: usize) -> f64 {
        self.info.first + self.info.step * i as f64
    }
}
fn ratio(a: f64, b: f64) -> Option<f64> {
    let value = 10. * (a / b).log10();
    (a > 0. && b > 0. && value.is_finite()).then_some(value)
}
fn characterize(s: &mut Spectrum, settings: &Settings) {
    let n = s.info.points;
    let center = if s.info.complex { n / 2 } else { 0 };
    let guard = settings
        .guard
        .unwrap_or_else(|| ((settings.window.radius() + 1) * n).div_ceil(s.info.count) - 1)
        .min(n / 2);
    let mut result = Metrics {
        guard,
        ..Default::default()
    };
    let size = s.bins.len();
    let distance = |a: usize, b: usize| {
        let delta = a.abs_diff(b);
        if s.info.complex {
            delta.min(n - delta)
        } else {
            delta
        }
    };
    let mut peaks = Vec::with_capacity(16);
    let mut best = None;
    for (k, &amp) in s.bins.iter().enumerate() {
        if k == center || amp <= 0. {
            continue;
        }
        if best.is_none_or(|i: usize| amp > s.bins[i]) {
            best = Some(k);
        }
        if k > 0 && s.bins[k - 1] > amp || k + 1 < size && s.bins[k + 1] >= amp {
            continue;
        }
        let index = peaks.partition_point(|&i| s.bins[i] >= amp);
        if index < 16 {
            peaks.insert(index, k);
            peaks.truncate(16);
        }
    }
    s.info.peaks = peaks;
    if let Some(tone) = settings.tone {
        best = Some(
            ((tone - s.info.first) / s.info.step)
                .round()
                .clamp(0., (size - 1) as f64) as usize,
        );
    }
    s.info.peak = best;
    let Some(k) = best else {
        s.info.metrics = result;
        return;
    };
    if distance(k, center) <= guard * 2 || s.bins[k] == 0. {
        result.crowded = true;
        s.info.metrics = result;
        return;
    }
    let harmonic_index = |h: usize| {
        let index = ((k + n - center) % n * h) % n;
        if s.info.complex {
            (index + center) % n
        } else {
            index.min(n - index)
        }
    };
    let mut seen = vec![0u8; size];
    let mut mark = |index: usize, kind: u8| {
        let mut overlap = false;
        for j in 0..2 * guard + 1 {
            let pos = if s.info.complex {
                (index + n - guard + j) % n
            } else if index + j >= guard && index + j - guard < size {
                index + j - guard
            } else {
                continue;
            };
            if seen[pos] == 0 {
                seen[pos] = kind;
            } else if seen[pos] != kind {
                overlap = true;
            }
        }
        overlap
    };
    mark(center, 1);
    mark(k, 2);
    for h in 2..=settings.harmonics {
        let b = harmonic_index(h);
        if distance(b, k) <= 2 * guard || distance(b, center) <= 2 * guard {
            result.crowded = true;
            continue;
        }
        if result
            .harmonic_bins
            .iter()
            .any(|&(_, other)| distance(b, other) <= 2 * guard)
        {
            result.crowded = true;
        }
        mark(b, 3);
        result.harmonic_bins.push((h, b));
    }
    let (mut signal, mut noise, mut harmonics) = (0., 0., 0.);
    for (i, class) in seen.into_iter().enumerate() {
        match class {
            1 => continue,
            2 => {
                signal += s.power(i);
                continue;
            }
            3 => harmonics += s.power(i),
            _ => noise += s.power(i),
        }
        if result.spur.is_none_or(|best| s.bins[best] < s.bins[i]) {
            result.spur = Some(i);
        }
    }
    result.snr = ratio(signal, noise);
    result.thd = ratio(harmonics, signal);
    result.sfdr = result
        .spur
        .and_then(|i| ratio(s.bins[k].powi(2), s.bins[i].powi(2)));
    result.sinad = ratio(signal, noise + harmonics);
    result.enob = result.sinad.map(|v| (v - 1.76) / 6.02);
    s.info.metrics = result;
}

/// Reuse plans by size. Planning never holds the directory lock. Plan
/// scratch and acquired samples remain private to each running analysis.
#[derive(Default)]
pub struct Engine {
    plans: Mutex<VecDeque<Arc<dyn Fft<f64>>>>,
}
impl Engine {
    fn plan(&self, n: usize) -> (Arc<dyn Fft<f64>>, bool) {
        {
            let mut plans = self.plans.lock().unwrap();
            if let Some(i) = plans.iter().position(|p| p.len() == n) {
                let item = plans.remove(i).unwrap();
                plans.push_front(item.clone());
                return (item, true);
            }
        }
        let plan = FftPlanner::new().plan_fft_forward(n);
        if n <= 2 * 1024 * 1024 {
            let mut plans = self.plans.lock().unwrap();
            plans.retain(|p| p.len() != n);
            while plans.len() >= 4
                || n + plans.iter().map(|p| p.len()).sum::<usize>() > 2 * 1024 * 1024
            {
                plans.pop_back();
            }
            plans.push_front(plan.clone());
        }
        (plan, false)
    }
    pub fn clear(&self) {
        self.plans.lock().unwrap().clear();
    }
    pub fn transform(
        &self,
        mut input: Vec<Complex64>,
        complex: bool,
        settings: &Settings,
        limit_bytes: usize,
        stop: &dyn Fn() -> bool,
    ) -> Result<Spectrum> {
        let count = input.len();
        if count < 4 || !settings.rate.is_finite() || settings.rate <= 0. {
            return Err("请提供至少 4 个连续样本和正采样率".into());
        }
        if !(1..=64).contains(&settings.harmonics) {
            return Err("最高谐波阶数须在 1 至 64 之间".into());
        }
        if settings.tone.is_some_and(|t| {
            !t.is_finite() || t == 0. || (!complex && t < 0.) || t.abs() > settings.rate / 2.
        }) {
            return Err("基波超出频率范围".into());
        }
        let n = if settings.length == 0 {
            count.checked_next_power_of_two().ok_or("FFT 长度溢出")?
        } else {
            settings.length
        };
        if n < count {
            return Err("FFT 点数小于实际样本数，请增大点数或缩短分析区间".into());
        }
        if n > limit_bytes / 64 {
            return Err(format!(
                "本次 {n} 点 FFT 超出分析内存预算，请调整缓存或分析区间"
            ));
        }
        if stop() {
            return Err(CANCELLED.into());
        }
        let mut info = SpectrumInfo {
            count,
            points: n,
            complex,
            rate: settings.rate,
            step: settings.rate / n as f64,
            ..Default::default()
        };
        if complex {
            info.first = -((n / 2) as f64) * info.step;
        }
        let at = Instant::now();
        let mut mean = Complex64::default();
        // Avoid a DC-removed constant being reported as a noise-floor peak.
        for (i, &z) in input.iter().enumerate() {
            if !z.re.is_finite() || !z.im.is_finite() || (!complex && z.im != 0.) {
                return Err(format!("第 {} 个样本不是有效输入", i + 1));
            }
            mean += (z - mean) / ((i + 1) as f64);
        }
        info.mean = [mean.re, mean.im];
        let mut gain = 0.;
        let mut power = 0.;
        for (i, z) in input.iter_mut().enumerate() {
            if i % 16384 == 0 && stop() {
                return Err(CANCELLED.into());
            }
            let w = settings.window.weight(i, count);
            gain += w;
            power += w * w;
            if settings.remove_dc {
                *z -= mean;
            }
            *z *= w;
        }
        info.enbw = power * (count as f64) / (gain * gain);
        info.gain = gain / count as f64;
        input.resize(n, Complex64::default());
        info.window_us = at.elapsed().as_micros() as u64;
        if stop() {
            return Err(CANCELLED.into());
        }
        let at = Instant::now();
        let (plan, hit) = self.plan(n);
        let scratch_len = plan.get_inplace_scratch_len();
        if scratch_len > (limit_bytes - n * 32) / 16 {
            return Err("FFT 工作区超过内存预算".into());
        }
        let mut scratch = vec![Complex64::default(); scratch_len];
        info.plan_us = at.elapsed().as_micros() as u64;
        info.cached = hit;
        if stop() {
            return Err(CANCELLED.into());
        }
        let at = Instant::now();
        plan.process_with_scratch(&mut input, &mut scratch);
        info.fft_us = at.elapsed().as_micros() as u64;
        drop(scratch);
        if stop() {
            return Err(CANCELLED.into());
        }
        let at = Instant::now();
        if complex {
            input.rotate_left(n.div_ceil(2));
        } else {
            input.truncate(n / 2 + 1);
        }
        let mut bins = Vec::with_capacity(input.len());
        for (i, z) in input.into_iter().enumerate() {
            let amp = z.norm() / gain;
            if !amp.is_finite() {
                return Err("FFT 溢出，请先调整输入比例".into());
            }
            bins.push(if complex || i == 0 || 2 * i == n {
                amp
            } else {
                2. * amp
            });
        }
        let mut result = Spectrum { info, bins };
        characterize(&mut result, settings);
        result.info.metrics_us = at.elapsed().as_micros() as u64;
        if stop() {
            return Err(CANCELLED.into());
        }
        Ok(result)
    }
    pub fn from_trace(
        &self,
        trace: &Trace,
        from: Tick,
        to: Tick,
        source: &Sampling,
        channels: &[Channel],
        settings: &Settings,
        limit_bytes: usize,
        stop: &dyn Fn() -> bool,
        progress: impl FnMut(Tick),
    ) -> Result<Spectrum> {
        let start = Instant::now();
        if !(1..=2).contains(&channels.len()) {
            return Err("请选择实数或一对 I/Q 通道".into());
        }
        for channel in channels {
            channel.validate(trace)?;
        }
        let mut data = Vec::new();
        let ids = channels.iter().map(|c| c.id).collect::<Vec<_>>();
        source.visit(trace, from, to, &ids, stop, progress, |s| {
            if data.len() >= limit_bytes / 64 {
                return Err("采样超出本次分析内存预算，请缩短时间范围或调整内存预算".into());
            }
            if settings.length > 0 && data.len() == settings.length {
                return Err("FFT 点数不足以容纳本次采样，请增大点数或缩小范围".into());
            }
            let value = |ch| -> Result<f64> {
                let Some(word) = s.word(ch) else {
                    return Err(format!("第 {} 刻度未记录初始值", s.time));
                };
                channels[ch]
                    .number(word)
                    .map_err(|e| format!("第 {} 刻度 · {e}", s.time))
            };
            data.push(Complex64::new(
                value(0)?,
                if ids.len() == 2 { value(1)? } else { 0. },
            ));
            Ok(true)
        })?;
        let us = start.elapsed().as_micros() as u64;
        let mut out = self.transform(data, ids.len() == 2, settings, limit_bytes, stop)?;
        out.info.samples_us = us;
        out.info.precision = channels
            .iter()
            .any(|ch| ch.width > 53 && ch.encoding != Encoding::Float);
        Ok(out)
    }
}
impl Spectrum {
    /// Preserve extrema at their actual bin. The exact underlying array
    /// remains available for export, cursor readings and zoom.
    pub fn plot(&self, lo: usize, hi: usize, pixels: usize) -> Result<Vec<(usize, f64)>> {
        if lo >= hi || hi > self.bins.len() || pixels == 0 {
            return Err("频谱窗口无效".into());
        }
        let mut out = Vec::new();
        for i in 0..pixels.min(hi - lo) {
            let start = lo + i * (hi - lo) / pixels.min(hi - lo);
            let end = lo + (i + 1) * (hi - lo) / pixels.min(hi - lo);
            let mut min = start;
            let mut max = start;
            for j in start + 1..end {
                if self.bins[j] < self.bins[min] {
                    min = j;
                }
                if self.bins[j] > self.bins[max] {
                    max = j;
                }
            }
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
