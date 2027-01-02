{ This engine runs in a unique temporary folder owned by the launcher.
  Progress is append-only, so a concurrent read cannot truncate a sample. }
var
  LastSample: Integer;
  ReportProgress: Boolean;

function InitializeSetup(): Boolean;
begin
  ReportProgress := ExpandConstant('{param:DWPROGRESS|0}') = '1';
  LastSample := -1;
  Result := True;
end;

procedure Sample(Value: Integer);
begin
  if ReportProgress and (Value > LastSample) then
    if SaveStringToFile(ExpandConstant('{src}\progress.txt'), IntToStr(Value) + #13#10, True) then
      LastSample := Value;
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
begin
  { Use floating-point arithmetic even for large payloads. Reserve 100% for
    the launcher to verify the exit code and the installed executable. }
  if MaxProgress > 0 then
    Sample(Trunc(990.0 * CurProgress / MaxProgress));
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then Sample(999);
end;

#ifndef SMOKE_TEST
function ShouldCreateDesktopShortcut(): Boolean;
begin
  case ExpandConstant('{param:DWDESKTOP|previous}') of
    '1': Result := True;
    '0': Result := False;
    else Result := FileExists(ExpandConstant('{autodesktop}\{#MyAppName}.lnk'));
  end;
end;

#ifdef ISOLATED_PREVIEW
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Marker: AnsiString;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\{#MyAppExeName}')) then
    if not LoadStringFromFile(ExpandConstant('{app}\DigWriter-{#TrialName}-Preview.id'), Marker)
        or (String(Marker) <> '{#MyAppId}') then
      Result := '请选择空文件夹或已有的 {#MyAppName} 目录。';
end;
#else
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Legacy: String;
  RC: Integer;
begin
  Result := '';
  { A user registry value must never supply a program to an elevated process.
    The launcher handles protected Inno upgrades without running legacy code. }
  if IsAdmin or IsAdminInstallMode then Exit;
  { Migrate the original NSIS version only in its own verified directory. }
  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\DigWriter',
      'UninstallString', Legacy) then
  begin
    Legacy := RemoveQuotes(Trim(Legacy));
    if FileExists(Legacy) and (CompareText(ExtractFileName(Legacy), 'uninstall.exe') = 0)
       and (CompareText(ExtractFileDir(Legacy), ExpandConstant('{app}')) = 0)
       and FileExists(ExpandConstant('{app}\{#MyAppExeName}')) then
    begin
      if not Exec(Legacy, '/S _?=' + ExtractFileDir(Legacy), '', SW_HIDE, ewWaitUntilTerminated, RC)
         or (RC <> 0) then
        Result := '请先从 Windows 应用设置中卸载旧版 DigWriter，再重试。'
      else if FileExists(Legacy) then
        DeleteFile(Legacy);
    end;
  end;
end;
#endif
#endif
