#Requires -Version 5.1
<#
  Shared helpers dot-sourced by the UIA PowerShell scripts.
  Kept ASCII-only on purpose: Windows PowerShell 5.1 needs a BOM to parse
  non-ASCII UTF-8 source, and avoiding non-ASCII here removes that trap.
#>

$script:MomaiUiaInteractiveControls = @(
  'button', 'checkbox', 'radiobutton', 'combobox', 'edit', 'list',
  'listitem', 'menu', 'menuitem', 'menubar', 'tab', 'tabitem', 'tree',
  'treeitem', 'hyperlink', 'splitbutton', 'slider', 'spinner', 'thumb',
  'scrollbar', 'toolbar', 'window', 'document', 'pane'
)

$script:MomaiUiaMaxNameLength = 200
$script:MomaiUiaMaxAutomationIdLength = 120
$script:MomaiUiaMaxControlLocalLength = 60
$script:MomaiUiaMaxPayloadBytes = 65536

$script:MomaiUiaNativeSource = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class Win32Input {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG {
    public IntPtr hwnd;
    public uint message;
    public IntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int ptX;
    public int ptY;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct KBDLLHOOKSTRUCT {
    public uint vkCode;
    public uint scanCode;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct MSLLHOOKSTRUCT {
    public POINT pt;
    public uint mouseData;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
  }
  public delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
  [DllImport("user32.dll")]
  public static extern bool UnhookWindowsHookEx(IntPtr hhk);
  [DllImport("user32.dll")]
  public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
  [DllImport("user32.dll")]
  public static extern bool TranslateMessage(ref MSG lpMsg);
  [DllImport("user32.dll")]
  public static extern IntPtr DispatchMessage(ref MSG lpMsg);
  [DllImport("user32.dll")]
  public static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr GetModuleHandle(string lpModuleName);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP = 0x0004;
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")]
  public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")]
  public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")]
  public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  public const int GWL_EXSTYLE = -20;
  public const int WS_EX_TOOLWINDOW = 0x00000080;

  public static IntPtr[] EnumVisibleWindowHandles() {
    var handles = new System.Collections.Generic.List<IntPtr>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      try {
        if (!IsWindowVisible(hWnd)) return true;
        int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
        if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;
        if (GetWindowTextLength(hWnd) <= 0) return true;
        handles.Add(hWnd);
      } catch {}
      return true;
    }, IntPtr.Zero);
    return handles.ToArray();
  }

  public static string GetWindowTitleText(IntPtr hWnd) {
    try {
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return "";
      var sb = new System.Text.StringBuilder(len + 1);
      int copied = GetWindowText(hWnd, sb, sb.Capacity);
      return copied > 0 ? sb.ToString(0, copied) : "";
    } catch { return ""; }
  }

  private static readonly object GuardLock = new object();
  private static readonly ManualResetEvent GuardReady = new ManualResetEvent(false);
  private static Thread GuardThread;
  private static uint GuardThreadId;
  private static IntPtr KeyboardHook = IntPtr.Zero;
  private static IntPtr MouseHook = IntPtr.Zero;
  private static HookProc KeyboardProcRef;
  private static HookProc MouseProcRef;
  private static volatile bool GuardRunning;
  private static volatile bool GuardStop;
  private static volatile bool GuardInterrupted;
  private static int GuardReason;

  public static uint GetLastInputTick() {
    try {
      LASTINPUTINFO info = new LASTINPUTINFO();
      info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
      if (!GetLastInputInfo(ref info)) return 0;
      return info.dwTime;
    } catch { return 0; }
  }

  public static bool IsUserInterrupted() {
    return GuardInterrupted;
  }

  public static int GetInterruptReason() {
    return GuardReason;
  }

  public static bool StartInputGuard() {
    lock (GuardLock) {
      if (GuardRunning) return true;
      GuardInterrupted = false;
      GuardReason = 0;
      GuardStop = false;
      GuardReady.Reset();
      GuardThread = new Thread(GuardThreadProc);
      GuardThread.IsBackground = true;
      GuardThread.Start();
      GuardReady.WaitOne(2000);
      if (KeyboardHook == IntPtr.Zero || MouseHook == IntPtr.Zero) {
        GuardStop = true;
        if (GuardThreadId != 0) PostThreadMessage(GuardThreadId, 0x0012, IntPtr.Zero, IntPtr.Zero);
        try { GuardThread.Join(800); } catch {}
        if (KeyboardHook != IntPtr.Zero) { UnhookWindowsHookEx(KeyboardHook); KeyboardHook = IntPtr.Zero; }
        if (MouseHook != IntPtr.Zero) { UnhookWindowsHookEx(MouseHook); MouseHook = IntPtr.Zero; }
        GuardThreadId = 0;
        GuardThread = null;
        return false;
      }
      GuardRunning = true;
      return true;
    }
  }

  public static bool StopInputGuard() {
    bool interrupted;
    lock (GuardLock) {
      interrupted = GuardInterrupted;
      if (GuardRunning) {
        GuardStop = true;
        uint tid = GuardThreadId;
        if (tid != 0) PostThreadMessage(tid, 0x0012, IntPtr.Zero, IntPtr.Zero);
        Thread thread = GuardThread;
        if (thread != null && thread.IsAlive) {
          try { thread.Join(1200); } catch {}
        }
        GuardRunning = false;
        GuardThreadId = 0;
        GuardThread = null;
      }
    }
    return interrupted;
  }

  private static void GuardThreadProc() {
    try {
      GuardThreadId = GetCurrentThreadId();
      KeyboardProcRef = new HookProc(KeyboardHookCallback);
      MouseProcRef = new HookProc(MouseHookCallback);
      IntPtr module = GetModuleHandle(null);
      KeyboardHook = SetWindowsHookEx(13, KeyboardProcRef, module, 0);
      MouseHook = SetWindowsHookEx(14, MouseProcRef, module, 0);
    } catch {
      KeyboardHook = IntPtr.Zero;
      MouseHook = IntPtr.Zero;
    }
    GuardReady.Set();
    if (KeyboardHook == IntPtr.Zero || MouseHook == IntPtr.Zero) return;
    try {
      MSG msg;
      while (!GuardStop && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
        TranslateMessage(ref msg);
        DispatchMessage(ref msg);
      }
    } catch {}
    if (KeyboardHook != IntPtr.Zero) { UnhookWindowsHookEx(KeyboardHook); KeyboardHook = IntPtr.Zero; }
    if (MouseHook != IntPtr.Zero) { UnhookWindowsHookEx(MouseHook); MouseHook = IntPtr.Zero; }
  }

  private static IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    try {
      if (nCode >= 0) {
        KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
        if ((info.flags & 0x10u) == 0u) {
          GuardReason = 1;
          GuardInterrupted = true;
        }
      }
    } catch {}
    return CallNextHookEx(KeyboardHook, nCode, wParam, lParam);
  }

  private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    try {
      if (nCode >= 0) {
        int msg = wParam.ToInt32();
        bool isButtonOrWheel = msg == 0x0201 || msg == 0x0202 || msg == 0x0204 || msg == 0x0205
          || msg == 0x0207 || msg == 0x0208 || msg == 0x020B || msg == 0x020C
          || msg == 0x020A || msg == 0x020E;
        if (isButtonOrWheel) {
          MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
          if ((info.flags & 0x01u) == 0u) {
            GuardReason = 2;
            GuardInterrupted = true;
          }
        }
      }
    } catch {}
    return CallNextHookEx(MouseHook, nCode, wParam, lParam);
  }
}
'@

