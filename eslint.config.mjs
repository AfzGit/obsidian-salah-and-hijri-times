import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

const nodeGlobals = {
  Buffer: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  AbortController: "readonly",
  AbortSignal: "readonly",
  TextDecoder: "readonly",
  TextEncoder: "readonly",
  __dirname: "readonly",
  __filename: "readonly",
  clearImmediate: "readonly",
  clearInterval: "readonly",
  clearTimeout: "readonly",
  console: "readonly",
  exports: "writable",
  fetch: "readonly",
  global: "readonly",
  module: "writable",
  process: "readonly",
  queueMicrotask: "readonly",
  require: "readonly",
  setImmediate: "readonly",
  setInterval: "readonly",
  setTimeout: "readonly",
  structuredClone: "readonly",
};

export default defineConfig([
  ...obsidianmd.configs.recommended,
  {
    ignores: [
      "main.js",
      "node_modules/**",
      ".test-build/**",
      ".agents/**",
      "sandbox-vault/**",
      "another-implementation.tsx",
      "*.patch",
      "check-test-build-copy.nu",
    ],
  },
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "eslint.config.*",
            "version-bump.mjs",
            "release-notes.mjs",
            "scripts/*.mjs",
          ],
        },
      },
    },
    rules: {
      // Passing `brands` replaces the plugin's default list, so the terms this
      // plugin actually uses are listed here. Proper nouns and acronyms keep
      // their capitalization in UI text.
      "obsidianmd/ui/sentence-case": [
        "warn",
        {
          brands: [
            "Obsidian",
            "Hijri",
            "Iqama",
            "Salah",
            "Fajr",
            "Sunrise",
            "Dhuhr",
            "Asr",
            "Maghrib",
            "Isha",
            "Tahajjud",
            "Jumu'ah",
            "Khutbah",
            "Islamic",
            "Gregorian",
            "Holy Month",
            "Ramadan",
            "Ashura",
            "Tasu'a",
            "Eid",
            "Arafah",
            "Tashreeq",
            "Muharram",
            "Safar",
            "Rajab",
            "Sha'ban",
            "Shawwal",
            "Dhu al-Qi'dah",
            "Dhu al-Hijjah",
            "Ayyam al-Bid",
            "Friday",
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Saturday",
            "Sunday",
            "Mon",
            "Thu",
          ],
          // "Calendar" is skipped so the Open Calendar command keeps its
          // requested capital C without forcing that casing on generic text.
          ignoreWords: ["Calendar"],
          enforceCamelCaseLower: true,
        },
      ],
    },
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      // Tests run in Node's test runner, not inside Obsidian.
      "obsidianmd/no-nodejs-modules": "off",
      "@typescript-eslint/no-floating-promises": "off",
    },
  },
  {
    files: ["version-bump.mjs", "release-notes.mjs", "scripts/**/*.mjs"],
    languageOptions: {
      globals: nodeGlobals,
    },
    rules: {
      // Build and repo scripts run under Node, never inside Obsidian.
      "obsidianmd/no-nodejs-modules": "off",
    },
  },
]);
