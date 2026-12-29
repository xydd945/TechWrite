//! Compiled only in tests with the independent, unregistered Inno fixture.
//! The script verifies the embedded resource, hashes and profile ownership.
use crate::engine;
use std::{
    cell::Cell,
    env,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

fn profile() -> PathBuf {
    let base = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .unwrap();
    let dir = Path::new(env!("DIGWRITER_ENGINE")).parent().unwrap();
    assert_eq!(dir.parent().unwrap(), base.join(".tmp-workbench/profiles"));
    let name = dir.file_name().unwrap().to_str().unwrap();
    assert!(name.starts_with("wiz-"));
    assert_eq!(
        fs::read_to_string(dir.join(".bench-owner")).unwrap(),
        format!("DigWriter WebView2 fixture v1 {name}")
    );
    assert_eq!(env::temp_dir(), dir.join("temp"));
    assert!(engine::installed().is_none());
    dir.to_owned()
}

#[test]
#[ignore = "run via tools/workbench/installer-smoke.ps1"]
fn setup_and_reinstall() {
    let root = profile();
    let dest = root.join("测试 installation");
    assert!(!dest.join(engine::APP).exists());
    let mut opts = engine::Options::default();
    opts.extra.push("/SUPPRESSMSGBOXES".into());
    opts.extra
        .push(format!("/LOG={}", root.join("setup.log").display()).into());
    let started = Cell::new(false);
    let sample = Cell::new(0);
    engine::install(
        &dest,
        false,
        &opts,
        0,
        || started.set(true),
        |n| {
            assert!(started.get() && n > sample.get() && n < 1000);
            sample.set(n);
        },
    )
    .unwrap();
    assert!(started.get() && sample.get() > 0);
    let pack = "DigWriter-Avatars.dwpack";
    let built_in = dest.join("resources").join("avatars").join(pack);
    assert_eq!(
        fs::read(&built_in).unwrap(),
        fs::read(root.join(pack)).unwrap()
    );
    assert_eq!(fs::read(dest.join(pack)).unwrap(), b"user sidecar fixture");
    let file = dest.join("unins000.exe");
    let record = dest.join("unins000.dat");
    let initial = fs::read(&file).unwrap();
    let len = record.metadata().unwrap().len();
    let original = file.metadata().unwrap().permissions();
    let mut readonly = original.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&file, readonly).unwrap();
    let log = root.join("reinstall.log");
    let args: Vec<OsString> = vec![
        "/VERYSILENT".into(),
        "/SUPPRESSMSGBOXES".into(),
        "/SP-".into(),
        "/NORESTART".into(),
        format!("/DIR={}", dest.display()).into(),
        format!("/LOG={}", log.display()).into(),
    ];
    let opts = engine::options(args.iter().cloned());
    assert!(opts.direct);
    let result = engine::command_line(&opts, args.clone());
    fs::set_permissions(&file, original).unwrap();
    assert_eq!(result.unwrap(), 5);
    assert!(!log.exists());
    assert!(fs::read(&file).unwrap() == initial);
    fs::write(dest.join("digwriter-3.ico"), b"outdated icon").unwrap();
    fs::write(&built_in, b"outdated offline bundle").unwrap();
    assert_eq!(engine::command_line(&opts, args).unwrap(), 0);
    assert!(log.is_file());
    assert_eq!(
        fs::read(&built_in).unwrap(),
        fs::read(root.join(pack)).unwrap()
    );
    assert_eq!(fs::read(dest.join(pack)).unwrap(), b"user sidecar fixture");
    assert!(record.metadata().unwrap().len() > len);
    println!("Verified card host progress, access denial before engine launch and in-place silent reinstall");
}

#[test]
#[ignore = "run after checking installed files in the private profile"]
fn uninstall() {
    let root = profile();
    let file = root.join("测试 installation").join("unins000.exe");
    assert!(root.join("reinstall.log").is_file());
    let exit = Command::new(file)
        .current_dir(&root)
        .args(["/VERYSILENT", "/NORESTART", "/SUPPRESSMSGBOXES"])
        .arg(format!("/LOG={}", root.join("uninstall.log").display()))
        .status()
        .unwrap();
    assert!(exit.success());
}
