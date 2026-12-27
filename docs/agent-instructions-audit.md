# Agent-instructions audit

This audit reduces prose agent rules to executable checks, tests, lint, and scripts, then measures what text still earns context-window space.

## Method

- Baseline is `git rev-parse main` / `git show main:<path>`.
- Final is the working tree after this audit. The worktree also received concurrent updates to `docs/architecture.md`, `docs/details.md`, `README.md`, and `.github/workflows/release.yml` from parallel work; those are included in the final snapshot but were not edited by this audit.
- Measurements are produced by `node scripts/measure-agent-text.mjs --ref main` and `node scripts/measure-agent-text.mjs`. Lines are newline count, words are whitespace-delimited tokens, chars are string characters, and estimated tokens are `ceil(chars / 4)` (a rough 4-chars-per-token budget).
- `Architecture/docs` counts `docs/architecture.md` and `docs/details.md`. `docs/verification.md` was added concurrently after baseline and is excluded from the baseline comparison. `README.md` is measured both whole and for its `## For Developers` section.
- Vendored `.agents/skills/**` is measured separately. `Vendored skills (agent docs)` counts `SKILL.md`, `worker.md`, playbooks, references, and `agents/*.yaml`; `Vendored skills (all tracked files)` includes scripts, fixtures, and corpus files.
- This audit report is excluded from the baseline/final instruction totals.

## Baseline vs final measurements

| Category | Files | Lines | Words | Chars | Est. tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Baseline: AGENTS.md** | 1 | 88 | 1117 | 7935 | 1984 |
| **Final: AGENTS.md** | 1 | 44 | 413 | 3028 | 757 |
| **Baseline: project skills (`.agents/skills/afz`) — 10 files** | 10 | 527 | 3324 | 20938 | 5239 |
| **Final: project skills (`.agents/skills/afz`) — 10 files** | 10 | 285 | 2396 | 15587 | 3900 |
| **Baseline: architecture/docs (`docs/architecture.md`, `docs/details.md`)** | 2 | 252 | 4999 | 34842 | 8711 |
| **Final: architecture/docs** | 2 | 272 | 5581 | 39543 | 9886 |
| **Baseline: README.md (whole)** | 1 | 75 | 820 | 6275 | 1569 |
| **Final: README.md (whole)** | 1 | 77 | 860 | 6557 | 1640 |
| **Baseline: README.md (developer section)** | 1 | 10 | 57 | 367 | 92 |
| **Final: README.md (developer section)** | 1 | 12 | 83 | 579 | 145 |
| **Baseline: vendored skills (agent docs)** | 151 | 3601 | 48032 | 303659 | 75973 |
| **Final: vendored skills (agent docs)** | 151 | 3601 | 48032 | 303659 | 75973 |
| **Baseline: vendored skills (all tracked files)** | 665 | 42308 | 207337 | 3748605 | 937395 |
| **Final: vendored skills (all tracked files)** | 665 | 42308 | 207337 | 3748605 | 937395 |
| **Final: audit report (working tree)** | 1 | 100 | 1666 | 11412 | 2853 |
| **Baseline: core total (AGENTS + afz skills + docs + README)** | 14 | 942 | 10260 | 69990 | 17503 |
| **Final: core total** | 14 | 678 | 9250 | 64715 | 16183 |

Audit-owned text (AGENTS.md + project `afz` skills) went from 1,642 lines / 4,441 words / 28,873 chars / ~7,223 est. tokens to 329 lines / 2,809 words / 18,615 chars / ~4,657 est. tokens: **−53% lines, −37% words, −35% estimated tokens**.

### Per-skill measurements (`.agents/skills/afz`)

