param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Test-App {
  try {
    $result = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2 -ErrorAction Stop
    return [bool]$result.ok
  } catch {
    return $false
  }
}

function Test-Tcp([int]$port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(700)) { return $false }
    $client.EndConnect($async)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

if (-not (Test-Tcp 5432)) {
  Write-Host 'Запускаем PostgreSQL…'
  $pgBin = if ($env:PG_BIN) { $env:PG_BIN } else { 'C:\Program Files\ASCON\KOMPAS-3D v25\Libs\PolynomLib\Templates\LocalBase\bin' }
  $pgCtl = Join-Path $pgBin 'pg_ctl.exe'
  $candidates = @(
    (Join-Path (Split-Path $root -Parent) '.cq-pgdata'),
    (Join-Path $root '.pgdata')
  ) | Where-Object { Test-Path (Join-Path $_ 'PG_VERSION') }

  if ((Test-Path -LiteralPath $pgCtl) -and $candidates) {
    $data = @($candidates)[0]
    & $pgCtl -D $data -l (Join-Path $data 'postgres.log') -o '-p 5432 -h 127.0.0.1' -w start | Out-Null
    for ($i = 0; $i -lt 20 -and -not (Test-Tcp 5432); $i++) { Start-Sleep -Milliseconds 500 }
  }
}

if (-not (Test-Tcp 5432)) {
  Write-Host 'PostgreSQL на 127.0.0.1:5432 недоступен. Запустите базу, указанную в .env (например: docker compose up -d db).'
  if (-not $NoBrowser) { Read-Host 'Нажмите Enter, чтобы выйти' }
  exit 1
}

if (-not (Test-App)) {
  Write-Host 'Запускаем приложение…'
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'title College Quest && npm start' -WorkingDirectory $root -WindowStyle Minimized
  $deadline = (Get-Date).AddSeconds(60)
  do {
    Start-Sleep -Milliseconds 700
  } while (-not (Test-App) -and (Get-Date) -lt $deadline)
}

if (-not (Test-App)) {
  Write-Host 'Приложение не запустилось. Проверьте окно College Quest и файл server\logs\app.log.'
  if (-not $NoBrowser) { Read-Host 'Нажмите Enter, чтобы выйти' }
  exit 1
}

Write-Host 'Готово: http://localhost:3000'
if (-not $NoBrowser) { Start-Process 'http://localhost:3000' }
