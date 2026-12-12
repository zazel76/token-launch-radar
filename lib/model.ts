// Token Launch Radar model — calibrated from the snapshot itself, no hardcoded names.
//
// Idea: a pre-token protocol's launch value is estimated from what the market already
// pays for comparable live-token protocols in the same snapshot.
//
//   multiple(category) = median(mcap / TVL) of live-token protocols in that category,
//                        shrunk toward the global median when the sample is small
//   implied_value      = TVL x multiple x momentum x maturity x breadth
//
//   momentum  = 1 + 0.35 * tanh(clamp(change_7d, -50, 100) / 40)      (~0.70 .. 1.34)
//   maturity  = 0.65 + 0.35 * (1 - exp(-age_days / 540))               (0.65 .. 1.00)
//   breadth   = 1 + 0.02 * min(chains - 1, 10)                         (1.00 .. 1.20)
//
// A separate 0-100 farm-priority score blends size, momentum, age, chain breadth and
// the category's token propensity (share of its protocols that already issued a token),
// so a reader can tell "biggest implied launch" apart from "best to farm next".
//
// Board coverage: every watchlist slug, plus every rankable pre-token protocol below
// the watchlist floor. Rankable mirrors the watchlist definition: no token recorded,
// not a wrapped / staked / bridged product, not a CEX, not a versioned pool.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'calibrated-radar-2';

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface Calibration {
  global_multiple: number;
  live_sample: number;
  by_category: Record<string, { multiple: number; sample: number; propensity: number; protocols: number }>;
}

/** Category mcap/TVL multiples and token propensity, measured on the live-token set. */
export function calibrate(snapshot: Snapshot): Calibration {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  // Winsorise ratios: a handful of live tokens trade at many times their TVL, and one
  // such outlier must not price a whole category.
  const ratio = (p: SnapshotProtocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 1.5);
  const globalMultiple = median(live.map(ratio));

  const ratios = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key) ?? [];
    list.push(ratio(p));
    ratios.set(key, list);
  }
  const totals = new Map<string, number>();
  const issued = new Map<string, number>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Uncategorised';
    totals.set(key, (totals.get(key) ?? 0) + 1);
    if (p.symbol !== null) issued.set(key, (issued.get(key) ?? 0) + 1);
  }
  const globalPropensity =
    snapshot.protocols.filter((p) => p.symbol !== null).length / Math.max(1, snapshot.protocols.length);

  const byCategory: Calibration['by_category'] = {};
  for (const [key, total] of totals) {
    const sample = ratios.get(key) ?? [];
    // Shrink small samples toward the global median: weight 10 pseudo-observations,
    // so a category with one live token stays close to the market-wide multiple.
    const multiple =
      sample.length === 0
        ? globalMultiple
        : (sample.length * median(sample) + 10 * globalMultiple) / (sample.length + 10);
    const propensity =
      total >= 5 ? (issued.get(key) ?? 0) / total : globalPropensity;
    byCategory[key] = {
      multiple: round4(clamp(multiple, 0.02, 1.5)),
      sample: sample.length,
      propensity: round4(propensity),
      protocols: total,
    };
  }
  return { global_multiple: round4(globalMultiple), live_sample: live.length, by_category: byCategory };
}

export interface Scored {
  implied: number;
  multiple: number;
  momentum: number;
  maturity: number;
  breadth: number;
  age: number | null;
  priority: number;
  tier: string;
}

export function score(p: SnapshotProtocol, snapshot: Snapshot, cal: Calibration): Scored {
  const cat = cal.by_category[p.category ?? 'Uncategorised'];
  const multiple = cat?.multiple ?? cal.global_multiple;
  const propensity = cat?.propensity ?? 0.3;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const change = clamp(p.change_7d ?? 0, -50, 100);
  const momentum = 1 + 0.35 * Math.tanh(change / 40);
  const maturity = age === null ? 0.85 : 0.65 + 0.35 * (1 - Math.exp(-age / 540));
  const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * breadth));

  // Farm priority 0-100: is this worth a farmer's next dollar and hour?
  const sizeScore = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.8, 0, 1); // $5M..~$3B
  const momentumScore = clamp(0.5 + change / 80, 0, 1);
  const ageScore = age === null ? 0.45 : clamp(1 - Math.abs(age - 540) / 900, 0.1, 1);
  const breadthScore = clamp(p.chains.length / 8, 0, 1);
  const priority = Math.round(
    100 * (0.34 * sizeScore + 0.2 * momentumScore + 0.16 * ageScore + 0.18 * propensity + 0.12 * breadthScore),
  );
  const tier = priority >= 66 ? 'S' : priority >= 54 ? 'A' : priority >= 42 ? 'B' : 'C';
  return { implied, multiple, momentum, maturity, breadth, age, priority, tier };
}

// ---- Farm plans -------------------------------------------------------------