function Get-MomaiUiaNativeCacheDir {
  try {
    if ($env:MOMAI_DESKTOP_CACHE_DIR) {
      return (Join-Path $env:MOMAI_DESKTOP_CACHE_DIR 'uia-native')
    }
  } catch {}
  try {
    if ($env:MOMAI_DATA_DIR) {
      return (Join-Path $env:MOMAI_DATA_DIR 'extensions\momai-desktop\uia-cache')
    }
  } catch {}
  try {
    if ($env:LOCALAPPDATA) {
      return (Join-Path $env:LOCALAPPDATA 'momai-desktop\uia-cache')
    }
  } catch {}
  return (Join-Path ([System.IO.Path]::GetTempPath()) 'momai-desktop-uia-cache')
}

function Import-MomaiUiaNative {
  if ('Win32Input' -as [type]) { return }
  $source = $script:MomaiUiaNativeSource
  $dllPath = $null
  try {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $hashBytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($source))
    } finally {
      $sha.Dispose()
    }
    $hash = -join ($hashBytes | ForEach-Object { $_.ToString('x2') })
    $cacheDir = Get-MomaiUiaNativeCacheDir
    $dllPath = Join-Path $cacheDir ("momai-uia-native-" + $hash.Substring(0, 16) + ".dll")
    if (Test-Path -LiteralPath $dllPath) {
      try {
        Add-Type -Path $dllPath -ErrorAction Stop
        if ('Win32Input' -as [type]) { return }
      } catch {}
    }
    if (-not (Test-Path -LiteralPath $cacheDir)) {
      New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
    }
    $tmp = Join-Path $cacheDir ("compile-" + [Guid]::NewGuid().ToString('N') + ".dll")
    try {
      Add-Type -TypeDefinition $source -Language CSharp -OutputAssembly $tmp -OutputType Library -ErrorAction Stop
      try {
        Move-Item -LiteralPath $tmp -Destination $dllPath -Force -ErrorAction Stop
      } catch {
        # Another process may have won the compile race; load that copy.
      }
      if (Test-Path -LiteralPath $dllPath) {
        Add-Type -Path $dllPath -ErrorAction Stop
      }
    } finally {
      if (Test-Path -LiteralPath $tmp) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {
    if (-not ('Win32Input' -as [type])) {
      Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop
    }
  }
  if (-not ('Win32Input' -as [type])) {
    throw 'native_init_failed: could not load the native automation helpers.'
  }
}

