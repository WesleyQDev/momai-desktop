import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const scriptsDir = join(root, 'uia', 'scripts')
const isWindows = process.platform === 'win32'
const describeWindows = isWindows ? describe : describe.skip

let cacheDir = ''

beforeAll(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'momai-uia-scripts-'))
})

afterAll(() => {
  if (cacheDir) {
    try { rmSync(cacheDir, { recursive: true, force: true }) } catch {}
  }
})

function runScript(name: string, args: string[] = [], payload?: string) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-File', join(scriptsDir, name),
      ...args,
    ],
    {
      input: payload,
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
      env: { ...process.env, MOMAI_DESKTOP_CACHE_DIR: cacheDir, MOMAI_DESKTOP_TEST_NO_INPUT_GUARD: '1' },
    }
  )
  const stdout = String(result.stdout || '').trim()
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  let json: any = null
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      json = JSON.parse(lines[i])
      break
    } catch {
      /* not this line */
    }
  }
  return {
    status: result.status,
    stdout,
    stderr: String(result.stderr || ''),
    json,
  }
}

function runPowerShell(command: string) {
  const psPath = join(scriptsDir, 'uia-common.ps1').replace(/'/g, "''")
  const full = `$ErrorActionPreference = 'Stop'; . '${psPath}'; ${command}`
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', full],
    {
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
      env: { ...process.env, MOMAI_DESKTOP_CACHE_DIR: cacheDir, MOMAI_DESKTOP_TEST_NO_INPUT_GUARD: '1' },
    }
  )
  return {
    status: result.status,
    stdout: String(result.stdout || '').trim(),
    stderr: String(result.stderr || ''),
  }
}

describeWindows('invoke-uia.ps1 fail-closed window binding', () => {
  it('dump-uia fails closed on an unresolvable bound handle in every scope', () => {
    const active = runScript('dump-uia.ps1', ['-Scope', 'active', '-Hwnd', '999999999'])
    expect(active.json).toMatchObject({ ok: false, errorCode: 'window_gone', boundStale: true })
    const desktop = runScript('dump-uia.ps1', ['-Scope', 'desktop', '-Hwnd', '999999999'])
    expect(desktop.json).toMatchObject({ ok: false, errorCode: 'window_gone', boundStale: true })
    const negative = runScript('dump-uia.ps1', ['-Hwnd', '-5'])
    expect(negative.json).toMatchObject({ ok: false, errorCode: 'invalid_payload' })

    const capture = runScript('capture-window.ps1', [
      '-Hwnd', '999999999',
      '-OutPath', join(cacheDir, 'missing-window.jpg'),
    ])
    expect(capture.json).toMatchObject({ ok: false, errorCode: 'window_gone' })
  }, 20000)

  it('find mode and path mode with rect fallback fail closed on stale hwnd', () => {
    const find = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({ findName: 'Save', action: 'click', hwnd: 999999999 })
    )
    expect(find.json).toMatchObject({ ok: false, errorCode: 'window_gone', boundStale: true })

    const path = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({
        path: [{ control: 'Button', name: 'Save', index: 0 }],
        rect: { x: 1, y: 1, w: 20, h: 20 },
        action: 'click',
        hwnd: 999999999,
        backgroundOnly: true,
      })
    )
    expect(path.json).toMatchObject({ ok: false, errorCode: 'window_gone', boundStale: true })
  })
})

describeWindows('invoke-uia.ps1 backgroundOnly and payload transport', () => {
  it('refuses winsearch, gotourl and focuswindow when backgroundOnly is set', () => {
    const winsearch = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({ action: 'winsearch', text: 'notepad', backgroundOnly: true })
    )
    expect(winsearch.json).toMatchObject({ ok: false, errorCode: 'background_unavailable' })

    const gotourl = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({
        action: 'gotourl',
        text: 'https://example.invalid',
        hwnd: 999999999,
        backgroundOnly: true,
      })
    )
    expect(gotourl.json).toMatchObject({ ok: false, errorCode: 'background_unavailable' })

    const focus = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({ action: 'focuswindow', hwnd: 999999999, backgroundOnly: true })
    )
    expect(focus.json).toMatchObject({ ok: false, errorCode: 'background_unavailable' })
  })

  it('requires a verifiable hwnd before gotourl can type', () => {
    const noHwnd = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({ action: 'gotourl', text: 'https://example.invalid' })
    )
    expect(noHwnd.json).toMatchObject({ ok: false, errorCode: 'window_gone' })
  })

  it('parses multiline, quoted and backslash payloads from stdin and rejects bad payloads', () => {
    const multiline = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({
        findName: 'line1\nline2 "quoted" \\ slash',
        action: 'click',
        hwnd: 999999999,
      })
    )
    expect(multiline.json).toMatchObject({ ok: false, errorCode: 'window_gone' })

    const empty = runScript('invoke-uia.ps1', [], '')
    expect(empty.json).toMatchObject({ ok: false, errorCode: 'invalid_payload' })

    const badJson = runScript('invoke-uia.ps1', [], '{not json')
    expect(badJson.json).toMatchObject({ ok: false, errorCode: 'invalid_payload' })

    const huge = '{"findName":"' + 'a'.repeat(70000) + '"}'
    const tooLarge = runScript('invoke-uia.ps1', [], huge)
    expect(tooLarge.json).toMatchObject({ ok: false, errorCode: 'payload_too_large' })
  })
})

