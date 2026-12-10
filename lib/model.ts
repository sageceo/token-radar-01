// Token Launch Radar — value model.
//
// Question answered per protocol: "If this protocol launched a token, what
// market value would the snapshot evidence support, probability-weighted by
// how plausible a launch still is?"
//
//   implied_value = TVL
//                 x category multiple      (median mcap/TVL of token-trading
//                                           peers in the SAME snapshot,
//                                           shrunk toward the global median
//                                           when the peer sample is thin)
//                 x momentum factor        (7d TVL change, tanh-damped so a
//                                           one-week spike cannot dominate)
//                 x longevity factor       (age since listed_at: proven
//                                           survivors score up, very old
//                                           no-token protocols decay)
//                 x chain-breadth factor   (distribution across chains)
//                 x launch-probability     (status factor, see below)
//
// Everything is derived from the snapshot figures. No protocol name, slug or
// category outcome is hardcoded; the only constants are the documented
// factor shapes and clamps below, chosen so no single input can swing a
// valuation by more than roughly +/-35%.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source?: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export type Status = "pre-token" | "token trading" | "wrapped-or-cex";

export interface CategoryMultiple {
  category: string;
  /** Token-trading peers with usable mcap and TVL in this category. */
  peers: number;
  /** Raw median mcap/TVL of those peers (null when there are none). */
  raw_median: number | null;
  /** Multiple actually applied: raw median shrunk toward the global median. */
  applied: number;
}

export interface ScoreComponents {
  category_multiple: number;
  category_peers: number;
  momentum_factor: number;
  longevity_factor: number;
  chain_factor: number;
  launch_probability: number;
  /** TVL x multiple x momentum x longevity x chains, before probability. */
  modelled_value_usd: number;
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  tvl_usd: number;
  change_7d: number | null;
  category: string;
  chains: string[];
  listed_at: string | null;
  age_days: number | null;
  status: Status;
  watchlist: boolean;
  implied_per_tvl: number;
  confidence: "high" | "medium" | "low";
  confidence_score: number;
  score: ScoreComponents;
  thesis: string;
  risks: string[];
  farm_cost_usd: number;
  farm_time: string;
}

// ------------------------------------------------------------------ helpers

const clamp = (x: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, x));

const round = (x: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
};

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Compact USD for generated prose: $2.75B, $312M, $48K. */
export function fmtUsd(x: number): string {
  if (x >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (x >= 1e6) return `$${(x / 1e6).toFixed(x >= 1e8 ? 0 : 1)}M`;
  if (x >= 1e3) return `$${(x / 1e3).toFixed(0)}K`;
  return `$${Math.round(x)}`;
}

// ------------------------------------------------------------- classification

/**
 * Categories whose "TVL" is custody, wrapped supply or a staking receipt
 * rather than a product that could plausibly launch its own token. A
 * watchlist protocol is never put here: the watchlist is the bounty's own
 * pre-token selection, so it outranks this heuristic.
 */
const NON_LAUNCH_CATEGORIES = new Set([
  "CEX",
  "Bridge",
  "Canonical Bridge",
  "Cross Chain Bridge",
  "Liquid Staking",
  "Anchor BTC",
  "Decentralized BTC",
]);

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function classify(p: Protocol, watchlist: Set<string>): Status {
  if (hasToken(p)) return "token trading";
  if (!watchlist.has(p.slug) && NON_LAUNCH_CATEGORIES.has(p.category)) {
    return "wrapped-or-cex";
  }
  return "pre-token";
}

// --------------------------------------------------------- category multiples

/**
 * Median mcap/TVL per category from token-trading peers, shrunk toward the
 * global median in log space with prior weight 4 peers. Peer ratios are
 * winsorised to [0.005, 5] first, so one peer trading at 400x its TVL (a
 * token priced on something other than TVL) cannot drag its category's
 * median with it. A category with one peer at 3.0x therefore lands near the
 * global median instead of letting a single outlier price every pre-token
 * protocol in that category, while a category with 15 peers keeps most of
 * its own signal. Applied multiples are clamped to [0.02, 2.5].
 */
export function categoryMultiples(
  protocols: Protocol[],
): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (!hasToken(p)) continue;
    if (!p.mcap_usd || !p.tvl_usd || p.tvl_usd < 1_000_000) continue;
    const r = clamp(p.mcap_usd / p.tvl_usd, 0.005, 5);
    if (!Number.isFinite(r) || r <= 0) continue;
    all.push(r);
    const list = ratios.get(p.category) ?? [];
    list.push(r);
    ratios.set(p.category, list);
  }
  const global = clamp(median(all), 0.02, 2.5);
  const byCategory = new Map<string, CategoryMultiple>();
  for (const p of protocols) {
    if (byCategory.has(p.category)) continue;
    const list = ratios.get(p.category) ?? [];
    const raw = list.length > 0 ? median(list) : null;
    const applied =
      raw === null
        ? global
        : clamp(
            Math.exp(
              (list.length * Math.log(raw) + 4 * Math.log(global)) /
                (list.length + 4),
            ),
            0.02,
            2.5,
          );
    byCategory.set(p.category, {
      category: p.category,
      peers: list.length,
      raw_median: raw === null ? null : round(raw, 4),
      applied: round(applied, 4),
    });
  }
  return { global: round(global, 4), byCategory };
}