function Limit-UiaText {
  param($Value, [int]$MaxLength = 200)
  $s = [string]$Value
  if (-not $s -or $MaxLength -le 0) { return '' }
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    $code = [int][char]$ch
    if ($ch -eq "`r" -or $ch -eq "`n" -or $ch -eq "`t") {
      [void]$sb.Append(' ')
    } elseif ($code -lt 32 -or $code -eq 127 -or ($code -ge 0x80 -and $code -le 0x9F)) {
      # Drop C0/C1 control characters.
    } else {
      [void]$sb.Append($ch)
    }
    if ($sb.Length -ge $MaxLength) { break }
  }
  return $sb.ToString()
}

function Clamp-UiaInt {
  param($Value, [int]$Default, [int]$Min, [int]$Max)
  if ($null -eq $Value) { return $Default }
  $s = ([string]$Value).Trim()
  if ($s -eq '') { return $Default }
  $d = 0.0
  if (-not [double]::TryParse($s, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$d)) {
    return $Default
  }
  if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return $Default }
  $i = [int][Math]::Truncate($d)
  if ($i -lt $Min) { return $Min }
  if ($i -gt $Max) { return $Max }
  return $i
}

function Remove-Diacritics {
  param($Text)
  $norm = [string]$Text
  if (-not $norm) { return '' }
  try {
    $form = $norm.Normalize([System.Text.NormalizationForm]::FormD)
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $form.ToCharArray()) {
      $cat = [System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch)
      if ($cat -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
        [void]$sb.Append($ch)
      }
    }
    return $sb.ToString().ToLowerInvariant()
  } catch {
    return $norm.ToLower()
  }
}

