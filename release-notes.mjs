/**
 * Extract one version's section from CHANGELOG.md.
 *
 * Usage:
 *   node release-notes.mjs [version] [output-file]
 *
 * With no version, the manifest version is used. With no output file, the
 * section is written to stdout. Exits non-zero when the section is missing or
 * empty, so a release cannot be published without user-facing notes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
const version = process.argv[2] || manifest.version;
const output = process.argv[3];

const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8").replace(/\r\n/g, "\n");
const lines = changelog.split("\n");
const heading = `## ${version}`;
const start = lines.findIndex((line) => line.trimEnd() === heading);

if (start === -1) {
  console.error(`CHANGELOG.md has no "${heading}" section.`);
  process.exit(1);
}

let end = lines.length;
for (let index = start + 1; index < lines.length; index++) {
  if (lines[index].startsWith("## ")) {
    end = index;
    break;
  }
}

const body = lines.slice(start + 1, end).join("\n").trim();
if (!body) {
  console.error(`The "${heading}" section in CHANGELOG.md is empty.`);
  process.exit(1);
}

const notes = body + "\n";
if (output) writeFileSync(output, notes);
else process.stdout.write(notes);
