# flash.ps1 - Windows helper for Today RLCD (ESP32-S3-RLCD-4.2) firmware.
# Zero external PowerShell module dependencies.
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet("setup", "doctor", "backup", "flash-bin", "build", "flash", "merge", "help")]
  [string]$Command = "help",
  [string]$Port = "",
  [string]$Version = "",
  [string]$Out = "",
  [string]$Bin = "",
  [ValidateSet("official", "cn")]
  [string]$Mirror = "official",
  [switch]$EsptoolOnly,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$EnvName = "esp32-s3-devkitc1-n16r8"
$BuildDir = Join-Path ".pio\build" $EnvName
$DistDir = "dist"
$Merged = Join-Path $DistDir "today-rlcd-merged.bin"
$CnPyPI = "https://mirrors.aliyun.com/pypi/simple/"
$CnPyPIFallback = "https://mirrors.ustc.edu.cn/pypi/simple/"

function Show-Usage {
  @"
Usage: .\flash.ps1 <command> [options]

Commands
  setup [-EsptoolOnly] [-Mirror cn|official] [-DryRun]
  doctor
  backup [-Port COMx] [-Out path] [-DryRun]
  flash-bin -Bin path [-Port COMx] [-DryRun]
  build [-Version ver]
  flash [-Port COMx] [-Version ver]
  merge [-Version ver]
"@ | Write-Host
}

function Have-Cmd([string]$Name) {
  return $null -ne (Get-Command $Name -ErrorAction SilentlyContinue)
}

function Get-PioCmd {
  if (Have-Cmd "pio") { return "pio" }
  $penv = Join-Path $env:USERPROFILE ".platformio\penv\Scripts\pio.exe"
  if (Test-Path $penv) { return $penv }
  throw "PlatformIO not found. Run: .\flash.ps1 setup -Mirror cn"
}

function Invoke-Esptool([string[]]$ToolArgs) {
  if (Have-Cmd "esptool") { & esptool @ToolArgs; return }
  if (Have-Cmd "esptool.py") { & esptool.py @ToolArgs; return }
  $pio = Get-PioCmd
  & $pio pkg exec -- esptool.py @ToolArgs
}

function Pick-Port {
  if ($Port) { return $Port }
  $list = @([System.IO.Ports.SerialPort]::GetPortNames())
  if ($list.Count -eq 1) { return $list[0] }
  if ($list.Count -eq 0) { throw "No COM port found. Use a data USB-C cable and click PWR." }
  throw "Multiple COM ports found ($($list -join ', ')). Pass -Port COMx."
}

