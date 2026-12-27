import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTestFiles } from "./test-files.mjs";

const BUILTIN_MODULES = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

function readText(root, relativePath) {
  const filePath = path.join(root, relativePath);
  if (!existsSync(filePath)) {
    throw new Error(`${relativePath} is missing.`);
  }
  return readFileSync(filePath, "utf8");
}

function readJson(root, relativePath) {
  try {
    return JSON.parse(readText(root, relativePath));
  } catch (error) {
    throw new Error(`${relativePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function runGit(root, args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function scanJavaScript(text, stripStrings = false) {
  let result = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") {
        result += " ";
        index++;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      result += "  ";
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        result += text[index] === "\n" ? "\n" : " ";
        index++;
      }
      if (index < text.length) {
        result += "  ";
        index += 2;
      }
      continue;
    }
    if (char === "`" && stripStrings) {
      result += "`";
      index++;
      while (index < text.length) {
        const current = text[index];
        if (current === "\\") {
          result += "  ";
          index += 2;
          continue;
        }
        if (current === "`") {
          result += "`";
          index++;
          break;
        }
        if (current === "$" && text[index + 1] === "{") {
          result += "${";
          index += 2;
          let depth = 1;
          while (index < text.length && depth > 0) {
            const inner = text[index];
            if (inner === "\\") {
              result += "  ";
              index += 2;
              continue;
            }
            if (inner === "\"" || inner === "'") {
              const quote = inner;
              result += quote;
              index++;
              while (index < text.length) {
                const value = text[index];
                if (value === "\\") {
                  result += "  ";
                  index += 2;
                  continue;
                }
                if (value === quote) {
                  result += quote;
                  index++;
                  break;
                }
                result += value === "\n" ? "\n" : " ";
                index++;
              }
              continue;
            }
            if (inner === "{") depth++;
            if (inner === "}") {
              depth--;
              if (depth === 0) {
                result += "}";
                index++;
                break;
              }
            }
            result += inner;
            index++;
          }
          continue;
        }
        result += current === "\n" ? "\n" : " ";
        index++;
      }
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      const quote = char;
      result += char;
      index++;
      while (index < text.length) {
        const current = text[index];
        if (current === "\\") {
          result += stripStrings ? " " : current;
          index++;
          if (index < text.length) {
            result += stripStrings ? (text[index] === "\n" ? "\n" : " ") : text[index];
            index++;
          }
          continue;
        }
        if (current === quote) {
          result += current;
          index++;
          break;
        }
        result += stripStrings ? (current === "\n" ? "\n" : " ") : current;
        index++;
      }
      continue;
    }
    result += char;
    index++;
  }
  return result;
}

function stripComments(text) {
  return scanJavaScript(text);
}

function stripCommentsAndStrings(text) {
  return scanJavaScript(text, true);
}

function findMatchingBrace(text, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < text.length; index++) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index++;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index++;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index++;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return text.slice(openIndex, index + 1);
    }
  }
  throw new Error("Unbalanced brace block in source.");
}

function extractBlock(source, marker) {
  const start = source.indexOf(marker);
  if (start === -1) {
    throw new Error(`main.ts is missing ${marker}.`);
  }
  const open = source.indexOf("{", start + marker.length - 1);
  if (open === -1) {
    throw new Error(`main.ts ${marker} has no block.`);
  }
  return findMatchingBrace(source, open);
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor++) {
    if (text[cursor] === "\n") line++;
  }
  return line;
}

function tokenizeJavaScript(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index++;
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index++;
      index += 2;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      const quote = char;
      let value = "";
      const start = index;
      index++;
      while (index < source.length) {
        const current = source[index];
        if (current === "\\") {
          value += source[index + 1] ?? "";
          index += 2;
          continue;
        }
        if (current === quote) {
          index++;
          break;
        }
        value += current;
        index++;
      }
      tokens.push({ type: "string", value, index: start });
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      const start = index;
      index++;
      while (index < source.length && /[\w$]/.test(source[index])) index++;
      tokens.push({ type: "identifier", value: source.slice(start, index), index: start });
      continue;
    }
    tokens.push({ type: "punctuation", value: char, index });
    index++;
  }
  return tokens;
}

