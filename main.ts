// Token Launch Radar — entry for make.fun bounty token-radar-01 (Node 22+, stdlib only).
//
// Reads the sealed DefiLlama snapshot (/input/snapshot.json, or --input <file|dir>),
// calibrates category mcap/TVL multiples on the snapshot's live-token protocols,
// ranks every watchlist protocol plus every rankable pre-token protocol below the
// floor by implied launch value, and writes:
//   /output/board.json    ranked rows, each with model breakdown and farm plan
//   /output/data.js       the dashboard's dataset (window.RADAR), no network needed
//   /output/dashboard/    static page copied from this repository
//   /output/screenshots/  board, detail and filtered views copied from this repository
//   /output/dossier.json  written last with the vendored make.fun library
//
// Local run:  MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_VERSION, boardIssue, buildBoard, calibrate, liveRows, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile} (pass --input <snapshot.json|dir>)\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const calibration = calibrate(snapshot);
const board = buildBoard(snapshot, calibration);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: board fails its own gate check: ${issue}\n`);
  process.exit(1);
}

const live = liveRows(snapshot);
const radar = {
  model_version: MODEL_VERSION,
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  protocols_total: snapshot.protocols.length,
  watchlist_size: snapshot.watchlist.length,
  board_size: board.length,
  early_size: board.filter((r) => !r.watchlist).length,
  implied_total_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
  calibration: {
    global_multiple: calibration.global_multiple,
    live_sample: calibration.live_sample,
    categories: Object.entries(calibration.by_category)
      .filter(([, v]) => v.sample >= 2)
      .sort((a, b) => b[1].sample - a[1].sample)
      .slice(0, 12)
      .map(([name, v]) => ({ name, multiple: v.multiple, sample: v.sample, propensity: v.propensity })),
  },
  rows: board,
  live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, need 3 (board, detail, filtered)\n`);
  process.exit(1);
}

// Dossier last: the scorer rebuilds it from /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, watchlist ${snapshot.watchlist.length}, board ${board.length} rows ` +
    `(${radar.early_size} early), calibration from ${calibration.live_sample} live-token protocols, global multiple ${calibration.global_multiple}x\n` +
    `token radar: wrote board.json, data.js, dashboard (${dash.length} files), screenshots (${shots.length}) and dossier.json to ${out}\n`,
);
