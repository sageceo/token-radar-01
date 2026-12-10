// Token Launch Radar — entry point.
//
// Reads a protocol snapshot, scores every protocol with the model in
// lib/model.ts, and writes a deterministic output directory:
//   board.json            ranked rows (the judged board)
//   data.js               window.RADAR payload for the dashboard
//   dashboard/            static page (loads ../data.js from the output
//                         root — no copy inside dashboard/, so the large
//                         payload stays out of the dossier's source-text cap)
//   screenshots/          copied through untouched
//   dossier.json          written LAST via the vendored buildDossier
//
// Usage: node main.ts [--input <snapshot.json|dir>] [--output <dir>]
// Input defaults to /input, output to $MAKEFUN_OUTPUT_DIR or /output.
// Node standard library only; no network; same input, byte-identical output.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard, type Snapshot } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const repoDir = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv: string[]): { input: string; output: string } {
  let input = "/input";
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--input" && argv[i + 1]) input = argv[++i]!;
    else if (arg === "--output" && argv[i + 1]) output = argv[++i]!;
    else if (arg.startsWith("--input=")) input = arg.slice("--input=".length);
    else if (arg.startsWith("--output=")) output = arg.slice("--output=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return { input: resolve(input), output: resolve(output) };
}

function loadSnapshot(input: string): Snapshot {
  const path = statSync(input).isDirectory()
    ? join(input, "snapshot.json")
    : input;
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as Snapshot;
  if (!Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) {
    throw new Error(`snapshot at ${path} lacks protocols/watchlist arrays`);
  }
  if (typeof snapshot.floor_usd !== "number" || !(snapshot.floor_usd > 0)) {
    throw new Error(`snapshot at ${path} lacks a positive floor_usd`);
  }
  return snapshot;
}

/** Copy a directory tree in sorted order so output is deterministic. */
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  if (!existsSync(from)) return;
  for (const entry of readdirSync(from, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1,
  )) {
    if (entry.name.startsWith(".")) continue;
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  const snapshot = loadSnapshot(input);
  const { rows, stats } = buildBoard(snapshot);

  mkdirSync(output, { recursive: true });

  // The board: rich rows, ranks and implied values already final.
  writeFileSync(
    join(output, "board.json"),
    `${JSON.stringify({ rows }, null, 2)}\n`,
  );

  // Dashboard payload. Written ONLY at the output root; the page loads
  // ../data.js. A second copy inside dashboard/ would blow the dossier's
  // 65,536-byte source-text cap.
  const payload = {
    as_of: snapshot.as_of,
    source: snapshot.source ?? null,
    floor_usd: snapshot.floor_usd,
    stats,
    rows,
  };
  const dataJs = `window.RADAR = ${JSON.stringify(payload)};\n`;
  writeFileSync(join(output, "data.js"), dataJs);

  copyTree(join(repoDir, "dashboard"), join(output, "dashboard"));
  copyTree(join(repoDir, "screenshots"), join(output, "screenshots"));

  // Dossier last: it hashes and embeds everything above.
  const dossier = buildDossier(output, { text_max_bytes: 65536 });
  writeFileSync(join(output, "dossier.json"), dossier);

  console.log(
    `token-radar: ${rows.length} rows, watchlist ${stats.watchlist_covered}/${stats.watchlist_total}, ` +
      `top ${rows[0]?.slug} $${rows[0]?.implied_value_usd.toLocaleString("en-US")}, dossier ${dossier.length} bytes -> ${output}`,
  );
}

main();
