#Requires -Version 5.1
<#
  Dumps the Windows UI Automation tree as a single compressed JSON line.
  Output: { ok, errorCode?, error?, windowTitle, appName, hwnd, boundStale,
            truncated, nodes: [...] }
  Each node: { control, controlLocal, name, automationId, rect, enabled,
               offscreen, depth, path, patterns }
  Fails closed when a bound handle no longer resolves or when active scope
  has no foreground window.
#>
param(
  [string]$Scope = 'active',
  [int]$MaxDepth = 16,
  [int]$MaxNodes = 400,
  [long]$Hwnd = 0
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
. (Join-Path $PSScriptRoot 'uia-common.ps1')
Import-MomaiUiaNative
try { [Win32Input]::SetProcessDPIAware() | Out-Null } catch {}

$MaxDepth = Clamp-UiaInt $MaxDepth 7 0 16
$MaxNodes = Clamp-UiaInt $MaxNodes 400 1 1000
$script:boundStale = $false

# NOTE: pattern support is probed only on the single acted element inside
# invoke-uia.ps1 - probing 5 patterns per dumped node was the slowest part
# of every snapshot (COM exceptions are expensive).

try {
  if ($Hwnd -lt 0) {
    throw 'invalid_payload: window handle must be a positive integer.'
  }
  $root = $null
  $rootIsDesktop = $false
  if ($Hwnd -gt 0) {
    # Window-bound read: the caller's window, not whatever owns the
    # foreground (the user may have clicked elsewhere mid-task).
    if (-not [Win32Input]::IsWindow([IntPtr]$Hwnd)) {
      $script:boundStale = $true
      throw 'window_gone: the bound window no longer exists.'
    }
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$Hwnd)
    } catch { $root = $null }
    if ($null -eq $root) {
      $script:boundStale = $true
      throw 'window_gone: the bound window no longer exists.'
    }
  } elseif ($Scope -eq 'desktop') {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $rootIsDesktop = $true
  } else {
    $fg = [Win32Input]::GetForegroundWindow()
    if ($fg -eq [IntPtr]::Zero) {
      throw 'no_foreground: there is no foreground window to read.'
    }
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg)
    } catch { $root = $null }
    if ($null -eq $root) {
      throw 'no_foreground: could not read the foreground window.'
    }
  }

  $tree = Get-CompactTree $root $MaxDepth $MaxNodes -IncludeRoot:$rootIsDesktop
  $result = @{
    ok          = $true
    windowTitle = $tree.windowTitle
    appName     = $tree.appName
    hwnd        = $tree.hwnd
    boundStale  = [bool]$script:boundStale
    truncated   = [bool]$tree.truncated
    nodes       = @($tree.nodes)
  }
  $result | ConvertTo-Json -Depth 12 -Compress
} catch {
  $rawMessage = [string]$_.Exception.Message
  $err = Get-UiaErrorCode $rawMessage
  @{
    ok         = $false
    errorCode  = [string]$err.code
    error      = $rawMessage
    boundStale = [bool]$script:boundStale
  } | ConvertTo-Json -Compress
}