| Skill | Baseline lines / words / est. tokens | Final lines / words / est. tokens |
| --- | ---: | ---: |
| `commit` | 21 / 163 / 244 | 17 / 143 / 222 |
| `commit-push` | 49 / 317 / 475 | 28 / 219 / 336 |
| `commit-push-increment` | 70 / 534 / 856 | 30 / 263 / 428 |
| `commit-push-increment-deploy` | 107 / 669 / 1068 | 53 / 445 / 755 |
| `commit-copy` | 46 / 235 / 395 | 22 / 193 / 339 |
| `uncommitted-copy` | 42 / 206 / 360 | 21 / 160 / 298 |
| `increment-version` | 52 / 321 / 529 | 17 / 188 / 313 |
| `pull-forgejo` | 61 / 376 / 562 | 40 / 316 / 489 |
| `pull-github` | 60 / 351 / 523 | 40 / 316 / 487 |
| `uncommit` | 19 / 152 / 234 | 17 / 153 / 238 |

`uncommit` stayed about the same because its safety boundaries are short and non-automatable; the other skills removed repeated workflow prose now enforced by `npm run verify`, `release-notes.mjs`, and the test/build commands.

## Mechanized rules and mutation proofs

`scripts/verify-repo.mjs` exports `CHECKS`, `runCheck()`, and `runChecks()`; `npm run verify` calls it. `tests/repo-guards.test.ts` calls the same functions against the current repo and constructs temporary fixtures for each mutation proof. All 14 named checks pass on the repo, and every mutation proof passes (29 tests when the guard suite is run directly).

| Former prose rule | Enforced by | Mutation proof in `tests/repo-guards.test.ts` |
| --- | --- | --- |
| `manifest.json`, `package.json`, `package-lock.json` (top-level and `packages[""]`), and `versions.json` must agree; `minAppVersion` is present | `versions-sync` check (`npm run verify`) | `versions-sync detects version drift and minAppVersion mismatch` (package drift, lock drift, minAppVersion mismatch, missing key) |
| `CHANGELOG.md` needs a non-empty `## <manifest.version>` section | `changelog-section` check invokes `release-notes.mjs` | `changelog-section requires a non-empty section for the manifest version` (empty and missing heading) |
| Runtime (`main.ts`, `src/*.ts`) avoids Node/Electron imports, `require()`, and Node globals; manifest stays mobile (`isDesktopOnly: false`) | `runtime-node-free` check plus `lint:obsidian` (`obsidianmd/no-nodejs-modules`) | `runtime-node-free rejects Node imports, require(), process, and desktop-only manifest` |
| `main.js` is generated, gitignored, and untracked | `generated-main-ignored` check | `generated-main-ignored requires main.js to be ignored and untracked` |
| Release workflow runs `verify`, lint, tests, build, tag/manifest check, release notes, and attaches all three files | `release-workflow` check | `release-workflow requires lint, test, build, tag check, notes, and all three assets` (mutates every step including verify and every asset) |
| `src/time-wheel.ts` geometry constants match `styles.css` custom properties | `time-wheel-css-sync` check | `time-wheel-css-sync detects drift in either CSS or TypeScript` |
| `styles.css` contains no `!important`, `scrollbar-width`, `mask-image`, or `display: contents` (comments excluded) | `css-community-safe` check | `css-community-safe rejects each disallowed CSS feature outside comments` (all four forbidden features) |
| Every `tests/*.test.ts` is executed by `npm test`, not silently ignored | `tests-wired` check plus `scripts/run-tests.mjs` auto-discovery | `tests-wired requires auto-discovery or an explicit plugin.test.ts import` (broken discovery and orphan test file) |
| Commands dispatched by menus/buttons exist in `addCommand()` calls | `command-ids` check | `command-ids rejects unknown dispatched IDs` |
| Status-bar menu items and schedule modal buttons dispatch through `executeCommand()`; status-bar click ignores non-primary buttons | `command-dispatch` check | `command-dispatch rejects missing click guard and direct modal calls` (guard removed, menu direct call, button direct call) |
| Nested `DEFAULTS` objects/arrays are merged explicitly, not only shallow-merged | `defaults-merge` check (supports `main.ts` `onload()` and `src/settings.ts` `merge*()` layout) | `defaults-merge rejects new unmerged composite settings and removed merges` |
| Every `.agents/skills/**/SKILL.md` has valid YAML frontmatter with `name` and `description`; names are unique; `afz` skills set `opencode/autoinvoke: false` | `skill-frontmatter` check | `skill-frontmatter rejects invalid frontmatter, duplicates, and autoinvoke` (5 mutations incl. block scalar handling) |
| Package scripts wire `verify`, lint, typecheck/build, test discovery, bump, and dev watch | `package-scripts` check | `package-scripts rejects missing verification and build wiring` |
| Tests stay Node-compatible and do not transitively import Obsidian or `main.ts` | `tests-node-compatible` check | `tests-node-compatible rejects tests that reach Obsidian or main.ts` |
| Tests run via `node --test` and the test file set is auto-discovered | `scripts/run-tests.mjs` + `package.json` test script + `tests-wired` | Included in `tests-wired` proof; `npm test` runs `scripts/run-tests.mjs` |

