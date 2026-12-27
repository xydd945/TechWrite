use std::{env, fs, path::PathBuf};
use tauri_winres::{VersionInfo, WindowsResource};

fn main() {
    for file in [
        "../DigWriter.iss",
        "../../icons/icon.ico",
        "../../../ui/assets/digwriter.svg",
        "index.html",
        "wizard.css",
        "wizard.js",
        "app.manifest",
        "build.rs",
    ] {
        println!("cargo:rerun-if-changed={file}");
    }
    let script = fs::read_to_string("../DigWriter.iss").unwrap();
    let define = |name: &str| {
        script
            .lines()
            .find_map(|s| s.strip_prefix(&format!("#define {name} ")))
            .unwrap()
            .trim_matches('"')
    };
    let version = define("MyAppVersion");
    println!("cargo:rustc-env=APP_VERSION={version}");
    println!("cargo:rustc-env=APP_ID={}", define("MyAppId"));
    let numeric = version
        .split('.')
        .fold(0u64, |n, p| (n << 16) + p.parse::<u16>().unwrap() as u64)
        << 16;
    let mut res = WindowsResource::new();
    res.set_manifest_file("app.manifest");
    res.set("ProductName", "DigWriter")
        .set("FileDescription", "DigWriter 安装程序")
        .set("CompanyName", define("MyAppPublisher"))
        .set("FileVersion", version)
        .set("ProductVersion", version)
        .set_version_info(VersionInfo::FILEVERSION, numeric)
        .set_version_info(VersionInfo::PRODUCTVERSION, numeric)
        .set_icon("../../icons/icon.ico");
    // The native wizard and the standalone preview use the exact same DOM.
    let html = include_str!("index.html")
        .replace(
            "<link rel=\"stylesheet\" href=\"wizard.css\">",
            &format!("<style>{}</style>", include_str!("wizard.css")),
        )
        .replace(
            "<script src=\"wizard.js\"></script>",
            &format!("<script>{}</script>", include_str!("wizard.js")),
        )
        .replace(
            "<img src=\"../../../ui/assets/digwriter.svg\" alt=\"\" width=\"35\" height=\"35\">",
            include_str!("../../../ui/assets/digwriter.svg"),
        )
        .replace(
            "data-version=\"dev\"",
            &format!("data-version=\"{version}\""),
        );
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("wizard.html"),
        &html,
    )
    .unwrap();

    println!("cargo:rustc-check-cfg=cfg(digwriter_smoke)");
    println!("cargo:rerun-if-env-changed=DIGWRITER_ENGINE");
    if let Some(engine) = env::var_os("DIGWRITER_ENGINE") {
        let engine = PathBuf::from(engine);
        let identity = if engine.file_name().is_some_and(|n| n == "engine-smoke.exe") {
            println!("cargo:rustc-cfg=digwriter_smoke");
            "DigWriter.CardSmoke"
        } else {
            "DigWriter.CardSetup"
        };
        res.set("InternalName", identity);
        assert!(engine.is_file());
        println!("cargo:rerun-if-changed={}", engine.display());
        let path = engine.to_str().unwrap().replace('\\', "/");
        res.append_rc_content(&format!("101 RCDATA \"{path}\""));
        fs::write(engine.with_file_name("preview.html"), html).unwrap();
    } else {
        res.set("InternalName", "DigWriter.CardPreview");
        res.set("FileDescription", "DigWriter 安装预览");
    }
    res.compile().unwrap();
}
