// DigWriter installer skin & flow (Inno Setup 7 / Pascal Script)
// 参考实现：https://github.com/Iseason2000/MinecraftInstaller
// 说明：安装向导共有 4 套皮肤页：首次安装 / 管理已安装版本 / 安装中 / 安装完成。
//       全部可见元素都在 assets/ 的 2x PNG 中绘制，运行时按系统 DPI 缩放布局。

const
  WM_SYSCOMMAND = $0112;
  SC_DRAGMOVE = $F012;
  ID_BUTTON_ON_CLICK_EVENT = 1;
  DWMWA_WINDOW_CORNER_PREFERENCE = 33;
  DWMWCP_ROUND = 2;

  COLOR_PATH = $5E3217;       // #17325E
  COLOR_MUTED = $997D6C;      // #6C7D99
  COLOR_ACCENT = $D84E1D;     // #1D4ED8
  COLOR_TEXT = $482613;       // #132648

var
  CurBg: Longint;
  LedOn: array[0..31] of Longint;
  LedOff: array[0..31] of Longint;
  LedValue: Integer;
  LedLit: Integer;
  Botva2Loaded: Boolean;

  BtnClose, BtnMin: HWND;
  BtnInstall, BtnReinstall, BtnUninstall, BtnCancelGhost, BtnFinish: HWND;
  ChkDesktop, ChkRun, OptReinstall, OptUninstall: HWND;

  LblDrag, LblPath, LblInstalled, LblStatus, LblPct: TLabel;

  ManageMode: Boolean;
  ManageChoice: Integer;       // 0 = 重新安装, 1 = 卸载
  LegacyUninstall: String;
  LegacyVersion: String;
  InnoVersion: String;
  ExitingSilently: Boolean;
  InInstallPage: Boolean;
  InPreparingPage: Boolean;
  PreparingTimer: UINT_PTR;

FUNCTION DwmSetWindowAttribute(hwnd: HWND; attr: DWORD; pvAttribute: DWORD; cbAttribute: DWORD): LONGINT;
  EXTERNAL 'DwmSetWindowAttribute@dwmapi.dll STDCALL';

function SetTimer(hWnd: HWND; nIDEvent: UINT_PTR; uElapse: UINT; lpTimerFunc: NativeInt): UINT_PTR;
  external 'SetTimer@user32.dll stdcall';

function KillTimer(hWnd: HWND; nIDEvent: UINT_PTR): BOOL;
  external 'KillTimer@user32.dll stdcall';

function InnoUninstKey(): String;
begin
  Result := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#MyAppId}_is1';
end;

{ 32 段 LED 进度条：索引 0 为最左端，索引 31 为最右端，按真实安装进度从左到右依次点亮 }
function LedSpriteLeft(Idx: Integer): Integer;
begin
  Result := ScaleX(60 + Idx * 15);
end;

procedure ReleaseLeds();
var
  I: Integer;
begin
  for I := 0 to 31 do
  begin
    if LedOn[I] <> 0 then
    begin
      ImgRelease(LedOn[I]);
      LedOn[I] := 0;
    end;
    if LedOff[I] <> 0 then
    begin
      ImgRelease(LedOff[I]);
      LedOff[I] := 0;
    end;
  end;
end;

{ LED 贴图必须在页面背景之后加载，才能绘制在背景之上 }
procedure LoadLeds();
var
  I: Integer;
begin
  ReleaseLeds();
  for I := 0 to 31 do
  begin
    LedOff[I] := ImgLoad(WizardForm.Handle,
      ExpandConstant('{tmp}\led_' + IntToStr(I) + '_off.png'),
      LedSpriteLeft(I), ScaleY(290), ScaleX(14), ScaleY(26), True, True);
    LedOn[I] := ImgLoad(WizardForm.Handle,
      ExpandConstant('{tmp}\led_' + IntToStr(I) + '_on.png'),
      LedSpriteLeft(I), ScaleY(290), ScaleX(14), ScaleY(26), True, True);
    ImgSetVisibility(LedOn[I], False);
    ImgSetVisibility(LedOff[I], False);
  end;
  ImgApplyChanges(WizardForm.Handle);
end;

{ 检测已安装的 Inno 版（当前用户安装优先，其次系统级） }
function QueryInnoVersion(): String;
var
  V: String;
