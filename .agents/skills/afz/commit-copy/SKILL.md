---
name: Commit and copy to vault
description: "Commit all changes, build the plugin, and copy main.js, manifest.json, and styles.css into the Obsidian vault plugin folder."
metadata:
  opencode/autoinvoke: false
---

# Commit and copy to vault

Build, commit, then copy the build into the local Obsidian vault. This is a **copy to vault**, not a release. It publishes, pushes, and tags nothing.

1. Run `npm run build`. Fix errors before committing; never commit or copy a failed build.
2. Commit all changes as described in `commit`: inspect the diff, stop on secrets or mixed unrelated work, `git add -A`, never stage `main.js`, write a concise message, and confirm a clean tree.
3. Copy all three files to the vault:
   - Windows vault: `C:/Users/malan/OneDrive/Documents/Obsidian/Islam` → `.obsidian/plugins/salah-hijri-times`.
   - Linux/Ubuntu: no vault path configured. Skip the copy, keep the commit, and ask the user for the path; never guess.

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

4. Confirm the copied `main.js` timestamp is newer than the build start, the vault `manifest.json` version matches the repo's, and the working tree is clean apart from ignored build output. Tell the user to reload the plugin in Obsidian.
