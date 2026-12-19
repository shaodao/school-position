# 把班级座位表打包成一个可以双击运行的 exe。
#
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File tools\build_exe.ps1
#
# 做的事情：
#   1. 用系统自带的 csc.exe 编译 tools/launcher/Program.cs（不需要装 .NET SDK / Node / Electron）
#   2. 把 index.html + assets + src + vendor + samples 压成 site.zip，嵌进 exe
#   3. 图标由 tools/make_icon.py 生成（只需要跑一次，之后复用 build/app.ico）
# 产物：dist\班级座位表.exe（单文件，含托盘图标，双击即用，不需要安装）

param(
  [string]$OutFile = "dist\班级座位表.exe",
  [switch]$NoBuild
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$csc = @(
  "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw "找不到 csc.exe（Windows 自带的 .NET Framework 编译器）" }

$build = Join-Path $root "build"
New-Item -ItemType Directory -Force -Path $build | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $root "dist") | Out-Null

# ---------- 1. 图标 ----------
$ico = Join-Path $build "app.ico"
if (-not (Test-Path $ico)) {
  $py = @(
    "C:\Users\$env:USERNAME\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe",
    "python"
  ) | Where-Object { if ($_ -eq "python") { $null -ne (Get-Command python -ErrorAction SilentlyContinue) } else { Test-Path $_ } } | Select-Object -First 1
  if (-not $py) { throw "找不到 python（生成图标需要 Pillow）；也可以手动放 build\app.ico" }
  & $py (Join-Path $root "tools\make_icon.py") $ico
}

# ---------- 2. 打包站点 ----------
$zip = Join-Path $build "site.zip"
if (Test-Path $zip) { Remove-Item -LiteralPath $zip -Force }

# 只打运行时需要的文件：不要把 tests / docs / data / tools 塞进去
$include = @("index.html", "assets", "src", "vendor", "samples")
$files = @()
foreach ($item in $include) {
  $full = Join-Path $root $item
  if (-not (Test-Path $full)) { continue }
  if (Test-Path $full -PathType Leaf) {
    $files += $full
  } else {
    $files += (Get-ChildItem -LiteralPath $full -Recurse -File | ForEach-Object { $_.FullName })
  }
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zipStream = [System.IO.File]::Open($zip, [System.IO.FileMode]::Create)
$archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in $files) {
    $rel = $f.Substring($root.Length + 1).Replace("\", "/")
    $entry = $archive.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
    $entryStream = $entry.Open()
    $bytes = [System.IO.File]::ReadAllBytes($f)
    $entryStream.Write($bytes, 0, $bytes.Length)
    $entryStream.Dispose()
  }
} finally {
  $archive.Dispose()
  $zipStream.Dispose()
}
$zipSize = (Get-Item -LiteralPath $zip).Length

# ---------- 3. 编译 ----------
$target = Join-Path $root $OutFile
if (Test-Path $target) { Remove-Item -LiteralPath $target -Force }

$refs = @(
  "/r:System.Windows.Forms.dll",
  "/r:System.Drawing.dll",
  "/r:System.IO.Compression.dll",
  "/r:System.IO.Compression.FileSystem.dll"
)
$args2 = @(
  "/target:winexe",
  "/platform:anycpu",
  "/optimize+",
  ("/out:" + $target),
  ("/win32icon:" + $ico),
  ("/resource:" + $zip + ",site.zip"),
  ("/resource:" + $ico + ",app.ico"),
  "/nologo"
) + $refs + @( (Join-Path $root "tools\launcher\Program.cs") )

& $csc $args2
if ($LASTEXITCODE -ne 0) { throw "编译失败（csc 退出码 $LASTEXITCODE）" }

$exe = Get-Item -LiteralPath $target
"打包完成：{0}" -f $exe.FullName
"  体积：{0:N0} 字节（站点 zip {1:N0} 字节）" -f $exe.Length, $zipSize
"  直接双击它就能用；托盘图标里可以「打开 / 复制地址 / 退出」"
