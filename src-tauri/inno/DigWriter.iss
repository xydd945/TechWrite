; DigWriter installation engine. tools/build-inno.ps1 embeds this in the WebView2 wizard.

#ifndef ISOLATED_PREVIEW
#define MyAppName "DigWriter"
#define MyAppId "{6E2C8D54-2E6F-4C0B-9B7E-6A4B0D2C7E11}"
#endif
#define MyAppVersion "3.10.0"
#define MyAppPublisher "xydd945"
#define MyAppURL "https://github.com/xydd945/TechWrite"
#define MyAppExeName "dig-writer.exe"

#ifndef SourceRoot
  #define SourceRoot "..\target\release"
#endif
#ifndef OutputDir
  #error Use tools/build-inno.ps1 to embed this engine in the DigWriter installer.
#endif

[Setup]
#ifdef SMOKE_TEST
AppId=DigWriter.Isolated.Package.Smoke
#else
AppId={{#MyAppId}
#endif
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
AppComments={#MyAppName}
VersionInfoDescription={#MyAppName} 安装程序
VersionInfoProductName={#MyAppName}
VersionInfoCompany={#MyAppPublisher}
VersionInfoProductVersion={#MyAppVersion}
VersionInfoProductTextVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}
#ifdef SMOKE_TEST
DefaultDirName={#OutputDir}\payload
#else
; The launcher always supplies the checked /DIR for both UI and silent setup.
DefaultDirName={autopf}\{#MyAppName}
#endif
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableDirPage=no
DisableReadyMemo=yes
DisableReadyPage=yes
DisableWelcomePage=yes
AllowNoIcons=yes
AllowCancelDuringInstall=no
; Do not resurrect stale or inaccessible paths from a second registry lookup.
UsePreviousAppDir=no
OutputDir={#OutputDir}
#ifdef SMOKE_TEST
OutputBaseFilename=engine-smoke
#else
OutputBaseFilename=engine
#endif
SetupIconFile=..\icons\icon.ico
#ifdef FAST_TEST
Compression=zip
SolidCompression=no
#else
Compression=lzma2/max
SolidCompression=yes
#endif
PrivilegesRequired=lowest
#ifndef SMOKE_TEST
PrivilegesRequiredOverridesAllowed=commandline
#endif
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Uninstallable=yes
#ifdef SMOKE_TEST
; Exercise the same uninstall log and overwrite behaviour without
; registering, modifying or discovering a production installation.
CreateUninstallRegKey=no
UsePreviousTasks=no
#endif
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallFilesDir={app}
ShowLanguageDialog=no
#ifndef SMOKE_TEST
#ifdef ISOLATED_PREVIEW
AppMutex=Local\DigWriter.{#TrialName}Preview
SetupMutex=DigWriter{#TrialName}PreviewSetup,Global\DigWriter{#TrialName}PreviewSetup
#else
AppMutex=Local\DigWriter.SingleInstance
SetupMutex=DigWriterSetup,Global\DigWriterSetup
#endif
CloseApplications=yes
#else
CloseApplications=no
#endif
RestartApplications=no
SetupLogging=yes
WizardStyle=modern
WizardSizePercent=100

[Messages]
SetupWindowTitle={#MyAppName} 安装

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Files]
; 主程序与运行资源（布局与既有 NSIS 安装版保持兼容：资源位于安装根目录下）
Source: "{#SourceRoot}\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
#include OutputDir + "\package-resources.iss"
; Install and uninstall only our own pack. Leave a user-supplied sidecar
; next to dig-writer.exe intact on upgrades, repairs and uninstall.
Source: "{#OutputDir}\DigWriter-Avatars.dwpack"; DestDir: "{app}\resources\avatars"; Flags: ignoreversion
Source: "..\icons\icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\icons\icon.ico"; DestDir: "{app}"; DestName: "digwriter-3.ico"; Flags: ignoreversion
Source: "{#OutputDir}\DigWriter-Guide.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#OutputDir}\DigWriter-Licenses.zip"; DestDir: "{app}"; Flags: ignoreversion

#ifdef ISOLATED_PREVIEW
Source: "{#OutputDir}\DigWriter-{#TrialName}-Preview.id"; DestDir: "{app}"; Flags: ignoreversion
#endif

#ifndef SMOKE_TEST
#ifndef ISOLATED_PREVIEW
[InstallDelete]
; 升级/迁移自旧 NSIS 版时清除其残留文件（正常路径先由旧卸载器移除）
Type: files; Name: "{app}\uninstall.exe"
Type: files; Name: "{app}\tech-writer.exe"
Type: files; Name: "{app}\techwriter-server.exe"
Type: filesandordirs; Name: "{app}\techwriter-server"

#endif

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\digwriter-3.ico"
Name: "{group}\{#MyAppName} 使用手册"; Filename: "{app}\DigWriter-Guide.html"; IconFilename: "{app}\digwriter-3.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\digwriter-3.ico"; Check: ShouldCreateDesktopShortcut
#endif

#ifndef ISOLATED_PREVIEW
[UninstallDelete]
Type: filesandordirs; Name: "{app}\ai-tools"
Type: filesandordirs; Name: "{app}\billion-context"
Type: filesandordirs; Name: "{app}\digwriter-server"
Type: filesandordirs; Name: "{app}\xorg"
Type: filesandordirs; Name: "{app}\xserver"

#endif

[Code]
#include "include\Engine.iss"
