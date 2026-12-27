# AGENTS.md

Obsidian plugin for prayer times, Iqama, Hijri dates, and reminders. Runs on desktop and mobile.

## Commands

- `npm run verify` — repo invariant checks (versions/CHANGELOG, mobile runtime, generated files, release workflow, time-wheel/CSS sync, CSS lint bans, test discovery, command wiring, settings merges, skill frontmatter, package scripts, Node-only test compatibility). Required before finishing.
- `npm run lint:obsidian` — ESLint with `eslint-plugin-obsidianmd`; zero errors and warnings.
- `npm run build` — only typecheck (`tsc --noEmit`) plus minified `main.js`.
- `npm test` — bundles every `tests/*.test.ts` and runs `node --test`.
- Run one test after `npm test`: `node --test --test-name-pattern="partial name" .test-build/plugin.test.mjs`.
- `npm run dev` — esbuild watch with inline sourcemaps; does not typecheck.

Before finishing, run `npm run verify`, `npm run lint:obsidian`, `npm run build`, then `npm test`.

## Context

- `main.ts` is Obsidian lifecycle and UI wiring; portable logic lives in `src/*` and runs under Node tests.
- `docs/architecture.md` is the detailed design reference (timezones, caches, data flow, layout, notifications). Read it before changing behavior; do not duplicate it.
- UI text lint enforces sentence case; add new prayer/Islamic proper nouns to `brands` in `eslint.config.mjs`.

## Git

`origin` is GitHub; `forgejo` is the self-hosted mirror. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub. When the user asks to push, push branches and tags to both remotes unless they specify otherwise.

- `origin` — `https://github.com/AfzGit/obsidian-salah-and-hijri-times.git`
- `forgejo` — `https://forgejo.home.arpa/afz/obsidian-salah-and-hijri-times.git`

On Windows, if Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` in this clone and retry.

## Releases and vault copies

Never use the same name for these two actions:

- **Release** — publish a GitHub Release by pushing the exact `manifest.json` version tag (no `v` prefix) to `origin`. `.github/workflows/release.yml` runs verify, lint, tests, build, tag/version and changelog checks, then attaches `main.js`, `manifest.json`, and `styles.css`.
- **Copy to vault** — copy `main.js`, `manifest.json`, and `styles.css` into the local Obsidian vault plugin folder. It publishes nothing. Never call it a deploy or a release.

Windows vault: `C:/Users/malan/OneDrive/Documents/Obsidian/Islam` → `.obsidian/plugins/salah-hijri-times`. Linux has no vault path configured; ask, never guess.

## Multi-agent work

- Main agent coordinates: split independent work across subagents with clear file ownership, review and integrate their changes, and run the checks above before reporting.
- Subagent reports: what changed or was investigated, files touched, commands run and results, open issues or decisions.
- Final replies: short plain language; lead bullets with one relevant emoji; cover what changed, user impact, testing, to-do, and warnings.
