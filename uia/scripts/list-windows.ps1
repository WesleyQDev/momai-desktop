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
Import-MomaiUiaNative
try { [Win32Input]::SetProcessDPIAware() | Out-Null } catch {}

$out = @()
$seen = @{}
try {
  $handles = [Win32Input]::EnumVisibleWindowHandles()
  foreach ($hPtr in $handles) {
    try {
      $handle = [long]$hPtr
      if ($handle -eq 0 -or $seen.ContainsKey($handle)) { continue }
      $title = Limit-UiaText ([string][Win32Input]::GetWindowTitleText($hPtr)) 300
      if (-not $title) { continue }
      [uint32]$procId = 0
      [Win32Input]::GetWindowThreadProcessId($hPtr, [ref]$procId) | Out-Null
      if ($procId -eq 0) { continue }
      $app = ''
      try {
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($null -ne $proc) { $app = [string]$proc.ProcessName }
      } catch {}
      if (-not $app) { continue }
      $seen[$handle] = $true
      $out += @{
        hwnd  = $handle
        title = $title
        app   = $app
      }
    } catch {
      # A window closing mid-enumeration must not abort the whole list.
      continue
    }
  }
} catch {
  $rawMessage = [string]$_.Exception.Message
  (@{ ok = $false; errorCode = 'window_enumeration_failed'; error = "window_enumeration_failed: $rawMessage" } | ConvertTo-Json -Compress)
  return
}

(@{ ok = $true; windows = @($out) } | ConvertTo-Json -Depth 4 -Compress)