// ------------------------------------------------------------------- factors

/** 7d TVL momentum, tanh-damped: +/-25% in a week moves value by ~27%. */
export function momentumFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  return round(1 + 0.35 * Math.tanh(clamp(change7d, -90, 300) / 25), 4);
}

/**
 * Longevity: a protocol that has held TVL for ~18 months without a token is
 * a proven product with an unexercised launch option (factor up to 1.15);
 * a brand-new listing is unproven (0.85); after four tokenless years the
 * option decays slowly, because "never" becomes the likelier explanation.
 * Unknown listing date is scored slightly below neutral, never rewarded.
 */
export function longevityFactor(ageDays: number | null): number {
  if (ageDays === null) return 0.95;
  const proven = 0.85 + 0.3 * (1 - Math.exp(-ageDays / 540));
  const decay = Math.exp(-Math.max(0, ageDays - 1460) / 2920);
  return round(clamp(proven * decay, 0.7, 1.15), 4);
}

/** Distribution breadth: each doubling of chain count adds 4%, capped +20%. */
export function chainFactor(chainCount: number): number {
  if (chainCount <= 1) return 1;
  return round(1 + Math.min(0.2, 0.04 * Math.log2(chainCount)), 4);
}

/**
 * Launch probability (the status factor). Watchlist protocols — pre-token
 * and above the snapshot floor — are the credible launch candidates, so
 * they carry full weight. Below-floor pre-token protocols scale with how
 * close their TVL is to the floor (an above-floor protocol the watchlist
 * did not select caps at 0.8). A token that already trades, or custody /
 * wrapped supply, has essentially no launch option left — a fraction of a
 * percent for a hypothetical second launch — so those rows form a clearly
 * separated contrast tail instead of outranking real candidates on raw TVL.
 */
export function launchProbability(
  status: Status,
  watchlist: boolean,
  tvl: number,
  floor: number,
): number {
  if (status === "token trading") return 0.002;
  if (status === "wrapped-or-cex") return 0.001;
  if (watchlist) return 1;
  return round(0.35 + 0.45 * clamp(tvl / floor, 0, 1), 4);
}

export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const start = Date.parse(listedAt);
  const end = Date.parse(asOf);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

/**
 * Confidence in the estimate, from evidence quality only: peer sample size
 * behind the multiple, and whether listing date and 7d change are present.
 */
export function confidence(
  peers: number,
  p: Protocol,
): { label: Row["confidence"]; score: number } {
  let score = 0.35 + 0.4 * (peers / (peers + 4));
  if (p.listed_at) score += 0.15;
  if (p.change_7d !== null) score += 0.1;
  score = round(clamp(score, 0, 1), 3);
  return {
    label: score >= 0.75 ? "high" : score >= 0.55 ? "medium" : "low",
    score,
  };
}