describeWindows('shared script helpers and caching', () => {
  it('escapes literal SendKeys text at every literal PowerShell SendWait site', () => {
    const res = runPowerShell(
      "@('100%','a+b','{x}','[y]','(z)','^~') | ForEach-Object { ConvertTo-SendKeysLiteral $_ } | ConvertTo-Json -Compress"
    )
    expect(res.status).toBe(0)
    expect(JSON.parse(res.stdout)).toEqual([
      '100{%}',
      'a{+}b',
      '{{}x{}}',
      '{[}y{]}',
      '{(}z{)}',
      '{^}{~}',
    ])
    const source = readFileSync(join(scriptsDir, 'invoke-uia.ps1'), 'utf8')
    expect(source).toContain('SendWait((ConvertTo-SendKeysLiteral $chunk))')
    expect(source).not.toContain('SendWait((ConvertTo-SendKeysLiteral ([string]$payload.text)))')
    expect(source).not.toContain('SendWait((ConvertTo-SendKeysLiteral $searchText))')
    expect(source).not.toContain('SendWait([string]$payload.text)')
    expect(source).not.toContain('SendWait($gotoText)')
    // Key syntax (press) stays raw tokens; literal text goes through the
    // escaped, chunked, preemption-checked helper.
    expect(source).toContain('SendWait([string]$payload.key)')
    expect(source).toContain('Send-TextPreemptible')
    expect(source).toContain('Assert-NoUserInput')
    expect(source).toContain('Assert-ActionTarget')
    expect(source).toContain('Restore-InputContextIfSafe')
    expect(source).toContain('Start-ActionInputGuard')
    expect(source).toContain('Stop-ActionInputGuard')
    expect(source).not.toMatch(/Restore-InputContext \$saved/)
  })

  it('splits long literal text into escaped chunks that rebuild the full SendKeys payload', () => {
    const res = runPowerShell(`
      $text = 'a+b{cd}^%~()[]' + ('x' * 40)
      $chunks = @(Get-UiaTextChunks $text 7)
      $escaped = ($chunks | ForEach-Object { ConvertTo-SendKeysLiteral $_ }) -join ''
      @{
        count = $chunks.Count
        maxLen = ($chunks | ForEach-Object { $_.Length } | Measure-Object -Maximum).Maximum
        escaped = $escaped
        full = ConvertTo-SendKeysLiteral $text
      } | ConvertTo-Json -Compress
    `)
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.count).toBeGreaterThan(1)
    expect(parsed.maxLen).toBeLessThanOrEqual(7)
    expect(parsed.escaped).toBe(parsed.full)
  })

  it('starts and stops the native input guard without flagging no input', () => {
    const res = runPowerShell(`
      Import-MomaiUiaNative
      $started = [Win32Input]::StartInputGuard()
      $tick = [Win32Input]::GetLastInputTick()
      $during = [Win32Input]::IsUserInterrupted()
      $stopped = [Win32Input]::StopInputGuard()
      @{ started = $started; tick = $tick; during = $during; stopped = $stopped } | ConvertTo-Json -Compress
    `)
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.started).toBe(true)
    expect(parsed.tick).toBeGreaterThan(0)
    expect(typeof parsed.during).toBe('boolean')
    expect(typeof parsed.stopped).toBe('boolean')
  })

  it('refuses an action before touching input when the user interacted between actions', () => {
    const res = runScript(
      'invoke-uia.ps1',
      [],
      JSON.stringify({
        path: [{ control: 'Button', name: 'Save', index: 0 }],
        action: 'click',
        hwnd: 999999999,
        expectedLastInputTick: 1,
      })
    )
    expect(res.json).toMatchObject({
      ok: false,
      errorCode: 'user_interrupted',
      interrupted: true,
    })
    expect(String(res.json.error)).toContain('between actions')
  })

  it('filters disabled/offscreen/rect-less nodes and gives role-only search explicit semantics', () => {
    const res = runPowerShell(`
      $pairs = @(
        @{ node = @{ control='Button'; name='Disabled'; depth=0; offscreen=$false; enabled=$false; rect=@{x=0;y=0;w=10;h=10} } },
        @{ node = @{ control='Button'; name='Hidden'; depth=0; offscreen=$true; enabled=$true; rect=@{x=0;y=0;w=10;h=10} } },
        @{ node = @{ control='Button'; name='NoRect'; depth=0; offscreen=$false; enabled=$true; rect=$null } },
        @{ node = @{ control='Button'; name=''; depth=1; offscreen=$false; enabled=$true; rect=@{x=1;y=1;w=10;h=10} } },
        @{ node = @{ control='Button'; name='Real Button'; depth=2; offscreen=$false; enabled=$true; rect=@{x=2;y=2;w=10;h=10} } }
      )
      $byRole = Find-BestMatch $pairs '' 'button' 10
      $byName = Find-BestMatch $pairs 'real' '' 10
      @($byRole.node.name, $byName.node.name) | ConvertTo-Json -Compress
    `)
    expect(res.status).toBe(0)
    expect(JSON.parse(res.stdout)).toEqual(['Real Button', 'Real Button'])
  })

  it('caches the compiled native helper assembly and list-windows returns ok', () => {
    const first = runScript('dump-uia.ps1', ['-Hwnd', '999999999'])
    expect(first.json).toMatchObject({ ok: false, errorCode: 'window_gone' })
    const second = runScript('dump-uia.ps1', ['-Hwnd', '999999999'])
    expect(second.json).toMatchObject({ ok: false, errorCode: 'window_gone' })
    const nativeDir = join(cacheDir, 'uia-native')
    const files = readdirSync(nativeDir)
    expect(files.filter((f) => f.endsWith('.dll') && !f.startsWith('compile-'))).toHaveLength(1)
    expect(files.filter((f) => f.startsWith('compile-'))).toHaveLength(0)

    const listed = runScript('list-windows.ps1')
    expect(listed.json.ok).toBe(true)
    expect(Array.isArray(listed.json.windows)).toBe(true)
  })

  it('Find-Child matches both automationId and name and rejects out-of-range index', () => {
    const source = readFileSync(join(scriptsDir, 'invoke-uia.ps1'), 'utf8')
    expect(source).toContain('if ($match -and $Segment.name -and $Segment.name -ne \'\')')
    expect(source).not.toContain('} elseif ($Segment.name -and $Segment.name -ne \'\')')
    expect(source).toContain('if ($idx -lt 0 -or $idx -ge $matches.Count) { return $null }')
  })

  it('uses DPI awareness and structured diagnostics without browser hardcoding', () => {
    const invokeSource = readFileSync(join(scriptsDir, 'invoke-uia.ps1'), 'utf8')
    const dumpSource = readFileSync(join(scriptsDir, 'dump-uia.ps1'), 'utf8')
    const listSource = readFileSync(join(scriptsDir, 'list-windows.ps1'), 'utf8')
    expect(invokeSource).toContain('SetProcessDPIAware()')
    expect(dumpSource).toContain('SetProcessDPIAware()')
    expect(listSource).toContain('EnumVisibleWindowHandles()')
    expect(invokeSource).toContain('matchCount')
    expect(invokeSource).toContain('patternErrors')
  })

  it('uses BFS traversal with depth 16 in Get-CompactTree and dump-uia defaults', () => {
    const commonSource = readFileSync(join(scriptsDir, 'uia-common.ps1'), 'utf8')
    const dumpSource = readFileSync(join(scriptsDir, 'dump-uia.ps1'), 'utf8')
    expect(commonSource).toContain('New-Object System.Collections.Queue')
    expect(commonSource).toContain('$isContainerOnly')
    expect(dumpSource).toContain('[int]$MaxDepth = 16')
  })

  it('only raises post-action user_interrupted for foreground actions', () => {
    const invokeSource = readFileSync(join(scriptsDir, 'invoke-uia.ps1'), 'utf8')
    expect(invokeSource).toContain("if ($interruptedAfterAction -and [string]$info.delivery -eq 'foreground')")
  })
})