switch ($Command) {
  "help" { Show-Usage }

  "setup" {
    $pkg = if ($EsptoolOnly) { "esptool" } else { "platformio" }
    $idx = if ($Mirror -eq "cn") { $CnPyPI } else { "" }
    if (Have-Cmd "uv") {
      $display = if ($idx) { "UV_DEFAULT_INDEX=$idx uv tool install $pkg" } else { "uv tool install $pkg" }
      if ($DryRun) { Write-Host "dry-run: $display"; break }
      if ($idx) { $env:UV_DEFAULT_INDEX = $idx }
      & uv tool install $pkg
    } elseif (Have-Cmd "python") {
      $display = if ($idx) { "python -m pip install --user -i $idx $pkg" } else { "python -m pip install --user $pkg" }
      if ($DryRun) { Write-Host "dry-run: $display"; break }
      if ($idx) { & python -m pip install --user -i $idx $pkg } else { & python -m pip install --user $pkg }
    } elseif (Have-Cmd "py") {
      $display = if ($idx) { "py -m pip install --user -i $idx $pkg" } else { "py -m pip install --user $pkg" }
      if ($DryRun) { Write-Host "dry-run: $display"; break }
      if ($idx) { & py -m pip install --user -i $idx $pkg } else { & py -m pip install --user $pkg }
    } else {
      $msg = "Neither uv nor python found. Install uv (https://docs.astral.sh/uv/) or Python 3 (https://www.python.org/downloads/)."
      if ($DryRun) { Write-Host "dry-run: $msg"; break }
      throw $msg
    }
    if ($Mirror -eq "cn") { Write-Host "Fallback PyPI mirror: $CnPyPIFallback" }
  }

  "doctor" {
    Write-Host "Today RLCD firmware doctor (Windows)`n"
    Write-Host ("pio     : " + $(if (Have-Cmd "pio") { (Get-Command pio).Source } else { "MISSING" }))
    Write-Host ("esptool : " + $(if (Have-Cmd "esptool") { (Get-Command esptool).Source } elseif (Have-Cmd "esptool.py") { (Get-Command esptool.py).Source } else { "MISSING" }))
    Write-Host ("python  : " + $(if (Have-Cmd "python") { (Get-Command python).Source } elseif (Have-Cmd "py") { (Get-Command py).Source } else { "MISSING" }))
    $ports = @([System.IO.Ports.SerialPort]::GetPortNames())
    Write-Host ("serial  : " + $(if ($ports.Count -gt 0) { $ports -join ", " } else { "none" }))
  }

  "backup" {
    $target = if ($Out) { $Out } else { Join-Path $DistDir ("esp32s3-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".bin") }
    if ($DryRun) {
      $p = if ($Port) { $Port } else { "<COMx>" }
      Write-Host "dry-run: esptool --chip esp32s3 --port $p --baud 921600 read_flash 0x0 0x1000000 $target"
      break
    }
    $p = Pick-Port
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
    Invoke-Esptool @("--chip", "esp32s3", "--port", $p, "--baud", "921600", "read_flash", "0x0", "0x1000000", $target)
    Write-Host "Saved $target"
  }

  "flash-bin" {
    if (-not $Bin) { throw "flash-bin requires -Bin path" }
    if ($DryRun) {
      $p = if ($Port) { $Port } else { "<COMx>" }
      Write-Host "dry-run: esptool --chip esp32s3 --port $p --baud 921600 write_flash -z 0x0 $Bin"
      break
    }
    if (-not (Test-Path $Bin)) { throw "Firmware file not found: $Bin" }
    $p = Pick-Port
    Invoke-Esptool @("--chip", "esp32s3", "--port", $p, "--baud", "921600", "write_flash", "-z", "0x0", $Bin)
  }

  "build" {
    if (Have-Cmd "python") { & python "test\check_partitions.py" }
    $pio = Get-PioCmd
    $prevVer = $env:TODAY_FW_VERSION
    try {
      if ($Version) { $env:TODAY_FW_VERSION = $Version }
      & $pio run -e $EnvName
    } finally {
      $env:TODAY_FW_VERSION = $prevVer
    }
  }

  "flash" {
    $p = Pick-Port
    $pio = Get-PioCmd
    $prevVer = $env:TODAY_FW_VERSION
    try {
      if ($Version) { $env:TODAY_FW_VERSION = $Version }
      & $pio run -e $EnvName -t upload --upload-port $p
    } finally {
      $env:TODAY_FW_VERSION = $prevVer
    }
  }

  "merge" {
    $pio = Get-PioCmd
    $prevVer = $env:TODAY_FW_VERSION
    try {
      if ($Version) { $env:TODAY_FW_VERSION = $Version }
      & $pio run -e $EnvName
    } finally {
      $env:TODAY_FW_VERSION = $prevVer
    }
    New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
    $metaFile = [System.IO.Path]::GetTempFileName()
    try {
      & $pio project metadata --json-output | Set-Content -Path $metaFile -Encoding UTF8
      $meta = Get-Content -Path $metaFile -Raw | ConvertFrom-Json
      $appRow = Get-Content "partitions.csv" | Where-Object { $_ -notmatch '^\s*#' -and $_ -match ',\s*app\s*,' } | Select-Object -First 1
      $appOffset = ($appRow -split ',')[3].Trim()
      $argsList = @("--chip", "esp32s3", "merge_bin", "--flash_mode", "keep", "--flash_freq", "keep", "--flash_size", "keep", "--output", $Merged)
      foreach ($img in $meta.$EnvName.extra.flash_images) {
        $argsList += @($img.offset, $img.path)
      }
      $argsList += @($appOffset, (Join-Path $BuildDir "firmware.bin"))
      Invoke-Esptool $argsList
      Write-Host "Wrote $Merged"
    } finally {
      Remove-Item -Path $metaFile -ErrorAction SilentlyContinue
    }
  }
}
