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

- `origin` — `https://github.com/AfzGit/obsidian-salah-and-hijri-times.git`
- `forgejo` — `https://forgejo.home.arpa/afz/obsidian-salah-and-hijri-times.git`

The Forgejo certificate is trusted by Windows but not by Git's OpenSSL backend, so this clone sets `http.sslBackend=schannel` locally. If a fresh clone fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` in it.

## Releases and vault copies

Two different actions, never called by the same name:

- **Release** — a GitHub Release. Push tag `<manifest.json version>` (exact match, no `v` prefix) to `origin`; `.github/workflows/release.yml` runs tests and the build, then attaches `main.js`, `manifest.json`, and `styles.css`. `CHANGELOG.md` supplies the notes, so the matching `## <version>` section must exist and be non-empty, and it should cover every notable change since the previous release tag, including work not yet released.
- **Copy to vault** — write `main.js`, `manifest.json`, and `styles.css` into the local Obsidian vault. It publishes nothing. Never call it a deploy or a release.

Windows vault path: `C:/Users/malan/OneDrive/Documents/Obsidian/Islam`; the plugin folder is `.obsidian/plugins/salah-hijri-times`. Linux has no vault path configured yet.

## Multi-Agent Orchestration

- **Main agent as coordinator:** The main agent plans, delegates, coordinates subagents, tracks progress, reviews their work, and integrates the final implementation.
- **Delegate implementation:** For substantial features or tasks that can be divided into independent workstreams, spawn specialized subagents to implement them.
- **Parallel execution:** When multiple independent features or tasks need implementation, delegate them to separate subagents and run them in parallel whenever possible.
- **Clear ownership:** Give each subagent a clearly defined scope, expected deliverables, relevant context, and file ownership. Avoid having multiple agents modify the same files simultaneously unless their changes are explicitly coordinated.
- **Subagent reports:** Every subagent must return a concise summary containing:
  - What it implemented or investigated.
  - Files created or modified.
  - Tests executed and their results.
  - Any outstanding issues, limitations, or decisions requiring the main agent's attention.
- **Main agent review:** The main agent must review subagent results and changes, resolve conflicts, and ensure everything integrates correctly. Do not blindly trust delegated implementations.
- **Testing is mandatory:** After implementing a feature, run the relevant tests. After integrating multiple features, run the appropriate integration tests and the project's relevant test suite. Fix failures before considering the work complete. Never claim tests passed if they were not executed. For this repo that means `npm run lint:obsidian`, `npm run build`, then `npm test`, with tests kept in `tests/plugin.test.ts`.
- **Progress checklist:** At the beginning of substantial tasks, create a checklist of implementation steps. Keep it updated as work progresses, marking tasks completed, in progress, or blocked. Include delegated tasks and their status.
- **Final report:** Before finishing, provide a summary of completed work, tests and their results, and any remaining issues.

### Delegation Guidelines

- Prefer subagents for independent, parallelizable tasks.
- Use specialized agents for research, implementation, code review, and testing when appropriate.
- Do not spawn subagents for trivial changes or tasks with tightly coupled dependencies.
- The main agent remains accountable for the overall quality and correctness of the final implementation.

### User-Friendly Final Main Agent Response

- **Emojis:** Lead each bullet with a fitting emoji so the response is easy to scan. Keep it to one emoji per item, not decoration around every sentence.
- **Plain language:** Write the main agent's final response in simple, non-technical language. Avoid unnecessary jargon, internal implementation details, and complicated explanations. (📝)
- **What changed:** Briefly list what was implemented, fixed, or modified. (🔧)
- **User impact:** Explain what the changes mean for the end user, including how they improve the experience or solve the original problem. (👤)
- **Testing:** Briefly state what tests were run and whether they passed or failed. (🧪)
- **To-do:** Mention anything incomplete or requiring attention. (📋)
- **Be concise:** Focus on the important outcomes rather than describing every implementation detail. (✂️)
- **Recommend:** Concisely recommend the next step(s) forward. (👉)
- **Warnings:** Anything critical, urgent or in the future that the user should be made aware of. (⚠️)

The final response should let someone without programming knowledge quickly understand: what was done, what changed for them, whether everything works, and whether anything is left To-do (and what comes next).
