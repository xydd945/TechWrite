@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
set "EXE=%~dp0target\release\license-issuer.exe"
if not exist "%EXE%" (
  echo 首次运行，正在编译发证工具...
  cargo build --release --manifest-path "%~dp0Cargo.toml"
  if errorlevel 1 (
    echo 编译失败，请确认已安装 Rust 工具链。
    pause
    exit /b 1
  )
)
"%EXE%" %*
if "%~1"=="" pause