// ---------------------------------------------------------------- farm plans

/** Deposit tiers scale with protocol size: bigger TVL, deeper books, but
 *  also more competition for any future allocation, so size up modestly. */
function depositTier(tvl: number): { test: number; core: number } {
  if (tvl >= 1e9) return { test: 100, core: 2500 };
  if (tvl >= 2.5e8) return { test: 50, core: 1000 };
  if (tvl >= 5e7) return { test: 50, core: 500 };
  if (tvl >= 1e7) return { test: 25, core: 250 };
  return { test: 10, core: 100 };
}

/** Rough per-transaction gas by cheapest chain the protocol is on. */
function gasPerTx(chains: string[]): number {
  const cheap = ["Solana", "Base", "Arbitrum", "Optimism", "Polygon", "Binance", "Avalanche", "Linea", "Monad", "Tron"];
  if (chains.some((c) => cheap.includes(c))) return 0.5;
  if (chains.includes("Ethereum")) return 6;
  return 1.5;
}

const CATEGORY_ACTIONS: Record<string, { verb: string; weekly: string; risk: string }> = {
  Dexs: {
    verb: "swap a small amount both ways, then add liquidity to a main pool",
    weekly: "one swap and one liquidity top-up or rebalance",
    risk: "impermanent loss on the LP position and thin-pool slippage on entry and exit",
  },
  Lending: {
    verb: "supply a stablecoin or blue-chip asset, then borrow a small amount against it and repay",
    weekly: "check the health factor, top up collateral if it drifts, and make one small supply or repay",
    risk: "liquidation if collateral value falls faster than you can top up",
  },
  Derivatives: {
    verb: "open a small, tightly stopped perpetual position and close it the same day",
    weekly: "one small trade with a hard stop; never let farming justify leverage you would not otherwise take",
    risk: "funding payments and liquidation on leveraged positions",
  },
  Yield: {
    verb: "deposit into the flagship vault and leave the receipt token unstaked unless staking is clearly rewarded",
    weekly: "check vault APY and strategy changes; compound or rotate only if the strategy itself changed",
    risk: "strategy or curator changes quietly raising the risk of the vault you are in",
  },
  "Yield Aggregator": {
    verb: "deposit into a mainstream strategy vault rather than the highest-APY exotic one",
    weekly: "review which underlying protocols the strategy now routes to",
    risk: "compounded smart-contract risk across every protocol the aggregator touches",
  },
  "Risk Curators": {
    verb: "deposit into a curated vault whose underlying markets you can name and would accept directly",
    weekly: "read the curator's allocation changes; exit if allocations move into markets you do not understand",
    risk: "curator allocation decisions can change your risk exposure without your signature",
  },
  "Onchain Capital Allocator": {
    verb: "allocate a small amount to a flagship strategy and record the entry terms",
    weekly: "check reported performance against the stated strategy and note any mandate drift",
    risk: "opaque allocation and reporting lag between what the strategy claims and holds",
  },
  RWA: {
    verb: "complete any identity checks first, then buy the smallest permitted tranche of the tokenised asset",
    weekly: "check redemption terms and issuer reports; RWA exits are often slower than crypto exits",
    risk: "issuer, custody and redemption risk sit off-chain where you cannot verify them in real time",
  },
  Restaking: {
    verb: "restake a small amount and delegate to an operator with a public track record",
    weekly: "check operator performance and any slashing or withdrawal-queue notices",
    risk: "slashing and long withdrawal queues can trap or reduce the restaked amount",
  },
  "Liquid Restaking": {
    verb: "deposit into the liquid restaking token and hold it rather than looping it for extra yield",
    weekly: "watch the peg against the underlying staked asset and the withdrawal queue length",
    risk: "depeg of the liquid receipt token under redemption pressure",
  },
  "Staking Pool": {
    verb: "stake a small amount with a pool operator that publishes its fee and performance",
    weekly: "check validator performance and whether rewards are compounding as stated",
    risk: "validator downtime or slashing reducing staked principal",
  },
  "Basis Trading": {
    verb: "deposit into the delta-neutral strategy at the smallest size that earns the base rate",
    weekly: "check that the hedge is still on and funding has not turned persistently negative",
    risk: "negative funding and hedge slippage can turn a market-neutral yield negative",
  },
  CDP: {
    verb: "open a small collateralised position well above the minimum ratio, then partially repay",
    weekly: "check collateral ratio against the liquidation threshold after any price move",
    risk: "liquidation penalties if the collateral ratio breaches the threshold",
  },
  Chain: {
    verb: "bridge a small amount in and use two or three native applications rather than parking funds idle",
    weekly: "make one genuine transaction in a native app; idle bridged balance rarely counts for anything",
    risk: "bridge risk on the way in and out, and sequencer or validator centralisation",
  },
  Payments: {
    verb: "make a small real payment through the product to a wallet you control",
    weekly: "one small genuine payment; wash volume is the first thing sybil filters look for",
    risk: "payment volume that is not genuine is easily filtered and can flag the wallet",
  },
  Insurance: {
    verb: "buy the smallest cover policy on a protocol you actually use, or provide a small amount of underwriting capital",
    weekly: "check cover terms and claims history before renewing or adding capital",
    risk: "underwriting capital can be consumed by claims; cover may not pay as expected",
  },
  Launchpad: {
    verb: "complete the account and eligibility steps, then take part in one small sale only if you would hold the asset anyway",
    weekly: "check upcoming sales and eligibility rules; never buy a sale purely for points",
    risk: "sale allocations in illiquid assets bought only to farm eligibility",
  },
};