function extractModuleSpecifiers(source) {
  const tokens = tokenizeJavaScript(source);
  const results = [];
  const add = (token, typeOnly) => {
    if (token && token.type === "string") {
      results.push({ specifier: token.value, typeOnly, index: token.index });
    }
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type !== "identifier") continue;
    const previous = tokens[index - 1];
    if (previous && previous.value === ".") continue;
    if (token.value === "import") {
      const next = tokens[index + 1];
      if (!next) continue;
      if (next.value === "(") {
        const argument = tokens[index + 2];
        if (argument && argument.type === "string") add(argument, false);
        continue;
      }
      if (next.type === "string") {
        add(next, false);
        continue;
      }
      const typeOnly = next.type === "identifier" && next.value === "type";
      let sawFrom = false;
      for (let cursor = index + 1; cursor < tokens.length; cursor++) {
        const current = tokens[cursor];
        if (current.value === ";") break;
        if (current.type === "identifier" && current.value === "from") {
          sawFrom = true;
          continue;
        }
        if (sawFrom && current.type === "string") {
          add(current, typeOnly);
          break;
        }
      }
      continue;
    }
    if (token.value === "export") {
      const next = tokens[index + 1];
      if (!next) continue;
      const typeOnly = next.type === "identifier" && next.value === "type";
      let sawFrom = false;
      for (let cursor = index + 1; cursor < tokens.length; cursor++) {
        const current = tokens[cursor];
        if (current.value === ";") break;
        if (current.type === "identifier" && current.value === "from") {
          sawFrom = true;
          continue;
        }
        if (sawFrom && current.type === "string") {
          add(current, typeOnly);
          break;
        }
      }
      continue;
    }
    if (token.value === "require") {
      const open = tokens[index + 1];
      const argument = tokens[index + 2];
      const close = tokens[index + 3];
      if (open?.value === "(" && argument?.type === "string" && close?.value === ")") {
        add(argument, false);
      }
    }
  }
  return results;
}

function frontmatterScalar(raw, displayPath, lineNumber) {
  const value = raw.trim();
  if (!value) return "";
  if (value.startsWith("\"")) {
    if (!value.endsWith("\"") || value.length < 2) {
      throw new Error(`${displayPath}:${lineNumber} has an unterminated double-quoted value.`);
    }
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`${displayPath}:${lineNumber} has invalid double-quoted YAML.`);
    }
  }
  if (value.startsWith("'")) {
    if (!value.endsWith("'") || value.length < 2) {
      throw new Error(`${displayPath}:${lineNumber} has an unterminated single-quoted value.`);
    }
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  return value;
}

function parseFrontmatter(text, displayPath) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") {
    throw new Error(`${displayPath} has no opening frontmatter delimiter.`);
  }
  const closing = lines.indexOf("---", 1);
  if (closing === -1) {
    throw new Error(`${displayPath} has no closing frontmatter delimiter.`);
  }
  const data = {};
  const seenKeys = new Set();
  let currentKey = null;
  let currentIsList = false;
  for (let index = 1; index < closing; index++) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (line.includes("\t")) {
      throw new Error(`${displayPath}:${index + 1} uses a tab in frontmatter.`);
    }
    const indent = line.length - line.trimStart().length;
    const content = line.trim();
    if (indent === 0) {
      const match = content.match(/^([^:\s][^:]*?)\s*:\s*(.*)$/);
      if (!match) {
        throw new Error(`${displayPath}:${index + 1} is not a valid YAML key/value line.`);
      }
      const key = match[1].trim();
      if (!key) throw new Error(`${displayPath}:${index + 1} has an empty YAML key.`);
      if (seenKeys.has(key)) throw new Error(`${displayPath}:${index + 1} has duplicate YAML key "${key}".`);
      seenKeys.add(key);
      const rawValue = match[2].trim();
      if (!rawValue) {
        data[key] = {};
        currentKey = key;
        currentIsList = false;
      } else if (rawValue === "[]") {
        data[key] = [];
        currentKey = key;
        currentIsList = true;
      } else if (/^[|>][+-]?$/.test(rawValue)) {
        const blockLines = [];
        let nextIndex = index + 1;
        let blockIndent = null;
        for (; nextIndex < closing; nextIndex++) {
          const nextLine = lines[nextIndex];
          if (!nextLine.trim()) {
            blockLines.push("");
            continue;
          }
          const nextIndent = nextLine.length - nextLine.trimStart().length;
          if (nextIndent === 0) break;
          if (blockIndent === null) blockIndent = nextIndent;
          blockLines.push(nextLine.slice(Math.min(blockIndent, nextIndent)));
        }
        data[key] = rawValue.startsWith(">")
          ? blockLines.join(" ").trim()
          : blockLines.join("\n").trim();
        currentKey = null;
        currentIsList = false;
        index = nextIndex - 1;
      } else {
        data[key] = frontmatterScalar(rawValue, displayPath, index + 1);
        currentKey = null;
        currentIsList = false;
      }
      continue;
    }
    if (currentKey === null || typeof data[currentKey] !== "object" || data[currentKey] === null) {
      throw new Error(`${displayPath}:${index + 1} has unexpected indentation.`);
    }
    if (content.startsWith("- ")) {
      if (!currentIsList || !Array.isArray(data[currentKey])) {
        throw new Error(`${displayPath}:${index + 1} is not a valid YAML list item.`);
      }
      data[currentKey].push(frontmatterScalar(content.slice(2).trim(), displayPath, index + 1));
      continue;
    }
    if (currentIsList || Array.isArray(data[currentKey])) {
      throw new Error(`${displayPath}:${index + 1} is not a valid YAML list item.`);
    }
    const nested = content.match(/^([^:\s][^:]*?)\s*:\s*(.*)$/);
    if (!nested) {
      throw new Error(`${displayPath}:${index + 1} is not a valid nested YAML line.`);
    }
    const nestedKey = nested[1].trim();
    if (Object.prototype.hasOwnProperty.call(data[currentKey], nestedKey)) {
      throw new Error(`${displayPath}:${index + 1} has duplicate YAML key "${nestedKey}".`);
    }
    const nestedRaw = nested[2].trim();
    if (!nestedRaw) {
      throw new Error(`${displayPath}:${index + 1} has an empty nested value.`);
    }
    data[currentKey][nestedKey] = frontmatterScalar(nestedRaw, displayPath, index + 1);
  }
  return data;
}

