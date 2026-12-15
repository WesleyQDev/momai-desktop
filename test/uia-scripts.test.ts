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
      env: { ...process.env, MOMAI_DESKTOP_CACHE_DIR: cacheDir },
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
      env: { ...process.env, MOMAI_DESKTOP_CACHE_DIR: cacheDir },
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
  })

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
    expect(source).toContain('SendWait((ConvertTo-SendKeysLiteral ([string]$payload.text)))')
    expect(source).toContain('SendWait((ConvertTo-SendKeysLiteral $searchText))')
    expect(source).not.toContain('SendWait([string]$payload.text)')
    // Key syntax (press/goto) stays raw; goto is escaped by the provider.
    expect(source).toContain('SendWait([string]$payload.key)')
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
})