begin
  Result := '';
  if RegQueryStringValue(HKCU, InnoUninstKey(), 'DisplayVersion', V) then
    Result := V
  else if RegQueryStringValue(HKLM, InnoUninstKey(), 'DisplayVersion', V) then
    Result := V
  else if RegQueryStringValue(HKLM, 'Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\{#MyAppId}_is1', 'DisplayVersion', V) then
    Result := V;
end;

{ 检测旧 NSIS 版的卸载入口（仅当卸载程序文件确实存在） }
function QueryLegacyNSIS(var Ver: String): String;
var
  U: String;
begin
  Result := '';
  Ver := '';
  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\DigWriter', 'UninstallString', U) then
  begin
    U := RemoveQuotes(Trim(U));
    if (U <> '') and FileExists(U) then
    begin
      Result := U;
      if not RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\DigWriter', 'DisplayVersion', Ver) then
        Ver := '';
    end;
  end;
end;

function IsManageMode(): Boolean;
begin
  Result := ManageMode;
end;

{ 完成安装后是否启动主程序（在完成页处理） }
function ShouldCreateDesktopShortcut(): Boolean;
begin
  if ManageMode then
    Result := FileExists(ExpandConstant('{autodesktop}\{#MyAppName}.lnk'))
  else
    Result := BtnGetChecked(ChkDesktop);
end;

procedure FormMouseDown(Sender: TObject; Button: TMouseButton; Shift: TShiftState; X, Y: Integer);
begin
  if Button = mbLeft then
  begin
    ReleaseCapture();
    SendMessage(WizardForm.Handle, WM_SYSCOMMAND, SC_DRAGMOVE, 0);
  end;
end;

procedure ReleaseBackground();
begin
  if CurBg <> 0 then
  begin
    ImgRelease(CurBg);
    CurBg := 0;
  end;
end;

