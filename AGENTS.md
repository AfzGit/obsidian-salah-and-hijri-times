# AGENTS.md

Obsidian plugin for prayer times, Iqama, Hijri dates, and reminders. Runs on desktop and mobile.

## Commands

- `npm run build` — the only typecheck (`tsc --noEmit`) plus a minified `main.js` bundle.
- `npm test` — bundles `tests/plugin.test.ts` with esbuild, then runs it under `node --test`.
- Run one test: `npm test` once, then `node --test --test-name-pattern="partial name" .test-build/plugin.test.mjs`.
- `npm run lint:obsidian` — ESLint with `eslint-plugin-obsidianmd`; must stay at zero errors and warnings.
- `npm run dev` — esbuild watch with inline sourcemaps; does **not** type-check.

No separate typecheck script. Before finishing, run `lint:obsidian`, `build`, then `test`.

## Testing

- Only `tests/plugin.test.ts` is executed. A new `tests/*.test.ts` is silently ignored unless it is imported from `plugin.test.ts` or the `test` script is changed; keep tests in that file.
- Tests import only `src/*`. Any module importing `obsidian` cannot run in Node, so keep Obsidian APIs and UI code in `main.ts` and modal classes, and pure logic in testable `src/*` modules.

## Architecture

- `main.ts` (large) owns plugin lifecycle, commands, settings, status bar, notification scheduling, and UI wiring. Portable logic lives in `src/*` with unit tests.
- `docs/architecture.md` is the detailed design reference (timezones, caches, data flow, layout, notifications). Read it before changing behavior; do not duplicate it.
- `src/time-wheel.ts` geometry constants are mirrored as CSS custom properties in `styles.css`; change both together.
- Status-bar menu items and modal buttons dispatch command IDs via `executeCommandById`. Add a command first; never call a modal method directly from a menu.

## Gotchas

- `main.js` is generated and gitignored. Never edit or commit it; the release workflow rebuilds it.
- `manifest.json` has `isDesktopOnly: false`. Runtime code (`main.ts`, `src/*`) must not import Node/Electron built-ins; use Obsidian's `requestUrl()` for HTTP. Node imports are allowed only in tests and the `*.mjs` scripts.
- `DEFAULTS` is shallow-merged with saved data. Every new nested settings object must also be merged explicitly in `onload()`, or old saves get partially populated objects.
- UI text follows the lint plugin's sentence-case rule. New prayer/Islamic proper nouns must be added to `brands` in `eslint.config.mjs`, or lint flags them.
- Release tags must equal `manifest.json` version exactly, with no `v` prefix, and `CHANGELOG.md` must contain a non-empty `## <version>` section (`release-notes.mjs` fails otherwise). `npm run bump:patch` only bumps patch versions in `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`; it does not update the changelog.

## Git

`origin` is GitHub; `forgejo` is the self-hosted mirror. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub. When the user asks to push, push to both `origin` and `forgejo` (branches and tags) unless they specify otherwise.
