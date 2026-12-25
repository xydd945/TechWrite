; DigWriter Inno Setup 7 installer script
; 界面实现参考：https://github.com/Iseason2000/MinecraftInstaller（Botva2 皮肤方案）
; 由 tools/build-inno.ps1 调用 ISCC 编译；输出到仓库根目录 dist/

#define MyAppName "DigWriter"
#define MyAppVersion "2.12.0"
#define MyAppPublisher "xydd945"
#define MyAppURL "https://github.com/xydd945/TechWrite"
#define MyAppExeName "dig-writer.exe"
#define MyAppId "{6E2C8D54-2E6F-4C0B-9B7E-6A4B0D2C7E11}"

#ifndef SourceRoot
  #define SourceRoot "..\target\release"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif

[Setup]
AppId={{#MyAppId}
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
DefaultDirName={localappdata}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableDirPage=yes
DisableReadyMemo=yes
DisableReadyPage=yes
DisableWelcomePage=no
AllowNoIcons=yes
AllowCancelDuringInstall=no
UsePreviousAppDir=yes
OutputDir={#OutputDir}
OutputBaseFilename=DigWriter_{#MyAppVersion}_x64-setup
SetupIconFile=..\icons\icon.ico
#ifdef FAST_TEST
Compression=zip
SolidCompression=no
#else
Compression=lzma2/max
SolidCompression=yes
#endif
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Uninstallable=yes
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallFilesDir={app}
ShowLanguageDialog=no
AppMutex=Local\DigWriter.SingleInstance
SetupMutex=DigWriterSetup,Global\DigWriterSetup
CloseApplications=yes
RestartApplications=no
SetupLogging=yes
; 关闭 Inno 自带向导页的绘制：皮肤页全部由 Code.iss 自绘
WizardStyle=modern
WizardSizePercent=100

[Messages]
SetupWindowTitle={#MyAppName} 安装

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Files]
; 皮肤图片与 Botva2 DLL 先解到临时目录，供 InitializeWizard 使用
Source: "assets\*"; DestDir: "{tmp}"; Flags: dontcopy solidbreak nocompression; Attribs: hidden system
; 主程序与运行资源（布局与既有 NSIS 安装版保持兼容：资源位于安装根目录下）
Source: "{#SourceRoot}\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\resources\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\icons\icon.ico"; DestDir: "{app}"; Flags: ignoreversion

[InstallDelete]
; 升级/迁移自旧 NSIS 版时清除其残留文件（正常路径先由旧卸载器移除）
Type: files; Name: "{app}\uninstall.exe"
Type: files; Name: "{app}\tech-writer.exe"
Type: files; Name: "{app}\techwriter-server.exe"
Type: filesandordirs; Name: "{app}\techwriter-server"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\icon.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\icon.ico"; Check: ShouldCreateDesktopShortcut

[UninstallDelete]
Type: filesandordirs; Name: "{app}\ai-tools"
Type: filesandordirs; Name: "{app}\billion-context"
Type: filesandordirs; Name: "{app}\digwriter-server"
Type: filesandordirs; Name: "{app}\xorg"
Type: filesandordirs; Name: "{app}\xserver"

[Code]
#include "include\botva2.iss"
#include "include\Code.iss"
