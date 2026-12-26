import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTestFiles } from "./test-files.mjs";

export async function runTests(root = process.cwd()) {
  const testFiles = discoverTestFiles(root);
  if (!testFiles.length) {
    throw new Error("No tests/*.test.ts files found.");
  }
  const entry = testFiles.map((file) => `import "./${file}";`).join("\n") + "\n";
  const outfile = path.join(root, ".test-build", "plugin.test.mjs");
  const esbuild = await import("esbuild");
  await esbuild.build({
    stdin: {
      contents: entry,
      resolveDir: root,
      sourcefile: "tests/all-tests.ts",
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const result = spawnSync(process.execPath, ["--test", outfile], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

const modulePath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const isDirect =
  modulePath === invokedPath &&
  path.basename(modulePath) === "run-tests.mjs";
if (isDirect) {
  runTests().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
