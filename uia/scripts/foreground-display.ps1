#Requires -Version 5.1
<#
  Reports the rectangle of the screen where the foreground window is. Used as
  the default when the user asks for "a print da tela" on a multi-monitor
  setup: the screen in use, not necessarily the first one.
  The center point identifies the display in the Node side.
  Output: single compressed JSON line { ok, left, top, right, bottom, centerX, centerY, errorCode?, error? }
#>
param()

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path $PSScriptRoot 'uia-common.ps1')
Import-MomaiUiaNative

# Physical pixels, like the capture scripts, so the rect matches the display list.
try { [void][Win32Input]::SetProcessDPIAware() } catch {}

$result = @{ ok = $false }
try {
  $handle = [Win32Input]::GetForegroundWindow()
  if ($handle -eq [IntPtr]::Zero) { throw 'no_foreground: no foreground window' }
  $rect = New-Object Win32Input+RECT
  if (-not [Win32Input]::GetWindowRect($handle, [ref]$rect)) { throw 'window_gone: GetWindowRect failed' }
  if ($rect.Right -le $rect.Left -or $rect.Bottom -le $rect.Top) { throw 'window_gone: foreground window has no size' }
  $result = @{
    ok = $true
    left = $rect.Left
    top = $rect.Top
    right = $rect.Right
    bottom = $rect.Bottom
    centerX = [int](($rect.Left + $rect.Right) / 2)
    centerY = [int](($rect.Top + $rect.Bottom) / 2)
  }
} catch {
  $rawMessage = [string]$_.Exception.Message
  $err = Get-UiaErrorCode $rawMessage
  $result = @{ ok = $false; errorCode = [string]$err.code; error = $rawMessage }
}

($result | ConvertTo-Json -Compress)