function skillFiles(root) {
  const skillsRoot = path.join(root, ".agents", "skills");
  if (!existsSync(skillsRoot)) return [];
  const files = [];
  const visitDirectory = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visitDirectory(fullPath);
      } else if (entry.isFile() && entry.name === "SKILL.md") {
        files.push(path.relative(root, fullPath).split(path.sep).join("/"));
      }
    }
  };
  visitDirectory(skillsRoot);
  return files.sort();
}

function resolveLocalImport(fromFile, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.mjs`, path.join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function checkVersionSync(root) {
  const manifest = readJson(root, "manifest.json");
  const pkg = readJson(root, "package.json");
  const lock = readJson(root, "package-lock.json");
  const versions = readJson(root, "versions.json");
  const version = manifest.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`manifest.json version "${version}" must be x.y.z.`);
  }
  if (pkg.version !== version) {
    throw new Error(`package.json version ${pkg.version} does not match manifest ${version}.`);
  }
  if (lock.version !== version) {
    throw new Error(`package-lock.json version ${lock.version} does not match manifest ${version}.`);
  }
  if (lock.packages?.[""]?.version !== version) {
    throw new Error(`package-lock.json packages[""].version ${lock.packages?.[""]?.version} does not match manifest ${version}.`);
  }
  if (!Object.prototype.hasOwnProperty.call(versions, version)) {
    throw new Error(`versions.json is missing key ${version}.`);
  }
  if (typeof manifest.minAppVersion !== "string" || !manifest.minAppVersion) {
    throw new Error("manifest.json minAppVersion is missing.");
  }
  if (versions[version] !== manifest.minAppVersion) {
    throw new Error(`versions.json[${version}] is ${versions[version]}, expected manifest minAppVersion ${manifest.minAppVersion}.`);
  }
}

function checkChangelogSection(root) {
  const script = path.join(root, "release-notes.mjs");
  if (!existsSync(script)) throw new Error("release-notes.mjs is missing.");
  const result = spawnSync(process.execPath, ["release-notes.mjs"], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`release-notes.mjs failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
  if (!result.stdout.trim()) {
    throw new Error("release-notes.mjs produced no notes for the manifest version.");
  }
}

function runtimeSourceFiles(root) {
  const files = ["main.ts"];
  const srcDirectory = path.join(root, "src");
  if (!existsSync(srcDirectory)) throw new Error("src/ is missing.");
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        files.push(path.relative(root, fullPath).split(path.sep).join("/"));
      }
    }
  };
  visit(srcDirectory);
  return files.sort();
}

