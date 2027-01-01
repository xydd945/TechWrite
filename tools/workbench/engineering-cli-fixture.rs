//! Offline argv contract test. Build only below the private test directory.
//! No network, no credentials, no writes or other subprocesses.
fn main() {
    let args=std::env::args().skip(1).collect::<Vec<_>>();
    let arg=args.iter().map(String::as_str).collect::<Vec<_>>();
    match arg.as_slice(){
        ["status","--output-format","json"]=>println!("{}",r#"{"message":"integration-fixture","mode":"read-only"}"#),
        ["agent","list","--json"]=>println!("{}",r#"{"result":{"agents":[{"name":"integration-fixture","id":"sample"}]}}"#),
        ["update",path] if std::path::Path::new(path).is_dir()=>println!("integration-fixture"),
        ["inspect-devicetree",path,"--json"] if path.ends_with("test.dtb")=>println!("{}",r#"{"evidence_id":"integration-fixture","operation":"inspect_devicetree","normalized_result":{}}"#),
        _=>std::process::exit(1)
    }
}
