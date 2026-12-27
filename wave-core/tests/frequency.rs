use dw_wave::{
    spectrum::{Channel, Encoding, Engine, Settings, Window},
    Policy, Sampling, SignalId, Tick, Trace, TraceSource, Word, CANCELLED,
};
use rustfft::num_complex::Complex64 as C;
use std::{
    f64::consts::TAU,
    path::PathBuf,
    sync::{atomic::AtomicBool, Arc},
};
const LIMIT: usize = 64 << 20;
fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-7, "{a} vs {b}");
}
#[test]
fn tone_gain_harmonics_noise_and_reuse() {
    let engine = Engine::default();
    let n = 16384;
    let samples: Vec<_> = (0..n)
        .map(|i| {
            let phi = TAU * i as f64 / n as f64;
            C::new(
                3.0 + 2. * (phi * 101.).sin()
                    + 0.02 * (phi * 202.).sin()
                    + 0.002 * (phi * 785.).cos(),
                0.,
            )
        })
        .collect();
    for (i, window) in [
        Window::Rect,
        Window::Hann,
        Window::Hamming,
        Window::Blackman,
        Window::BlackmanHarris,
        Window::FlatTop,
    ]
    .into_iter()
    .enumerate()
    {
        let x = engine
            .transform(
                samples.clone(),
                false,
                &Settings {
                    rate: 1e6,
                    window,
                    ..Default::default()
                },
                LIMIT,
                &|| false,
            )
            .unwrap();
        let m = &x.info.metrics;
        assert_eq!(x.info.cached, i != 0);
        close(x.bins[101], 2.);
        close(x.bins[202], 0.02);
        close(x.info.mean[0], 3.);
        assert_eq!(x.info.peak, Some(101));
        assert_eq!(m.spur, Some(202));
        close(x.frequency(101), 101. * 1e6 / n as f64);
        assert!(m.harmonic_bins.contains(&(2, 202)));
        close(m.sfdr.unwrap(), 40.);
        close(m.thd.unwrap(), -40.);
        close(m.snr.unwrap(), 60.);
        let sinad = 10. * (1f64 / 0.000101).log10();
        close(m.sinad.unwrap(), sinad);
        close(m.enob.unwrap(), (sinad - 1.76) / 6.02);
        let slim = x.plot(0, x.bins.len(), 64).unwrap();
        assert!(slim.len() <= 256);
        assert!(slim.iter().any(|(k, _)| *k == 101));
    }
    engine.clear();
}
#[test]
fn signed_complex_axis_negative_bin_odd_and_even() {
    let engine = Engine::default();
    for n in [127usize, 128, 4096] {
        for tone in [-21, 21] {
            let items = (0..n)
                .map(|i| C::from_polar(4., TAU * i as f64 * tone as f64 / n as f64))
                .collect();
            let x = engine
                .transform(
                    items,
                    true,
                    &Settings {
                        length: n,
                        rate: n as f64,
                        window: Window::Rect,
                        ..Default::default()
                    },
                    LIMIT,
                    &|| false,
                )
                .unwrap();
            let peak = x.info.peak.unwrap();
            close(x.frequency(peak), tone as f64);
            close(x.bins[peak], 4.);
            assert_eq!(x.bins.len(), n);
        }
    }
}
#[test]
fn normalized_dc_nyquist_slicing_and_input_diagnostics() {
    let engine = Engine::default();
    let input: Vec<_> = (0..32)
        .map(|i| C::new(if i % 2 == 0 { 6. } else { 2. }, 0.))
        .collect();
    let settings = Settings {
        window: Window::Rect,
        remove_dc: false,
        ..Default::default()
    };
    let x = engine
        .transform(input.clone(), false, &settings, LIMIT, &|| false)
        .unwrap();
    close(x.bins[0], 4.);
    close(x.bins[16], 2.);
    assert!(engine
        .transform(input.clone(), false, &settings, 300, &|| false)
        .is_err());
    assert!(engine
        .transform(
            input.clone(),
            false,
            &Settings {
                length: 8,
                ..Default::default()
            },
            LIMIT,
            &|| false
        )
        .is_err());
    assert_eq!(
        engine
            .transform(input, false, &settings, LIMIT, &|| true)
            .err()
            .as_deref(),
        Some(CANCELLED)
    );
    let dc = engine
        .transform(
            vec![C::new(42., 0.); 33],
            false,
            &Settings::default(),
            LIMIT,
            &|| false,
        )
        .unwrap();
    assert!(dc.info.peak.is_none());
    let q = Channel {
        id: SignalId(0),
        width: 8,
        lsb: 4,
        fraction: 3,
        encoding: Encoding::Signed,
    };
    close(
        q.number(&Word::parse(b"1111100000000001", 16).unwrap().0)
            .unwrap(),
        -16.,
    );
    assert!(q
        .number(&Word::parse(b"0000xxx000000000", 16).unwrap().0)
        .is_err());
    for x in [1.25f32, -13., -0.25] {
        let f = Channel {
            width: 32,
            lsb: 0,
            fraction: 0,
            encoding: Encoding::Float,
            ..q.clone()
        };
        close(
            f.number(
                &Word::parse(format!("{:b}", x.to_bits()).as_bytes(), 32)
                    .unwrap()
                    .0,
            )
            .unwrap(),
            x as f64,
        );
    }
}
#[test]
fn sample_rate_is_not_recovered_from_valid_spacing() {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../docs/example/Protocols/capture.fst");
    let trace = Trace::open(&path, Policy::default(), Arc::new(AtomicBool::new(false))).unwrap();
    trace.scan(|_| {}).unwrap();
    let lookup = |key: &str| {
        trace
            .catalog()
            .signals
            .iter()
            .find(|s| s.name == format!("tb_capture.u_tlp.{key}"))
            .unwrap()
            .id
    };
    let engine = Engine::default();
    let gate = Sampling {
        clock: Some(lookup("clk")),
        tests: vec![(lookup("valid"), true), (lookup("ready"), true)],
        ..Default::default()
    };
    let settings = Settings {
        rate: 125e6,
        window: Window::Hann,
        ..Default::default()
    };
    let x = engine
        .from_trace(
            &trace,
            Tick(0),
            Tick(405),
            &gate,
            &[Channel {
                id: lookup("data"),
                width: 8,
                lsb: 0,
                encoding: Encoding::Unsigned,
                fraction: 0,
            }],
            &settings,
            LIMIT,
            &|| false,
            |_| {},
        )
        .unwrap();
    let reference = engine
        .transform(
            0x40000001_1234560F_40000008_DEADBEEFu128
                .to_be_bytes()
                .into_iter()
                .map(|b| C::new(b as f64, 0.))
                .collect(),
            false,
            &settings,
            LIMIT,
            &|| false,
        )
        .unwrap();
    assert_eq!(x.bins, reference.bins);
    assert_eq!(x.info.count, 16);
    close(x.info.step, 125e6 / 16.);
}
