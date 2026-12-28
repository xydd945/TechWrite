# WebView2 frame isolation

Based on wry 0.57.3 from crates.io. The SHA-256 of the original crate is
`ceb43f824178e8110e3181bfd478359c43b041452a9560d321bd8d121e468f86`.
Keep the upstream license files. This is the existing Wry dependency of Tauri.

The local Windows backend installs the IPC helper only in the top-level
document and respects `for_main_frame_only` when registering initialization
scripts. WebView2 also runs document creation scripts in subframes. HTML
reports and nested interactive frames must not receive desktop APIs.
The crate manifest omits the unbundled examples. Other backends are unchanged.

Before removing this patch or updating Wry, run the native HTML report
tests as well as the extension, diagram and terminal regression suites.
