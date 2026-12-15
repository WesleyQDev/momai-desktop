# Packaging and toolchain notes — MomAI Desktop

Extension-local documentation for the build/packaging contract. Items marked
**NC** depend on host behavior that this repository cannot confirm; the safe
option chosen locally is recorded so the host answers can be applied later.

## Toolchain (pnpm 12)

- `pnpm.overrides` in `package.json` is ignored by pnpm 12 and made every
  `pnpm run` abort with `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN`. Overrides now live
  in `pnpm-workspace.yaml` (with `allowBuilds.esbuild` for the esbuild
  postinstall). `package.json` pins `packageManager: pnpm@12.29.0` and
  `engines.node >=22` / `engines.pnpm >=12`.
- Direct-binary fallback (no pnpm install needed):
  `node_modules/.bin/tsc.cmd --noEmit -p tsconfig.json` (also
  `tsconfig.strict.json`, `tsconfig.ui.json`) and
  `node_modules/.bin/vitest.cmd run`.
- `pnpm run check` runs the extension-local preflight
  (`scripts/check-extension.mjs`): tool-set bytes ≤ 12288, each description
  ≤ 1000 chars, `SKILL.md` ≤ 5120 bytes, declared paths/readmes exist, routes
  target published tools. The same limits are pinned in
  `test/manifest-contract.test.ts`.

## Build

- `node build.mjs` derives the UI entries from `manifest.json`
  (`ui.page`/`ui.panel` → `dist/*.js`, sources `src/<name>.tsx`), cleans
  `dist/` and rebuilds. `--watch` rebuilds on change and disposes watchers
  on SIGINT/SIGTERM.
- **NC — background script format.** `manifest.backgroundScript` is the raw
  TypeScript `worker.ts`; the host forks it directly and the tool-contract
  inspector resolves `runtime.ts` via Node 24 type stripping. Whether the
  store loader accepts raw TS in published ZIPs is unconfirmed. The parent
  packager's worker cleanup looks for `dist/runtime.js`, which this
  extension never builds, so the raw TS sources ship as-is today.
  Parent-packager follow-up (outside this repo): either bundle the worker
  to `dist/runtime.js` (CJS) from the manifest's `backgroundScript`, or drop
  the cleanup assumption and ship the TS worker deliberately.

## Parent packager follow-ups (outside this repository)

Reported, not edited here (see `../package-extension.mjs` in the workspace):

1. `packageSingleExtension` never calls `checkExtensionSkill`; the limits
   are only checked in the CLI `check` branch. Call it before staging and
   fail packaging on issues. Until then, `pnpm run check` mirrors the
   limits locally.
2. Staging install synthesizes a `package.json` and copies the former
   `pkgJson.pnpm` field. That field no longer exists: keep copying
   `pnpm-workspace.yaml` into staging (it is not in the ignore list, so the
   `brace-expansion` override already applies to the staging install) and
   do not synthesize a `pnpm` field.
3. Worker cleanup assumes `dist/runtime.js` (see Build above).

## SKILL.md budget

Server limit is 5120 bytes and only the first ~4.5 KB reach the model.
`SKILL.md` is kept ≤ 4608 bytes with the critical rules (refs/`snapshotId`,
`allowForeground:true` incl. click/type/press signatures, opaque screens,
completion without `desktop_stop_run`) inside that window, pinned by test.
**NC:** whether the host loads shipped reference files is unconfirmed, so
nothing critical lives outside `SKILL.md`.

## Locales

**NC — authoritative locale source.** Chosen: the inline `manifest.locales`
object (6 complete locales) is the source of truth; `locales/*.json` mirrors
all six files (name/description/category/tags) and a parity test keeps them
in sync. Top-level `name`/`description`/`category`/`tags` mirror the pt-BR
default locale.

## Storage locations

Runtime writes replay frames nested (`frames/<runId>/step-NN.jpg`) and
captures flat (`captures/*.jpg`). The manifest therefore declares
`frames/**/*.jpg`. **NC:** host `**` glob support is unconfirmed; if
unsupported, frame accounting degrades to the previous behavior (the old
`frames/*.jpg` never matched nested files either).

## Routes

`POST /open`, `/refresh` and `/rescan` have no in-repo consumer
(`src/services/desktop-api.ts` uses `/runs`, `/run`, `/stop`, `/frames`,
`/settings`). **NC:** external/automation consumers are unconfirmed, and
`/open` backs the documented automation action in `AUTOMATION.md`, so the
routes are retained as a published contract rather than removed blindly.
`/refresh` and `/rescan` are aliases: both map to `search_local_items`
(which requires `query`).

## Icons

`icon` and `sidebar_icon` are intentionally identical inline SVGs.
**NC:** host fallback from `icon` to `sidebar_icon` is unconfirmed, so the
duplicate is kept to avoid a blank sidebar. `assets/app.png` is 512×512.

## Coverage

`pnpm test:coverage` runs vitest with the v8 provider configured in
`vitest.config.ts`. Numbers currently report 0%: the system under test is
loaded through native `createRequire` (like the host loads it), bypassing
vitest's transform/instrumentation. The config is in place for the
execute-level harness planned in T7; treat today's percentages as
unmeasured, not as zero coverage.

## Typecheck layout

- `pnpm typecheck` runs all three configs. `tsconfig.strict.json` now
  enforces `noImplicitAny` (runtime.ts remains in the base config only;
  strict migration is T7) and `skipLibCheck: false`, as does
  `tsconfig.ui.json`.
- The base `tsconfig.json` keeps `skipLibCheck: true`: its node-only lib
  set makes vitest's lib types reference DOM globals (`AbortSignal`,
  `EventTarget`, …) that are not declared there.
