//! Deterministic kernel-only measurements. No trace I/O or IPC.
use dw_wave::spectrum::{Engine, Settings};
use rustfft::num_complex::Complex64;
use serde_json::json;
use std::f64::consts::TAU;
use std::time::Instant;
fn main() {
    let engine = Engine::default();
    let mut rows = vec![];
    for n in [4096, 262144, 1048576] {
        let at = Instant::now();
        let input = (0..n)
            .map(|i| {
                Complex64::new(
                    6144. + (16384. * (TAU * 127. * i as f64 / n as f64).sin()).round(),
                    0.,
                )
            })
            .collect::<Vec<_>>();
        let source = at.elapsed().as_micros();
        for k in 0..2 {
            let data = input.clone();
            let at = Instant::now();
            let s = engine
                .transform(
                    data,
                    false,
                    &Settings {
                        rate: 1e6,
                        ..Default::default()
                    },
                    256 << 20,
                    &|| false,
                )
                .unwrap();
            let total = at.elapsed().as_micros();
            assert_eq!(s.info.peak, Some(127));
            assert!((s.bins[127] - 16384.).abs() < 0.1);
            assert_eq!(s.info.cached, k == 1);
            rows.push(json!({"samples":n,"sourceUs":source,"totalUs":total,"amplitude":s.bins[127],"peak":127,
          "cached":s.info.cached,"planUs":s.info.plan_us,"windowUs":s.info.window_us,"fftUs":s.info.fft_us,"metricsUs":s.info.metrics_us}));
        }
    }
    println!("{}", json!(rows));
}
