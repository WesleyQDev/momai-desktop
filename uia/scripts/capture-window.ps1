#Requires -Version 5.1
<#
  Captures ONE top-level window to a JPEG file, without touching focus.
  PrintWindow(PW_RENDERFULLCONTENT) renders the window even when it sits
  behind the foreground; GPU-composited windows that come back blank fall
  back to a screen-region copy only when the target is foreground/topmost
  at the sampled coordinates, so occluders never leak into captures.
  Output: single compressed JSON line
    { ok, path?, width?, height?, method?, errorCode?, error? }
#>
param(
  [Parameter(Mandatory = $true)][long]$Hwnd,
  [Parameter(Mandatory = $true)][string]$OutPath,
  [int]$Quality = 90
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
. (Join-Path $PSScriptRoot 'uia-common.ps1')
Import-MomaiUiaNative

$script:MaxCaptureWidth = 4096
$script:MaxCaptureHeight = 4096

# Physical pixels from GetWindowRect/BitBlt: without this the bitmap comes
# out scaled on displays above 100%.
try { [void][Win32Input]::SetProcessDPIAware() } catch {}

function Save-Jpeg {
  param($Bitmap, [string]$Path, [int]$QualityValue)
  $encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
    Where-Object { $_.MimeType -eq 'image/jpeg' } |
    Select-Object -First 1
  $params = New-Object System.Drawing.Imaging.EncoderParameters 1
  $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
    [System.Drawing.Imaging.Encoder]::Quality, [long]$QualityValue)
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  try {
    $Bitmap.Save($Path, $encoder, $params)
  } finally {
    $params.Dispose()
  }
}

function Test-BitmapBlank {
  param($Bitmap)
  # Coarse grid sample: an all-black result means PrintWindow rendered
  # nothing for this window (GPU-composited apps). Dark windows with any
  # drawn pixel above pure black are not misclassified.
  if ($Bitmap.Width -le 0 -or $Bitmap.Height -le 0) { return $true }
  $stepX = [Math]::Max(1, [int]($Bitmap.Width / 24))
  $stepY = [Math]::Max(1, [int]($Bitmap.Height / 24))
  $sawPixel = $false
  for ($y = 0; $y -lt $Bitmap.Height; $y += $stepY) {
    for ($x = 0; $x -lt $Bitmap.Width; $x += $stepX) {
      $sawPixel = $true
      $pixel = $Bitmap.GetPixel($x, $y)
      if ($pixel.R -ne 0 -or $pixel.G -ne 0 -or $pixel.B -ne 0) { return $false }
    }
  }
  return $sawPixel
}

function Test-WindowExposedAtPoints {
  param($Handle, $Rect)
  # Screen fallback is only allowed when the target window really owns the
  # foreground and the sampled pixels hit it (no occluding window on top).
  $fg = [Win32Input]::GetForegroundWindow()
  if ($fg -eq [IntPtr]::Zero) { return $false }
  if (-not (Test-HwndRelation $fg $Handle)) { return $false }
  $width = $Rect.Right - $Rect.Left
  $height = $Rect.Bottom - $Rect.Top
  if ($width -le 0 -or $height -le 0) { return $false }
  $points = @(
    @{ x = [int]($Rect.Left + $width / 2); y = [int]($Rect.Top + $height / 2) },
    @{ x = [int]($Rect.Left + $width / 4); y = [int]($Rect.Top + $height / 4) },
    @{ x = [int]($Rect.Left + ($width * 3) / 4); y = [int]($Rect.Top + ($height * 3) / 4) }
  )
  foreach ($p in $points) {
    $pt = New-Object Win32Input+POINT
    $pt.X = [int]$p.x
    $pt.Y = [int]$p.y
    $hit = [Win32Input]::WindowFromPoint($pt)
    if ($hit -eq [IntPtr]::Zero -or -not (Test-HwndRelation $hit $Handle)) {
      return $false
    }
  }
  return $true
}

$result = @{ ok = $false }
try {
  if ($Hwnd -le 0) { throw 'invalid_payload: window handle must be a positive integer.' }
  $handle = [IntPtr]::new($Hwnd)
  if (-not [Win32Input]::IsWindow($handle)) {
    throw 'window_gone: the window no longer exists.'
  }
  if ([Win32Input]::IsIconic($handle)) { throw 'window_minimized: window is minimized' }
  $rect = New-Object Win32Input+RECT
  if (-not [Win32Input]::GetWindowRect($handle, [ref]$rect)) { throw 'window_gone: GetWindowRect failed' }
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -le 0 -or $height -le 0) { throw 'window_gone: window has no size' }
  if ($width -gt $script:MaxCaptureWidth -or $height -gt $script:MaxCaptureHeight) {
    throw "window_too_large: window dimensions ${width}x${height} exceed ${($script:MaxCaptureWidth)}x${($script:MaxCaptureHeight)}."
  }

  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $method = 'printwindow'
  try {
    $printed = $false
    $hdc = $graphics.GetHdc()
    try { $printed = [Win32Input]::PrintWindow($handle, $hdc, 2) }
    finally { $graphics.ReleaseHdc($hdc) }
    if (-not $printed -or (Test-BitmapBlank $bitmap)) {
      if ([Win32Input]::IsWindowVisible($handle)) {
        if (-not (Test-WindowExposedAtPoints $handle $rect)) {
          throw 'window_occluded: the window is not foreground/topmost at its coordinates; screen fallback refused.'
        }
        $graphics.CopyFromScreen(
          $rect.Left, $rect.Top, 0, 0,
          (New-Object System.Drawing.Size $width, $height))
        $method = 'screen'
      } elseif (-not $printed) {
        throw 'window_capture_failed: PrintWindow failed and the window is not visible'
      }
    }
  } finally {
    $graphics.Dispose()
  }

  Save-Jpeg $bitmap $OutPath $Quality
  $bitmap.Dispose()
  $result = @{ ok = $true; path = [string]$OutPath; width = $width; height = $height; method = $method }
} catch {
  $rawMessage = [string]$_.Exception.Message
  $err = Get-UiaErrorCode $rawMessage
  $result = @{ ok = $false; errorCode = [string]$err.code; error = $rawMessage }
}

($result | ConvertTo-Json -Depth 4 -Compress)