const DEFAULT_ACTION = {
  verb: "use the core product once at small size exactly as a normal user would",
  weekly: "repeat the core action once and check for any points, quest or eligibility page",
  risk: "smart-contract risk on every deposit, however small",
};

/**
 * A concrete, costed positioning plan. Steps are generated from the row's
 * own numbers (deposit tier from TVL, gas from its cheapest chain, review
 * triggers from its 7d change) and its category template. Nothing here
 * promises an airdrop: the snapshot records no token, and any future
 * allocation is speculation the plan is sized to survive being wrong about.
 */
export function farmPlan(
  p: Protocol,
  status: Status,
  tvl: number,
): { steps: string[]; costUsd: number; time: string } {
  const { test, core } = depositTier(tvl);
  const gas = gasPerTx(p.chains);
  const chain = p.chains[0] ?? "its home chain";
  const gasNote = gas <= 1 ? `about $${gas.toFixed(2)} gas` : `about $${gas.toFixed(0)} gas`;

  if (status !== "pre-token") {
    const why =
      status === "token trading"
        ? "the snapshot records a trading token for it, so there is no launch left to position for"
        : "its TVL is custody or wrapped supply, not a product that plausibly launches its own token";
    return {
      steps: [
        `Do not farm ${p.name} for a launch: ${why}. Keep it on the board only as a valuation contrast.`,
        `If you use ${p.name} anyway, use it for its actual product (${p.category.toLowerCase()}) at normal size, not for points.`,
        `Re-check the snapshot fields monthly: if a separate pre-token product appears under a new slug, score that instead.`,
        `Spend nothing extra here — $0 positioning budget, 5 minutes a month to re-check its status.`,
      ],
      costUsd: 0,
      time: "5 min/month monitoring",
    };
  }

  const action = CATEGORY_ACTIONS[p.category] ?? DEFAULT_ACTION;
  const txCount = 14; // setup + ~12 weekly actions over a quarter
  const cost = Math.round(txCount * gas + 5);
  const momentumNote =
    p.change_7d !== null && p.change_7d < -10
      ? `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days, so halve the core size until the trend stabilises.`
      : p.change_7d !== null && p.change_7d > 25
        ? `TVL jumped ${p.change_7d.toFixed(1)}% in 7 days; do not chase it — keep the planned size and let the spike settle.`
        : `TVL moved ${p.change_7d === null ? "an unrecorded amount" : `${p.change_7d.toFixed(1)}%`} in 7 days, so the standard size applies.`;

  const steps = [
    `Verify first (15 min, $0): confirm from official channels that ${p.name} still records no token, and look for a points, quest or eligibility page before depositing anything.`,
    `Test transaction (10 min, ${gasNote}): on ${chain}, ${action.verb} with $${test} to learn the flow and confirm withdrawals work.`,
    `Core position (15 min, ${gasNote}): scale to $${core} — sized against ${fmtUsd(tvl)} TVL so it is meaningful to the protocol but survivable if no token ever comes. ${momentumNote}`,
    `Weekly rhythm (10 min/week, ${gasNote} each): ${action.weekly}. Genuine repeated use is what sybil filters reward; one large wash transaction is what they remove.`,
    `Track eligibility monthly (10 min, $0): screenshot balances and any points balance, note rule changes, and never use multiple wallets to multiply an allocation.`,
    `Review trigger: exit or halve if TVL drops 30% from ${fmtUsd(tvl)}, if ${action.risk.split(" and ")[0]} materialises, or if the team rules out a token.`,
    `Budget cap: about $${cost} total gas and fees over a quarter plus the $${core} working capital, which stays withdrawable; stop if costs exceed 5% of the position.`,
  ];
  return { steps, costUsd: cost, time: "40 min setup + 10 min/week" };
}

