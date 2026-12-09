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

- **Scope:** every notable change since the previous release tag, including commits made after that release and uncommitted work still in the tree. Find the previous tag with `git describe --tags --abbrev=0`; gather commits with `git log --oneline <tag>..HEAD`, and pending work with `git status --short` and `git diff`.
- Read the existing sections first. Do not repeat a bullet an earlier version already lists; if a notable change was missed, add it here.
- One bullet per notable change, ordered by importance rather than commit order. Skip pure internal refactors unless they change behavior or dependencies.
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
