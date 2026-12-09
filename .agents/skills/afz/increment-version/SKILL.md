---
name: Increment version
description: "Increment the plugin patch version and add the matching CHANGELOG section. Does not build, test, commit, tag, push, release, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Increment version

Bump the patch version and write the changelog entry. Nothing else.

## 1. Bump

```powershell
npm run bump:patch
```

It updates `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`. Read the new version from `manifest.json`.

Only the patch number changes (`x.y.z` to `x.y.z+1`). If the user asked for a minor or major bump, edit the four files to the version they asked for instead.

## 2. Write the changelog section

`npm run bump:patch` does not touch `CHANGELOG.md`. Add a section directly under `# Changelog`:

```md
## <new version>

- <user-visible change>
```

- Summarize what changed since the previous release. Read `git log --oneline` since the last tag, plus `git diff` for uncommitted work.
- One bullet per user-facing change. Skip internal refactors unless they change behavior or dependencies.
- Match the existing style: sentence case, one line per bullet.
- The section must exist and be non-empty; `release-notes.mjs` fails otherwise.

## 3. Check

```powershell
node release-notes.mjs
```

It prints the new section. A non-zero exit means the heading is missing or empty, so fix it.

Also confirm the version matches in `manifest.json`, `package.json`, `package-lock.json`, `versions.json`, and the `## <version>` heading.

## 4. Stop

Leave the changes uncommitted unless the user explicitly asks to commit. Do not build, test, tag, push, release, or copy to the vault.

Report the new version, the changelog bullets, and the files changed.