export function risksFor(p: Protocol, status: Status, peers: number): string[] {
  const action = CATEGORY_ACTIONS[p.category] ?? DEFAULT_ACTION;
  const risks = [
    `No token may ever launch: the snapshot records no token for ${p.name}, and positioning costs are spent either way.`,
    `Category risk: ${action.risk}.`,
  ];
  if (peers < 3) {
    risks.push(
      `Thin valuation evidence: only ${peers} token-trading peer${peers === 1 ? "" : "s"} in ${p.category}, so the multiple is mostly the global median.`,
    );
  }
  if (status === "wrapped-or-cex") {
    risks.push("Custody/wrapped TVL can leave quickly and says little about a future token's value.");
  }
  if (p.change_7d !== null && Math.abs(p.change_7d) > 40) {
    risks.push(`TVL moved ${p.change_7d.toFixed(1)}% in 7 days; the base figure may not be the steady state.`);
  }
  return risks.slice(0, 4);
}

export function thesisFor(
  p: Protocol,
  status: Status,
  watchlist: boolean,
  tvl: number,
  multiple: CategoryMultiple,
  age: number | null,
): string {
  const ageText =
    age === null ? "an unrecorded listing date" : `${Math.max(1, Math.round(age / 30))} months listed`;
  if (status === "token trading") {
    return `${p.name} already trades a token, so it is a valuation peer, not a launch candidate; its ${fmtUsd(tvl)} TVL anchors the ${p.category} multiple.`;
  }
  if (status === "wrapped-or-cex") {
    return `${p.name} holds ${fmtUsd(tvl)} of custody or wrapped supply; the snapshot records no token, but this TVL is not a plausible launch base, so it is heavily discounted.`;
  }
  const tier = watchlist
    ? "watchlist-grade: pre-token and above the TVL floor"
    : "below the watchlist floor, so its launch probability is discounted";
  return `${p.name} is ${tier}, with ${fmtUsd(tvl)} TVL across ${p.chains.length} chain${p.chains.length === 1 ? "" : "s"} and ${ageText}; ${p.category} peers trade at a ${multiple.applied.toFixed(2)}x mcap/TVL multiple, and the snapshot records no token.`;
}

// -------------------------------------------------------------------- board

export interface BoardResult {
  rows: Row[];
  stats: {
    protocols_scanned: number;
    pre_token: number;
    token_trading: number;
    wrapped_or_cex: number;
    watchlist_total: number;
    watchlist_covered: number;
    board_rows: number;
    floor_usd: number;
    global_multiple: number;
    median_implied_per_tvl: number;
    category_multiples: CategoryMultiple[];
  };
}

/**
 * Board composition (~200 rows): every watchlist protocol, the strongest
 * below-floor pre-token protocols, and a contrast tail of the largest
 * wrapped/CEX and already-trading protocols. Selection is by modelled
 * value within each group; final rank is by probability-weighted implied
 * value across the whole board, so the tail sinks honestly instead of
 * being hidden.
 */
