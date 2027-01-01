#Requires -Version 5.1
<#
  Locates a UIA element and performs one action, in a single session.
  Modes (via -PayloadJson or UTF-8 JSON on stdin):
    path mode: { path, action, text, key, rect?, name?, app?, hwnd? }
    find mode: { findName, findRole?, action, text?, submit?, key?, hwnd?, app? }
      walks once, acts on the live match immediately (no stale refs),
      and returns the fresh tree - one process instead of dump+invoke+dump.
    action: invoke | click | setvalue | sendkeys | press | winsearch | gotourl | focuswindow
  Flags: returnTree (path mode also returns the fresh tree), backgroundOnly.
  Output: single compressed JSON line
    { ok, action, method?, delivery?, name?, errorCode?, error?, nodes?,
      windowTitle?, appName?, hwnd?, boundStale?, truncated? }
  Bound window handles fail closed: when the handle no longer resolves the
  script returns window_gone/bound_stale instead of searching or acting on
  the foreground window.
#>
param(
  [string]$PayloadJson = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
. (Join-Path $PSScriptRoot 'uia-common.ps1')
Import-MomaiUiaNative
try { [Win32Input]::SetProcessDPIAware() | Out-Null } catch {}

$script:boundStale = $false
$script:bindHwnd = 0
$script:userGuardStarted = $false
$script:userGuardStopped = $false
$script:userGuardRequired = $false
$script:userInterrupted = $false
$script:lastFindMatchCount = 0
$script:lastPatternErrors = @()

function Start-ActionInputGuard {
  if ($script:userGuardStarted) { return }
  $script:userGuardStarted = Start-UiaInputGuard
  $script:userGuardStopped = $false
  $script:userInterrupted = $false
}

function Stop-ActionInputGuard {
  if (-not $script:userGuardStarted -or $script:userGuardStopped) {
    return $script:userInterrupted
  }
  $script:userGuardStopped = $true
  $was = Stop-UiaInputGuard
  if ($was) { $script:userInterrupted = $true }
  return $script:userInterrupted
}

function Test-ActionInterrupted {
  if ($script:userInterrupted) { return $true }
  return (Test-UiaUserInput)
}

function Assert-NoUserInput {
  $script:userGuardRequired = $true
  if (-not $script:userGuardStarted) {
    throw 'user_guard_unavailable: user input preemption guard could not start; refusing foreground input.'
  }
  if (Test-ActionInterrupted) {
    $script:userInterrupted = $true
    throw 'user_interrupted: user input detected; stopped immediately and left control with the user.'
  }
}

function Assert-ActionTarget {
  param($TargetHwnd)
  Assert-NoUserInput
  if ($null -ne $TargetHwnd -and [IntPtr]$TargetHwnd -ne [IntPtr]::Zero) {
    $fg = [IntPtr]::Zero
    try { $fg = [Win32Input]::GetForegroundWindow() } catch {}
    if (-not (Test-HwndRelation $fg ([IntPtr]$TargetHwnd))) {
      $script:userInterrupted = $true
      throw 'user_interrupted: target window lost the foreground; stopped immediately and left focus with the user.'
    }
  }
}

function Send-TextPreemptible {
  param([string]$Text, $TargetHwnd)
  $s = [string]$Text
  if (-not $s) { return }
  $chunks = @(Get-UiaTextChunks $s 24)
  foreach ($chunk in $chunks) {
    Assert-ActionTarget -TargetHwnd $TargetHwnd
    [System.Windows.Forms.SendKeys]::SendWait((ConvertTo-SendKeysLiteral $chunk))
  }
  Assert-ActionTarget -TargetHwnd $TargetHwnd
}

function Restore-InputContextIfSafe {
  param($Context)
  if (Test-ActionInterrupted) {
    $script:userInterrupted = $true
    return $false
  }
  return (Restore-InputContext $Context)
}

function New-UiaFailure {
  param([string]$Code, [string]$Message, [switch]$BoundStale)
  $text = [string]$Message
  if ($text -notmatch ('^' + [regex]::Escape($Code) + ':')) {
    $text = "${Code}: $Message"
  }
  return @{
    ok         = $false
    errorCode  = $Code
    error      = $text
    boundStale = [bool]$BoundStale
  }
}

function Find-Child {
  param($Parent, $Segment)
  $walker = Get-ControlWalker
  $matches = @()
  try {
    $child = $walker.GetFirstChild($Parent)
    while ($null -ne $child) {
      $cName = ''
      $cControl = ''
      $cAutoId = ''
      try {
        $cName = Limit-UiaText ([string]$child.Current.Name) $script:MomaiUiaMaxNameLength
        $cControl = Get-ControlKey $child
        $cAutoId = Limit-UiaText ([string]$child.Current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
      } catch {}
      $match = $true
      if ($Segment.automationId -and $Segment.automationId -ne '') {
        if ($cAutoId -ne $Segment.automationId) { $match = $false }
      }
      if ($match -and $Segment.name -and $Segment.name -ne '') {
        if ($cName -ne $Segment.name) { $match = $false }
      }
      if ($match -and $Segment.control -and $Segment.control -ne '') {
        if ($cControl -ne $Segment.control) { $match = $false }
      }
      if ($match) { $matches += $child }
      try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
    }
  } catch {}
  $script:lastFindMatchCount = $matches.Count
  if ($matches.Count -eq 0) { return $null }
  $idx = 0
  try { $idx = [int]$Segment.index } catch { $idx = 0 }
  if ($idx -lt 0 -or $idx -ge $matches.Count) { return $null }
  return $matches[$idx]
}

function Activate-TargetWindow {
  param($Hwnd)
  if ($Hwnd -eq [IntPtr]::Zero) { return }
  try {
    if ([Win32Input]::IsIconic($Hwnd)) {
      [Win32Input]::ShowWindow($Hwnd, 9) | Out-Null
      Start-Sleep -Milliseconds 80
    }
    # Bypass Windows Foreground Lock by pulsing a zero keybd_event
    [Win32Input]::keybd_event(0, 0, 0, [UIntPtr]::Zero)
    [Win32Input]::BringWindowToTop($Hwnd) | Out-Null
    [Win32Input]::SetForegroundWindow($Hwnd) | Out-Null
    Start-Sleep -Milliseconds 120
  } catch {}
}

function Assert-TargetForeground {
  param($TargetHwnd)
  $target = [IntPtr]$TargetHwnd
  if ($target -eq [IntPtr]::Zero) {
    throw 'background_occluded: could not identify the target window handle to verify the foreground. Take a new desktop_snapshot and retry.'
  }
  $fg = [IntPtr]::Zero
  try { $fg = [Win32Input]::GetForegroundWindow() } catch {}
  if (Test-HwndRelation $fg $target) { return }
  # Try active bring-forward once.
  Activate-TargetWindow $target
  try { $fg = [Win32Input]::GetForegroundWindow() } catch {}
  if (Test-HwndRelation $fg $target) { return }
  throw 'background_occluded: the target window is not in the foreground (another window may cover it or the user clicked elsewhere). Bring it forward and retry - never click or type blind.'
}

function Assert-ForegroundApp {
  param([string]$ExpectedApp, $TargetHwnd)
  $expected = [string]$ExpectedApp
  $target = [IntPtr]::Zero
  if ($null -ne $TargetHwnd) { $target = [IntPtr]$TargetHwnd }
  if ($target -ne [IntPtr]::Zero) {
    Assert-TargetForeground $target
  }
  $fgHwnd = [IntPtr]::Zero
  try { $fgHwnd = [Win32Input]::GetForegroundWindow() } catch {}
  if ($target -ne [IntPtr]::Zero -and -not (Test-HwndRelation $fgHwnd $target)) {
    throw 'background_occluded: the target window is not in the foreground (another window may cover it or the user clicked elsewhere). Bring it forward and retry - never click or type blind.'
  }
  $fgProc = ''
  try {
    $fgPid = 0
    [void][Win32Input]::GetWindowThreadProcessId($fgHwnd, [ref]$fgPid)
    $proc = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
    if ($null -ne $proc) { $fgProc = [string]$proc.ProcessName }
  } catch {}
  if ($fgProc -eq '') {
    throw 'foreground_changed: Could not verify the foreground window; refusing a blind click.'
  }
  # Background services like GameInputSvc match; UWP frames are verified by
  # the bound handle relationship above before accepting ApplicationFrameHost.
  if ($fgProc.ToLower() -eq 'gameinputsvc') { return }
  if ($expected -eq '') {
    if ($target -ne [IntPtr]::Zero) { return }
    throw 'foreground_changed: no expected app or bound window handle to verify the foreground window.'
  }
  $expectedLower = $expected.ToLower()
  $fgLower = $fgProc.ToLower()
  if ($expectedLower -eq 'applicationframehost' -or $fgLower -eq 'applicationframehost') {
    if ($target -ne [IntPtr]::Zero) { return }
    throw 'foreground_changed: could not verify the foreground window (ambiguous host process); take a new desktop_snapshot and retry.'
  }
  if ($fgLower -ne $expectedLower) {
    throw "foreground_changed: A janela ativa mudou para '$fgProc' (esperava '$expected'). Tire outro desktop_snapshot."
  }
}

function Assert-RectTarget {
  param($HwndValue, $Rect)
  $hwnd = [IntPtr][long]$HwndValue
  if ($hwnd -eq [IntPtr]::Zero) {
    throw 'window_gone: a rect fallback requires a bound window handle. Take a new desktop_snapshot and retry.'
  }
  if (-not [Win32Input]::IsWindow($hwnd)) {
    $script:boundStale = $true
    throw 'window_gone: the bound window no longer exists.'
  }
  Assert-TargetForeground $hwnd
  $winRect = New-Object Win32Input+RECT
  if (-not [Win32Input]::GetWindowRect($hwnd, [ref]$winRect)) {
    $script:boundStale = $true
    throw 'window_gone: the bound window no longer exists.'
  }
  $cx = [int]$Rect.x + [int]($Rect.w / 2)
  $cy = [int]$Rect.y + [int]($Rect.h / 2)
  if ($cx -lt $winRect.Left -or $cx -ge $winRect.Right -or $cy -lt $winRect.Top -or $cy -ge $winRect.Bottom) {
    throw 'background_occluded: the target rectangle is outside the bound window. Take a new desktop_snapshot and retry.'
  }
  $pt = New-Object Win32Input+POINT
  $pt.X = $cx
  $pt.Y = $cy
  $hit = [Win32Input]::WindowFromPoint($pt)
  if ($hit -eq [IntPtr]::Zero -or -not (Test-HwndRelation $hit $hwnd)) {
    throw 'background_occluded: the target area is covered by another window. Bring it forward and take a new desktop_snapshot.'
  }
  return @{ x = $cx; y = $cy }
}

function Assert-BoundWindowMatches {
  param($TargetHwnd)
  if ($script:bindHwnd -le 0) { return }
  $target = [IntPtr]$TargetHwnd
  if ($target -eq [IntPtr]::Zero) {
    throw 'background_occluded: could not identify the target window handle. Take a new desktop_snapshot and retry.'
  }
  if (-not (Test-HwndRelation $target ([IntPtr]$script:bindHwnd))) {
    $script:boundStale = $true
    throw 'window_gone: the target element belongs to a different window than the bound snapshot.'
  }
}

function Focus-Window {
  param($Element)
  $walker = Get-ControlWalker
  $cur = $Element
  $window = $null
  for ($i = 0; $i -lt 20 -and $null -ne $cur; $i++) {
    $ct = ''
    try { $ct = [string]$cur.Current.ControlType.ProgrammaticName } catch {}
    if ($ct -match 'ControlType\.Window') { $window = $cur; break }
    try { $cur = $walker.GetParent($cur) } catch { $cur = $null }
  }
  if ($null -eq $window) { return [IntPtr]::Zero }
  try {
    $hwnd = [IntPtr]$window.GetCurrentPropertyValue(
      [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty)
    if ($hwnd -eq [IntPtr]::Zero) { return [IntPtr]::Zero }
    Activate-TargetWindow $hwnd
    return $hwnd
  } catch { return [IntPtr]::Zero }
}

function Save-InputContext {
  # Snapshot the real cursor and foreground window so a foreground fallback
  # can give them back afterwards. Best effort: never fails the action.
  $ctx = @{ x = $null; y = $null; hwnd = [IntPtr]::Zero }
  try {
    $pt = New-Object Win32Input+POINT
    if ([Win32Input]::GetCursorPos([ref]$pt)) { $ctx.x = $pt.X; $ctx.y = $pt.Y }
  } catch {}
  try { $ctx.hwnd = [Win32Input]::GetForegroundWindow() } catch {}
  return $ctx
}

function Restore-InputContext {
  param($Context)
  if ($null -eq $Context) { return $false }
  $ok = $true
  try {
    if ($null -ne $Context.hwnd -and $Context.hwnd -ne [IntPtr]::Zero) {
      [Win32Input]::SetForegroundWindow($Context.hwnd) | Out-Null
    }
  } catch { $ok = $false }
  try {
    if ($null -ne $Context.x -and $null -ne $Context.y) {
      [Win32Input]::SetCursorPos([int]$Context.x, [int]$Context.y) | Out-Null
    }
  } catch { $ok = $false }
  return $ok
}

function Get-WindowHwnd {
  param($Element)
  # Target window handle without touching focus (read-only walk).
  $walker = Get-ControlWalker
  $cur = $Element
  for ($i = 0; $i -lt 20 -and $null -ne $cur; $i++) {
    $ct = ''
    try { $ct = [string]$cur.Current.ControlType.ProgrammaticName } catch {}
    if ($ct -match 'ControlType\.Window') {
      try {
        return [IntPtr]$cur.GetCurrentPropertyValue(
          [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty)
      } catch { return [IntPtr]::Zero }
    }
    try { $cur = $walker.GetParent($cur) } catch { $cur = $null }
  }
  return [IntPtr]::Zero
}

function Invoke-Click {
  param($Element, [bool]$NoForeground, [string]$NoForegroundError)
  $script:lastPatternErrors = @()
  try {
    $pat = $null
    if ($Element.TryGetCurrentPattern(
        [System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
      $pat.Invoke()
      return @{ method = 'invoke'; delivery = 'background' }
    }
  } catch { $script:lastPatternErrors += ("invoke:" + [string]$_.Exception.Message) }
  try {
    $pat = $null
    if ($Element.TryGetCurrentPattern(
        [System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
      $pat.Select()
      return @{ method = 'select'; delivery = 'background' }
    }
  } catch { $script:lastPatternErrors += ("select:" + [string]$_.Exception.Message) }
  try {
    $pat = $null
    if ($Element.TryGetCurrentPattern(
        [System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
      $pat.Toggle()
      return @{ method = 'toggle'; delivery = 'background' }
    }
  } catch { $script:lastPatternErrors += ("toggle:" + [string]$_.Exception.Message) }
  # Mouse fallback needs the real cursor on the right window: only now
  # disturb focus, never for the pattern paths above. The previous cursor
  # and foreground window are restored right after the click.
  if ($NoForeground) { throw $NoForegroundError }
  Assert-NoUserInput
  $savedCtx = Save-InputContext
  $targetHwnd = Focus-Window $Element
  if ($targetHwnd -eq [IntPtr]::Zero) {
    Restore-InputContextIfSafe $savedCtx | Out-Null
    throw 'background_occluded: could not identify the target window handle for clicking. Take a new desktop_snapshot and retry.'
  }
  try { Assert-BoundWindowMatches $targetHwnd } catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
  try { $Element.SetFocus() } catch {}
  Start-Sleep -Milliseconds 100
  try { Assert-ActionTarget -TargetHwnd $targetHwnd }
  catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
  $r = $Element.Current.BoundingRectangle
  $cx = [int]($r.X + $r.Width / 2)
  $cy = [int]($r.Y + $r.Height / 2)
  Assert-ActionTarget -TargetHwnd $targetHwnd
  [Win32Input]::SetCursorPos($cx, $cy) | Out-Null
  Start-Sleep -Milliseconds 60
  [Win32Input]::mouse_event(
    [Win32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [Win32Input]::mouse_event(
    [Win32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
  $restored = Restore-InputContextIfSafe $savedCtx
  return @{ method = 'mouse'; delivery = 'foreground'; restored = [bool]$restored }
}

function Invoke-Type {
  param($Element, [string]$Text, [bool]$Submit, [bool]$NoForeground, [string]$NoForegroundError)
  $pat = $null
  $hasValue = $false
  try {
    $hasValue = $Element.TryGetCurrentPattern(
      [System.Windows.Automation.ValuePattern]::Pattern, [ref]$pat)
  } catch { $hasValue = $false }
  if ($hasValue) {
    $valueSet = $false
    $savedFocusCtx = $null
    try {
      try {
        $pat.SetValue([string]$Text)
        $valueSet = $true
      } catch {
        # Some providers need focus before accepting a value.
        if ($NoForeground) { throw $NoForegroundError }
        Assert-NoUserInput
        $savedFocusCtx = Save-InputContext
        $targetHwnd = Focus-Window $Element
        if ($targetHwnd -eq [IntPtr]::Zero) {
          throw 'background_occluded: could not identify the target window handle for typing. Take a new desktop_snapshot and retry.'
        }
        Assert-BoundWindowMatches $targetHwnd
        try { $Element.SetFocus() } catch {}
        Start-Sleep -Milliseconds 100
        Assert-ActionTarget -TargetHwnd $targetHwnd
        $pat.SetValue([string]$Text)
        $valueSet = $true
      }
      if ($valueSet) {
        $delivery = 'background'
        if ($null -ne $savedFocusCtx) { $delivery = 'foreground' }
        if ($Submit) {
          Assert-NoUserInput
          Start-Sleep -Milliseconds 80
          $submitHwnd = Get-WindowHwnd $Element
          $submitFg = [IntPtr]::Zero
          try { $submitFg = [Win32Input]::GetForegroundWindow() } catch {}
          if ($submitHwnd -eq [IntPtr]::Zero) {
            throw 'background_occluded: could not identify the target window handle for submit. Take a new desktop_snapshot and retry.'
          }
          if (-not (Test-HwndRelation $submitFg $submitHwnd)) {
            if ($NoForeground) { throw $NoForegroundError }
            $savedSubmitCtx = $savedFocusCtx
            $ownsSubmitCtx = $false
            if ($null -eq $savedSubmitCtx) {
              $savedSubmitCtx = Save-InputContext
              $ownsSubmitCtx = $true
            }
            try {
              $focusHwnd = Focus-Window $Element
              if ($focusHwnd -eq [IntPtr]::Zero) {
                throw 'background_occluded: could not identify the target window handle for submit. Take a new desktop_snapshot and retry.'
              }
              Assert-BoundWindowMatches $focusHwnd
              try { $Element.SetFocus() } catch {}
              Start-Sleep -Milliseconds 100
              Assert-ActionTarget -TargetHwnd $focusHwnd
              Assert-ActionTarget -TargetHwnd $focusHwnd
              [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
              $submitRestored = Restore-InputContextIfSafe $savedSubmitCtx
            } finally {
              if ($ownsSubmitCtx) { Restore-InputContextIfSafe $savedSubmitCtx | Out-Null }
            }
            return @{ method = 'value-submit'; delivery = 'foreground'; restored = [bool]$submitRestored }
          }
          if ($NoForeground) { throw $NoForegroundError }
          Assert-ActionTarget -TargetHwnd $submitHwnd
          Assert-ActionTarget -TargetHwnd $submitHwnd
          [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        }
        return @{ method = 'value'; delivery = $delivery }
      }
    } finally {
      if ($null -ne $savedFocusCtx) { Restore-InputContextIfSafe $savedFocusCtx | Out-Null }
    }
  }
  # Keystroke fallback needs focus on the right window. It only runs when the
  # ValuePattern was absent or never set a value (no retyping after submit).
  if ($NoForeground) { throw $NoForegroundError }
  Assert-NoUserInput
  $savedCtx = Save-InputContext
  $targetHwnd = Focus-Window $Element
  if ($targetHwnd -eq [IntPtr]::Zero) {
    Restore-InputContextIfSafe $savedCtx | Out-Null
    throw 'background_occluded: could not identify the target window handle for typing. Take a new desktop_snapshot and retry.'
  }
  try { Assert-BoundWindowMatches $targetHwnd } catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
  try { $Element.SetFocus() } catch {}
  Start-Sleep -Milliseconds 120
  try { Assert-ActionTarget -TargetHwnd $targetHwnd }
  catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
  Send-TextPreemptible -Text ([string]$Text) -TargetHwnd $targetHwnd
  if ($Submit) {
    Assert-ActionTarget -TargetHwnd $targetHwnd
    Start-Sleep -Milliseconds 80
    Assert-ActionTarget -TargetHwnd $targetHwnd
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  }
  $restored = Restore-InputContextIfSafe $savedCtx
  return @{ method = 'sendkeys'; delivery = 'foreground'; restored = [bool]$restored }
}

function Invoke-Paste {
  param($Element, $Rect, $TargetHwnd, [string]$Text, [string]$App, [bool]$NoForeground, [string]$NoForegroundError, [bool]$Verify)
  if ($NoForeground) { throw $NoForegroundError }
  if (-not $Text) { throw 'invalid_payload: Empty paste text' }
  Assert-NoUserInput
  $savedCtx = Save-InputContext
  $savedText = ''
  $hadText = $false
  try {
    try {
      if ([System.Windows.Forms.Clipboard]::ContainsText()) {
        $savedText = [string][System.Windows.Forms.Clipboard]::GetText()
        $hadText = $true
      }
    } catch {}
    $hwnd = [IntPtr]::Zero
    $center = $null
    if ($null -ne $Element) {
      $control = ''
      try { $control = Get-ControlKey $Element } catch {}
      if ($control -eq 'edit' -and ([string]$Text -match "[\t\r\n]")) {
        throw 'unsupported_target: text with tabs or newlines cannot be typed into a single-line Edit field; target a grid cell (DataItem) or a multiline field (Document).'
      }
      $hwnd = Focus-Window $Element
      if ($hwnd -eq [IntPtr]::Zero) { $hwnd = Get-WindowHwnd $Element }
      if ($hwnd -eq [IntPtr]::Zero) {
        throw 'background_occluded: could not identify the target window handle for pasting. Take a new desktop_snapshot and retry.'
      }
      Assert-BoundWindowMatches $hwnd
      if ($control -eq 'dataitem' -or $control -eq 'listitem') {
        $r = $Element.Current.BoundingRectangle
        $center = @{ x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2) }
      } else {
        try { $Element.SetFocus() } catch {}
        Start-Sleep -Milliseconds 100
      }
    } else {
      $hwnd = [IntPtr][long]$TargetHwnd
      if ($hwnd -eq [IntPtr]::Zero) {
        throw 'background_occluded: could not identify the target window handle for pasting. Take a new desktop_snapshot and retry.'
      }
      if (-not [Win32Input]::IsWindow($hwnd)) {
        $script:boundStale = $true
        throw 'window_gone: the bound window no longer exists.'
      }
      $center = Assert-RectTarget $hwnd $Rect
      Assert-ForegroundApp $App $hwnd
    }
    if ($null -ne $center) {
      Assert-ActionTarget -TargetHwnd $hwnd
      [Win32Input]::SetCursorPos($center.x, $center.y) | Out-Null
      Start-Sleep -Milliseconds 60
      Assert-ActionTarget -TargetHwnd $hwnd
      [Win32Input]::mouse_event(
        [Win32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [Win32Input]::mouse_event(
        [Win32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 150
    }
    $setOk = $false
    for ($i = 0; $i -lt 8 -and -not $setOk; $i++) {
      Assert-ActionTarget -TargetHwnd $hwnd
      try {
        [System.Windows.Forms.Clipboard]::SetText([string]$Text)
        $setOk = $true
      } catch {
        Start-Sleep -Milliseconds 40
      }
    }
    if (-not $setOk) { throw 'clipboard_unavailable: could not write text to the clipboard.' }
    Start-Sleep -Milliseconds 80
    Assert-ActionTarget -TargetHwnd $hwnd
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 350
    Assert-ActionTarget -TargetHwnd $hwnd
    $verified = $false
    $verifiedLength = 0
    if ($Verify) {
      [System.Windows.Forms.SendKeys]::SendWait('^c')
      $copied = ''
      for ($i = 0; $i -lt 10 -and -not $copied; $i++) {
        Start-Sleep -Milliseconds 60
        Assert-ActionTarget -TargetHwnd $hwnd
        try {
          if ([System.Windows.Forms.Clipboard]::ContainsText()) {
            $candidate = [string][System.Windows.Forms.Clipboard]::GetText()
            if ($candidate -and $candidate.Trim() -ne '') { $copied = $candidate }
          }
        } catch {}
      }
      $verifiedLength = $copied.Length
      $normIn = ([string]$Text).Replace("`r`n", "`n").Replace("`r", "`n").Trim()
      $normOut = $copied.Replace("`r`n", "`n").Replace("`r", "`n").Trim()
      $inLines = @($normIn -split "`n" | Where-Object { $_.Trim() -ne '' })
      $outLines = @($normOut -split "`n" | Where-Object { $_.Trim() -ne '' })
      $inCols = 0
      foreach ($line in $inLines) {
        $n = @($line -split "`t").Count
        if ($n -gt $inCols) { $inCols = $n }
      }
      $outCols = 0
      foreach ($line in $outLines) {
        $n = @($line -split "`t").Count
        if ($n -gt $outCols) { $outCols = $n }
      }
      $exact = ($normOut -ne '' -and $normOut -eq $normIn)
      $shapeOk = ($inLines.Count -gt 0 -and $outLines.Count -eq $inLines.Count -and $outCols -eq $inCols)
      $verified = ($exact -or $shapeOk)
    }
    $clipboardRestored = $false
    try {
      if ($hadText) {
        [System.Windows.Forms.Clipboard]::SetText($savedText) | Out-Null
      } else {
        [System.Windows.Forms.Clipboard]::Clear() | Out-Null
      }
      $clipboardRestored = $true
    } catch {}
    $restored = Restore-InputContextIfSafe $savedCtx
    return @{
      method = 'clipboard-paste'
      delivery = 'foreground'
      restored = [bool]$restored
      clipboardRestored = [bool]$clipboardRestored
      pasteVerified = [bool]$verified
      verifiedLength = [int]$verifiedLength
    }
  } catch {
    try {
      if ($hadText) {
        [System.Windows.Forms.Clipboard]::SetText($savedText) | Out-Null
      } else {
        [System.Windows.Forms.Clipboard]::Clear() | Out-Null
      }
    } catch {}
    if (-not (Test-ActionInterrupted)) { Restore-InputContextIfSafe $savedCtx | Out-Null }
    throw
  }
}

try {
  $rawPayload = [string]$PayloadJson
  if (-not $rawPayload -or $rawPayload -eq '') {
    try {
      $reader = New-Object System.IO.StreamReader(
        [Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
      try { $rawPayload = $reader.ReadToEnd() } finally { $reader.Dispose() }
    } catch { $rawPayload = '' }
  }
  if (-not $rawPayload -or $rawPayload.Trim() -eq '') {
    throw 'invalid_payload: Empty payload'
  }
  if ([System.Text.Encoding]::UTF8.GetByteCount($rawPayload) -gt $script:MomaiUiaMaxPayloadBytes) {
    throw "payload_too_large: action payload exceeds $($script:MomaiUiaMaxPayloadBytes) bytes"
  }
  try {
    $payload = $rawPayload | ConvertFrom-Json
  } catch {
    throw 'invalid_payload: payload is not valid JSON'
  }
  if ($null -eq $payload) { throw 'invalid_payload: Empty payload' }
  $path = @($payload.path)
  $action = [string]$payload.action
  if (-not $action) { $action = 'invoke' }

  # Direct-coordinate actions need an explicit tree element or a fresh
  # rect: raw x/y without provenance is refused (no blind pixels).
  if ($action -eq 'mouse' -or $action -eq 'mousetype') {
    throw 'invalid_payload: Direct-coordinate actions were removed: use path/rect/focus flows.'
  }

  $bindHwnd = 0
  $rawHwnd = $payload.hwnd
  if ($null -ne $rawHwnd -and ([string]$rawHwnd).Trim() -ne '') {
    $parsedHwnd = 0L
    if (-not [long]::TryParse(([string]$rawHwnd).Trim(), [ref]$parsedHwnd) -or $parsedHwnd -lt 0) {
      throw 'invalid_payload: window handle must be a positive integer.'
    }
    $bindHwnd = $parsedHwnd
  }
  $script:bindHwnd = $bindHwnd

  if (($action -ne 'gotourl' -and $action -ne 'focuswindow' -and $action -ne 'winsearch') -and $path.Count -eq 0 -and [string]$payload.findName -eq '' -and [string]$payload.findRole -eq '') {
    throw 'invalid_payload: Empty element path'
  }

  $maxDepth = Clamp-UiaInt $payload.maxDepth 7 0 16
  $maxNodes = Clamp-UiaInt $payload.maxNodes 400 1 1000
  $returnTree = [bool]$payload.returnTree
  $findMode = ([string]$payload.findName -ne '' -or [string]$payload.findRole -ne '')

  # Guardrail contract: when the caller forbids the foreground
  # (backgroundOnly payload flag), background UIA patterns still run, but
  # every mouse/keystroke/focus fallback throws background_unavailable
  # instead of taking input. The runtime maps that error to a consent
  # request; the message avoids focus-smell words so no refocus is tried.
  $noForeground = [bool]$payload.backgroundOnly
  $noForegroundError = 'background_unavailable: this action needs mouse or keystrokes, which the guardrails forbid.'

  Start-ActionInputGuard
  $expectedInputTick = 0
  if ($null -ne $payload.expectedLastInputTick) {
    try { $expectedInputTick = [long]$payload.expectedLastInputTick } catch { $expectedInputTick = 0 }
  }
  if ($expectedInputTick -gt 0) {
    $currentInputTick = Get-UiaLastInputTick
    if ($currentInputTick -gt 0 -and $currentInputTick -ne $expectedInputTick) {
      $script:userInterrupted = $true
      throw 'user_interrupted: user input detected between actions; stopped before touching input.'
    }
  }

  $postTree = $null
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $el = $null
  $rectFallback = $null
  $actionRoot = $null
  if ($findMode) {
    # FIND MODE: locate by name/role in one walk, act immediately on the
    # live element (no stale refs possible), fresh tree comes back below.
    # A bound window handle scopes the walk to the task window instead of
    # the foreground one; an unresolvable bound handle fails closed.
    if ($bindHwnd -gt 0) {
      $boundPtr = [IntPtr]$bindHwnd
      $scoped = $null
      if ([Win32Input]::IsWindow($boundPtr)) {
        try {
          $scoped = [System.Windows.Automation.AutomationElement]::FromHandle($boundPtr)
        } catch { $scoped = $null }
      }
      if ($null -eq $scoped) {
        $script:boundStale = $true
        (New-UiaFailure 'window_gone' 'the bound window no longer exists.' -BoundStale | ConvertTo-Json -Compress)
        return
      }
      $actionRoot = $scoped
    } else {
      $fgHwnd = [Win32Input]::GetForegroundWindow()
      if ($fgHwnd -eq [IntPtr]::Zero) {
        (New-UiaFailure 'no_foreground' 'there is no foreground window to search.' | ConvertTo-Json -Compress)
        return
      }
      try {
        $actionRoot = [System.Windows.Automation.AutomationElement]::FromHandle($fgHwnd)
      } catch { $actionRoot = $null }
      if ($null -eq $actionRoot) {
        (New-UiaFailure 'no_foreground' 'could not read the foreground window.' | ConvertTo-Json -Compress)
        return
      }
    }
    $searchRoot = $actionRoot
    $pre = Get-CompactTree $searchRoot $maxDepth $maxNodes
    $best = Find-BestMatch $pre.pairs `
      (Remove-Diacritics ([string]$payload.findName)) `
      ((Remove-Diacritics ([string]$payload.findRole)) -replace '\s+', '') `
      $maxDepth
    if ($null -eq $best) {
      $missingError = "element_not_found: Elemento nao encontrado: '$([string]$payload.findName)'"
      (@{
        ok          = $false
        errorCode   = 'element_not_found'
        error       = $missingError
        nodes       = @($pre.nodes)
        windowTitle = $pre.windowTitle
        appName     = $pre.appName
        hwnd        = $pre.hwnd
        boundStale  = [bool]$script:boundStale
        truncated   = [bool]$pre.truncated
      } | ConvertTo-Json -Depth 12 -Compress)
      return
    }
    $el = $best.el
  } elseif ($action -eq 'gotourl' -or $action -eq 'focuswindow') {
    # Element-free actions: no tree walk, keys/focus target the window directly.
    $el = $null
  } else {
    # Path mode walks from the snapshot's own window when its handle rides
    # along (refs from a scoped snapshot stay resolvable even when the user
    # clicked elsewhere); an unresolvable bound handle fails closed.
    $walkRoot = $root
    if ($bindHwnd -gt 0) {
      $walkPtr = [IntPtr]$bindHwnd
      $scopedWalk = $null
      if ([Win32Input]::IsWindow($walkPtr)) {
        try {
          $scopedWalk = [System.Windows.Automation.AutomationElement]::FromHandle($walkPtr)
        } catch { $scopedWalk = $null }
      }
      if ($null -eq $scopedWalk) {
        $script:boundStale = $true
        (New-UiaFailure 'window_gone' 'the bound window no longer exists.' -BoundStale | ConvertTo-Json -Compress)
        return
      }
      $walkRoot = $scopedWalk
    }
    $actionRoot = $walkRoot
    try {
      $parent = $walkRoot
      foreach ($seg in $path) {
        $el = Find-Child $parent $seg
        if ($null -eq $el) { throw 'not_found' }
        $parent = $el
      }
    } catch {
      # Fresh-rect fallback: dynamic menus rebuild their tree constantly, so a
      # path walk can fail even seconds after the dump. A seconds-old rectangle
      # from a fresh snapshot still points at the right pixels, but it is only
      # used after verifying the bound window and the point under the rectangle.
      $r = $payload.rect
      if ($r -and $r.w -gt 0 -and $r.h -gt 0) {
        $rectFallback = @{ x = [int]$r.x; y = [int]$r.y; w = [int]$r.w; h = [int]$r.h }
        $el = $null
      } else {
        throw 'element_not_found: Elemento nao encontrado (a janela pode ter mudado)'
      }
    }
  }

  $name = ''
  if ($null -ne $el) {
    try { $name = Limit-UiaText ([string]$el.Current.Name) $script:MomaiUiaMaxNameLength } catch {}
  } elseif ($null -ne $rectFallback) {
    $name = Limit-UiaText ([string]$payload.name) $script:MomaiUiaMaxNameLength
  } elseif ($action -eq 'gotourl') {
    $name = [string]$payload.text
  } elseif ($action -eq 'focuswindow') {
    $name = "window $([string]$payload.hwnd)"
  }

  $info = $null
  if ($action -eq 'winsearch') {
    # Legacy fallback only: the runtime resolves Start apps directly and
    # launches via shell:AppsFolder. Simulating the Start menu steals focus,
    # so this path is foreground by definition and never bypasses guardrails.
    if ($noForeground) { throw $noForegroundError }
    $searchText = [string]$payload.text
    if (-not $searchText) { throw 'invalid_payload: Empty search text' }
    Assert-NoUserInput
    $savedCtx = Save-InputContext
    [System.Windows.Forms.SendKeys]::SendWait('^{ESC}')
    Start-Sleep -Milliseconds 700
    Assert-NoUserInput
    Send-TextPreemptible -Text $searchText
    Start-Sleep -Milliseconds 1200
    Assert-NoUserInput
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    Start-Sleep -Milliseconds 1000
    $restored = Restore-InputContextIfSafe $savedCtx
    $info = @{ method = 'winsearch'; delivery = 'foreground'; restored = [bool]$restored }
  } elseif ($action -eq 'gotourl') {
    # Element-free navigation: Ctrl+L focuses the address bar in any
    # browser (no locale-fragile name lookup), then the address is typed and
    # confirmed. Requires a verifiable bound window handle; never types into
    # whatever happens to be focused.
    if ($noForeground) { throw $noForegroundError }
    $gotoText = [string]$payload.text
    if (-not $gotoText) { throw 'invalid_payload: Empty URL' }
    if ($bindHwnd -le 0) {
      throw 'window_gone: gotourl requires a bound window handle; take a new desktop_snapshot and retry.'
    }
    $gh = [IntPtr]$bindHwnd
    $probe = $null
    if ([Win32Input]::IsWindow($gh)) {
      try {
        $probe = [System.Windows.Automation.AutomationElement]::FromHandle($gh)
      } catch { $probe = $null }
    }
    if ($null -eq $probe) {
      $script:boundStale = $true
      throw 'window_gone: the bound window no longer exists.'
    }
    $actionRoot = $probe
    Assert-NoUserInput
    try {
      if ([Win32Input]::IsIconic($gh)) {
        [Win32Input]::ShowWindow($gh, 9) | Out-Null
        Start-Sleep -Milliseconds 200
      }
      [Win32Input]::SetForegroundWindow($gh) | Out-Null
      Start-Sleep -Milliseconds 250
    } catch {}
    Assert-NoUserInput
    Assert-ForegroundApp ([string]$payload.app) $gh
    [System.Windows.Forms.SendKeys]::SendWait('^l')
    Start-Sleep -Milliseconds 600
    Assert-ActionTarget -TargetHwnd $gh
    Send-TextPreemptible -Text $gotoText -TargetHwnd $gh
    Start-Sleep -Milliseconds 300
    Assert-ActionTarget -TargetHwnd $gh
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    $info = @{ method = 'gotourl'; delivery = 'foreground' }
  } elseif ($action -eq 'focuswindow') {
    if ($noForeground) { throw $noForegroundError }
    # Brings a bound window back after focus was stolen mid-task (user
    # clicked elsewhere): restore when minimized, take the foreground,
    # and prove it before reporting ok. One shot, no retries here.
    if ($bindHwnd -le 0) { throw 'invalid_payload: Empty window handle' }
    $fh = [IntPtr]$bindHwnd
    $probe = $null
    if ([Win32Input]::IsWindow($fh)) {
      try {
        $probe = [System.Windows.Automation.AutomationElement]::FromHandle($fh)
      } catch { $probe = $null }
    }
    if ($null -eq $probe) {
      $script:boundStale = $true
      throw 'window_gone: the bound window no longer exists.'
    }
    $actionRoot = $probe
    Assert-NoUserInput
    Activate-TargetWindow $fh
    Assert-ActionTarget -TargetHwnd $fh
    $info = @{ method = 'focus'; delivery = 'foreground'; restored = $false }
  } elseif ($null -ne $rectFallback -and ($action -eq 'invoke' -or $action -eq 'click')) {
    if ($noForeground) { throw $noForegroundError }
    $center = Assert-RectTarget $bindHwnd $rectFallback
    Assert-ForegroundApp ([string]$payload.app) $bindHwnd
    Assert-NoUserInput
    $savedCtx = Save-InputContext
    $cx = $center.x
    $cy = $center.y
    [Win32Input]::SetCursorPos($cx, $cy) | Out-Null
    Start-Sleep -Milliseconds 60
    [Win32Input]::mouse_event(
      [Win32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [Win32Input]::mouse_event(
      [Win32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
    $restored = Restore-InputContextIfSafe $savedCtx
    $info = @{ method = 'mouse-rect'; delivery = 'foreground'; restored = [bool]$restored }
  } elseif ($null -ne $rectFallback) {
    if ($noForeground) { throw $noForegroundError }
    if ($action -eq 'paste') {
      $info = Invoke-Paste $null $rectFallback $bindHwnd ([string]$payload.text) ([string]$payload.app) $noForeground $noForegroundError ([bool]$payload.verifyPaste)
    } else {
      $center = Assert-RectTarget $bindHwnd $rectFallback
      Assert-ForegroundApp ([string]$payload.app) $bindHwnd
      # Focus the field with a click, then type into the verified foreground window.
      Assert-NoUserInput
      $savedCtx = Save-InputContext
      $cx = $center.x
      $cy = $center.y
      [Win32Input]::SetCursorPos($cx, $cy) | Out-Null
      Start-Sleep -Milliseconds 60
      [Win32Input]::mouse_event(
        [Win32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [Win32Input]::mouse_event(
        [Win32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 150
      Assert-ActionTarget -TargetHwnd $bindHwnd
      if ($action -eq 'press') {
        Assert-ActionTarget -TargetHwnd $bindHwnd
        [System.Windows.Forms.SendKeys]::SendWait([string]$payload.key)
      } else {
        Send-TextPreemptible -Text ([string]$payload.text) -TargetHwnd $bindHwnd
        if ([bool]$payload.submit) {
          Assert-ActionTarget -TargetHwnd $bindHwnd
          Start-Sleep -Milliseconds 80
          Assert-ActionTarget -TargetHwnd $bindHwnd
          [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        }
      }
      $restored = Restore-InputContextIfSafe $savedCtx
      $info = @{ method = 'sendkeys-rect'; delivery = 'foreground'; restored = [bool]$restored }
    }
  } else {
    switch ($action) {
      'invoke'   { $info = Invoke-Click $el $noForeground $noForegroundError }
      'click'    { $info = Invoke-Click $el $noForeground $noForegroundError }
      'setvalue' { $info = Invoke-Type $el ([string]$payload.text) ([bool]$payload.submit) $noForeground $noForegroundError }
      'sendkeys' { $info = Invoke-Type $el ([string]$payload.text) ([bool]$payload.submit) $noForeground $noForegroundError }
      'paste'    { $info = Invoke-Paste $el $null $bindHwnd ([string]$payload.text) ([string]$payload.app) $noForeground $noForegroundError ([bool]$payload.verifyPaste) }
      'press' {
        if ($noForeground) { throw $noForegroundError }
        Assert-NoUserInput
        $savedCtx = Save-InputContext
        $targetHwnd = Focus-Window $el
        if ($targetHwnd -eq [IntPtr]::Zero) {
          Restore-InputContextIfSafe $savedCtx | Out-Null
          throw 'background_occluded: could not identify the target window handle for pressing. Take a new desktop_snapshot and retry.'
        }
        try { Assert-BoundWindowMatches $targetHwnd } catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
        try { $el.SetFocus() } catch {}
        Start-Sleep -Milliseconds 100
        try { Assert-ActionTarget -TargetHwnd $targetHwnd }
        catch { Restore-InputContextIfSafe $savedCtx | Out-Null; throw }
        Assert-ActionTarget -TargetHwnd $targetHwnd
        [System.Windows.Forms.SendKeys]::SendWait([string]$payload.key)
        $restored = Restore-InputContextIfSafe $savedCtx
        $info = @{ method = 'sendkeys'; delivery = 'foreground'; restored = [bool]$restored }
      }
      default { throw "invalid_payload: Acao desconhecida: $action" }
    }
  }

  $actionInputTick = Get-UiaLastInputTick
  $interruptedAfterAction = Test-ActionInterrupted
  if (Stop-ActionInputGuard) { $interruptedAfterAction = $true }
  if ($interruptedAfterAction -and [string]$info.delivery -eq 'foreground') {
    $script:userInterrupted = $true
    throw 'user_interrupted: user input detected during the action; stopped immediately and left control with the user.'
  }

  if ($returnTree -or $findMode) {
    # Fresh tree in the SAME session: no second process, no stale refs.
    # Follows the same action root every branch used for the walk/action.
    $postRoot = $actionRoot
    if ($null -eq $postRoot) {
      $fgPost = [IntPtr]::Zero
      try { $fgPost = [Win32Input]::GetForegroundWindow() } catch {}
      if ($fgPost -ne [IntPtr]::Zero) {
        try { $postRoot = [System.Windows.Automation.AutomationElement]::FromHandle($fgPost) } catch { $postRoot = $null }
      }
      if ($null -eq $postRoot) { $postRoot = [System.Windows.Automation.AutomationElement]::RootElement }
    }
    $post = Get-CompactTree $postRoot $maxDepth $maxNodes
    $postTree = @{
      nodes       = @($post.nodes)
      windowTitle = $post.windowTitle
      appName     = $post.appName
      hwnd        = $post.hwnd
      boundStale  = [bool]$script:boundStale
      truncated   = [bool]$post.truncated
    }
  }

  $output = @{
    ok            = $true
    action        = $action
    method        = [string]$info.method
    delivery      = [string]$info.delivery
    name          = $name
    matchCount    = [int]$script:lastFindMatchCount
    hwnd          = 0
    boundStale    = [bool]$script:boundStale
    lastInputTick = [long]$actionInputTick
  }
  if ($script:lastPatternErrors.Count -gt 0) {
    $output.patternErrors = @($script:lastPatternErrors)
  }
  if ($null -ne $postTree -and $postTree.hwnd) { $output.hwnd = [long]$postTree.hwnd }
  if ($null -ne $info.restored) { $output.restored = [bool]$info.restored }
  if ($null -ne $info.pasteVerified) { $output.pasteVerified = [bool]$info.pasteVerified }
  if ($null -ne $info.verifiedLength) { $output.verifiedLength = [int]$info.verifiedLength }
  if ($null -ne $postTree) {
    $output.nodes = $postTree.nodes
    $output.windowTitle = $postTree.windowTitle
    $output.appName = $postTree.appName
    $output.truncated = $postTree.truncated
    ($output | ConvertTo-Json -Depth 12 -Compress)
  } else {
    ($output | ConvertTo-Json -Compress)
  }
} catch {
  $rawMessage = [string]$_.Exception.Message
  $err = Get-UiaErrorCode $rawMessage
  $interrupted = Test-ActionInterrupted
  if (Stop-ActionInputGuard) { $interrupted = $true }
  if ($script:userInterrupted -or $err.code -eq 'user_interrupted') {
    $script:userInterrupted = $true
    if ($err.code -ne 'user_interrupted') {
      $rawMessage = 'user_interrupted: user input detected; stopped immediately and left control with the user.'
    }
    @{
      ok            = $false
      errorCode     = 'user_interrupted'
      error         = $rawMessage
      boundStale    = [bool]$script:boundStale
      interrupted   = $true
      lastInputTick = (Get-UiaLastInputTick)
    } | ConvertTo-Json -Compress
  } else {
    @{
      ok            = $false
      errorCode     = [string]$err.code
      error         = $rawMessage
      boundStale    = [bool]$script:boundStale
      lastInputTick = (Get-UiaLastInputTick)
    } | ConvertTo-Json -Compress
  }
} finally {
  Stop-ActionInputGuard | Out-Null
}