function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 200_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('curator') || c.includes('allocator'))
    return `Deposit $${capital} of USDC into a ${n} vault on ${chain}; pick the vault with the most depositors, not the highest APY, and keep the vault shares in the farm wallet`;
  if (c.includes('rwa'))
    return `Mint or buy $${capital} of ${n}'s yield-bearing asset on ${chain} through its own app and hold it; note any lock-up or redemption window before you commit`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${n} on ${chain}, then borrow about $20 against it and repay a week later, so the wallet shows both sides of the market`;
  if (c.includes('dex') || c.includes('basis'))
    return `Add $${capital} to ${n}'s deepest stablecoin pool on ${chain} and make two small swaps through the same wallet, so you register as LP and as trader`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options'))
    return `Deposit $${capital} of USDC as margin on ${n}, open one small hedged position (long spot elsewhere, short here) and close it after a few days`;
  if (c.includes('restak') || c.includes('staking'))
    return `Stake $${capital} of the base asset through ${n} on ${chain} and keep the receipt token; do not restake it elsewhere, the receipt is your proof`;
  if (c.includes('yield') || c.includes('farm'))
    return `Deposit $${capital} into ${n}'s main strategy vault on ${chain} and leave auto-compounding on, so the balance grows without extra transactions`;
  if (c.includes('stable'))
    return `Mint $${capital} of ${n}'s stable asset on ${chain} (or buy it on its deepest pool) and hold it in the farm wallet instead of parking it on an exchange`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${n} on ${chain} for a protocol you already use, and keep the policy active for its full term`;
  if (c.includes('prediction'))
    return `Fund the wallet with $${capital} and take two small positions on ${n} in different markets, then let both settle rather than cashing out early`;
  if (c.includes('chain') || c.includes('payments'))
    return `Bridge $${capital} to ${chain} and use ${n} for one real payment or transfer a week, keeping the balance on-chain between uses`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} through its own app and keep the position open in the farm wallet`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const capital = capitalFor(p.tvl_usd);
  const chains = p.chains.length > 0 ? p.chains : ['its main chain'];
  const chain = chains[0]!;
  const chainChoice =
    chains.length > 1
      ? `It runs on ${chains.slice(0, 3).join(', ')}${chains.length > 3 ? ` and ${chains.length - 3} more chains` : ''}: farm on whichever of those you already hold gas for, activity usually counts across chains`
      : `It runs on ${chain} only, so budget gas there and nowhere else`;
  const weeks = age !== null && age < 270 ? 8 : 6;
  const steps = [
    `Set up a fresh farm wallet, fund it with $${capital + 15} and keep the seed phrase offline. Verify ${p.name}'s app and contract links from its official site or docs, never from a search ad or a DM. Cost: about $15 of gas money. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)}. ${chainChoice}. Cost: $${capital} of capital plus $2-8 of gas. Time: 15 minutes.`,
    `Add a second, different action in the same wallet within the first week (a small deposit top-up, a swap, a vote or a second product), so the footprint is a user, not a single transaction. Cost: $10-25 moved, about $2 of gas. Time: 10 minutes.`,
    `Repeat one qualifying action every week for ${weeks} weeks and vary the amount slightly; snapshots and points seasons reward consistency over one large deposit. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold the core position for the full ${weeks} weeks. If TVL falls more than 40% from the snapshot level or the team goes silent for a month, unwind early and move the capital to the next protocol on this board. Cost: the $${capital} stays deployed. Time: ${weeks} weeks.`,
    `Check ${p.name}'s own points, rewards or governance page weekly from a bookmark you saved yourself. A real claim never asks you to pay a fee or enter a seed phrase. Cost: nothing. Time: 5 minutes a week.`,
    `Log the wallet, dates, amounts and transaction hashes, then revoke token approvals you no longer need. The log is what lets you claim, repeat or exit without guessing. Cost: about $1 of gas for revokes. Time: 10 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}

// ---- Board ------------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  priority_score: number;
  priority_tier: string;
  model: {
    category_multiple: number;
    calibration_sample: number;
    token_propensity: number;
    momentum_factor: number;
    maturity_factor: number;
    breadth_factor: number;
  };
  farm_steps: string[];
}

export function buildBoard(snapshot: Snapshot, cal: Calibration): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot, cal) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => {
    const cat = cal.by_category[p.category ?? 'Uncategorised'];
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      watchlist: watch.has(p.slug),
      age_days: s.age,
      implied_value_usd: s.implied,
      priority_score: s.priority,
      priority_tier: s.tier,
      model: {
        category_multiple: s.multiple,
        calibration_sample: cat?.sample ?? 0,
        token_propensity: cat?.propensity ?? 0,
        momentum_factor: round4(s.momentum),
        maturity_factor: round4(s.maturity),
        breadth_factor: round4(s.breadth),
      },
      farm_steps: farmSteps(p, s.age),
    };
  });
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  symbol: string | null;
}

export function liveRows(snapshot: Snapshot, limit = 24): LiveRow[] {
  return snapshot.protocols
    // Display set only: skip versioned pools (their mcap is the parent token's, not the
    // pool's) and ratios so extreme they would mislead more than calibrate.
    .filter(
      (p) =>
        p.mcap_usd !== null &&
        p.mcap_usd > 0 &&
        p.category !== 'CEX' &&
        !VERSIONED.test(p.name) &&
        p.mcap_usd / p.tvl_usd >= 0.01 &&
        p.mcap_usd / p.tvl_usd <= 3,
    )
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: round4(p.mcap_usd! / p.tvl_usd),
      symbol: p.symbol,
    }));
}

export function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string' || typeof o.floor_usd !== 'number')
    throw new Error('snapshot lacks as_of, source or floor_usd');
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new Error('snapshot lacks protocols or watchlist');
  const protocols = (o.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: typeof p.tvl_usd === 'number' ? p.tvl_usd : 0,
    change_7d: typeof p.change_7d === 'number' ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: (o.watchlist as unknown[]).filter((s): s is string => typeof s === 'string'),
  };
}

/** Gate-shaped self-check: coverage, ranks, order, farm steps. Null means clean. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `board has ${board.length} rows, gate needs at least 100`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank at row ${i} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} implied value invalid`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} farm step length ${s.length}`;
  }
  return null;
}