Run the guard suite directly with:

```sh
npx esbuild tests/repo-guards.test.ts --bundle --platform=node --format=esm --outfile=/tmp/opencode/repo-guards.mjs
node --test /tmp/opencode/repo-guards.mjs
```

## Text kept because it cannot be mechanized

- **Purpose and architecture context** in `AGENTS.md`: desktop/mobile product scope, the `main.ts` (Obsidian/UI) vs `src/*` (portable logic) split, the pointer to `docs/architecture.md`, and the note that new prayer/Islamic proper nouns may need adding to `brands` in `eslint.config.mjs` (lint flags casing but cannot infer which proper nouns are intended).
- **Command usage** in `AGENTS.md`: the command list, the required pre-finish sequence, and the single-test command. The existence/wiring of scripts is checked by `package-scripts`; choosing to run them is workflow.
- **Git environment quirks** in `AGENTS.md`: `origin` vs `forgejo` URLs, `main` tracking `forgejo/main` so a bare push skips GitHub, the push-both convention, and the Windows `http.sslBackend=schannel` certificate workaround.
- **Release vs vault-copy semantics** in `AGENTS.md` and the `afz` skills: never call a vault copy a deploy/release; the Windows vault path and the rule to ask rather than guess on Linux; never reuse or move a published tag; wait for and verify the GitHub workflow release; report version, commit, release status, and whether the vault copy happened. These depend on user intent, local filesystem paths, and external GitHub state.
- **Skill safety gates**: stop and ask on secrets or mixed diffs, confirm before pulling, choose commit/stash/discard/cancel for uncommitted work, require a second explicit confirmation before destructive discard, fast-forward-only pulls with no merge/rebase, remind to restore stashes, and preserve the `uncommit` read-only mode.
- **Editorial/communication judgment**: commit message concision and no tool footers, changelog scope/importance ordering/no duplicate bullets/skip internal refactors, when to stop and ask, subagent report fields, coordinator ownership, and the final plain-language response format.

## Vendored skills note

The 151 vendored pstack agent documents (3,601 lines / 48,032 words / ~75,973 estimated tokens) and 665 tracked files under `.agents/skills/**` (excluding `afz`) are third-party skills, not project-authored instructions. They were not edited. They dwarf the project-authored text: even after this audit, core project text is ~15.5k estimated tokens, while vendored agent docs are ~76k. `skill-frontmatter` still validates their frontmatter mechanically, and `skills-lock.json` records their vendored origin; `.agents/skills/security-review/` is untracked and left untouched as required.

## Doc follow-ups completed during integration

- `README.md` lists `npm run verify` and `npm run lint:obsidian` in the developer block.
- `docs/architecture.md` and `docs/details.md` name `src/settings.ts`, `src/obsidian-http.ts`, `scripts/verify-repo.mjs`, `scripts/run-tests.mjs`, `scripts/test-files.mjs`, `scripts/measure-agent-text.mjs`, `docs/verification.md`, and `docs/agent-instructions-audit.md`.
- The parallel `tests/fixed-bugs.test.ts`, `tests/invariants.test.ts`, and `tests/repo-guards.test.ts` are auto-discovered by `npm test`; repository lint and type checks are clean after integration.
