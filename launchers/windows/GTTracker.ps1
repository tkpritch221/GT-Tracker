# GT Tracker (Windows launcher): serves the app folder on 127.0.0.1 and opens it in the default browser.
#   GET /...  static files from the app folder
# Screen reading (the Watcher) is not built for Windows yet, so /ocr/ping answers 404 and the app says so.
# Nothing leaves the machine: the listener is loopback only.
param([string]$Root = '', [int]$Port = 8765)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

function Show-Message([string]$m) { [void][System.Windows.Forms.MessageBox]::Show($m, 'GT Tracker') }

# The app folder is the first one, starting beside this script and walking up, that holds index.html,
# so the launcher works wherever the folder is put and from any shortcut to it.
function Find-AppDir {
  if ($Root) { return $Root }
  $dir = $PSScriptRoot
  for ($i = 0; $i -lt 4 -and $dir; $i++) {
    if (Test-Path -LiteralPath (Join-Path $dir 'index.html')) { return $dir }
    $dir = Split-Path -Parent $dir
  }
  return $null
}

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css'
  '.json' = 'application/json'; '.gz' = 'application/gzip'; '.wasm' = 'application/wasm'
  '.jpg' = 'image/jpeg'; '.png' = 'image/png'; '.webm' = 'video/webm'; '.svg' = 'image/svg+xml'
  '.md' = 'text/plain; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
  '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.ttf' = 'font/ttf'
}

$appDir = Find-AppDir
if (-not $appDir) { Show-Message "GT Tracker's files were not found. Keep this launcher inside the GT Tracker folder, next to index.html or up to three folders below it."; exit 1 }
$appDir = [System.IO.Path]::GetFullPath($appDir).TrimEnd('\')

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() }
catch { Show-Message "Port $Port is already in use. Close the other GT Tracker window, then try again."; exit 1 }

Start-Process "http://localhost:$Port/"
Write-Host "GT Tracker is running at http://localhost:$Port/"
Write-Host 'Close this window to stop it.'

function Send([System.Net.HttpListenerResponse]$res, [int]$code, [string]$type, [byte[]]$body) {
  $res.StatusCode = $code
  $res.ContentType = $type
  $res.Headers.Add('Cache-Control', 'no-store')
  $res.ContentLength64 = $body.Length
  $res.OutputStream.Write($body, 0, $body.Length)
  $res.OutputStream.Close()
}

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  try {
    $path = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($path -eq '/') { $path = '/index.html' }
    $file = [System.IO.Path]::GetFullPath((Join-Path $appDir $path.TrimStart('/').Replace('/', '\')))
    if (Test-Path -LiteralPath $file -PathType Container) { $file = Join-Path $file 'index.html' }
    if ($file.StartsWith($appDir + '\', [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $type = $mime[[System.IO.Path]::GetExtension($file).ToLower()]
      if (-not $type) { $type = 'application/octet-stream' }
      Send $ctx.Response 200 $type ([System.IO.File]::ReadAllBytes($file))
    } else {
      Send $ctx.Response 404 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('not found'))
    }
  } catch {
    try { $ctx.Response.Abort() } catch {}
  }
}
