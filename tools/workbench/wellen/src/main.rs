//! Test-only comparison of Wellen's viewer API. Never linked into the desktop.
use serde_json::json;
use std::time::Instant;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let file = std::env::args_os()
        .nth(1)
        .ok_or("Expected a test fixture")?;
    let parallel = std::env::args().nth(2).as_deref() != Some("serial");
    let start = Instant::now();
    let options = wellen::LoadOptions {
        multi_thread: parallel,
        ..Default::default()
    };
    let headers = wellen::viewers::read_header_from_file(&file, &options)?;
    let parsed = start.elapsed().as_secs_f64() * 1000.;
    let ids: Vec<_> = headers
        .hierarchy
        .all_vars()
        .take(80)
        .map(|r| headers.hierarchy[r].signal_ref())
        .collect();
    let mut body = wellen::viewers::read_body(headers.body, &headers.hierarchy, None)?;
    let indexed = start.elapsed().as_secs_f64() * 1000.;
    let signals = body.source.load_signals(&ids, &headers.hierarchy, parallel);
    let loaded = start.elapsed().as_secs_f64() * 1000.;
    let changes: usize = signals.iter().map(|s| s.time_indices().len()).sum();
    let resident: usize = signals.iter().map(|s| s.size_in_memory()).sum();
    let mut probe = Vec::new();
    if body.time_table.len() <= 500 {
        for r in headers.hierarchy.all_vars() {
            let var = &headers.hierarchy[r];
            if let Some(s) = signals.iter().find(|s| s.signal_ref() == var.signal_ref()) {
                let seq: Vec<_> = s
                    .iter_changes()
                    .take(12)
                    .map(|(i, v)| (body.time_table[i as usize].to_string(), v.to_string()))
                    .collect();
                probe.push(json!({"name":var.full_name(&headers.hierarchy),"values":seq}));
            }
        }
    }
    println!(
        "{}",
        json!({"reader":"wellen","version":wellen::VERSION,"parallel":parallel,
      "headerMs":parsed,"indexMs":indexed,"first80Ms":loaded,"variables":headers.hierarchy.all_vars().count(),
      "timestamps":body.time_table.len(),"lastTick":body.time_table.last().map(u64::to_string),
      "loadedSignals":signals.len(),"loadedChanges":changes,"signalBytes":resident,"probe":probe})
    );
    Ok(())
}
