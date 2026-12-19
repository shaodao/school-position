# 在本机起一个只读小服务，供 file:// 权限不全时使用（start.bat 会调用它）
# 用法： powershell -ExecutionPolicy Bypass -File tools\serve.ps1 [-Port 8787]
param(
  [int]$Port = 8787
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

if ($Port -lt 1 -or $Port -gt 65535) { $Port = 8787 }

$listener = $null
for ($try = 0; $try -lt 8; $try++) {
  try {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start(50)
    break
  }
  catch {
    $listener = $null
    $Port = $Port + 1
  }
}
if (-not $listener) { throw '端口被占用，换个端口试试： -Port 8788' }

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Host ''
Write-Host '  班级座位表已启动' -ForegroundColor Green
Write-Host "  地址： http://localhost:$Port/index.html"
Write-Host '  关掉这个窗口 = 停止服务（数据不受影响）'
Write-Host ''

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.md'   = 'text/plain; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.xlsx' = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

$ascii = New-Object System.Text.ASCIIEncoding

while ($true) {
  $client = $null; $reader = $null; $stream = $null
  try {
    $client = $listener.AcceptTcpClient()
    $client.NoDelay = $true
    $stream = $client.GetStream()
    $stream.ReadTimeout = 5000
    $stream.WriteTimeout = 5000

    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
    $requestLine = $reader.ReadLine()
    while ($true) {
      $header = $reader.ReadLine()
      if ($null -eq $header -or $header -eq '') { break }
    }

    $pathPart = '/index.html'
    if ($requestLine -match '^(GET|HEAD)\s+(\S+)') { $pathPart = $Matches[2] }

    # 去掉查询串（'?' 在正则里是量词，必须转义）
    $q = $pathPart.IndexOf('?')
    if ($q -ge 0) { $pathPart = $pathPart.Substring(0, $q) }
    $pathPart = [System.Uri]::UnescapeDataString($pathPart)
    if ($pathPart -eq '/' -or $pathPart -eq '') { $pathPart = '/index.html' }
    $pathPart = $pathPart.Replace('/', '\')
    if ($pathPart.StartsWith('\')) { $pathPart = $pathPart.Substring(1) }

    $full = [System.IO.Path]::GetFullPath((Join-Path $root $pathPart))
    $fullRoot = [System.IO.Path]::GetFullPath($root)

    if (-not $full.StartsWith($fullRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
        -not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $body = [System.Text.Encoding]::UTF8.GetBytes('404 找不到：' + $pathPart)
      $head = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $bytes = $ascii.GetBytes($head)
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Write($body, 0, $body.Length)
    }
    else {
      $ext = [System.IO.Path]::GetExtension($full).ToLower()
      $type = $types[$ext]
      if (-not $type) { $type = 'application/octet-stream' }
      $body = [System.IO.File]::ReadAllBytes($full)
      $head = "HTTP/1.1 200 OK`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
      $bytes = $ascii.GetBytes($head)
      $stream.Write($bytes, 0, $bytes.Length)
      if ($requestLine -notmatch '^HEAD') { $stream.Write($body, 0, $body.Length) }
    }

    $stream.Flush()
    $client.Close()
  }
  catch {
  }
  finally {
    try { if ($reader) { $reader.Dispose() } } catch { }
    try { if ($stream) { $stream.Dispose() } } catch { }
    try { if ($client) { $client.Close() } } catch { }
  }
}
