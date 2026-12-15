#Requires -Version 5.1
<#
  Lists top-level windows as a single compressed JSON line.
  Output: { ok, windows: [{ hwnd, title, app }], errorCode?, error? }
  Touches no focus: used to bind a task to an already-open window that
  sits behind the user's foreground window instead of reopening the app.
#>
param()

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path $PSScriptRoot 'uia-common.ps1')

$out = @()
$started = $false
try {
  $processes = @(Get-Process -ErrorAction SilentlyContinue)
  $started = $true
} catch {
  $rawMessage = [string]$_.Exception.Message
  (@{ ok = $false; errorCode = 'window_enumeration_failed'; error = "window_enumeration_failed: $rawMessage" } | ConvertTo-Json -Compress)
  return
}

if ($started) {
  foreach ($p in $processes) {
    try {
      $handle = [long]$p.MainWindowHandle
      if ($handle -eq 0) { continue }
      $title = ''
      try { $title = Limit-UiaText ([string]$p.MainWindowTitle) 300 } catch {}
      $app = ''
      try { $app = [string]$p.ProcessName } catch {}
      if (-not $app) { continue }
      $out += @{
        hwnd  = $handle
        title = $title
        app   = $app
      }
    } catch {
      # A process exiting mid-enumeration must not abort the whole list.
      continue
    }
  }
}

(@{ ok = $true; windows = @($out) } | ConvertTo-Json -Depth 4 -Compress)
