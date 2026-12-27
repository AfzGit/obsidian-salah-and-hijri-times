import { spawnSync } from "node:child_process";
import { copyFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTestFiles } from "./test-files.mjs";

export async function runTests(root = process.cwd(), forwardedArgs = []) {
  const testFiles = discoverTestFiles(root);
  if (!testFiles.length) {
    throw new Error("No tests/*.test.ts files found.");
  }
  const entry = testFiles.map((file) => `import "./${file}";`).join("\n") + "\n";
  const outputDirectory = path.join(root, ".test-build");
  const outfile = path.join(outputDirectory, `plugin.${process.pid}.test.mjs`);
  const canonical = path.join(outputDirectory, "plugin.test.mjs");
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
  copyFileSync(outfile, canonical);
  const result = spawnSync(process.execPath, ["--test", ...forwardedArgs, outfile], {
    cwd: root,
    stdio: "inherit",
  });
  rmSync(outfile, { force: true });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  runTests(process.cwd(), process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