procedure SetBackground(const FileName: String);
begin
  ReleaseBackground();
  CurBg := ImgLoad(WizardForm.Handle, ExpandConstant('{tmp}\') + FileName, 0, 0, ScaleX(600), ScaleY(400), True, True);
  Botva2Loaded := True;
  ImgApplyChanges(WizardForm.Handle);
end;

procedure HideAll();
begin
  BtnSetVisibility(BtnClose, False);
  BtnSetVisibility(BtnMin, False);
  BtnSetVisibility(BtnInstall, False);
  BtnSetVisibility(BtnReinstall, False);
  BtnSetVisibility(BtnUninstall, False);
  BtnSetVisibility(BtnCancelGhost, False);
  BtnSetVisibility(BtnFinish, False);
  BtnSetVisibility(ChkDesktop, False);
  BtnSetVisibility(ChkRun, False);
  BtnSetVisibility(OptReinstall, False);
  BtnSetVisibility(OptUninstall, False);
  if LblPath <> nil then LblPath.Visible := False;
  if LblInstalled <> nil then LblInstalled.Visible := False;
  if LblStatus <> nil then LblStatus.Visible := False;
  if LblPct <> nil then LblPct.Visible := False;
  ReleaseLeds();
end;

procedure ShowChrome();
begin
  BtnSetVisibility(BtnClose, True);
  BtnSetVisibility(BtnMin, True);
end;

procedure UpdateProgress(Cur, Total: Integer);
var
  Pct, Lit, I: Integer;
begin
  if Total <= 0 then Pct := 0 else Pct := (Cur * 100) div Total;
  if Pct < 0 then Pct := 0;
  if Pct > 100 then Pct := 100;
  if Total <= 0 then Lit := 0 else Lit := (Cur * 32 + Total - 1) div Total;
  if Lit < 0 then Lit := 0;
  if Lit > 32 then Lit := 32;
  { 真实进度：左侧先亮、右侧逐步补满；同时显示实时百分比 }
  if (Pct <> LedValue) or (Lit <> LedLit) then
  begin
    LedValue := Pct;
    LedLit := Lit;
    for I := 0 to 31 do
    begin
      if (LedOn[I] <> 0) and (LedOff[I] <> 0) then
      begin
        ImgSetVisibility(LedOn[I], I < Lit);
        ImgSetVisibility(LedOff[I], I >= Lit);
      end;
    end;
    if LblPct <> nil then
      LblPct.Caption := IntToStr(Pct) + '%';
    ImgApplyChanges(WizardForm.Handle);
  end;
end;

{ ---------------- 按钮回调 ---------------- }

procedure OnCloseClick(hBtn: HWND);
begin
  WizardForm.CancelButton.OnClick(WizardForm);
end;

procedure OnMinClick(hBtn: HWND);
begin
  SendMessage(WizardForm.Handle, WM_SYSCOMMAND, 61472, 0);
end;

procedure OnInstallClick(hBtn: HWND);
begin
  WizardForm.NextButton.OnClick(WizardForm);
end;

procedure OnReinstallClick(hBtn: HWND);
begin
  if ManageChoice = 0 then
    WizardForm.NextButton.OnClick(WizardForm);
end;

procedure ExitSetupQuietly();
begin
  ExitingSilently := True;
  WizardForm.CancelButton.OnClick(WizardForm);
end;

procedure OnUninstallClick(hBtn: HWND);
var
  U: String;
  RC: Integer;
  Ran: Boolean;
begin
  Ran := False;
  if LegacyUninstall <> '' then
  begin
    U := LegacyUninstall;
    if FileExists(U) then
    begin
      Ran := Exec(U, '/S _?=' + ExtractFilePath(U), '', SW_HIDE, ewWaitUntilTerminated, RC);
      { _?= 模式下旧卸载器不会删除自身，这里补刀 }
      if FileExists(U) then DeleteFile(U);
    end;
  end
  else
  begin
    U := '';
    if not RegQueryStringValue(HKCU, InnoUninstKey(), 'UninstallString', U) then
      RegQueryStringValue(HKLM, InnoUninstKey(), 'UninstallString', U);
    U := RemoveQuotes(Trim(U));
    if (U = '') or (not FileExists(U)) then
      U := AddBackslash(ExpandConstant('{localappdata}')) + '{#MyAppName}\unins000.exe';
    if FileExists(U) then
      Ran := Exec(U, '/VERYSILENT /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, RC);
  end;
  if Ran then
    ExitSetupQuietly()
  else
    MsgBox('未能启动卸载程序。请通过「Windows 设置 → 应用」卸载 DigWriter。', mbError, MB_OK);
end;

procedure OnOptReinstallClick(hBtn: HWND);
begin
  ManageChoice := 0;
  BtnSetChecked(OptReinstall, True);
  BtnSetChecked(OptUninstall, False);
  BtnSetVisibility(BtnReinstall, True);
  BtnSetVisibility(BtnUninstall, False);
end;

procedure OnOptUninstallClick(hBtn: HWND);
begin
  ManageChoice := 1;
  BtnSetChecked(OptReinstall, False);
  BtnSetChecked(OptUninstall, True);
  BtnSetVisibility(BtnReinstall, False);
  BtnSetVisibility(BtnUninstall, True);
end;

procedure OnFinishClick(hBtn: HWND);
var
  RC: Integer;
begin
  if BtnGetChecked(ChkRun) then
    Exec(ExpandConstant('{app}\{#MyAppExeName}'), '', ExpandConstant('{app}'), SW_SHOWNORMAL, ewNoWait, RC);
  WizardForm.NextButton.OnClick(WizardForm);
end;

{ ---------------- Inno 事件 ---------------- }

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := not ((PageID = wpWelcome) or (PageID = wpInstalling) or (PageID = wpFinished));
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  Confirm := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  RC: Integer;
begin
  Result := '';
  NeedsRestart := False;
  { 已安装 NSIS 旧版：静默卸载旧版后再覆盖安装（保留文档与设置） }
  if (LegacyUninstall <> '') and FileExists(LegacyUninstall) then
  begin
    Exec(LegacyUninstall, '/S _?=' + ExtractFilePath(LegacyUninstall), '', SW_HIDE, ewWaitUntilTerminated, RC);
    if FileExists(LegacyUninstall) then DeleteFile(LegacyUninstall);
  end;
end;

{ wpPreparing 页可能因 Restart Manager 检测到占用文件的程序（如随 DigWriter 启动的 Xming）而出现。
  本安装器隐藏了 Inno 自带向导页，因此在此页显示提示并自动继续（默认选中「自动关闭应用程序」）。 }
procedure OnPreparingTimer(Arg1: HWND; Arg2: UINT; Arg3: UINT_PTR; Arg4: DWORD);
begin
  if PreparingTimer <> 0 then
  begin
    KillTimer(0, PreparingTimer);
    PreparingTimer := 0;
  end;
  if InPreparingPage then
  begin
    InPreparingPage := False;
    WizardForm.NextButton.OnClick(WizardForm);
  end;
end;

procedure InitializeWizard();
var
  CornerPref: Longint;
  I: Integer;
begin
  Botva2Loaded := False;
  CurBg := 0;
  LedValue := -1;
  LedLit := -1;
  for I := 0 to 31 do
  begin
    LedOn[I] := 0;
    LedOff[I] := 0;
  end;
  ExitingSilently := False;
  InInstallPage := False;
  InPreparingPage := False;
  PreparingTimer := 0;

  { 皮肤资源 }
  ExtractTemporaryFile('bg_welcome.png');
  ExtractTemporaryFile('bg_manage.png');
  ExtractTemporaryFile('bg_installing.png');
  ExtractTemporaryFile('bg_finish.png');
  ExtractTemporaryFile('btn_install.png');
  ExtractTemporaryFile('btn_reinstall.png');
  ExtractTemporaryFile('btn_uninstall.png');
  ExtractTemporaryFile('btn_finish.png');
  ExtractTemporaryFile('btn_cancel.png');
  ExtractTemporaryFile('btn_close.png');
  ExtractTemporaryFile('btn_min.png');
  ExtractTemporaryFile('chk_desktop.png');
  ExtractTemporaryFile('chk_run.png');
  ExtractTemporaryFile('opt_reinstall.png');
  ExtractTemporaryFile('opt_uninstall.png');
  for I := 0 to 31 do
  begin
    ExtractTemporaryFile('led_' + IntToStr(I) + '_on.png');
    ExtractTemporaryFile('led_' + IntToStr(I) + '_off.png');
  end;

  { 检测已安装状态 }
  InnoVersion := QueryInnoVersion();
  LegacyUninstall := QueryLegacyNSIS(LegacyVersion);
  ManageMode := (InnoVersion <> '') or (LegacyUninstall <> '');
  ManageChoice := 0;
  if ManageMode then ManageChoice := 0;

  { 去掉 Inno 自带界面，改为整窗自绘 }
  WizardForm.InnerNotebook.Hide();
  WizardForm.OuterNotebook.Hide();
  WizardForm.Bevel.Hide();
  WizardForm.BorderStyle := bsNone;
  WizardForm.Position := poScreenCenter;
  WizardForm.Color := clWhite;
  WizardForm.Width := ScaleX(600);
  WizardForm.Height := ScaleY(400);
  WizardForm.NextButton.Height := 0;
  WizardForm.CancelButton.Height := 0;
  WizardForm.BackButton.Visible := False;

  { Windows 11 圆角窗口（旧系统忽略返回值） }
  CornerPref := DWMWCP_ROUND;
  DwmSetWindowAttribute(WizardForm.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, CornerPref, SizeOf(CornerPref));

  { 整窗拖拽热区 }
  LblDrag := TLabel.Create(WizardForm);
  with LblDrag do
  begin
    Parent := WizardForm;
    AutoSize := False;
    Left := 0;
    Top := 0;
    Width := WizardForm.Width;
    Height := WizardForm.Height;
    Caption := '';
    Transparent := True;
    OnMouseDown := @FormMouseDown;
  end;

  { 动态标签 }
  LblPath := TLabel.Create(WizardForm);
  with LblPath do
  begin
    Parent := WizardForm;
    AutoSize := False;
    Transparent := True;
    Left := ScaleX(56);
    Top := ScaleY(302);
    Width := ScaleX(470);
    Height := ScaleY(20);
    Font.Name := 'Microsoft YaHei';
    Font.Size := 9;
    Font.Style := [fsBold];
    Font.Color := COLOR_PATH;
    Caption := '';
    Visible := False;
    OnMouseDown := @FormMouseDown;
  end;

  LblInstalled := TLabel.Create(WizardForm);
  with LblInstalled do
  begin
    Parent := WizardForm;
    AutoSize := False;
    Transparent := True;
    Left := ScaleX(52);
    Top := ScaleY(257);
    Width := ScaleX(480);
    Height := ScaleY(20);
    Font.Name := 'Microsoft YaHei';
    Font.Size := 9;
    Font.Color := COLOR_MUTED;
    Caption := '';
    Visible := False;
    OnMouseDown := @FormMouseDown;
  end;

  LblStatus := TLabel.Create(WizardForm);
  with LblStatus do
  begin
    Parent := WizardForm;
    AutoSize := False;
    Transparent := True;
    Left := ScaleX(52);
    Top := ScaleY(276);
    Width := ScaleX(430);
    Height := ScaleY(20);
    Font.Name := 'Microsoft YaHei';
    Font.Size := 9;
    Font.Style := [fsBold];
    Font.Color := COLOR_TEXT;
    Caption := '正在释放程序文件与本地资源…';
    Visible := False;
    OnMouseDown := @FormMouseDown;
  end;

  LblPct := TLabel.Create(WizardForm);
  with LblPct do
  begin
    Parent := WizardForm;
    AutoSize := False;
    Transparent := True;
    Left := ScaleX(450);
    Top := ScaleY(206);
    Width := ScaleX(92);
    Height := ScaleY(36);
    Alignment := taRightJustify;
    Font.Name := 'Microsoft YaHei';
    Font.Size := 18;
    Font.Style := [fsBold];
    Font.Color := COLOR_ACCENT;
    Caption := '0%';
    Visible := False;
    OnMouseDown := @FormMouseDown;
  end;

  { 右上角窗口按钮 }
  BtnClose := BtnCreate(WizardForm.Handle, ScaleX(566), ScaleY(9), ScaleX(26), ScaleY(26), ExpandConstant('{tmp}\btn_close.png'), 0, False);
  BtnSetEvent(BtnClose, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnCloseClick, 1));
  BtnMin := BtnCreate(WizardForm.Handle, ScaleX(532), ScaleY(9), ScaleX(26), ScaleY(26), ExpandConstant('{tmp}\btn_min.png'), 0, False);
  BtnSetEvent(BtnMin, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnMinClick, 1));

  { 底部操作按钮 }
  BtnCancelGhost := BtnCreate(WizardForm.Handle, ScaleX(306), ScaleY(348), ScaleX(84), ScaleY(40), ExpandConstant('{tmp}\btn_cancel.png'), 0, False);
  BtnSetEvent(BtnCancelGhost, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnCloseClick, 1));

  BtnInstall := BtnCreate(WizardForm.Handle, ScaleX(400), ScaleY(348), ScaleX(172), ScaleY(40), ExpandConstant('{tmp}\btn_install.png'), 0, False);
  BtnSetEvent(BtnInstall, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnInstallClick, 1));

  BtnReinstall := BtnCreate(WizardForm.Handle, ScaleX(400), ScaleY(348), ScaleX(172), ScaleY(40), ExpandConstant('{tmp}\btn_reinstall.png'), 0, False);
  BtnSetEvent(BtnReinstall, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnReinstallClick, 1));

  BtnUninstall := BtnCreate(WizardForm.Handle, ScaleX(400), ScaleY(348), ScaleX(172), ScaleY(40), ExpandConstant('{tmp}\btn_uninstall.png'), 0, False);
  BtnSetEvent(BtnUninstall, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnUninstallClick, 1));

  BtnFinish := BtnCreate(WizardForm.Handle, ScaleX(400), ScaleY(348), ScaleX(172), ScaleY(40), ExpandConstant('{tmp}\btn_finish.png'), 0, False);
  BtnSetEvent(BtnFinish, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnFinishClick, 1));

  { 复选与选项卡片 }
  ChkDesktop := BtnCreate(WizardForm.Handle, ScaleX(44), ScaleY(358), ScaleX(124), ScaleY(22), ExpandConstant('{tmp}\chk_desktop.png'), 0, True);
  ChkRun := BtnCreate(WizardForm.Handle, ScaleX(44), ScaleY(358), ScaleX(135), ScaleY(22), ExpandConstant('{tmp}\chk_run.png'), 0, True);
  BtnSetChecked(ChkRun, True);

  OptReinstall := BtnCreate(WizardForm.Handle, ScaleX(44), ScaleY(278), ScaleX(250), ScaleY(38), ExpandConstant('{tmp}\opt_reinstall.png'), 0, True);
  BtnSetEvent(OptReinstall, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnOptReinstallClick, 1));
  BtnSetChecked(OptReinstall, True);

  OptUninstall := BtnCreate(WizardForm.Handle, ScaleX(306), ScaleY(278), ScaleX(250), ScaleY(38), ExpandConstant('{tmp}\opt_uninstall.png'), 0, True);
  BtnSetEvent(OptUninstall, ID_BUTTON_ON_CLICK_EVENT, WrapBtnCallback(@OnOptUninstallClick, 1));
  BtnSetChecked(OptUninstall, False);

  ImgApplyChanges(WizardForm.Handle);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  HideAll();
  InPreparingPage := False;
  WizardForm.BackButton.Visible := False;

  if CurPageID = wpWelcome then
  begin
    InInstallPage := False;
    ShowChrome();
    if ManageMode then
    begin
      SetBackground('bg_manage.png');
      if InnoVersion <> '' then
        LblInstalled.Caption := '已安装 v' + InnoVersion + ' · 安装包 v{#MyAppVersion}'
      else
      begin
        if LegacyVersion <> '' then
          LblInstalled.Caption := '已安装 v' + LegacyVersion + '（旧版安装器）· 安装包 v{#MyAppVersion}'
        else
          LblInstalled.Caption := '已安装旧版安装器 · 安装包 v{#MyAppVersion}';
      end;
      LblInstalled.Visible := True;
      BtnSetVisibility(OptReinstall, True);
      BtnSetVisibility(OptUninstall, True);
      BtnSetChecked(OptReinstall, True);
      BtnSetChecked(OptUninstall, False);
      ManageChoice := 0;
      BtnSetVisibility(BtnReinstall, True);
      BtnSetVisibility(BtnUninstall, False);
      BtnSetVisibility(BtnCancelGhost, True);
    end
    else
    begin
      SetBackground('bg_welcome.png');
      LblPath.Caption := AddBackslash(ExpandConstant('{localappdata}')) + '{#MyAppName}';
      LblPath.Visible := True;
      BtnSetVisibility(ChkDesktop, True);
      BtnSetChecked(ChkDesktop, False);
      BtnSetVisibility(BtnCancelGhost, True);
      BtnSetVisibility(BtnInstall, True);
    end;
    ImgApplyChanges(WizardForm.Handle);
  end
  else if CurPageID = wpPreparing then
  begin
    InPreparingPage := True;
    InInstallPage := False;
    ShowChrome();
    SetBackground('bg_installing.png');
    LoadLeds();
    LblStatus.Caption := '正在关闭占用文件的程序…';
    LblStatus.Visible := True;
    LblPct.Visible := True;
    LedValue := -1;
    LedLit := -1;
    UpdateProgress(0, 100);
    PreparingTimer := SetTimer(0, 0, 150, CreateCallback(@OnPreparingTimer));
  end
  else if CurPageID = wpInstalling then
  begin
    InInstallPage := True;
    SetBackground('bg_installing.png');
    LoadLeds();
    LblStatus.Caption := '正在释放程序文件与本地资源…';
    LblStatus.Visible := True;
    LblPct.Visible := True;
    LedValue := -1;
    LedLit := -1;
    UpdateProgress(0, 100);
  end
  else if CurPageID = wpFinished then
  begin
    InInstallPage := False;
    ShowChrome();
    SetBackground('bg_finish.png');
    LblPath.Caption := ExpandConstant('{app}');
    LblPath.Visible := True;
    BtnSetVisibility(ChkRun, True);
    BtnSetChecked(ChkRun, True);
    BtnSetVisibility(BtnFinish, True);
    ImgApplyChanges(WizardForm.Handle);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    if LblStatus <> nil then LblStatus.Caption := '正在写入快捷方式与卸载信息…';
  end;
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
begin
  if InInstallPage then
    UpdateProgress(CurProgress, MaxProgress);
end;

procedure DeinitializeSetup();
begin
  if PreparingTimer <> 0 then
  begin
    KillTimer(0, PreparingTimer);
    PreparingTimer := 0;
  end;
  if Botva2Loaded then
  begin
    ReleaseBackground();
    ReleaseLeds();
    gdipShutdown();
  end;
end;
