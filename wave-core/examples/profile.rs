//! Release microbenchmark. Always uses generated, known local inputs.
use dw_wave::{CacheMode, Fetch, Policy, ReadKind, RequestId, SignalId, Stage, Trace, TraceSource};
use serde_json::json;
use std::path::PathBuf;
use std::sync::{atomic::AtomicBool, Arc};
use std::time::Instant;
fn main() -> Result<(), String> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../.tmp-workbench")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let key = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "history".to_owned());
    if !matches!(key.as_str(), "history" | "medium" | "board1g" | "board10g") {
        return Err("Unknown fixture".into());
    }
    let mode = std::env::args()
        .nth(2)
        .unwrap_or_else(|| "memory".to_owned());
    let path = root.join(format!("wave-fixtures-v1/{key}.vcd"));
    let policy = Policy {
        mode: if mode == "disk" {
            CacheMode::Disk
        } else {
            CacheMode::Memory
        },
        directory: root
            .join(if std::env::args().any(|a| a == "--wide") {
                "lab-dw-index-preview"
            } else {
                "lab-dw-index"
            })
            .join(&key),
        ..Default::default()
    };
    let cancel = Arc::new(AtomicBool::new(false));
    let now = Instant::now();
    let elapsed = || now.elapsed().as_secs_f64() * 1000.;
    let trace = Trace::open(&path, policy, cancel)?;
    let header = elapsed();
    let fast = !std::env::args().any(|a| a == "--raw-view");
    trace.use_overview(fast);
    let ids = || (0..80).map(SignalId).collect::<Vec<_>>();
    let mut initial = 0.;
    let mut sample_bytes = 0;
    trace.scan(|state| {
        if matches!(state.stage, Stage::Ready | Stage::Complete) && initial == 0. {
            let limit = state.last.parse::<u64>().unwrap().min(250);
            let mut get = Fetch::exact(ids(), 0, limit);
            get.mode = ReadKind::View;
            get.pixels = 1200;
            get.request = RequestId(1);
            let batch = trace.query(&get).unwrap();
            sample_bytes = batch.encode(0).0.len();
            get.mode = ReadKind::Value;
            get.from.0 = limit;
            assert!(trace.query(&get).unwrap().signals[0].value(0).is_some());
            initial = elapsed();
        }
    })?;
    let complete = elapsed();
    let progress = trace.progress();
    let end = progress.last.parse::<u64>().unwrap();
    let mut queries = vec![];
    let mut wire = 0;
    for i in 0..96 {
        let a = (i * 9973) % (end - 4096);
        let mut q = Fetch::exact(ids(), a, a + 4096);
        q.mode = ReadKind::View;
        q.pixels = 1280;
        q.request = RequestId(i as u32 + 2);
        let start = Instant::now();
        let batch = trace.query(&q)?;
        let buffer = batch.encode(0);
        queries.push(start.elapsed().as_secs_f64() * 1e3);
        wire += buffer.0.len();
    }
    let mut overview = Vec::new();
    if std::env::args().any(|a| a == "--wide") {
        for i in 0..3 {
            let mut q = Fetch::exact(ids(), 0, end);
            q.mode = ReadKind::View;
            q.pixels = 1280;
            q.request = RequestId(101 + i);
            let start = Instant::now();
            let batch = trace.query(&q)?;
            let visible: usize = batch.signals.iter().map(|s| s.at.len()).sum();
            let total: u64 = batch.signals.iter().map(|s| s.total).sum();
            let buffer = batch.encode(0);
            overview.push(
                json!({"ms":start.elapsed().as_secs_f64()*1e3, "points":visible,
                "total":total,"bytes":buffer.0.len(),"crc":crc32fast::hash(&buffer.0)}),
            );
        }
    }
    println!(
        "{}",
        json!({"scenario":key,"mode":mode,"headerMs":header,"first80AndValueMs":initial,"indexMs":complete,
        "firstBytes":sample_bytes,"queriesMs":queries,"wireBytes":wire,"fast":fast,"overview":overview,"stats":trace.progress()})
    );
    Ok(())
}
