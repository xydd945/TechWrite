use std::{env, fs, path::PathBuf};
use tauri_winres::{VersionInfo, WindowsResource};

fn main() {
    for file in [
        "../DigWriter.iss",
        "../WavePreview.iss",
        "../EngineeringPreview.iss",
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
    let engineering = cfg!(feature = "engineering-preview");
    let wave = cfg!(feature = "wave-preview") && !engineering;
    let mut script = fs::read_to_string("../DigWriter.iss").unwrap();
    if wave {
        script.insert_str(0, &fs::read_to_string("../WavePreview.iss").unwrap());
    } else if engineering {
        script.insert_str(0, &fs::read_to_string("../EngineeringPreview.iss").unwrap());
    }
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
    println!("cargo:rustc-env=APP_FOLDER={}", define("MyAppName"));
    let numeric = version
        .split('.')
        .fold(0u64, |n, p| (n << 16) + p.parse::<u16>().unwrap() as u64)
        << 16;
    let mut res = WindowsResource::new();
    res.set_manifest_file("app.manifest");
    res.set("ProductName", define("MyAppName"))
        .set(
            "FileDescription",
            if wave {
                "DigWriter 波形试用版安装程序"
            } else if engineering {
                "DigWriter 工程预览版安装程序"
            } else {
                "DigWriter 安装程序"
            },
        )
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
    let html = if wave {
        html.replace(
            "<strong>DigWriter</strong>",
            "<strong>DigWriter · 波形试用</strong>",
        )
        .replace(
            "DigWriter 已准备就绪",
            "已内置 5 个 Live2D 角色和 Lumi，可离线使用",
        )
        .replace("选择安装位置</h1>", "选择试用版安装位置</h1>")
    } else if engineering {
        html.replace("<strong>DigWriter</strong>", "<strong>DigWriter · 工程预览</strong>")
            .replace("选择安装位置</h1>", "选择预览版安装位置</h1>")
    } else {
        html
    };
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
        } else if wave {
            "DigWriter.WaveCardSetup"
        } else if engineering {
            "DigWriter.EngineeringCardSetup"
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
