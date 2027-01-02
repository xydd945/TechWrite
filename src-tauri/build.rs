fn main() {
    // No driver from a developer's PATH, Downloads or build cache ever
    // enters a distributable. A licensed builder has to supply the OEM file.
    println!("cargo:rustc-check-cfg=cfg(dw_npcap_oem)");
    println!("cargo:rerun-if-env-changed=DIGWRITER_NPCAP_OEM_INSTALLER");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        if let Some(src) =
            std::env::var_os("DIGWRITER_NPCAP_OEM_INSTALLER").filter(|v| !v.is_empty())
        {
            embed_oem(std::path::Path::new(&src));
        }
    }
    tauri_build::build()
}

fn embed_oem(src: &std::path::Path) {
    use std::{env, fs, path::PathBuf, process::Command};
    let meta = fs::symlink_metadata(src).expect("Read the licensed Npcap OEM installer");
    assert!(
        src.is_absolute() && meta.is_file() && (65536..=64 * 1024 * 1024).contains(&meta.len()),
        "Expected an absolute path to the licensed Npcap OEM installer"
    );
    println!("cargo:rerun-if-changed={}", src.display());
    let dest = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("npcap-oem.exe");
    fs::copy(src, &dest).expect("Stage the Npcap OEM installer");
    let powershell = PathBuf::from(env::var_os("SystemRoot").expect("Windows OEM build host"))
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    // Read only public metadata. No installer is executed at build time.
    let status=Command::new(powershell).args(["-NoProfile","-NonInteractive","-Command",r#"
        $ErrorActionPreference='Stop'
        $s=Get-AuthenticodeSignature -LiteralPath $env:DW_STAGED_NPCAP
        $info=(Get-Item -LiteralPath $env:DW_STAGED_NPCAP).VersionInfo
        if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(^|, )O=Nmap Software LLC(,|$)') {exit 1}
        $description=$info.ProductName+' '+$info.FileDescription+' '+$info.OriginalFilename
        if ($description -notmatch 'Npcap' -or $description -notmatch 'OEM') {exit 2}
    "#]).env("DW_STAGED_NPCAP",&dest).status().expect("Check the Npcap OEM signature");
    assert!(status.success(),"A valid Nmap Software LLC signed OEM installer is required. Standard installers must not be bundled.");
    println!("cargo:rustc-cfg=dw_npcap_oem");
}