export function buildBoard(snapshot: Snapshot): BoardResult {
  const watchlist = new Set(snapshot.watchlist);
  const floor = snapshot.floor_usd;
  const { global, byCategory } = categoryMultiples(snapshot.protocols);

  interface Scored {
    p: Protocol;
    status: Status;
    tvl: number;
    age: number | null;
    score: ScoreComponents;
    implied: number;
  }
  const scored: Scored[] = snapshot.protocols.map((p) => {
    const status = classify(p, watchlist);
    const tvl = Math.max(0, p.tvl_usd ?? 0);
    const age = ageDays(p.listed_at, snapshot.as_of);
    const mult = byCategory.get(p.category)!;
    const momentum = momentumFactor(p.change_7d);
    const longevity = longevityFactor(age);
    const chains = chainFactor(p.chains.length);
    const probability = launchProbability(status, watchlist.has(p.slug), tvl, floor);
    const modelled = tvl * mult.applied * momentum * longevity * chains;
    return {
      p,
      status,
      tvl,
      age,
      score: {
        category_multiple: mult.applied,
        category_peers: mult.peers,
        momentum_factor: momentum,
        longevity_factor: longevity,
        chain_factor: chains,
        launch_probability: probability,
        modelled_value_usd: Math.round(modelled),
      },
      implied: Math.max(1, Math.round(modelled * probability)),
    };
  });

  const byImplied = (a: Scored, b: Scored): number =>
    b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1);

  const picked = new Map<string, Scored>();
  const take = (list: Scored[], n: number): void => {
    for (const s of [...list].sort(byImplied).slice(0, n)) picked.set(s.p.slug, s);
  };
  take(scored.filter((s) => watchlist.has(s.p.slug)), Number.MAX_SAFE_INTEGER);
  take(
    scored.filter((s) => s.status === "pre-token" && !watchlist.has(s.p.slug)),
    110,
  );
  take(scored.filter((s) => s.status === "wrapped-or-cex"), 25);
  take(scored.filter((s) => s.status === "token trading"), 25);

  const rows: Row[] = [...picked.values()].sort(byImplied).map((s, i) => {
    const mult = byCategory.get(s.p.category)!;
    const conf = confidence(mult.peers, s.p);
    const farm = farmPlan(s.p, s.status, s.tvl);
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank: i + 1,
      implied_value_usd: s.implied,
      farm_steps: farm.steps,
      tvl_usd: Math.round(s.tvl),
      change_7d: s.p.change_7d === null ? null : round(s.p.change_7d, 2),
      category: s.p.category,
      chains: [...s.p.chains],
      listed_at: s.p.listed_at,
      age_days: s.age,
      status: s.status,
      watchlist: watchlist.has(s.p.slug),
      implied_per_tvl: s.tvl > 0 ? round(s.implied / s.tvl, 4) : 0,
      confidence: conf.label,
      confidence_score: conf.score,
      score: s.score,
      thesis: thesisFor(s.p, s.status, watchlist.has(s.p.slug), s.tvl, mult, s.age),
      risks: risksFor(s.p, s.status, mult.peers),
      farm_cost_usd: farm.costUsd,
      farm_time: farm.time,
    };
  });

  const count = (status: Status): number =>
    scored.filter((s) => s.status === status).length;
  return {
    rows,
    stats: {
      protocols_scanned: snapshot.protocols.length,
      pre_token: count("pre-token"),
      token_trading: count("token trading"),
      wrapped_or_cex: count("wrapped-or-cex"),
      watchlist_total: snapshot.watchlist.length,
      watchlist_covered: rows.filter((r) => r.watchlist).length,
      board_rows: rows.length,
      floor_usd: floor,
      global_multiple: global,
      median_implied_per_tvl: round(
        median(rows.filter((r) => r.status === "pre-token").map((r) => r.implied_per_tvl)),
        4,
      ),
      category_multiples: [...byCategory.values()].sort(
        (a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1),
      ),
    },
  };
}