function Get-ControlKey {
  param($Element)
  try {
    $full = [string]$Element.Current.ControlType.ProgrammaticName
    if ($full -match 'ControlType\.(\w+)') { return $Matches[1] }
  } catch {}
  return ''
}

function Get-UiaRect {
  param($Element)
  try {
    $r = $Element.Current.BoundingRectangle
    if ([double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y)) { return $null }
    if ($r.Width -le 0 -or $r.Height -le 0) { return $null }
    return @{ x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height }
  } catch {
    return $null
  }
}

function Get-ControlWalker {
  if ($null -eq $script:MomaiUiaWalker) {
    $script:MomaiUiaWalker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  }
  return $script:MomaiUiaWalker
}

function Convert-Compact {
  param($Element, [int]$Depth, $Path, [int]$MaxDepth, $Collector)
  if ($script:count -ge $script:maxNodes) { $script:truncated = $true; return }
  if ($Depth -gt $MaxDepth) { return }
  $script:count++
  $current = $null
  try { $current = $Element.Current } catch { return }
  $node = @{
    control      = Get-ControlKey $Element
    controlLocal = Limit-UiaText ([string]$current.LocalizedControlType) $script:MomaiUiaMaxControlLocalLength
    name         = Limit-UiaText ([string]$current.Name) $script:MomaiUiaMaxNameLength
    automationId = Limit-UiaText ([string]$current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
    rect         = Get-UiaRect $Element
    enabled      = [bool]$current.IsEnabled
    offscreen    = [bool]$current.IsOffscreen
    depth        = $Depth
    path         = $Path
    patterns     = @{}
  }
  $Collector.Add(@{ node = $node; el = $Element }) | Out-Null
  $walker = Get-ControlWalker
  try {
    $child = $walker.GetFirstChild($Element)
    $indexByKey = @{}
    while ($null -ne $child -and -not $script:truncated) {
      $childName = ''
      $childControl = ''
      $childAutoId = ''
      try {
        $childName = Limit-UiaText ([string]$child.Current.Name) $script:MomaiUiaMaxNameLength
        $childControl = Get-ControlKey $child
        $childAutoId = Limit-UiaText ([string]$child.Current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
      } catch {}
      $key = "$childControl|$childName|$childAutoId"
      if (-not $indexByKey.ContainsKey($key)) { $indexByKey[$key] = 0 } else { $indexByKey[$key]++ }
      $seg = @{
        control      = $childControl
        name         = $childName
        automationId = $childAutoId
        index        = $indexByKey[$key]
      }
      Convert-Compact $child ($Depth + 1) ($Path + @($seg)) $MaxDepth $Collector
      try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
    }
  } catch {}
}

function Get-CompactTree {
  param($Root, [int]$MaxDepth, [int]$MaxNodes, [switch]$IncludeRoot)
  $script:count = 0
  $script:truncated = $false
  $script:maxNodes = $MaxNodes
  $maxRawVisited = [Math]::Max($MaxNodes * 6, 1200)
  $rawVisited = 0
  $collector = New-Object System.Collections.ArrayList
  $queue = New-Object System.Collections.Queue
  $walker = Get-ControlWalker
  $interactive = $script:MomaiUiaInteractiveControls

  try {
    $child = $walker.GetFirstChild($Root)
    $indexByKey = @{}
    while ($null -ne $child) {
      $childName = ''
      $childControl = ''
      $childAutoId = ''
      try {
        $childName = Limit-UiaText ([string]$child.Current.Name) $script:MomaiUiaMaxNameLength
        $childControl = Get-ControlKey $child
        $childAutoId = Limit-UiaText ([string]$child.Current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
      } catch {}
      $key = "$childControl|$childName|$childAutoId"
      if (-not $indexByKey.ContainsKey($key)) { $indexByKey[$key] = 0 } else { $indexByKey[$key]++ }
      $seg = @{
        control      = $childControl
        name         = $childName
        automationId = $childAutoId
        index        = $indexByKey[$key]
      }
      $queue.Enqueue(@{ el = $child; depth = 0; path = @($seg) })
      try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
    }

    while ($queue.Count -gt 0) {
      if ($collector.Count -ge $MaxNodes -or $rawVisited -ge $maxRawVisited) {
        $script:truncated = $true
        break
      }
      $item = $queue.Dequeue()
      $el = $item.el
      $depth = [int]$item.depth
      $elPath = $item.path
      if ($depth -gt $MaxDepth) { continue }
      $rawVisited++

      $current = $null
      try { $current = $el.Current } catch { continue }
      $ctrl = Get-ControlKey $el
      $ctrlKey = (Remove-Diacritics $ctrl) -replace '\s+', ''
      $name = Limit-UiaText ([string]$current.Name) $script:MomaiUiaMaxNameLength
      $autoId = Limit-UiaText ([string]$current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
      $rect = Get-UiaRect $el
      $enabled = [bool]$current.IsEnabled
      $offscreen = [bool]$current.IsOffscreen

      $isContainerOnly = ($ctrlKey -eq 'pane' -or $ctrlKey -eq 'group' -or $ctrlKey -eq 'custom')
      $isUseful = (-not $offscreen) -and $enabled -and ($null -ne $rect) -and (
        ($name.Trim().Length -gt 0) -or (
          ($interactive -contains $ctrlKey) -and (-not $isContainerOnly)
        )
      )

      if ($isUseful) {
        $script:count++
        $node = @{
          control      = $ctrl
          controlLocal = Limit-UiaText ([string]$current.LocalizedControlType) $script:MomaiUiaMaxControlLocalLength
          name         = $name
          automationId = $autoId
          rect         = $rect
          enabled      = $enabled
          offscreen    = $offscreen
          depth        = $depth
          path         = $elPath
          patterns     = @{}
        }
        $collector.Add(@{ node = $node; el = $el }) | Out-Null
      }

      if ($depth -lt $MaxDepth) {
        try {
          $sub = $walker.GetFirstChild($el)
          $subIdx = @{}
          while ($null -ne $sub) {
            $sName = ''
            $sCtrl = ''
            $sAutoId = ''
            try {
              $sName = Limit-UiaText ([string]$sub.Current.Name) $script:MomaiUiaMaxNameLength
              $sCtrl = Get-ControlKey $sub
              $sAutoId = Limit-UiaText ([string]$sub.Current.AutomationId) $script:MomaiUiaMaxAutomationIdLength
            } catch {}
            $sKey = "$sCtrl|$sName|$sAutoId"
            if (-not $subIdx.ContainsKey($sKey)) { $subIdx[$sKey] = 0 } else { $subIdx[$sKey]++ }
            $sSeg = @{
              control      = $sCtrl
              name         = $sName
              automationId = $sAutoId
              index        = $subIdx[$sKey]
            }
            $queue.Enqueue(@{ el = $sub; depth = ($depth + 1); path = ($elPath + @($sSeg)) })
            try { $sub = $walker.GetNextSibling($sub) } catch { $sub = $null }
          }
        } catch {}
      }
    }
  } catch {}
  $pairs = @($collector | ForEach-Object { $_ })
  $nodes = @($pairs | ForEach-Object { $_.node })
  $info = Get-WindowInfo $Root -IncludeRoot:$IncludeRoot
  return @{
    pairs       = $pairs
    nodes       = $nodes
    windowTitle = $info.windowTitle
    appName     = $info.appName
    hwnd        = $info.hwnd
    truncated   = [bool]$script:truncated
  }
}

function Get-WindowInfo {
  param($Root, [switch]$IncludeRoot)
  $windowTitle = ''
  $appName = ''
  $windowHwnd = 0
  try {
    $window = $null
    try {
      if ([string]$Root.Current.ControlType.ProgrammaticName -match 'ControlType\.Window') {
        $window = $Root
      }
    } catch {}
    if ($null -eq $window) {
      $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Window)
      try {
        $window = $Root.FindFirst(
          [System.Windows.Automation.TreeScope]::Ancestors, $cond)
      } catch {}
    }
    if ($null -eq $window -and $IncludeRoot) { $window = $Root }
    if ($null -ne $window) {
      try { $windowTitle = [string]$window.Current.Name } catch {}
      try {
        $h = $window.GetCurrentPropertyValue(
          [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty)
        $windowHwnd = [long]$h
      } catch {}
      try {
        $proc = Get-Process -Id $window.Current.ProcessId -ErrorAction SilentlyContinue
        if ($null -ne $proc) { $appName = [string]$proc.ProcessName }
      } catch {}
    }
  } catch {}
  return @{ windowTitle = $windowTitle; appName = $appName; hwnd = $windowHwnd }
}

function Test-UiaNodeUseful {
  param($Node, [int]$MaxDepth = 999)
  if ($null -eq $Node) { return $false }
  if ([bool]$Node.offscreen) { return $false }
  if (-not [bool]$Node.enabled) { return $false }
  if ([int]$Node.depth -gt $MaxDepth) { return $false }
  $r = $Node.rect
  if ($null -eq $r) { return $false }
  if ([double]$r.w -le 0 -or [double]$r.h -le 0) { return $false }
  $key = (Remove-Diacritics ([string]$Node.control)) -replace '\s+', ''
  if ($script:MomaiUiaInteractiveControls -contains $key) { return $true }
  if (([string]$Node.name).Trim().Length -gt 0) { return $true }
  return $false
}

function Find-BestMatch {
  param($Pairs, [string]$NameNorm, [string]$RoleNorm, [int]$MaxDepth = 999)
  $best = $null
  $bestScore = 0
  $bestDepth = 999
  foreach ($pair in $Pairs) {
    $node = $pair.node
    if (-not (Test-UiaNodeUseful $node $MaxDepth)) { continue }
    $ck = (Remove-Diacritics ([string]$node.control)) -replace '\s+', ''
    if ($RoleNorm -ne '' -and $ck -ne $RoleNorm) { continue }
    $nn = Remove-Diacritics ([string]$node.name)
    $depth = [int]$node.depth
    if ($NameNorm -eq '') {
      if ($RoleNorm -eq '') { continue }
      $score = 0.5
      if ($nn -ne '') { $score = 1 }
      if ($score -gt $bestScore -or ($score -eq $bestScore -and $depth -lt $bestDepth)) {
        $best = $pair
        $bestScore = $score
        $bestDepth = $depth
      }
      continue
    }
    if ($nn -eq '') { continue }
    $score = 0
    if ($nn -eq $NameNorm) { $score = 1 }
    elseif ($nn.Contains($NameNorm)) { $score = 0.8 }
    else {
      $hits = 0
      $words = @($NameNorm -split '\s+' | Where-Object { $_.Length -gt 1 })
      if ($words.Count -eq 0) { continue }
      foreach ($w in $words) { if ($nn.Contains($w)) { $hits++ } }
      if ($hits -eq 0) { continue }
      $score = 0.3 + ($hits / $words.Count) * 0.4
    }
    if ($score -gt $bestScore -or ($score -eq $bestScore -and $depth -lt $bestDepth)) {
      $best = $pair
      $bestScore = $score
      $bestDepth = $depth
    }
  }
  return $best
}

function ConvertTo-SendKeysLiteral {
  param($Text)
  $s = [string]$Text
  if (-not $s) { return '' }
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    if ($ch -eq '{') { [void]$sb.Append('{{}') }
    elseif ($ch -eq '}') { [void]$sb.Append('{}}') }
    elseif ($ch -eq '+') { [void]$sb.Append('{+}') }
    elseif ($ch -eq '^') { [void]$sb.Append('{^}') }
    elseif ($ch -eq '%') { [void]$sb.Append('{%}') }
    elseif ($ch -eq '~') { [void]$sb.Append('{~}') }
    elseif ($ch -eq '(') { [void]$sb.Append('{(}') }
    elseif ($ch -eq ')') { [void]$sb.Append('{)}') }
    elseif ($ch -eq '[') { [void]$sb.Append('{[}') }
    elseif ($ch -eq ']') { [void]$sb.Append('{]}') }
    else { [void]$sb.Append($ch) }
  }
  return $sb.ToString()
}

function Test-HwndRelation {
  param($First, $Second)
  $a = [IntPtr]$First
  $b = [IntPtr]$Second
  if ($a -eq [IntPtr]::Zero -or $b -eq [IntPtr]::Zero) { return $false }
  if ($a -eq $b) { return $true }
  try {
    $aRoot = [Win32Input]::GetAncestor($a, 2)
    $aOwner = [Win32Input]::GetAncestor($a, 3)
    $bRoot = [Win32Input]::GetAncestor($b, 2)
    $bOwner = [Win32Input]::GetAncestor($b, 3)
    if ($aRoot -eq $b -or $bRoot -eq $a) { return $true }
    if ($aOwner -eq $b -or $bOwner -eq $a) { return $true }
    if ($aRoot -ne [IntPtr]::Zero -and $aRoot -eq $bRoot) { return $true }
  } catch {}
  return $false
}

function Get-UiaErrorCode {
  param($Message)
  $msg = [string]$Message
  if ($msg -match '^([a-z][a-z0-9_]*):\s*(.*)$') {
    return @{ code = $Matches[1]; text = $Matches[2] }
  }
  return @{ code = 'uia_error'; text = $msg }
}

function Start-UiaInputGuard {
  # Deterministic unit tests run while a real user may be using the desktop;
  # only tests set this flag, production never does.
  if ([string]$env:MOMAI_DESKTOP_TEST_NO_INPUT_GUARD -eq '1') { return $true }
  try {
    if (-not ('Win32Input' -as [type])) { Import-MomaiUiaNative }
    return [Win32Input]::StartInputGuard()
  } catch {
    return $false
  }
}

function Stop-UiaInputGuard {
  try {
    if ('Win32Input' -as [type]) { return [Win32Input]::StopInputGuard() }
  } catch {}
  return $false
}

function Test-UiaUserInput {
  try {
    if ('Win32Input' -as [type]) { return [Win32Input]::IsUserInterrupted() }
  } catch {}
  return $false
}

function Get-UiaLastInputTick {
  try {
    if ('Win32Input' -as [type]) { return [long][Win32Input]::GetLastInputTick() }
  } catch {}
  return 0
}

function Get-UiaFocusToken {
  try {
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focused) { return '' }
    $rid = $focused.GetRuntimeId()
    if ($null -eq $rid) { return '' }
    return (($rid | ForEach-Object { [string]$_ }) -join '.')
  } catch {
    return ''
  }
}

function Get-UiaTextChunks {
  param($Text, [int]$ChunkSize = 24)
  $s = [string]$Text
  if (-not $s) { return @() }
  $size = [Math]::Max(1, $ChunkSize)
  $chunks = New-Object System.Collections.ArrayList
  $offset = 0
  while ($offset -lt $s.Length) {
    $len = [Math]::Min($size, $s.Length - $offset)
    if (($offset + $len) -lt $s.Length -and [Char]::IsHighSurrogate($s[$offset + $len - 1])) {
      if (($offset + $len) -lt $s.Length) { $len++ }
    }
    [void]$chunks.Add($s.Substring($offset, $len))
    $offset += $len
  }
  return $chunks.ToArray()
}
