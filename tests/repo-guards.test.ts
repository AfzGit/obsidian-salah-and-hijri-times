import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { CHECKS, runCheck, runChecks } from "../scripts/verify-repo.mjs";

function findRepoRoot() {
  let directory = path.resolve(process.cwd());
  while (true) {
    if (
      existsSync(path.join(directory, "scripts", "verify-repo.mjs")) &&
      existsSync(path.join(directory, "package.json"))
    ) {
      return directory;
    }
    const parent = path.dirname(directory);
    if (parent === directory) throw new Error("Could not find the repository root.");
    directory = parent;
  }
}

const repoRoot = findRepoRoot();
const temporaryRoots: string[] = [];

function writeFile(root: string, relativePath: string, content: string): void {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
}

function makeFixture(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), "salah-repo-guards-"));
  temporaryRoots.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    writeFile(root, relativePath, content);
  }
  return root;
}

function copyRepoFiles(root: string, relativePaths: string[]): void {
  for (const relativePath of relativePaths) {
    writeFile(root, relativePath, readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n"));
  }
}

function editFile(root: string, relativePath: string, transform: (text: string) => string): void {
  const filePath = path.join(root, relativePath);
  const before = readFileSync(filePath, "utf8");
  const after = transform(before);
  assert.notEqual(after, before, `fixture mutation did not change ${relativePath}`);
  writeFileSync(filePath, after);
}

function git(root: string, args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

after(() => {
  for (const root of temporaryRoots) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("repo guards on this repository", () => {
  for (const check of CHECKS) {
    it(`passes ${check.name}`, () => {
      assert.doesNotThrow(() => runCheck(check.name, repoRoot));
    });
  }
  it("reports every named check without hiding failures", () => {
    const results = runChecks(repoRoot);
    assert.equal(results.length, CHECKS.length);
    assert.deepEqual(results.map((result) => result.name), CHECKS.map((check) => check.name));
    assert.ok(results.every((result) => result.ok), JSON.stringify(results.filter((result) => !result.ok)));
  });
});

describe("repo guard mutation proofs", () => {
  it("versions-sync detects version drift and minAppVersion mismatch", () => {
    const files = () => ({
      "manifest.json": JSON.stringify({ version: "1.2.3", minAppVersion: "1.5.0" }),
      "package.json": JSON.stringify({ version: "1.2.3" }),
      "package-lock.json": JSON.stringify({ version: "1.2.3", packages: { "": { version: "1.2.3" } } }),
      "versions.json": JSON.stringify({ "1.2.3": "1.5.0" }),
    });
    const base = makeFixture(files());
    assert.doesNotThrow(() => runCheck("versions-sync", base));
    editFile(base, "package.json", (text) => text.replace("1.2.3", "1.2.4"));
    assert.throws(() => runCheck("versions-sync", base), /package\.json version/);
    const lockDrift = makeFixture(files());
    editFile(lockDrift, "package-lock.json", (text) => text.replace('"packages":{"":{"version":"1.2.3"}}', '"packages":{"":{"version":"9.9.9"}}'));
    assert.throws(() => runCheck("versions-sync", lockDrift), /packages\[""\]\.version/);
    const minApp = makeFixture(files());
    editFile(minApp, "versions.json", (text) => text.replace("1.5.0", "1.4.0"));
    assert.throws(() => runCheck("versions-sync", minApp), /minAppVersion/);
    const missingKey = makeFixture(files());
    editFile(missingKey, "versions.json", (text) => text.replace("1.2.3", "1.2.2"));
    assert.throws(() => runCheck("versions-sync", missingKey), /missing key 1\.2\.3/);
  });

  it("changelog-section requires a non-empty section for the manifest version", () => {
    const base = makeFixture({
      "manifest.json": JSON.stringify({ version: "1.2.3" }),
      "CHANGELOG.md": "# Changelog\n\n## 1.2.3\n\n- Something changed.\n",
    });
    copyRepoFiles(base, ["release-notes.mjs"]);
    assert.doesNotThrow(() => runCheck("changelog-section", base));
    editFile(base, "CHANGELOG.md", (text) => text.replace("- Something changed.\n", ""));
    assert.throws(() => runCheck("changelog-section", base), /empty/);
    const missing = makeFixture({
      "manifest.json": JSON.stringify({ version: "1.2.3" }),
      "CHANGELOG.md": "# Changelog\n\n## 1.2.2\n\n- Old.\n",
    });
    copyRepoFiles(missing, ["release-notes.mjs"]);
    assert.throws(() => runCheck("changelog-section", missing), /no "## 1\.2\.3" section/);
  });

  it("runtime-node-free rejects Node imports, require(), process, and desktop-only manifest", () => {
    const files = () => ({
      "manifest.json": JSON.stringify({ isDesktopOnly: false }),
      "main.ts": "export const ready = true;\n",
      "src/ok.ts": "export const value = 1;\n",
    });
    const base = makeFixture(files());
    assert.doesNotThrow(() => runCheck("runtime-node-free", base));
    const nodeImport = makeFixture(files());
    editFile(nodeImport, "src/ok.ts", (text) => `import fs from "node:fs";\n${text}`);
    assert.throws(() => runCheck("runtime-node-free", nodeImport), /imports Node\/Electron module/);
    const requireCall = makeFixture(files());
    editFile(requireCall, "src/ok.ts", (text) => `${text}export const fs = require("fs");\n`);
    assert.throws(() => runCheck("runtime-node-free", requireCall), /calls require\(\)/);
    const processUse = makeFixture(files());
    editFile(processUse, "main.ts", (text) => `${text}export const env = process.env;\n`);
    assert.throws(() => runCheck("runtime-node-free", processUse), /references Node global "process"/);
    const nestedFile = makeFixture(files());
    writeFile(nestedFile, "src/nested/deep.ts", "export const env = process.env.X;\n");
    assert.throws(() => runCheck("runtime-node-free", nestedFile), /references Node global "process"/);
    const templateUse = makeFixture(files());
    editFile(templateUse, "src/ok.ts", (text) => `${text}export const env = \`prefix-\${process.env.X}\`;\n`);
    assert.throws(() => runCheck("runtime-node-free", templateUse), /references Node global "process"/);
    const typeOnly = makeFixture(files());
    editFile(typeOnly, "src/ok.ts", (text) => `import type { Stats } from "node:fs";\n${text}export type Value = Stats;\n`);
    assert.doesNotThrow(() => runCheck("runtime-node-free", typeOnly));
    const desktopOnly = makeFixture(files());
    editFile(desktopOnly, "manifest.json", (text) => text.replace("false", "true"));
    assert.throws(() => runCheck("runtime-node-free", desktopOnly), /isDesktopOnly/);
  });

  it("generated-main-ignored requires main.js to be ignored and untracked", () => {
    const base = makeFixture({ ".gitignore": "main.js\n", "main.js": "generated\n" });
    git(base, ["init", "-q"]);
    assert.doesNotThrow(() => runCheck("generated-main-ignored", base));
    git(base, ["add", "-f", "main.js"]);
    assert.throws(() => runCheck("generated-main-ignored", base), /tracked by git/);
    const notIgnored = makeFixture({ ".gitignore": "", "main.js": "generated\n" });
    git(notIgnored, ["init", "-q"]);
    assert.throws(() => runCheck("generated-main-ignored", notIgnored), /not gitignored/);
  });

  it("release-workflow requires lint, test, build, tag check, notes, and all three assets", () => {
    const fixture = () => {
      const root = makeFixture();
      copyRepoFiles(root, [".github/workflows/release.yml"]);
      return root;
    };
    const base = fixture();
    assert.doesNotThrow(() => runCheck("release-workflow", base));
    const mutations: Array<[string, (text: string) => string]> = [
      ["verify", (text: string) => text.replace(/^\s*- name: Verify repository invariants\n\s*run: npm run verify\n/m, "")],
      ["lint", (text: string) => text.replace(/^\s*- name: Lint plugin[\s\S]*?run: npm run lint:obsidian\n/m, "")],
      ["test", (text: string) => text.replace(/^\s*- name: Run tests\n\s*run: npm test\n/m, "")],
      ["build", (text: string) => text.replace(/^\s*- name: Build plugin\n\s*run: npm run build\n/m, "")],
      ["release-notes", (text: string) => text.replace(/^\s*- name: Extract release notes[\s\S]*?run: node release-notes\.mjs[^\n]*\n/m, "")],
      ["release-notes ref", (text: string) => text.replace("node release-notes.mjs \"$GITHUB_REF_NAME\"", "node release-notes.mjs \"$tag\"")],
      ["tag check", (text: string) => text.replace(/if \[ "\$tag" != "\$version" \]; then[\s\S]*?fi\n/, "")],
      ["asset main.js", (text: string) => text.replace(/main\.js manifest\.json styles\.css/g, "manifest.json styles.css")],
      ["asset styles.css", (text: string) => text.replace(/main\.js manifest\.json styles\.css/g, "main.js manifest.json")],
    ];
    for (const [label, transform] of mutations) {
      const mutated = fixture();
      editFile(mutated, ".github/workflows/release.yml", transform);
      assert.throws(() => runCheck("release-workflow", mutated), Error, `release workflow mutation should fail: ${label}`);
    }
  });

  it("time-wheel-css-sync detects drift in either CSS or TypeScript", () => {
    const files = () => {
      const root = makeFixture();
      copyRepoFiles(root, ["src/time-wheel.ts", "styles.css"]);
      return root;
    };
    const base = files();
    assert.doesNotThrow(() => runCheck("time-wheel-css-sync", base));
    const cssDrift = files();
    editFile(cssDrift, "styles.css", (text) => text.replace("--salah-time-row-height:38px", "--salah-time-row-height:39px"));
    assert.throws(() => runCheck("time-wheel-css-sync", cssDrift), /salah-time-row-height/);
    const tsDrift = files();
    editFile(tsDrift, "src/time-wheel.ts", (text) => text.replace("TIME_WHEEL_VISIBLE_ROWS = 5", "TIME_WHEEL_VISIBLE_ROWS = 6"));
    assert.throws(() => runCheck("time-wheel-css-sync", tsDrift), /salah-time-visible-rows/);
  });

  it("css-community-safe rejects each disallowed CSS feature outside comments", () => {
    const fixture = () => {
      const root = makeFixture();
      copyRepoFiles(root, ["styles.css"]);
      return root;
    };
    const base = fixture();
    assert.doesNotThrow(() => runCheck("css-community-safe", base));
    const cases: Array<[string, RegExp]> = [
      [".x{color:red !important}", /!important/],
      [".x{scrollbar-width:none}", /scrollbar-width/],
      [".x{mask-image:linear-gradient(black,white)}", /mask-image/],
      [".x{display:contents}", /display: contents/],
    ];
    for (const [css, pattern] of cases) {
      const root = fixture();
      editFile(root, "styles.css", (text: string) => `${text}\n${css}\n`);
      assert.throws(() => runCheck("css-community-safe", root), pattern);
    }
  });

  it("tests-wired requires auto-discovery or an explicit plugin.test.ts import", () => {
    const auto = makeFixture({
      "package.json": JSON.stringify({ scripts: { test: "node scripts/run-tests.mjs" } }),
      "tests/plugin.test.ts": "",
      "tests/extra.test.ts": "export {};\n",
    });
    copyRepoFiles(auto, ["scripts/run-tests.mjs"]);
    assert.doesNotThrow(() => runCheck("tests-wired", auto));
    editFile(auto, "scripts/run-tests.mjs", (text: string) => text.replace(/discoverTestFiles/g, "readdirSync"));
    assert.throws(() => runCheck("tests-wired", auto), /does not discover/);

    const explicit = makeFixture({
      "package.json": JSON.stringify({ scripts: { test: "esbuild tests/plugin.test.ts --bundle" } }),
      "tests/plugin.test.ts": 'import "./a.test";\n',
      "tests/a.test.ts": "export {};\n",
      "tests/b.test.ts": "export {};\n",
    });
    assert.throws(() => runCheck("tests-wired", explicit), /tests\/b\.test\.ts is not imported/);
    writeFile(explicit, "tests/plugin.test.ts", 'import "./a.test";\nimport "./b.test";\n');
    assert.doesNotThrow(() => runCheck("tests-wired", explicit));
  });

  it("command-ids rejects unknown dispatched IDs", () => {
    const root = makeFixture();
    copyRepoFiles(root, ["main.ts"]);
    assert.doesNotThrow(() => runCheck("command-ids", root));
    editFile(root, "main.ts", (text) =>
      text.replace('this.executeCommand("edit-iqama-times")', 'this.executeCommand("missing-command")'),
    );
    assert.throws(() => runCheck("command-ids", root), /unknown command IDs: missing-command/);
  });

  it("command-dispatch rejects missing click guard and direct modal calls", () => {
    const fixture = () => {
      const root = makeFixture();
      copyRepoFiles(root, ["main.ts"]);
      return root;
    };
    const base = fixture();
    assert.doesNotThrow(() => runCheck("command-dispatch", base));
    const noGuard = fixture();
    editFile(noGuard, "main.ts", (text) => text.replace("if (event.button !== 0) return;", ""));
    assert.throws(() => runCheck("command-dispatch", noGuard), /ignore non-primary/);
    const menuDirect = fixture();
    editFile(menuDirect, "main.ts", (text) =>
      text.replace(
        'menu.addItem((item) => item.setTitle("Update Iqama times").setIcon("clock").onClick(() => this.executeCommand("edit-iqama-times")));',
        'menu.addItem((item) => item.setTitle("Update Iqama times").setIcon("clock").onClick(() => this.openIqamaEditor()));',
      ),
    );
    assert.throws(() => runCheck("command-dispatch", menuDirect), /status-bar menu items/);
    const buttonDirect = fixture();
    editFile(buttonDirect, "main.ts", (text) =>
      text.replace(
        'addButtonIcon(new ButtonComponent(actions).setButtonText("Update Iqama times"), "clock").onClick(() => this.executeCommand("edit-iqama-times"));',
        'addButtonIcon(new ButtonComponent(actions).setButtonText("Update Iqama times"), "clock").onClick(() => this.openIqamaEditor());',
      ),
    );
    assert.throws(() => runCheck("command-dispatch", buttonDirect), /Schedule modal buttons/);
  });

  it("defaults-merge rejects new unmerged composite settings and removed merges", () => {
    const fixture = () => {
      const root = makeFixture();
      copyRepoFiles(root, ["main.ts", "src/settings.ts"]);
      return root;
    };
    const base = fixture();
    assert.doesNotThrow(() => runCheck("defaults-merge", base));
    const newNested = fixture();
    editFile(newNested, "src/settings.ts", (text) =>
      text.replace("lastHijriMonthReminderKey: \"\",", "lastHijriMonthReminderKey: \"\",\n  newSection: { alpha: 1 },"),
    );
    assert.throws(() => runCheck("defaults-merge", newNested), /newSection/);
    const removedMerge = fixture();
    editFile(removedMerge, "src/settings.ts", (text) =>
      text.replace("mergeJumuahRule(saved.khutbah, DEFAULTS.jumuah.khutbah", "mergeJumuahRule(saved.khutbah, { mode: \"disabled\" }"),
    );
    assert.throws(() => runCheck("defaults-merge", removedMerge), /jumuah\.khutbah/);
  });

  it("skill-frontmatter rejects invalid frontmatter, duplicates, and autoinvoke", () => {
    const baseFiles = () => ({
      ".agents/skills/afz/commit/SKILL.md": [
        "---",
        "name: Commit",
        'description: "Commit changes."',
        "metadata:",
        "  opencode/autoinvoke: false",
        "---",
        "",
        "# Commit",
        "",
      ].join("\n"),
      ".agents/skills/other/SKILL.md": [
        "---",
        "name: other",
        "description: >-",
        "  A folded description",
        "  across lines.",
        "---",
        "",
        "# Other",
        "",
      ].join("\n"),
    });
    const base = makeFixture(baseFiles());
    assert.doesNotThrow(() => runCheck("skill-frontmatter", base));

    const autoinvoke = makeFixture(baseFiles());
    editFile(autoinvoke, ".agents/skills/afz/commit/SKILL.md", (text) => text.replace("opencode/autoinvoke: false", "opencode/autoinvoke: true"));
    assert.throws(() => runCheck("skill-frontmatter", autoinvoke), /autoinvoke/);

    const missingMetadata = makeFixture(baseFiles());
    editFile(missingMetadata, ".agents/skills/afz/commit/SKILL.md", (text) =>
      text.replace("metadata:\n  opencode/autoinvoke: false\n", ""),
    );
    assert.throws(() => runCheck("skill-frontmatter", missingMetadata), /autoinvoke/);

    const missingDescription = makeFixture(baseFiles());
    editFile(missingDescription, ".agents/skills/other/SKILL.md", (text) =>
      text.replace(/description: >-[\s\S]*?---/, "---"),
    );
    assert.throws(() => runCheck("skill-frontmatter", missingDescription), /description/);

    const duplicate = makeFixture(baseFiles());
    editFile(duplicate, ".agents/skills/other/SKILL.md", (text) => text.replace("name: other", "name: Commit"));
    assert.throws(() => runCheck("skill-frontmatter", duplicate), /reuses skill name/);

    const badYaml = makeFixture(baseFiles());
    editFile(badYaml, ".agents/skills/afz/commit/SKILL.md", (text) =>
      text.replace('description: "Commit changes."', 'description: "unterminated'),
    );
    assert.throws(() => runCheck("skill-frontmatter", badYaml), /unterminated/);
  });

  it("package-scripts rejects missing verification and build wiring", () => {
    const fixture = () => {
      const root = makeFixture();
      copyRepoFiles(root, ["package.json"]);
      return root;
    };
    const base = fixture();
    assert.doesNotThrow(() => runCheck("package-scripts", base));
    const noVerify = fixture();
    editFile(noVerify, "package.json", (text) => text.replace('"verify": "node scripts/verify-repo.mjs"', '"verify": "true"'));
    assert.throws(() => runCheck("package-scripts", noVerify), /verify script/);
    const noTypecheck = fixture();
    editFile(noTypecheck, "package.json", (text) => text.replace("tsc --noEmit && ", ""));
    assert.throws(() => runCheck("package-scripts", noTypecheck), /tsc --noEmit/);
    const oldTest = fixture();
    editFile(oldTest, "package.json", (text) => text.replace("node scripts/run-tests.mjs", "esbuild tests/plugin.test.ts"));
    assert.throws(() => runCheck("package-scripts", oldTest), /test script/);
    const warningLint = fixture();
    editFile(warningLint, "package.json", (text) => text.replace("eslint . --max-warnings=0", "eslint ."));
    assert.throws(() => runCheck("package-scripts", warningLint), /max-warnings=0/);
    const noEngines = fixture();
    editFile(noEngines, "package.json", (text) => text.replace(/\s*"engines": \{[\s\S]*?\},/, ""));
    assert.throws(() => runCheck("package-scripts", noEngines), /engines\.node/);
  });

  it("tests-node-compatible rejects tests that reach Obsidian or main.ts", () => {
    const files = () => ({
      "tests/a.test.ts": 'import { value } from "../src/a";\nvoid value;\n',
      "src/a.ts": "export const value = 1;\n",
    });
    const base = makeFixture(files());
    assert.doesNotThrow(() => runCheck("tests-node-compatible", base));
    const obsidianImport = makeFixture(files());
    editFile(obsidianImport, "src/a.ts", (text) => `import { App } from "obsidian";\n${text}export type Uses = App;\n`);
    assert.throws(() => runCheck("tests-node-compatible", obsidianImport), /imports obsidian/);
    const mainImport = makeFixture({
      "tests/a.test.ts": 'import "../main";\n',
      "main.ts": "export const app = 1;\n",
    });
    assert.throws(() => runCheck("tests-node-compatible", mainImport), /main\.ts is imported/);
  });
});
