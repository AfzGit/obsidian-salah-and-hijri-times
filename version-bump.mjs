import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
const writeJson = (relativePath, value) => fs.writeFileSync(path.join(root, relativePath), JSON.stringify(value, null, 2) + "\n");

const manifest = readJson("manifest.json");
const versionParts = manifest.version.split(".").map(Number);
if (versionParts.length !== 3 || versionParts.some(part => !Number.isInteger(part) || part < 0)) {
  throw new Error("manifest.json must use semantic version format x.y.z.");
}
versionParts[2] += 1;
manifest.version = versionParts.join(".");

const packageJson = readJson("package.json");
packageJson.version = manifest.version;
const lock = readJson("package-lock.json");
lock.version = manifest.version;
if (!lock.packages || typeof lock.packages !== "object") lock.packages = {};
if (!lock.packages[""] || typeof lock.packages[""] !== "object") lock.packages[""] = {};
lock.packages[""].version = manifest.version;
const versions = readJson("versions.json");
versions[manifest.version] = manifest.minAppVersion;

writeJson("manifest.json", manifest);
writeJson("package.json", packageJson);
writeJson("package-lock.json", lock);
writeJson("versions.json", versions);
