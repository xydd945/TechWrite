//! QA-only timing fixture. It never reads vendor data or accepts real
//! designs. Emit a tiny digital trace only for our own test marker.
use std::{env, fs, io::Write, path::Path, thread::sleep, time::Duration};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let input = Path::new(&args[0]);
    assert_eq!(input.file_name().unwrap(), "digwriter-fixture.fsdb");
    assert_eq!(fs::read(input).unwrap(), b"DigWriter extraction test v1");
    assert!(env::current_dir()
        .unwrap()
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("fsdb-"));
    assert!(args.ends_with(&["-o".into(), "window.vcd".into()]));
    let mut out = fs::File::create_new("window.vcd").unwrap();
    let scope = args
        .windows(2)
        .find(|a| a[0] == "-s")
        .map(|a| a[1].as_str());
    match scope {
        Some("/slow") => {
            out.set_len(4 * 1024 * 1024).unwrap();
            sleep(Duration::from_secs(30));
            std::process::exit(2);
        }
        Some("/failed") => std::process::exit(3),
        Some("/ok") => sleep(Duration::from_millis(1800)),
        Some("/immediate") => (),
        _ => std::process::exit(4),
    }
    out.write_all(b"$timescale 1 ns $end\n$scope module fixture $end\n$var wire 1 ! clk $end\n$var wire 8 \" data $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\nb00000000 \"\n#10\n1!\nb00000101 \"\n#20\n0!\nb00000011 \"\n#30\n1!\n").unwrap();
}
