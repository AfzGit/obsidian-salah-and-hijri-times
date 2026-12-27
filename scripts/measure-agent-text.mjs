import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REF_PREFIX = "--ref";
const CATEGORY_ORDER = [
  "AGENTS.md",
  "Project skills (.agents/skills/afz)",
  "Architecture/docs (docs/*.md)",
  "README.md (whole)",
  "README.md (developer section)",
  "Vendored skills (agent docs)",
  "Vendored skills (all tracked files)",
  "Audit report (docs/agent-instructions-audit.md)",
];

function gitText(root, args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function listTrackedFiles(root, ref) {
  if (ref) {
    return gitText(root, ["ls-tree", "-r", "-z", "--name-only", ref]).split("\0").filter(Boolean);
  }
  return gitText(root, ["ls-files", "-z"]).split("\0").filter(Boolean);
}

function readTrackedFile(root, ref, file) {
  if (ref) {
    return gitText(root, ["show", `${ref}:${file}`]);
  }
  return readFileSync(path.join(root, file), "utf8");
}

function isVendoredAgentDoc(file) {
  if (!file.startsWith(".agents/skills/") || file.startsWith(".agents/skills/afz/")) return false;
  if (file.includes("/scripts/")) return false;
  return (
    file.endsWith("/SKILL.md") ||
    file.endsWith("/worker.md") ||
    /\/playbooks\/.*\.md$/.test(file) ||
    /\/references\/.*\.md$/.test(file) ||
    /\/agents\/[^/]+\.ya?ml$/.test(file)
  );
}

function developerSection(readme) {
  const lines = readme.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^## For Developers\s*$/.test(line));
  if (start === -1) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) {
    if (/^## /.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n").trimEnd() + "\n";
}

function measureText(text) {
  const lines = (text.match(/\n/g) ?? []).length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const chars = text.length;
  return { files: 1, lines, words, chars, tokens: Math.ceil(chars / 4) };
}

function combine(stats, addition) {
  for (const key of ["files", "lines", "words", "chars", "tokens"]) {
    stats[key] += addition[key] ?? 0;
  }
}

function measure(root, ref) {
  const files = listTrackedFiles(root, ref);
  const categories = new Map(CATEGORY_ORDER.map((name) => [name, { files: 0, lines: 0, words: 0, chars: 0, tokens: 0 }]));
  const add = (category, text) => {
    const stats = categories.get(category);
    if (!stats) throw new Error(`Unknown category: ${category}`);
    combine(stats, measureText(text));
  };
  for (const file of files) {
    if (file === "AGENTS.md") {
      add("AGENTS.md", readTrackedFile(root, ref, file));
    } else if (file.startsWith(".agents/skills/afz/")) {
      add("Project skills (.agents/skills/afz)", readTrackedFile(root, ref, file));
    } else if (file === "docs/architecture.md" || file === "docs/details.md") {
      add("Architecture/docs (docs/*.md)", readTrackedFile(root, ref, file));
    } else if (file === "README.md") {
      const readme = readTrackedFile(root, ref, file);
      add("README.md (whole)", readme);
      const developer = developerSection(readme);
      if (developer !== null) add("README.md (developer section)", developer);
    } else if (file === "docs/agent-instructions-audit.md") {
      add("Audit report (docs/agent-instructions-audit.md)", readTrackedFile(root, ref, file));
    } else if (file.startsWith(".agents/skills/")) {
      const text = readTrackedFile(root, ref, file);
      combine(categories.get("Vendored skills (all tracked files)"), measureText(text));
      if (isVendoredAgentDoc(file)) {
        add("Vendored skills (agent docs)", text);
      }
    }
  }
  return categories;
}

function printTable(label, categories) {
  console.log(`\n${label}`);
  console.log("| Category | Files | Lines | Words | Chars | Est. tokens |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const name of CATEGORY_ORDER) {
    const stats = categories.get(name);
    console.log(`| ${name} | ${stats.files} | ${stats.lines} | ${stats.words} | ${stats.chars} | ${stats.tokens} |`);
  }
  const coreNames = [
    "AGENTS.md",
    "Project skills (.agents/skills/afz)",
    "Architecture/docs (docs/*.md)",
    "README.md (whole)",
  ];
  const core = { files: 0, lines: 0, words: 0, chars: 0, tokens: 0 };
  for (const name of coreNames) combine(core, categories.get(name));
  console.log(`| Core total (AGENTS + afz skills + docs + README) | ${core.files} | ${core.lines} | ${core.words} | ${core.chars} | ${core.tokens} |`);
}

function main() {
  const args = process.argv.slice(2);
  const root = process.cwd();
  let ref = null;
  const refIndex = args.indexOf(REF_PREFIX);
  if (refIndex !== -1) {
    ref = args[refIndex + 1];
    if (!ref) {
      console.error("--ref requires a git ref.");
      process.exitCode = 1;
      return;
    }
  }
  try {
    if (args.includes("--json")) {
      console.log(JSON.stringify({ ref: ref ?? "worktree", categories: Object.fromEntries(measure(root, ref)) }, null, 2));
      return;
    }
    printTable(ref ? `Baseline (${ref})` : "Working tree", measure(root, ref));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) main();
