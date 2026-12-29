//! cargo run --release --locked --manifest-path wave-core/Cargo.toml --example plot_bench
//! Isolates the viewport query, not FFT time, IPC, or the WebView compositor.
use dw_wave::spectrum::{Complex64, Engine, Settings};
use std::{hint::black_box, time::Instant};

fn main() {
    let engine = Engine::default();
    for n in [1usize << 20, 1 << 22] {
        let mut state = 9u32;
        let values = (0..n)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                Complex64::new(state as f64 / u32::MAX as f64, 0.0)
            })
            .collect();
        let result = engine
            .transform(values, true, &Settings::default(), 512 << 20, &|| false)
            .unwrap();
        let build = Instant::now();
        let result = result.indexed();
        println!(
            "index_bytes={} build_us={}",
            result.index_bytes(),
            build.elapsed().as_micros()
        );
        for pixels in [960, 2160] {
            let mut measurements = Vec::new();
            let mut fingerprint = 0u64;
            for i in 0..46 {
                let lo = (i * 13_011) % (n / 4);
                let hi = lo + 3 * n / 4 - i;
                let start = Instant::now();
                let points = result.plot(black_box(lo), black_box(hi), pixels).unwrap();
                let us = start.elapsed().as_micros();
                if i >= 5 {
                    measurements.push(us);
                }
                for (k, y) in points {
                    fingerprint = fingerprint.rotate_left(7) ^ y.to_bits() ^ k as u64;
                }
            }
            measurements.sort_unstable();
            println!("bins={n} pixels={pixels} p50_us={} p95_us={} max_us={} fingerprint={fingerprint:x}",
                measurements[20], measurements[38], measurements[40]);
        }
    }
}
