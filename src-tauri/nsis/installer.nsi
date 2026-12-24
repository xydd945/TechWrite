Target x86-unicode
Unicode true
ManifestDPIAware true
; Add in `dpiAwareness` `PerMonitorV2` to manifest for Windows 10 1607+ (note this should not affect lower versions since they should be able to ignore this and pick up `dpiAware` `true` set by `ManifestDPIAware true`)
; Currently undocumented on NSIS's website but is in the Docs folder of source tree, see
; https://github.com/kichik/nsis/blob/5fc0b87b819a9eec006df4967d08e522ddd651c9/Docs/src/attributes.but#L286-L300
; https://github.com/tauri-apps/tauri/pull/10106
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  ; Set the compression algorithm. We default to LZMA.
  SetCompressor /SOLID "{{compression}}"
!endif

; Keep above !include to stay ahead of any plugin command
; see https://github.com/tauri-apps/tauri/pull/15422#discussion_r3289239624
{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{else}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}
{{/if}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include WordFunc.nsh
!include "FileAssociation.nsh"
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!include "Win\RestartManager.nsh"
!include "StrFunc.nsh"
!include nsDialogs.nsh
!include LogicLib.nsh
!include WinMessages.nsh
${StrCase}
${StrLoc}

; The tauri directory, i.e. the one holding `tauri.conf.json`. Defined here
; rather than with the other defines below because the installer hooks are
; included on the next line and a hook can only use what is already defined,
; and pointing at a file kept next to the config is what a hook needs it for:
;   !define MUI_UNICON "${TAURIDIR}\nsis\uninstall.ico"
{{#if tauri_dir}}
!define TAURIDIR "{{tauri_dir}}"
{{/if}}

{{#if installer_hooks}}
!include "{{installer_hooks}}"
{{/if}}

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define HOMEPAGE "{{homepage}}"
!define INSTALLMODE "{{install_mode}}"
!define LICENSE "{{license}}"
!define INSTALLERICON "{{installer_icon}}"
!define SIDEBARIMAGE "{{sidebar_image}}"
!define HEADERIMAGE "{{header_image}}"
!define UNINSTALLERICON "{{uninstaller_icon}}"
!define UNINSTALLERHEADERIMAGE "{{uninstaller_header_image}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define COPYRIGHT "{{copyright}}"
!define OUTFILE "{{out_file}}"
!define ARCH "{{arch}}"
!define ALLOWDOWNGRADES "{{allow_downgrades}}"
!define DISPLAYLANGUAGESELECTOR "{{display_language_selector}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define WINDOWSUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define UNINSTKEY "${WINDOWSUNINSTKEY}\${PRODUCTNAME}"
!define MANUKEY "Software\${MANUFACTURER}"
!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
!define UNINSTALLERSIGNCOMMAND "{{uninstaller_sign_cmd}}"
!define ESTIMATEDSIZE "{{estimated_size}}"
!define STARTMENUFOLDER "{{start_menu_folder}}"

; ---------- 新视觉系统配色·墨蓝与电光蓝（SetCtlColors 采用 0xRRGGBB）----------
!define TW_INK "0x0B1220"          ; 墨蓝品牌栏 / 正文墨色
!define TW_INK_LINE "0x1E2D45"     ; 品牌栏内分隔线
!define TW_WHITE "0xFFFFFF"
!define TW_MUTED "0x64748B"
!define TW_ON_INK_DIM "0x9FB0C9"
!define TW_ON_INK_FAINT "0x6F8099"
!define TW_ACCENT "0x2563EB"       ; 电光蓝主色
!define TW_ACCENT_HI "0x60A5FA"    ; 深色底上的亮蓝
!define TW_ACCENT_SOFT "0xEFF6FF"
!define TW_SOFT "0xF1F5F9"
!define TW_LINE "0xE2E8F0"
!define TW_SUCCESS "0x0E9F6E"

# additional plugins
;
; Keep above the includes below, they use plugin commands
!addplugindir "${ADDITIONALPLUGINSPATH}"

; Command line flags, set to 1 when the flag was passed to the installer
Var PassiveMode    ; /P
Var UpdateMode     ; /UPDATE
Var NoShortcutMode ; /NS

; Start menu folder picked in the start menu page,
; also used by the uninstaller to find the shortcut to delete
Var AppStartMenuFolder

; Uninstall registry key of a previous WiX installation,
; empty when we are not migrating away from WiX
Var WixUninstallKey

; Install directory of a previous installation, read from the registry
Var PreviousInstallDir

; Main binary name of a previous installation, read from the registry.
; We used to use the product name as main binary name,
; so this is not necessarily `${MAINBINARYNAME}.exe`
Var OldMainBinaryName

; Install directory passed with `/D=`, empty if there is none.
; Kept because `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
Var CmdLineInstallDir

; Version of a previous installation, empty if there is none
Var ExistingVersion

; How ${VERSION} compares to the version of a previous installation,
; 0 if equal, 1 if we are upgrading and -1 if we are downgrading
Var VersionCompareResult

; `删除应用数据` 复选框状态，供 Section Uninstall 与 /DELETEAPPDATA 共用
Var DeleteAppDataCheckboxState

; 现代轻量安装向导使用的状态
Var TwInstalled
Var TwInstalledIsWix
Var TwInstalledVersion
Var TwInstalledDir
Var TwChoice
Var TwAllowInstall
Var TwDeleteDataState
Var TwRadioInstall
Var TwRadioUninstall
Var TwDeleteDataBox
Var TwUnDeleteBox
Var TwRunBox
Var TwDesktopBox
Var TwRunState
Var TwDesktopState
Var TwUninstallExit
Var TwUninstallCmd
Var TwCard
Var TwPanel
Var TwTemp
Var TwHintInstall

; Macros and variables only, with no instructions and no dependency on installer
; state, so that they stay safe to include from anywhere in a template
!include "console.nsh"
!include "context.nsh"
!include "dpi.nsh"
!include "process.nsh"
!include "shell.nsh"

; Functions built on top of the macros above
!include "shortcuts.nsh"

Name "${PRODUCTNAME}"
BrandingText "DigWriter 安装程序"
ShowInstDetails nevershow
OutFile "${OUTFILE}"

; We don't actually use this value as default install path,
; it's just for nsis to append the product name folder in the directory selector
; https://nsis.sourceforge.io/Reference/InstallDir
!define PLACEHOLDER_INSTALL_DIR "placeholder\${PRODUCTNAME}"
InstallDir "${PLACEHOLDER_INSTALL_DIR}"

VIProductVersion "${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME}"
VIAddVersionKey "LegalCopyright" "${COPYRIGHT}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

; Uninstaller signing command
!if "${UNINSTALLERSIGNCOMMAND}" != ""
  !uninstfinalize '${UNINSTALLERSIGNCOMMAND}'
!endif

; Handle install mode, `perUser`, `perMachine` or `both`
!if "${INSTALLMODE}" == "perMachine"
  RequestExecutionLevel admin
!endif

!if "${INSTALLMODE}" == "currentUser"
  RequestExecutionLevel user
!endif

!if "${INSTALLMODE}" == "both"
  !define MULTIUSER_MUI
  !define MULTIUSER_INSTALLMODE_INSTDIR "${PRODUCTNAME}"
  !define MULTIUSER_INSTALLMODE_COMMANDLINE
  !if "${ARCH}" == "x64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !else if "${ARCH}" == "arm64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !endif
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_KEY "${UNINSTKEY}"
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_VALUENAME "CurrentUser"
  !define MULTIUSER_INSTALLMODEPAGE_SHOWUSERNAME
  !define MULTIUSER_INSTALLMODE_FUNCTION SetMultiUserInstallLocation
  !define MULTIUSER_EXECUTIONLEVEL Highest
  !include MultiUser.nsh
!endif

; Installer icon, unless an installer hook already defined one
!if "${INSTALLERICON}" != ""
  !ifndef MUI_ICON
    !define MUI_ICON "${INSTALLERICON}"
  !endif
!endif

; Installer sidebar image
!if "${SIDEBARIMAGE}" != ""
  !define MUI_WELCOMEFINISHPAGE_BITMAP "${SIDEBARIMAGE}"
!endif

; Enable header images for installer and uninstaller pages when either image is configured.
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!else if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!endif

; Installer header image
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_BITMAP "${HEADERIMAGE}"
!endif

; Uninstaller header image
!if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_UNBITMAP "${UNINSTALLERHEADERIMAGE}"
!endif

; Uninstaller icon, unless an installer hook already defined one
!if "${UNINSTALLERICON}" != ""
  !ifndef MUI_UNICON
    !define MUI_UNICON "${UNINSTALLERICON}"
  !endif
!endif

; Define registry key to store installer language
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "${MANUPRODUCTKEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"

; Installer pages, must be ordered as they appear
; 1. 现代轻量首页：未安装时介绍并直接安装；已安装时合并展示重装/升级/降级与卸载
Page custom DigWriterHomeShow DigWriterHomeLeave

; 2. License Page (if defined)
!if "${LICENSE}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MUI_PAGE_LICENSE "${LICENSE}"
!endif

; 3. Install mode (if it is set to `both`)
!if "${INSTALLMODE}" == "both"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MULTIUSER_PAGE_INSTALLMODE
!endif

; 4. 维护页检测与旧版 WiX 迁移函数（界面已并入上面的首页）
!include "pages\reinstall.nsh"

; 5. 安装路径页：现代轻量界面不询问路径（.onInit 已设置默认/历史路径）

; 6. 开始菜单页：不询问（页面直接跳过），文件夹在 Section Install 兜底
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipStartMenuPage
!insertmacro MUI_PAGE_STARTMENU Application $AppStartMenuFolder

; 7. 安装页：收起明细、彩色进度条，完成后自动进入自定义完成页
!define MUI_INSTFILESPAGE_PROGRESSBAR colored
!define MUI_PAGE_CUSTOMFUNCTION_SHOW OfficeInstallShow
!insertmacro MUI_PAGE_INSTFILES

; 8. 自定义现代完成页：运行程序 / 创建桌面快捷方式
Page custom DigWriterFinishShow DigWriterFinishLeave

Function RunMainBinary
  nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
FunctionEnd

; ---------- 全新视觉系统：标签 / 色块 / 整页外壳 ----------
; 创建静态文本并统一字体与配色
!macro TW_LABEL X Y W H TEXT SIZE WEIGHT COLOR BG OUT
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} "${TEXT}"
  Pop ${OUT}
  CreateFont $9 "Microsoft YaHei UI" ${SIZE} ${WEIGHT}
  SendMessage ${OUT} ${WM_SETFONT} $9 1
  SetCtlColors ${OUT} "${COLOR}" "${BG}"
!macroend

; 纯色色块（条形 / 卡片底 / 分隔线）
!macro TW_BLOCK X Y W H COLOR OUT
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} ""
  Pop ${OUT}
  SetCtlColors ${OUT} "${COLOR}" "${COLOR}"
!macroend

; 整页外壳：左侧深墨蓝品牌栏 + 右侧纯白内容区（所有页面共用）
!macro TW_SHELL
  ; 白色整页底 + 左侧墨蓝品牌栏
  ${NSD_CreateLabel} 0u 0u 300u 140u ""
  Pop $TwCard
  SetCtlColors $TwCard "${TW_INK}" "${TW_WHITE}"
  !insertmacro TW_BLOCK 0u 0u 88u 140u "${TW_INK}" $TwPanel

  ; 品牌：左侧亮蓝竖条 + 字标 + 副标
  !insertmacro TW_BLOCK 12u 14u 5u 16u "${TW_ACCENT}" $TwTemp
  !insertmacro TW_LABEL 21u 10u 64u 13u "DigWriter" 13 700 "${TW_WHITE}" "${TW_INK}" $TwTemp
  !insertmacro TW_LABEL 21u 23u 64u 8u "FPGA 文档工作台" 7 400 "${TW_ON_INK_DIM}" "${TW_INK}" $TwTemp

  ; 版本 / SETUP 徽标
  !insertmacro TW_BLOCK 12u 48u 64u 1u "${TW_INK_LINE}" $TwTemp
  !insertmacro TW_LABEL 12u 53u 64u 7u "SETUP  ·  安装向导" 6 700 "${TW_ACCENT_HI}" "${TW_INK}" $TwTemp
  !insertmacro TW_LABEL 12u 60u 64u 19u "v${VERSION}" 17 700 "${TW_WHITE}" "${TW_INK}" $TwTemp

  ; 特性清单
  !insertmacro TW_BLOCK 12u 88u 64u 1u "${TW_INK_LINE}" $TwTemp
  !insertmacro TW_BLOCK 12u 96u 3u 3u "${TW_ACCENT_HI}" $TwTemp
  !insertmacro TW_LABEL 18u 93u 62u 8u "本地写作 · 离线可用" 7 400 "${TW_ON_INK_DIM}" "${TW_INK}" $TwTemp
  !insertmacro TW_BLOCK 12u 105u 3u 3u "${TW_ACCENT_HI}" $TwTemp
  !insertmacro TW_LABEL 18u 102u 62u 8u "寄存器 · 时序 · PDF" 7 400 "${TW_ON_INK_DIM}" "${TW_INK}" $TwTemp
  !insertmacro TW_BLOCK 12u 114u 3u 3u "${TW_ACCENT_HI}" $TwTemp
  !insertmacro TW_LABEL 18u 111u 62u 8u "单文件 HTML 交付" 7 400 "${TW_ON_INK_DIM}" "${TW_INK}" $TwTemp

  !insertmacro TW_LABEL 10u 124u 74u 12u "github.com/xydd945/TechWrite" 5 400 "${TW_ON_INK_FAINT}" "${TW_INK}" $TwTemp
!macroend

; ---------- 首页 / 维护页 ----------
Function DigWriterHomeShow
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}

  ; 检测已有安装：优先识别旧版 WiX / MSI 安装，其次是本安装器写入的卸载登记
  StrCpy $TwInstalled 0
  StrCpy $TwInstalledIsWix 0
  StrCpy $TwInstalledVersion ""
  StrCpy $TwInstalledDir ""
  StrCpy $ExistingVersion ""
  StrCpy $VersionCompareResult 0
  StrCpy $TwDeleteDataState 0
  StrCpy $TwRadioInstall 0
  StrCpy $TwRadioUninstall 0
  StrCpy $TwDeleteDataBox 0
  StrCpy $TwHintInstall 0

  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $TwInstalled 1
    StrCpy $TwInstalledIsWix 1
    StrCpy $WixUninstallKey "$WixSearchResult"
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
    ReadRegStr $TwInstalledDir HKLM "$WixUninstallKey" "InstallLocation"
    ${If} $TwInstalledDir == ""
      StrCpy $TwInstalledDir "由系统安装程序管理"
    ${EndIf}
  ${Else}
    ReadRegStr $ExistingUninstallKeyValue SHCTX "${UNINSTKEY}" ""
    ReadRegStr $ExistingUninstallString SHCTX "${UNINSTKEY}" "UninstallString"
    ${If} "$ExistingUninstallKeyValue$ExistingUninstallString" != ""
      StrCpy $TwInstalled 1
      ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
      Call GetPreviousInstallLocation
      StrCpy $TwInstalledDir $PreviousInstallDir
    ${EndIf}
  ${EndIf}

  ${If} $TwInstalled = 1
    ${If} $ExistingVersion == ""
      StrCpy $TwInstalledVersion "未知版本"
    ${Else}
      StrCpy $TwInstalledVersion $ExistingVersion
      nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
      Pop $VersionCompareResult
    ${EndIf}
  ${EndIf}

  ; 是否允许直接覆盖安装（禁止降级时隐藏安装选项，只能先卸载）
  StrCpy $TwAllowInstall 1
  StrCpy $TwChoice 1
  !if "${ALLOWDOWNGRADES}" == "false"
    ${If} $TwInstalled = 1
    ${AndIf} $VersionCompareResult = -1
      StrCpy $TwAllowInstall 0
      StrCpy $TwChoice 2
    ${EndIf}
  !endif

  ${If} $TwInstalled = 1
    !insertmacro MUI_HEADER_TEXT "管理 DigWriter" "重新安装、升级或卸载"
  ${Else}
    !insertmacro MUI_HEADER_TEXT "安装 DigWriter" "轻巧 · 现代 · 本地优先的 FPGA 文档工作台"
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  !insertmacro TW_SHELL

  ${If} $TwInstalled = 0
    ; ===== 首次安装 =====
    !insertmacro TW_LABEL 102u 11u 184u 8u "GETTING STARTED  ·  首次安装" 7 700 "${TW_ACCENT}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 19u 184u 16u "安装 DigWriter" 16 700 "${TW_INK}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 36u 184u 8u "面向 FPGA / 数字电路工程师的本地 Markdown 工作台。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 44u 184u 8u "版本 ${VERSION}  ·  文档与索引只保存在这台电脑。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

    ; 三张特性卡片
    !insertmacro TW_BLOCK 102u 57u 58u 31u "${TW_SOFT}" $2
    !insertmacro TW_LABEL 108u 60u 46u 7u "01" 6 700 "${TW_ACCENT}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 108u 66u 46u 10u "本地写作" 9 700 "${TW_INK}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 108u 76u 48u 11u "离线 Markdown$\r$\n文档留在本机" 7 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp

    !insertmacro TW_BLOCK 164u 57u 58u 31u "${TW_SOFT}" $2
    !insertmacro TW_LABEL 170u 60u 46u 7u "02" 6 700 "${TW_ACCENT}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 170u 66u 46u 10u "工程全能" 9 700 "${TW_INK}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 170u 76u 48u 11u "寄存器 · 时序 · 仿真$\r$\nPDF 阅读与图谱" 7 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp

    !insertmacro TW_BLOCK 226u 57u 60u 31u "${TW_SOFT}" $2
    !insertmacro TW_LABEL 232u 60u 48u 7u "03" 6 700 "${TW_ACCENT}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 232u 66u 48u 10u "轻巧交付" 9 700 "${TW_INK}" "${TW_SOFT}" $TwTemp
    !insertmacro TW_LABEL 232u 76u 50u 11u "单文件 HTML 导出$\r$\nGit 友好 · 可扩展" 7 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp

    ; 安装位置信息条
    !insertmacro TW_BLOCK 102u 94u 184u 18u "${TW_ACCENT_SOFT}" $2
    !insertmacro TW_LABEL 108u 96u 172u 7u "安装位置" 6 400 "${TW_MUTED}" "${TW_ACCENT_SOFT}" $TwTemp
    !insertmacro TW_LABEL 108u 103u 172u 8u "$INSTDIR" 8 700 "${TW_INK}" "${TW_ACCENT_SOFT}" $TwTemp

    !insertmacro TW_LABEL 102u 117u 184u 8u "当前用户安装 · 无需管理员权限 · 不写入系统目录" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 127u 184u 8u "点击「立即安装」，几秒内完成。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

    GetDlgItem $1 $HWNDPARENT 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:立即安装"
    GetDlgItem $1 $HWNDPARENT 3
    ShowWindow $1 0
  ${Else}
    ; ===== 已安装：重装 / 升级 / 降级 或 卸载 =====
    !insertmacro TW_LABEL 102u 11u 184u 8u "DIGWRITER  ·  已安装 $TwInstalledVersion" 7 700 "${TW_ACCENT}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 19u 184u 16u "管理 DigWriter" 16 700 "${TW_INK}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 36u 184u 8u "安装包版本 ${VERSION}  ·  已安装 $TwInstalledVersion" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 44u 184u 8u "$TwInstalledDir" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

    ${If} $TwAllowInstall = 0
      !insertmacro TW_LABEL 102u 59u 184u 20u "已安装更高版本，当前设置不允许直接降级。$\r$\n请先选择下方「卸载」，再运行安装包安装 ${VERSION}。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
    ${Else}
      ${NSD_CreateRadioButton} 102u 58u 184u 10u ""
      Pop $TwRadioInstall
      SetCtlColors $TwRadioInstall "${TW_INK}" "${TW_WHITE}"
      CreateFont $9 "Microsoft YaHei UI" 10 700
      SendMessage $TwRadioInstall ${WM_SETFONT} $9 1
      ${If} $VersionCompareResult = 1
        ${NSD_SetText} $TwRadioInstall "升级到 DigWriter ${VERSION}"
      ${ElseIf} $VersionCompareResult = -1
        ${NSD_SetText} $TwRadioInstall "降级到 DigWriter ${VERSION}"
      ${Else}
        ${NSD_SetText} $TwRadioInstall "重新安装 DigWriter ${VERSION}"
      ${EndIf}
      ${NSD_OnClick} $TwRadioInstall TwSelectInstall
      !insertmacro TW_LABEL 110u 68u 176u 8u "保留文档、设置与工作区，仅覆盖程序文件。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwHintInstall
    ${EndIf}

    !insertmacro TW_BLOCK 102u 79u 184u 1u "${TW_LINE}" $2

    ${NSD_CreateRadioButton} 102u 83u 184u 10u ""
    Pop $TwRadioUninstall
    SetCtlColors $TwRadioUninstall "${TW_INK}" "${TW_WHITE}"
    CreateFont $9 "Microsoft YaHei UI" 10 700
    SendMessage $TwRadioUninstall ${WM_SETFONT} $9 1
    ${NSD_SetText} $TwRadioUninstall "卸载 DigWriter"
    ${NSD_OnClick} $TwRadioUninstall TwSelectUninstall
    !insertmacro TW_LABEL 110u 93u 176u 8u "移除程序文件与快捷方式；文档与设置默认保留。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

    ${NSD_CreateCheckbox} 110u 103u 176u 10u ""
    Pop $TwDeleteDataBox
    SetCtlColors $TwDeleteDataBox "${TW_INK}" "${TW_WHITE}"
    CreateFont $9 "Microsoft YaHei UI" 9 400
    SendMessage $TwDeleteDataBox ${WM_SETFONT} $9 1
    ${NSD_SetText} $TwDeleteDataBox "同时删除应用数据（设置、缓存与本地索引）"
    ${NSD_Uncheck} $TwDeleteDataBox

    ; 初始选中状态
    ${If} $TwAllowInstall = 1
      ${NSD_Check} $TwRadioInstall
      ${NSD_Uncheck} $TwRadioUninstall
    ${EndIf}
    ${If} $TwChoice = 2
      ${If} $TwAllowInstall = 1
        ${NSD_Uncheck} $TwRadioInstall
      ${EndIf}
      ${NSD_Check} $TwRadioUninstall
      ShowWindow $TwDeleteDataBox 1
    ${Else}
      ShowWindow $TwDeleteDataBox 0
    ${EndIf}
    !insertmacro TW_LABEL 102u 117u 184u 8u "卸载完成后向导会直接退出，不会重新安装。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
    !insertmacro TW_LABEL 102u 127u 184u 8u "升级、重装或降级不会触碰你的文档与设置。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

    Call TwUpdateNextButton
    GetDlgItem $1 $HWNDPARENT 3
    ShowWindow $1 0
  ${EndIf}

  ; 交互控件必须置于 z-order 顶部，否则会被整页白色底板遮挡
  System::Call 'user32::SetWindowPos(p $TwRadioInstall, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  System::Call 'user32::SetWindowPos(p $TwRadioUninstall, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  System::Call 'user32::SetWindowPos(p $TwDeleteDataBox, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  nsDialogs::Show
FunctionEnd

Function DigWriterHomeLeave
  ${If} $TwInstalled = 0
    Return
  ${EndIf}

  ${If} $TwChoice = 2
    ${NSD_GetState} $TwDeleteDataBox $TwDeleteDataState
  ${Else}
    StrCpy $TwDeleteDataState 0
  ${EndIf}

  ${If} $TwChoice = 2
    ; ===== 卸载分支：静默调用旧卸载器，成功后直接退出安装向导 =====
    ${If} $TwInstalledIsWix = 1
      ReadRegStr $TwUninstallCmd HKLM "$WixUninstallKey" "UninstallString"
    ${Else}
      Call GetPreviousInstallLocation
      ReadRegStr $TwUninstallCmd SHCTX "${UNINSTKEY}" "UninstallString"
    ${EndIf}
    ${If} $TwUninstallCmd == ""
      MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
      Abort
    ${EndIf}

    HideWindow
    ClearErrors
    ${If} $TwInstalledIsWix = 1
      ExecWait '$TwUninstallCmd' $TwUninstallExit
    ${Else}
      StrCpy $TwUninstallCmd "$TwUninstallCmd /S"
      ${If} $TwDeleteDataState = 1
        StrCpy $TwUninstallCmd "$TwUninstallCmd /DELETEAPPDATA"
      ${EndIf}
      StrCpy $TwUninstallCmd "$TwUninstallCmd _?=$PreviousInstallDir"
      ExecWait '$TwUninstallCmd' $TwUninstallExit
    ${EndIf}
    BringToFront
    ${If} ${Errors}
      StrCpy $TwUninstallExit 2
    ${EndIf}

    ${If} $TwInstalledIsWix = 1
      ${If} $TwUninstallExit = 1602
        Abort
      ${EndIf}
      ${If} $TwUninstallExit = 0
      ${OrIf} $TwUninstallExit = 3010
        Quit
      ${EndIf}
      MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
      Abort
    ${EndIf}

    ; NSIS 卸载器以 _?= 方式运行无法自删；确认主程序已移除后清理
    ${If} $TwUninstallExit <> 0
    ${OrIf} ${FileExists} "$PreviousInstallDir\${MAINBINARYNAME}.exe"
      MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
      Abort
    ${EndIf}
    Delete "$PreviousInstallDir\uninstall.exe"
    RMDir "$PreviousInstallDir"
    ; 关键：卸载完成后直接退出，不再落入安装流程
    Quit
  ${EndIf}

  ; ===== 重装 / 升级 / 降级：覆盖安装 =====
  ${If} $TwInstalledIsWix = 1
    ; 旧版 MSI 安装先卸载，再继续安装新版
    ReadRegStr $TwUninstallCmd HKLM "$WixUninstallKey" "UninstallString"
    HideWindow
    ClearErrors
    ExecWait '$TwUninstallCmd' $TwUninstallExit
    BringToFront
    ${If} ${Errors}
      StrCpy $TwUninstallExit 2
    ${EndIf}
    ${If} $TwUninstallExit = 1602
      Abort
    ${EndIf}
    ${If} $TwUninstallExit <> 0
    ${AndIf} $TwUninstallExit <> 3010
      MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Function TwSelectInstall
  Pop $0
  StrCpy $TwChoice 1
  ${If} $TwRadioInstall != 0
    ${NSD_Check} $TwRadioInstall
  ${EndIf}
  ${NSD_Uncheck} $TwRadioUninstall
  ${NSD_Uncheck} $TwDeleteDataBox
  StrCpy $TwDeleteDataState 0
  ShowWindow $TwDeleteDataBox 0
  Call TwUpdateNextButton
FunctionEnd

Function TwSelectUninstall
  Pop $0
  StrCpy $TwChoice 2
  ${If} $TwRadioInstall != 0
    ${NSD_Uncheck} $TwRadioInstall
  ${EndIf}
  ${NSD_Check} $TwRadioUninstall
  ShowWindow $TwDeleteDataBox 1
  Call TwUpdateNextButton
FunctionEnd

Function TwUpdateNextButton
  GetDlgItem $1 $HWNDPARENT 1
  ${If} $TwChoice = 2
    SendMessage $1 ${WM_SETTEXT} 0 "STR:卸载"
  ${ElseIf} $VersionCompareResult = 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:升级"
  ${ElseIf} $VersionCompareResult = -1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:降级"
  ${Else}
    SendMessage $1 ${WM_SETTEXT} 0 "STR:重新安装"
  ${EndIf}
FunctionEnd

; ---------- 安装页：自定义标题 + 完成后自动进入完成页 ----------
Function OfficeInstallShow
  !insertmacro MUI_HEADER_TEXT "正在安装 DigWriter" "正在部署程序文件与本地资源…"
  SetAutoClose true
FunctionEnd

; ---------- 完成页 ----------
Function DigWriterFinishShow
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "安装完成" "DigWriter 已准备就绪"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  !insertmacro TW_SHELL

  !insertmacro TW_LABEL 102u 11u 184u 8u "DIGWRITER  ·  安装完成" 7 700 "${TW_SUCCESS}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 19u 184u 16u "一切就绪，开始创作" 16 700 "${TW_INK}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 36u 184u 8u "DigWriter ${VERSION} 已安装到你的电脑。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 44u 184u 8u "文档与设置只保存在本机，点击「完成」即可开始。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 安装位置卡片
  !insertmacro TW_BLOCK 102u 57u 184u 18u "${TW_SOFT}" $2
  !insertmacro TW_LABEL 108u 59u 172u 7u "安装位置" 6 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp
  !insertmacro TW_LABEL 108u 66u 172u 8u "$INSTDIR" 8 700 "${TW_INK}" "${TW_SOFT}" $TwTemp

  ; 运行与快捷方式选项
  ${NSD_CreateCheckbox} 102u 82u 184u 10u ""
  Pop $TwRunBox
  SetCtlColors $TwRunBox "${TW_INK}" "${TW_WHITE}"
  CreateFont $9 "Microsoft YaHei UI" 10 700
  SendMessage $TwRunBox ${WM_SETFONT} $9 1
  ${NSD_SetText} $TwRunBox "立即运行 DigWriter"
  ${NSD_Check} $TwRunBox

  ${NSD_CreateCheckbox} 102u 95u 184u 10u ""
  Pop $TwDesktopBox
  SetCtlColors $TwDesktopBox "${TW_INK}" "${TW_WHITE}"
  CreateFont $9 "Microsoft YaHei UI" 9 400
  SendMessage $TwDesktopBox ${WM_SETFONT} $9 1
  ${NSD_SetText} $TwDesktopBox "创建桌面快捷方式"
  ${NSD_Uncheck} $TwDesktopBox

  !insertmacro TW_LABEL 102u 110u 184u 8u "之后可在「开始」菜单中随时启动 DigWriter。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 按钮：完成，隐藏上一步与取消
  GetDlgItem $1 $HWNDPARENT 1
  SendMessage $1 ${WM_SETTEXT} 0 "STR:完成"
  GetDlgItem $1 $HWNDPARENT 3
  ShowWindow $1 0
  GetDlgItem $1 $HWNDPARENT 2
  ShowWindow $1 0

  System::Call 'user32::SetWindowPos(p $TwRunBox, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  System::Call 'user32::SetWindowPos(p $TwDesktopBox, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  nsDialogs::Show
FunctionEnd

Function DigWriterFinishLeave
  ${NSD_GetState} $TwRunBox $TwRunState
  ${NSD_GetState} $TwDesktopBox $TwDesktopState
  ${If} $TwDesktopState = ${BST_CHECKED}
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
  ${If} $TwRunState = ${BST_CHECKED}
    Call RunMainBinary
  ${EndIf}
FunctionEnd

; ---------- 卸载确认页 ----------
Function un.TechUninstallConfirmShow
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "卸载 DigWriter" "移除程序文件与快捷方式"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  !insertmacro TW_SHELL

  !insertmacro TW_LABEL 102u 11u 184u 8u "DIGWRITER  ·  卸载向导" 7 700 "${TW_ACCENT}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 19u 184u 16u "卸载 DigWriter" 16 700 "${TW_INK}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 36u 184u 8u "将移除程序文件、快捷方式与卸载登记。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 44u 184u 8u "你的文档、设置与工作区默认保留。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 安装位置卡片
  !insertmacro TW_BLOCK 102u 57u 184u 18u "${TW_SOFT}" $2
  !insertmacro TW_LABEL 108u 59u 172u 7u "安装位置" 6 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp
  !insertmacro TW_LABEL 108u 66u 172u 8u "$INSTDIR" 8 700 "${TW_INK}" "${TW_SOFT}" $TwTemp

  ; 删除应用数据选项（与 /DELETEAPPDATA、静默卸载共享同一状态）
  ${NSD_CreateCheckbox} 102u 82u 184u 10u ""
  Pop $TwUnDeleteBox
  SetCtlColors $TwUnDeleteBox "${TW_INK}" "${TW_WHITE}"
  CreateFont $9 "Microsoft YaHei UI" 9 700
  SendMessage $TwUnDeleteBox ${WM_SETFONT} $9 1
  ${NSD_SetText} $TwUnDeleteBox "同时删除应用数据（设置、缓存与本地索引）"
  ${If} $DeleteAppDataCheckboxState = 1
    ${NSD_Check} $TwUnDeleteBox
  ${Else}
    ${NSD_Uncheck} $TwUnDeleteBox
  ${EndIf}
  !insertmacro TW_LABEL 102u 94u 184u 8u "勾选后将连同设置、缓存与本地索引一并清理，不可恢复。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 安全提示条
  !insertmacro TW_BLOCK 102u 106u 184u 18u "${TW_ACCENT_SOFT}" $2
  !insertmacro TW_LABEL 108u 109u 172u 12u "Markdown 文档、工作区与 Git 仓库不会被删除。" 8 400 "${TW_INK}" "${TW_ACCENT_SOFT}" $TwTemp

  !insertmacro TW_LABEL 102u 127u 184u 8u "卸载后可随时重新运行安装包再次安装。" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 按钮：卸载，隐藏上一步
  GetDlgItem $1 $HWNDPARENT 1
  SendMessage $1 ${WM_SETTEXT} 0 "STR:卸载"
  GetDlgItem $1 $HWNDPARENT 3
  ShowWindow $1 0

  System::Call 'user32::SetWindowPos(p $TwUnDeleteBox, p 0, i 0, i 0, i 0, i 0, i 0x13)'
  nsDialogs::Show
FunctionEnd

Function un.TechUninstallConfirmLeave
  ${NSD_GetState} $TwUnDeleteBox $DeleteAppDataCheckboxState
  ; 卸载完成后自动进入完成页
  SetAutoClose true
FunctionEnd

; ---------- 卸载进度页标题 ----------
Function un.TechUninstallShow
  !insertmacro MUI_HEADER_TEXT "正在卸载 DigWriter" "正在移除程序文件与快捷方式…"
  SetAutoClose true
FunctionEnd

; ---------- 卸载完成页 ----------
Function un.TechUninstallFinishShow
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "卸载完成" "DigWriter 已从电脑中移除"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  !insertmacro TW_SHELL

  !insertmacro TW_LABEL 102u 11u 184u 8u "DIGWRITER  ·  卸载完成" 7 700 "${TW_ACCENT}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 19u 184u 16u "已卸载，感谢使用" 16 700 "${TW_INK}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 36u 184u 8u "DigWriter 已从你的电脑中移除。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 44u 184u 8u "你的文档与工作区仍保留在原处，随时可以再次安装。" 8 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 保留内容卡片
  !insertmacro TW_BLOCK 102u 57u 184u 42u "${TW_SOFT}" $2
  !insertmacro TW_LABEL 108u 61u 172u 8u "保留的内容" 7 700 "${TW_INK}" "${TW_SOFT}" $TwTemp
  !insertmacro TW_LABEL 108u 71u 172u 8u "· Markdown 文档与工作区" 8 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp
  !insertmacro TW_LABEL 108u 79u 172u 8u "· 个人设置、主题与快捷键" 8 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp
  !insertmacro TW_LABEL 108u 87u 172u 8u "· Git 仓库与导出的 HTML 文件" 8 400 "${TW_MUTED}" "${TW_SOFT}" $TwTemp

  !insertmacro TW_LABEL 102u 106u 184u 10u "注：若卸载时勾选了删除应用数据，设置与缓存已一并清理。" 6 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp
  !insertmacro TW_LABEL 102u 124u 184u 8u "期待下次再见  ·  github.com/xydd945/TechWrite" 7 400 "${TW_MUTED}" "${TW_WHITE}" $TwTemp

  ; 按钮：完成，隐藏上一步与取消
  GetDlgItem $1 $HWNDPARENT 1
  SendMessage $1 ${WM_SETTEXT} 0 "STR:完成"
  GetDlgItem $1 $HWNDPARENT 3
  ShowWindow $1 0
  GetDlgItem $1 $HWNDPARENT 2
  ShowWindow $1 0

  nsDialogs::Show
FunctionEnd

; Uninstaller Pages
; 1. 卸载确认页（含“删除应用数据”选项）
UninstPage custom un.TechUninstallConfirmShow un.TechUninstallConfirmLeave

; 2. 卸载进度页
!define MUI_UNPAGE_CUSTOMFUNCTION_SHOW un.TechUninstallShow
!insertmacro MUI_UNPAGE_INSTFILES
!undef MUI_UNPAGE_CUSTOMFUNCTION_SHOW

; 3. 卸载完成页
UninstPage custom un.TechUninstallFinishShow


;Languages
; PageReinstall reads the misspelled `choowHowToInstall` as a fallback, and makensis warns
; about a language string that is read but never set, so default it to an empty string for
; every language. This runs before the language files are included, so a custom language
; file that only defines the old spelling overrides the default and the fallback shows its
; text. `0` as the language id means the language inserted right above.
; TODO: remove the `choowHowToInstall` fallback in a future major version
{{#each languages}}
!insertmacro MUI_LANGUAGE "{{this}}"
LangString choowHowToInstall 0 ""
{{/each}}
!insertmacro MUI_RESERVEFILE_LANGDLL
{{#each language_files}}
  !include "{{this}}"
{{/each}}

Function .onInit
  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/NS" $NoShortcutMode
  ${IfNot} ${Errors}
    StrCpy $NoShortcutMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  !if "${DISPLAYLANGUAGESELECTOR}" == "true"
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro SetContext

  ${If} $INSTDIR != "${PLACEHOLDER_INSTALL_DIR}"
    ; Remember the install dir passed with `/D=`,
    ; `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
    StrCpy $CmdLineInstallDir $INSTDIR
  ${Else}
    ; Set default install location
    !if "${INSTALLMODE}" == "perMachine"
      ${If} ${RunningX64}
        !if "${ARCH}" == "x64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else if "${ARCH}" == "arm64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else
          StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
        !endif
      ${Else}
        StrCpy $INSTDIR "$PROGRAMFILES\${PRODUCTNAME}"
      ${EndIf}
    !else if "${INSTALLMODE}" == "currentUser"
      StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
    !endif

    Call RestorePreviousInstallLocation
  ${EndIf}


  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_INIT
  !endif

  ; Abort downgrades if they are disabled, in the modes that skip the reinstall page choice:
  ; silent, passive and update
  !if "${ALLOWDOWNGRADES}" == "false"
  ${If} ${Silent}
  ${OrIf} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    ; Compare with the same installation the reinstall page would: a WiX one first
    Call FindWixInstall
    ${If} $WixSearchResult != ""
      ReadRegStr $ExistingVersion HKLM "$WixSearchResult" "DisplayVersion"
    ${Else}
      ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${EndIf}
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    ; If downgrading
    ${If} $VersionCompareResult = -1
      ${If} ${Silent}
        !insertmacro WriteErrorToConsole "$(silentDowngrades)"
      ${Else}
        MessageBox MB_ICONSTOP "$(silentDowngrades)"
      ${EndIf}
      Abort
    ${EndIf}
  ${EndIf}
  !endif
FunctionEnd

; Sections run in the order they are declared,
; so this has to stay above `Section Install`
!include "webview2.nsh"

; Size of the installation in KB and the amount of files and directories
; it contains, only the size is used but `${GetSize}` needs all three
Var InstalledSize
Var InstalledFileCount
Var InstalledDirCount

Section Install
  SetOutPath $INSTDIR

  !ifmacrodef NSIS_HOOK_PREINSTALL
    !insertmacro NSIS_HOOK_PREINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Copy main executable
  File "${MAINBINARYSRCPATH}"

  ; Copy resources
  {{#each resources_dirs}}
    CreateDirectory "$INSTDIR\\{{this}}"
  {{/each}}
  {{#each resources}}
    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"
  {{/each}}

  ; Copy external binaries
  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  ; Create file associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
       !insertmacro APP_ASSOCIATE "{{ext}}" "{{or association.name ext}}" "{{association-description association.description ext}}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0" "Open with ${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
    {{/each}}
  {{/each}}

  ; Register deep links
  {{#each deep_link_protocols as |protocol| ~}}
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "URL Protocol" ""
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "" "URL:${BUNDLEID} protocol"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  {{/each}}

  ; Create uninstaller
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; Save $INSTDIR in registry for future installations
  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR

  !if "${INSTALLMODE}" == "both"
    ; Save install mode to be selected by default for the next installation such as updating
    ; or when uninstalling
    WriteRegStr SHCTX "${UNINSTKEY}" $MultiUser.InstallMode 1
  !endif

  ; Remove old main binary if it doesn't match new main binary name
  ReadRegStr $OldMainBinaryName SHCTX "${UNINSTKEY}" "MainBinaryName"
  ${If} $OldMainBinaryName != ""
  ${AndIf} $OldMainBinaryName != "${MAINBINARYNAME}.exe"
    Delete "$INSTDIR\$OldMainBinaryName"
  ${EndIf}

  ; Save current MAINBINARYNAME for future updates
  WriteRegStr SHCTX "${UNINSTKEY}" "MainBinaryName" "${MAINBINARYNAME}.exe"

  ; Registry information for add/remove programs
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" "1"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" "1"

  ${GetSize} "$INSTDIR" "/M=uninstall.exe /S=0K /G=0" $InstalledSize $InstalledFileCount $InstalledDirCount
  IntOp $InstalledSize $InstalledSize + ${ESTIMATEDSIZE}
  IntFmt $InstalledSize "0x%08X" $InstalledSize
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" "$InstalledSize"

  !if "${HOMEPAGE}" != ""
    WriteRegStr SHCTX "${UNINSTKEY}" "URLInfoAbout" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "URLUpdateInfo" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "HelpLink" "${HOMEPAGE}"
  !endif

  ; 开始菜单页已移除：没有用户选择时用默认文件夹，避免快捷方式落到开始菜单根目录
  ${If} $AppStartMenuFolder == ""
    StrCpy $AppStartMenuFolder "${STARTMENUFOLDER}"
    ${If} $AppStartMenuFolder == ""
      StrCpy $AppStartMenuFolder "${PRODUCTNAME}"
    ${EndIf}
  ${EndIf}
  ; Create start menu shortcut
  !insertmacro MUI_STARTMENU_WRITE_BEGIN Application
    Call CreateOrUpdateStartMenuShortcut
  !insertmacro MUI_STARTMENU_WRITE_END

  ; Create desktop shortcut for silent and passive installers
  ; because finish page will be skipped
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTINSTALL
    !insertmacro NSIS_HOOK_POSTINSTALL
  !endif

  ; Auto close this page for passive mode
  ${If} $PassiveMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

; Arguments passed with the `/ARGS` flag,
; forwarded to the app when it is started by the installer
Var LaunchArgs

Function .onInstSuccess
  ; Check for `/R` flag only in silent and passive installers because
  ; GUI installer has a toggle for the user to (re)start the app
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    ${GetOptions} $CMDLINE "/R" $LaunchArgs
    ${IfNot} ${Errors}
      ${GetOptions} $CMDLINE "/ARGS" $LaunchArgs
      nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" "$LaunchArgs"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetContext

  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_UNINIT
  !endif

  !insertmacro MUI_UNGETLANGUAGE

  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  ; Delete app data without user interaction (e.g. in silent or passive mode),
  ; also pre-checks the `Delete app data` check box in interactive mode
  ${GetOptions} $CMDLINE "/DELETEAPPDATA" $DeleteAppDataCheckboxState
  ${IfNot} ${Errors}
    StrCpy $DeleteAppDataCheckboxState 1
  ${EndIf}
FunctionEnd

{{#if deep_link_protocols}}
; Command a deep link protocol is registered to open,
; used to check whether the protocol belongs to this app
Var DeepLinkCommand
{{/if}}

Section Uninstall

  !ifmacrodef NSIS_HOOK_PREUNINSTALL
    !insertmacro NSIS_HOOK_PREUNINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Delete the app directory and its content from disk
  ; Copy main executable
  Delete "$INSTDIR\${MAINBINARYNAME}.exe"

  ; Delete resources
  {{#each resources}}
    Delete "$INSTDIR\\{{this.[1]}}"
  {{/each}}

  ; Delete external binaries
  {{#each binaries}}
    Delete "$INSTDIR\\{{this}}"
  {{/each}}

  ; Delete app associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      !insertmacro APP_UNASSOCIATE "{{ext}}" "{{or association.name ext}}"
    {{/each}}
  {{/each}}

  ; Delete deep links
  {{#each deep_link_protocols as |protocol| ~}}
    ReadRegStr $DeepLinkCommand SHCTX "Software\Classes\\{{protocol}}\shell\open\command" ""
    ${If} $DeepLinkCommand == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
      DeleteRegKey SHCTX "Software\Classes\\{{protocol}}"
    ${EndIf}
  {{/each}}


  ; Delete uninstaller
  Delete "$INSTDIR\uninstall.exe"

  {{#each resources_ancestors}}
  RMDir /REBOOTOK "$INSTDIR\\{{this}}"
  {{/each}}
  RMDir "$INSTDIR"

  ; Remove shortcuts if not updating
  ${If} $UpdateMode <> 1
    !insertmacro DeleteAppUserModelId

    ; Remove start menu shortcut
    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    !insertmacro IsShortcutTarget "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    ${EndIf}
    !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}

    ; Remove desktop shortcuts
    !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
      Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  ; Remove registry information for add/remove programs
  !if "${INSTALLMODE}" == "both"
    DeleteRegKey SHCTX "${UNINSTKEY}"
  !else if "${INSTALLMODE}" == "perMachine"
    DeleteRegKey HKLM "${UNINSTKEY}"
  !else
    DeleteRegKey HKCU "${UNINSTKEY}"
  !endif

  ; Removes the Autostart entry for ${PRODUCTNAME} from the HKCU Run key if it exists.
  ; This ensures the program does not launch automatically after uninstallation if it exists.
  ; If it doesn't exist, it does nothing.
  ; We do this when not updating (to preserve the registry value on updates)
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${EndIf}

  ; Delete app data if the checkbox is selected
  ; and if not updating
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; Clear the install location $INSTDIR from registry
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"

    ; Clear the install language from registry
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    DeleteRegKey /ifempty HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"

    SetShellVarContext current
    RmDir /r "$APPDATA\${BUNDLEID}"
    RmDir /r "$LOCALAPPDATA\${BUNDLEID}"
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTUNINSTALL
    !insertmacro NSIS_HOOK_POSTUNINSTALL
  !endif

  ; Auto close if passive mode or updating
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

!if "${INSTALLMODE}" == "both"
Function SetMultiUserInstallLocation
  ; MultiUser defaults to the installer's Program Files folder. Use the app's
  ; architecture when a native x64 installer contains a 32-bit application.
  !if "${ARCH}" == "x86"
    ${If} $MultiUser.InstallMode == "AllUsers"
      StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
    ${EndIf}
  !endif

  Call RestorePreviousInstallLocation
FunctionEnd
!endif

Function GetPreviousInstallLocation
  ; The registered uninstaller path does not depend on the publisher, which may
  ; have changed since the previous installation. Strip its surrounding quotes.
  ReadRegStr $PreviousInstallDir SHCTX "${UNINSTKEY}" "UninstallString"
  StrCpy $PreviousInstallDir $PreviousInstallDir -1 1
  ${GetParent} $PreviousInstallDir $PreviousInstallDir
FunctionEnd

Function RestorePreviousInstallLocation
  ; Install dir passed with `/D=` takes precedence
  ${If} $CmdLineInstallDir != ""
    StrCpy $INSTDIR $CmdLineInstallDir
    Return
  ${EndIf}

  ReadRegStr $PreviousInstallDir SHCTX "${MANUPRODUCTKEY}" ""
  StrCmp $PreviousInstallDir "" +2 0
    StrCpy $INSTDIR $PreviousInstallDir
FunctionEnd

Function Skip
  Abort
FunctionEnd

Function SkipStartMenuPage
  Abort
FunctionEnd

Function SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
Function un.SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd

