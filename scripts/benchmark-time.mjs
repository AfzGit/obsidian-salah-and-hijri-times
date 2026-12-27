import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import path from "node:path";

const root = process.cwd();
const outfile = path.join(root, ".test-build", "benchmark-time.mjs");
const source = `
import { NextEventTracker, nextEvent } from "./src/time";
import { locationDateParts } from "./src/hijri-date";

const events = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Midnight", "Last Third", "Duha prayer", "Maghrib Iqama", "Tahajjud Qiyam", "Khutbah", "Jumu'ah Iqama", "Evening"]
  .map((name, index) => ({ name, time: ["05:12", "06:30", "12:14", "15:32", "18:12", "20:14", "23:30", "02:00", "06:50", "18:17", "04:50", "12:14", "13:00", "21:00"][index] }));
const dates = Array.from({ length: 1440 }, (_, index) => new Date(Date.UTC(2026, 11, 15, 0, 0, 10) + index * 60_000));
const zone = "Asia/Kolkata";

function measure(label, fn, iterations) {
  let best = Infinity;
  let result = 0;
  for (let run = 0; run < 30; run++) {
    const start = performance.now();
    result = fn();
    best = Math.min(best, performance.now() - start);
  }
  console.log(label.padEnd(34), (best / iterations * 1000).toFixed(3).padStart(8), "us/op", best.toFixed(3).padStart(9), "ms total");
  return result;
}

for (let warm = 0; warm < 200; warm++) {
  const now = dates[warm % dates.length];
  nextEvent(events, now, zone);
  new NextEventTracker().next(events, now, zone);
  locationDateParts(now, zone);
}

const oldResult = measure("nextEvent (14 events, full day)", () => {
  let sum = 0;
  for (const now of dates) sum += nextEvent(events, now, zone)?.delta ?? 0;
  return sum;
}, dates.length);
const trackerResult = measure("NextEventTracker (full day)", () => {
  const tracker = new NextEventTracker();
  let sum = 0;
  for (const now of dates) sum += tracker.next(events, now, zone)?.delta ?? 0;
  return sum;
}, dates.length);
measure("locationDateParts (stable zone)", () => {
  let sum = 0;
  for (const now of dates) sum += locationDateParts(now, zone).minute;
  return sum;
}, dates.length);
const oldDeltas = dates.map(now => nextEvent(events, now, zone)?.delta);
const compareTracker = new NextEventTracker();
const trackerDeltas = dates.map(now => compareTracker.next(events, now, zone)?.delta);
if (oldResult !== trackerResult || oldDeltas.length !== trackerDeltas.length || oldDeltas.some((value, index) => value !== trackerDeltas[index])) {
  throw new Error("Tracker result differs from nextEvent.");
}
`;
await build({
  stdin: { contents: source, resolveDir: root, sourcefile: "benchmark-time.ts", loader: "ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile,
  logLevel: "silent",
});
const result = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