function checkRuntimeNodeFree(root) {
  const manifest = readJson(root, "manifest.json");
  if (manifest.isDesktopOnly !== false) {
    throw new Error(`manifest.json isDesktopOnly is ${manifest.isDesktopOnly}, expected false.`);
  }
  const violations = [];
  for (const relativePath of runtimeSourceFiles(root)) {
    const source = readText(root, relativePath);
    const code = stripComments(source);
    const codeWithoutStrings = stripCommentsAndStrings(source);
    for (const { specifier, index, typeOnly } of extractModuleSpecifiers(source)) {
      if (typeOnly) continue;
      if (
        BUILTIN_MODULES.has(specifier) ||
        specifier.startsWith("node:") ||
        specifier === "electron"
      ) {
        violations.push(`${relativePath}:${lineNumberAt(code, index)} imports Node/Electron module "${specifier}"`);
      }
    }
    const requireMatch = codeWithoutStrings.match(/(?<![.\w$])require\s*\(/);
    if (requireMatch) {
      violations.push(`${relativePath}:${lineNumberAt(code, requireMatch.index ?? 0)} calls require()`);
    }
    const globalRegex = /(?<![.\w$])(?:process|Buffer)(?![\w$])/g;
    for (const match of codeWithoutStrings.matchAll(globalRegex)) {
      violations.push(`${relativePath}:${lineNumberAt(codeWithoutStrings, match.index ?? 0)} references Node global "${match[0]}"`);
    }
  }
  if (violations.length) {
    throw new Error(violations.join("; "));
  }
}

function checkGeneratedMainIgnored(root) {
  const tracked = runGit(root, ["ls-files", "--", "main.js"]);
  if (tracked.error) throw tracked.error;
  if (tracked.status !== 0) {
    throw new Error(`git ls-files failed: ${(tracked.stderr || "").trim()}`);
  }
  if (tracked.stdout.trim()) {
    throw new Error("main.js is tracked by git.");
  }
  const ignore = runGit(root, ["check-ignore", "-q", "main.js"]);
  if (ignore.error) throw ignore.error;
  if (ignore.status !== 0) {
    throw new Error("main.js is not gitignored.");
  }
}

function checkReleaseWorkflow(root) {
  const workflow = readText(root, ".github/workflows/release.yml")
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
  if (!/on:[\s\S]*?push:[\s\S]*?tags:[\s\S]*?-\s*["']?\*["']?/.test(workflow)) {
    throw new Error("release workflow does not run on pushed tags.");
  }
  const requiredCommands = [
    ["verify", /\bnpm run verify\b/],
    ["lint", /\bnpm run lint:obsidian\b/],
    ["test", /\bnpm test\b/],
    ["build", /\bnpm run build\b/],
    ["release-notes", /\bnode release-notes\.mjs\b/],
  ];
  for (const [label, pattern] of requiredCommands) {
    if (!pattern.test(workflow)) {
      throw new Error(`release workflow is missing the ${label} step.`);
    }
  }
  if (!/node release-notes\.mjs\s+"?\$\{?GITHUB_REF_NAME\}?"?/.test(workflow)) {
    throw new Error("release workflow must pass the pushed tag ref to release-notes.mjs.");
  }
  if (
    !workflow.includes("GITHUB_REF#refs/tags/") ||
    !workflow.includes("manifest.json") ||
    !/if\s+\[\s*"\$\{?tag\}?"\s*!=\s*"\$\{?version\}?"\s*\]/.test(workflow)
  ) {
    throw new Error("release workflow does not verify that the tag matches the manifest version.");
  }
  const createIndex = workflow.indexOf("gh release create");
  if (createIndex === -1) {
    throw new Error("release workflow does not create a GitHub release.");
  }
  const createCommand = workflow.slice(createIndex);
  for (const asset of ["main.js", "manifest.json", "styles.css"]) {
    if (!createCommand.includes(asset)) {
      throw new Error(`release workflow does not attach ${asset}.`);
    }
  }
}

function checkTimeWheelCssSync(root) {
  const source = readText(root, "src/time-wheel.ts");
  const css = stripCssComments(readText(root, "styles.css"));
  const readConstant = (name) => {
    const match = source.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*;`));
    if (!match) throw new Error(`src/time-wheel.ts is missing ${name}.`);
    return Number(match[1]);
  };
  const rowHeight = readConstant("TIME_WHEEL_ROW_HEIGHT");
  const visibleRows = readConstant("TIME_WHEEL_VISIBLE_ROWS");
  const spacerRows = readConstant("TIME_WHEEL_SPACER_ROWS");
  const expectCssNumber = (variable, expected, unit) => {
    const pattern = unit
      ? new RegExp(`--${variable}\\s*:\\s*(\\d+(?:\\.\\d+)?)${unit}(?![\\w.-])`, "g")
      : new RegExp(`--${variable}\\s*:\\s*(\\d+(?:\\.\\d+)?)(?![\\w.-])`, "g");
    const matches = [...css.matchAll(pattern)];
    if (!matches.length) {
      throw new Error(`styles.css is missing --${variable}.`);
    }
    for (const match of matches) {
      if (Number(match[1]) !== expected) {
        throw new Error(`styles.css --${variable} is ${match[1]}, expected ${expected}.`);
      }
    }
  };
  expectCssNumber("salah-time-row-height", rowHeight, "px");
  expectCssNumber("salah-time-visible-rows", visibleRows);
  expectCssNumber("salah-time-spacer-rows", spacerRows);
}

function checkCssCommunitySafe(root) {
  const css = stripCssComments(readText(root, "styles.css"));
  const forbidden = [
    ["!important", /!important\b/],
    ["scrollbar-width", /scrollbar-width\s*:/],
    ["mask-image", /mask-image\s*:/],
    ["display: contents", /display\s*:\s*contents\b/],
  ];
  for (const [label, pattern] of forbidden) {
    if (pattern.test(css)) {
      throw new Error(`styles.css contains forbidden CSS (${label}).`);
    }
  }
}

function checkTestsWired(root) {
  const pkg = readJson(root, "package.json");
  const testCommand = String(pkg.scripts?.test ?? "");
  const testFiles = discoverTestFiles(root);
  if (!testFiles.length) throw new Error("tests/*.test.ts has no test files.");
  const autoRunner = /\bnode\s+scripts\/run-tests\.mjs\b/.test(testCommand);
  if (autoRunner) {
    const runnerPath = path.join(root, "scripts", "run-tests.mjs");
    if (!existsSync(runnerPath)) {
      throw new Error("package.json test script references missing scripts/run-tests.mjs.");
    }
    const runner = readFileSync(runnerPath, "utf8");
    if (!runner.includes("discoverTestFiles") || !runner.includes("--test")) {
      throw new Error("scripts/run-tests.mjs does not discover and run tests with node --test.");
    }
    return;
  }
  const pluginTest = readText(root, "tests/plugin.test.ts");
  for (const testFile of testFiles) {
    if (testFile === "tests/plugin.test.ts") continue;
    const basename = path.basename(testFile, ".ts");
    const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const importPattern = new RegExp(`(?:from\\s+|import\\s*)["']\\./${escaped}(?:\\.ts)?["']`);
    if (!importPattern.test(pluginTest)) {
      throw new Error(`${testFile} is not imported by tests/plugin.test.ts or auto-discovered by npm test.`);
    }
  }
}

function findCallBlocks(source, callName) {
  const blocks = [];
  const code = stripComments(source);
  const regex = new RegExp(`\\b${callName}\\s*\\(`, "g");
  for (const match of code.matchAll(regex)) {
    const after = match.index + match[0].length;
    const open = source.indexOf("{", after);
    if (open === -1) continue;
    if (source.slice(after, open).includes(")")) continue;
    blocks.push(findMatchingBrace(source, open));
  }
  return blocks;
}

function collectCommandIds(root) {
  const source = readText(root, "main.ts");
  const added = [];
  for (const block of findCallBlocks(source, "addCommand")) {
    const match = block.match(/\bid\s*:\s*["']([^"']+)["']/);
    if (match) added.push(match[1]);
  }
  const dispatched = [];
  for (const match of source.matchAll(/\.executeCommand\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    dispatched.push(match[1]);
  }
  return { added, dispatched };
}

function checkCommandIds(root) {
  const { added, dispatched } = collectCommandIds(root);
  if (!added.length) throw new Error("main.ts registers no commands.");
  if (new Set(added).size !== added.length) {
    throw new Error("main.ts registers duplicate command IDs.");
  }
  const known = new Set(added);
  const missing = [...new Set(dispatched.filter((id) => !known.has(id)))];
  if (missing.length) {
    throw new Error(`main.ts dispatches unknown command IDs: ${missing.join(", ")}.`);
  }
}

function checkCommandDispatch(root) {
  const source = readText(root, "main.ts");
  const clickHandler = extractBlock(source, "this.statusBar.onClickEvent((event) =>");
  if (!/if\s*\(\s*event\.button\s*!==\s*0\s*\)\s*return\s*;/.test(clickHandler)) {
    throw new Error("status-bar click handler does not ignore non-primary mouse buttons.");
  }
  if (!/this\.openSchedule\(\)/.test(clickHandler)) {
    throw new Error("status-bar click handler does not open the schedule.");
  }
  const menuBlock = extractBlock(source, "openStatusBarMenu(event: MouseEvent): void");
  const menuItems = menuBlock.match(/\bmenu\.addItem\(/g) ?? [];
  const menuHandlers = menuBlock.match(/\.onClick\(\(\)\s*=>\s*this\.executeCommand\("[^"]+"\)\)/g) ?? [];
  if (!menuItems.length || menuHandlers.length !== menuItems.length) {
    throw new Error("status-bar menu items must dispatch through executeCommand().");
  }
  const modalStart = source.indexOf("class ScheduleModal extends Modal");
  if (modalStart === -1) throw new Error("main.ts has no ScheduleModal class.");
  const nextClass = source.indexOf("\nclass ", modalStart + 1);
  const modalSource = source.slice(modalStart, nextClass === -1 ? undefined : nextClass);
  const modalButtons = modalSource.match(/addButtonIcon\(new ButtonComponent\(/g) ?? [];
  const modalHandlers = modalSource.match(/\.onClick\(\(\)\s*=>\s*this\.executeCommand\("[^"]+"\)\)/g) ?? [];
  if (!modalButtons.length || modalHandlers.length !== modalButtons.length) {
    throw new Error("Schedule modal buttons must dispatch through executeCommand().");
  }
}

function splitTopLevel(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (const char of text) {
    if (quote) {
      current += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "{" || char === "[" || char === "(") depth++;
    else if (char === "}" || char === "]" || char === ")") depth--;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

function parseObjectProperties(block) {
  const body = block.slice(1, -1);
  const entries = [];
  for (const segment of splitTopLevel(body)) {
    const trimmed = segment.trim();
    if (!trimmed || trimmed.startsWith("...")) continue;
    let quote = null;
    let colon = -1;
    for (let index = 0; index < trimmed.length; index++) {
      const char = trimmed[index];
      if (quote) {
        if (char === "\\") index++;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "\"" || char === "'") {
        quote = char;
        continue;
      }
      if (char === ":") {
        colon = index;
        break;
      }
    }
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim().replace(/^["']|["']$/g, "");
    const value = trimmed.slice(colon + 1).trim();
    entries.push({ key, value });
  }
  return entries;
}

function objectBlockFromValue(value) {
  if (!value.startsWith("{")) return null;
  try {
    return findMatchingBrace(value, 0);
  } catch {
    return null;
  }
}

function collectDefaultsCompositePaths(block, prefix, paths) {
  const entries = parseObjectProperties(block);
  const isObjectMap = entries.length > 0 && entries.every((entry) => entry.value.startsWith("{"));
  for (const entry of entries) {
    const fullPath = prefix ? `${prefix}.${entry.key}` : entry.key;
    if (entry.value.startsWith("[")) {
      paths.push(fullPath);
    } else if (entry.value.startsWith("{")) {
      paths.push(fullPath);
      if (!isObjectMap && entry.key !== "iqama") {
        const nested = objectBlockFromValue(entry.value);
        if (nested) collectDefaultsCompositePaths(nested, fullPath, paths);
      }
    }
  }
}

function collectMergeBodies(root) {
  const bodies = [];
  const defaultsPaths = [];
  let foundDefaults = false;
  for (const relativePath of runtimeSourceFiles(root)) {
    const source = readText(root, relativePath);
    const code = stripComments(source);
    const defaultsRegex = /\bconst\s+DEFAULTS\b[^=]*=\s*\{/g;
    for (const match of code.matchAll(defaultsRegex)) {
      const open = (match.index ?? 0) + match[0].length - 1;
      const block = findMatchingBrace(source, open);
      foundDefaults = true;
      collectDefaultsCompositePaths(block, "", defaultsPaths);
    }
    const onloadRegex = /\bonload\s*\(\s*\)[^{]*\{/g;
    for (const match of code.matchAll(onloadRegex)) {
      const open = (match.index ?? 0) + match[0].length - 1;
      bodies.push(findMatchingBrace(source, open));
    }
    const mergeRegex = /\bfunction\s+merge[A-Za-z0-9_]*\s*\([^)]*\)[^{]*\{/g;
    for (const match of code.matchAll(mergeRegex)) {
      const open = (match.index ?? 0) + match[0].length - 1;
      bodies.push(findMatchingBrace(source, open));
    }
  }
  if (!foundDefaults) {
    throw new Error("No DEFAULTS object literal was found in main.ts or src/*.ts.");
  }
  return { defaultsPaths, mergeText: bodies.join("\n") };
}

function checkDefaultsMerge(root) {
  const { defaultsPaths, mergeText } = collectMergeBodies(root);
  if (!defaultsPaths.length) throw new Error("DEFAULTS has no nested sections.");
  if (!mergeText) throw new Error("No onload() or merge*() settings merge code was found.");
  const missing = [];
  for (const compositePath of defaultsPaths) {
    const leaf = compositePath.split(".").at(-1);
    const escapedPath = compositePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedLeaf = leaf.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const defaultReference = mergeText.includes(`DEFAULTS.${compositePath}`);
    const selfAssignment = new RegExp(`this\\.settings\\.${escapedPath}\\s*=\\s*[\\{\\[]`).test(mergeText);
    const mergedProperty = !compositePath.includes(".") &&
      new RegExp(`(?:^|[,\\{\\s])${escapedLeaf}\\s*:`, "m").test(mergeText);
    if (!defaultReference && !selfAssignment && !mergedProperty) {
      missing.push(compositePath);
    }
  }
  if (missing.length) {
    throw new Error(`DEFAULTS sections are not merged explicitly: ${missing.join(", ")}.`);
  }
}

function checkSkillFrontmatter(root) {
  const files = skillFiles(root);
  if (!files.length) throw new Error(".agents/skills/**/SKILL.md has no skill files.");
  const names = new Map();
  const directories = new Set();
  for (const relativePath of files) {
    const directory = path.posix.dirname(relativePath);
    if (directories.has(directory)) {
      throw new Error(`Duplicate skill directory ${directory}.`);
    }
    directories.add(directory);
    const data = parseFrontmatter(readText(root, relativePath), relativePath);
    if (typeof data.name !== "string" || !data.name.trim()) {
      throw new Error(`${relativePath} needs a non-empty frontmatter name.`);
    }
    if (typeof data.description !== "string" || !data.description.trim()) {
      throw new Error(`${relativePath} needs a non-empty frontmatter description.`);
    }
    if (names.has(data.name)) {
      throw new Error(`${relativePath} reuses skill name "${data.name}" from ${names.get(data.name)}.`);
    }
    names.set(data.name, relativePath);
    if (relativePath.startsWith(".agents/skills/afz/")) {
      if (
        typeof data.metadata !== "object" ||
        data.metadata === null ||
        data.metadata["opencode/autoinvoke"] !== false
      ) {
        throw new Error(`${relativePath} must set metadata.opencode/autoinvoke: false.`);
      }
    }
  }
}

function checkPackageScripts(root) {
  const pkg = readJson(root, "package.json");
  const scripts = pkg.scripts ?? {};
  const verify = String(scripts.verify ?? "");
  if (!/\bnode\s+scripts\/verify-repo\.mjs\b/.test(verify)) {
    throw new Error("package.json verify script must run node scripts/verify-repo.mjs.");
  }
  const lint = String(scripts["lint:obsidian"] ?? "");
  if (!/\beslint\b/.test(lint) || !/--max-warnings=0\b/.test(lint)) {
    throw new Error("package.json lint:obsidian must run eslint with --max-warnings=0.");
  }
  const build = String(scripts.build ?? "");
  if (!/\btsc\s+--noEmit\b/.test(build) || !/\besbuild\b/.test(build)) {
    throw new Error("package.json build script must run tsc --noEmit and esbuild.");
  }
  if (!/\bnode\s+scripts\/run-tests\.mjs\b/.test(String(scripts.test ?? ""))) {
    throw new Error("package.json test script must run node scripts/run-tests.mjs.");
  }
  if (!/\bnode\s+version-bump\.mjs\b/.test(String(scripts["bump:patch"] ?? ""))) {
    throw new Error("package.json bump:patch script must run node version-bump.mjs.");
  }
  const engines = String(pkg.engines?.node ?? "");
  if (!engines.includes("20.19") || !engines.includes("22.13")) {
    throw new Error("package.json engines.node must declare the supported Node 20.19+/22.13+/24+ versions.");
  }
  const dev = String(scripts.dev ?? "");
  if (!/\besbuild\b/.test(dev) || !/--watch\b/.test(dev) || !/--sourcemap=inline\b/.test(dev)) {
    throw new Error("package.json dev script must run esbuild in watch mode with inline sourcemaps.");
  }
}

function checkTestsNodeCompatible(root) {
  const testsRoot = path.join(root, "tests");
  if (!existsSync(testsRoot)) throw new Error("tests/ is missing.");
  const startFiles = readdirSync(testsRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => path.join(testsRoot, entry.name));
  if (!startFiles.length) throw new Error("tests/ has no TypeScript files.");
  const visited = new Set();
  const violations = [];
  const visitFile = (filePath, importedFrom) => {
    const resolved = path.resolve(filePath);
    if (visited.has(resolved)) return;
    visited.add(resolved);
    const displayPath = path.relative(root, resolved).split(path.sep).join("/");
    if (resolved === path.join(root, "main.ts")) {
      violations.push(`${displayPath} is imported by ${importedFrom}`);
      return;
    }
    const source = readFileSync(resolved, "utf8");
    for (const item of extractModuleSpecifiers(source)) {
      if (item.typeOnly) continue;
      if (item.specifier === "obsidian") {
        violations.push(`${displayPath} imports obsidian at runtime`);
        continue;
      }
      if (BUILTIN_MODULES.has(item.specifier) || item.specifier.startsWith("node:")) continue;
      const child = resolveLocalImport(resolved, item.specifier);
      if (child) visitFile(child, displayPath);
    }
  };
  for (const startFile of startFiles) {
    visitFile(startFile, "tests");
  }
  if (violations.length) {
    throw new Error(violations.join("; "));
  }
}

export const CHECKS = [
  { name: "versions-sync", run: checkVersionSync },
  { name: "changelog-section", run: checkChangelogSection },
  { name: "runtime-node-free", run: checkRuntimeNodeFree },
  { name: "generated-main-ignored", run: checkGeneratedMainIgnored },
  { name: "release-workflow", run: checkReleaseWorkflow },
  { name: "time-wheel-css-sync", run: checkTimeWheelCssSync },
  { name: "css-community-safe", run: checkCssCommunitySafe },
  { name: "tests-wired", run: checkTestsWired },
  { name: "command-ids", run: checkCommandIds },
  { name: "command-dispatch", run: checkCommandDispatch },
  { name: "defaults-merge", run: checkDefaultsMerge },
  { name: "skill-frontmatter", run: checkSkillFrontmatter },
  { name: "package-scripts", run: checkPackageScripts },
  { name: "tests-node-compatible", run: checkTestsNodeCompatible },
];

export function runCheck(name, root = process.cwd()) {
  const check = CHECKS.find((candidate) => candidate.name === name);
  if (!check) throw new Error(`Unknown repo check: ${name}`);
  check.run(path.resolve(root));
}

export function runChecks(root = process.cwd()) {
  const resolvedRoot = path.resolve(root);
  return CHECKS.map((check) => {
    try {
      check.run(resolvedRoot);
      return { name: check.name, ok: true };
    } catch (error) {
      return {
        name: check.name,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

function main() {
  const args = process.argv.slice(2);
  let root = process.cwd();
  const rootIndex = args.indexOf("--root");
  if (rootIndex !== -1) {
    const value = args[rootIndex + 1];
    if (!value) {
      console.error("--root requires a directory.");
      process.exitCode = 1;
      return;
    }
    root = path.resolve(value);
  }
  const results = runChecks(root);
  let failed = 0;
  for (const result of results) {
    if (result.ok) {
      console.log(`ok   ${result.name}`);
    } else {
      failed++;
      console.log(`FAIL ${result.name}: ${result.message}`);
    }
  }
  if (failed) {
    console.error(`${failed} repo check${failed === 1 ? "" : "s"} failed.`);
    process.exitCode = 1;
  } else {
    console.log(`All ${results.length} repo checks passed.`);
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
