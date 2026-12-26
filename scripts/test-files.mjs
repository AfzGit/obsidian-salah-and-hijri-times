import { readdirSync } from "node:fs";
import path from "node:path";

export function discoverTestFiles(root) {
  const testsDirectory = path.join(root, "tests");
  let entries;
  try {
    entries = readdirSync(testsDirectory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => `tests/${entry.name}`)
    .sort();
}
