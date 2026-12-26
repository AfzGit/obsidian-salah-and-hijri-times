---
name: Increment version
description: "Increment the plugin patch version and add the matching CHANGELOG section. Does not build, test, commit, tag, push, release, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Increment version

Bump the patch version and write the changelog entry. Nothing else.

1. Run `npm run bump:patch` and read the new version from `manifest.json`. Only the patch number changes; if the user asked for a minor or major bump, edit the four version files to that version instead.
2. Add a non-empty `## <version>` section directly under `# Changelog` in `CHANGELOG.md` covering every notable change since the previous release tag (`git describe --tags --abbrev=0`, `git log --oneline <tag>..HEAD`, `git status --short`, `git diff`). Use sentence-case bullets ordered by importance, no duplicates from earlier sections, and skip pure internal refactors.
3. Run `npm run verify` (version sync and changelog presence) and `node release-notes.mjs` (prints the section; fails if missing or empty).
4. Stop. Leave changes uncommitted unless the user explicitly asks otherwise. Do not build, test, commit, tag, push, release, or copy to the vault.

Report the new version, changelog bullets, and files changed.
