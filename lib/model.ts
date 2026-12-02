// Token Launch Radar — the model. One sealed snapshot in, one ranked board out.
//
// The idea: a pre-token protocol's token, if it launched today, would most plausibly be priced the
// way the market already prices live protocols of the same kind. So the implied value is anchored
// to the snapshot's own live set, never to a hand-picked number:
//
//   peers      = live protocols (a token trades, mcap and TVL both recorded) in the same category
//   multiple   = median(mcap / tvl) over those peers, clamped to [0.03, 2.5]; a category with
//                fewer than 3 live peers falls back to the median over every live protocol
//   growthMult = 1 + clamp(change_7d, -60, +150)% x 0.45      (a hot week is worth something,
//                                                              a cold one is not fatal)
//   ageMult    = 0.65 + 0.35 x min(age_days, 1095) / 1095     (three years tokenless and still
//                                                              holding TVL is the strongest
//                                                              survival record the snapshot shows;
//                                                              an unknown age counts as 300 days)
//   implied    = max(1, round(tvl_usd x multiple x growthMult x ageMult))
//
// Every figure comes out of the snapshot: no protocol name is special-cased anywhere, the same
// code scores row 1 and row 198, and the dashboard re-derives each row from the same inputs so a
// reader can check the arithmetic. The board is every protocol that records no token and is not
// a wrapped, staked or bridged product of one that trades (the watchlist's own exclusions,
// applied to the whole universe): the 40 watchlist protocols above the $50M floor plus every
// qualifying protocol below it — the early radar is the point of the board.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard so a reader can re-run the numbers. */
export interface ModelConstants {
  peer_min: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  growth_weight: number;
  age_floor: number;
  age_range: number;
  age_days_cap: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  peer_min: 3,
  multiple_floor: 0.03,
  multiple_cap: 2.5,
  growth_floor_pct: -60,
  growth_cap_pct: 150,
  growth_weight: 0.45,
  age_floor: 0.65,
  age_range: 0.35,
  age_days_cap: 1095,
  unknown_age_days: 300,
};

/** The model's version label: the dashboard names it and board rows carry it. */
export const MODEL_VERSION = 'peer-radar-2';

/** How many live-token protocols the dashboard's Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of board.json: the ranked board's row. */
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
  in_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  radar_score: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    peer_basis: 'category' | 'global';
    growth_pct: number;
    growth_multiplier: number;
    age_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one board row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  in_watchlist: boolean;
  implied_value_usd: number;
  radar_score: number;
  peer_multiple: number;
  peer_count: number;
  peer_basis: 'category' | 'global';
  growth_multiplier: number;
  age_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** One category's peer anchor, for the dashboard's method panel and detail views. */
export interface CategoryStat {
  category: string;
  multiple: number;
  peer_count: number;
  basis: 'category' | 'global';
  board_rows: number;
}

/** One live peer shown in a detail view: the evidence behind a row's multiple. */
export interface PeerRow {
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  ratio: number;
}

/** Everything the dashboard needs: the board, the live set, the anchors, and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_multiple: number;
  global_peer_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  categories: CategoryStat[];
  peers: Record<string, PeerRow[]>;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The watchlist's own exclusions, applied to any protocol: a product of a token that trades is not a launch that has not happened. */
const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol may be ranked: pre-token and not a wrapped, staked, bridged or exchange product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** The peer anchors: one multiple per category, plus the global fallback. */
export interface PeerAnchors {
  global: number;
  globalCount: number;
  byCategory: Map<string, { multiple: number; count: number }>;
  peersByCategory: Map<string, PeerRow[]>;
}

/** Compute the peer anchors from the snapshot's live set: medians of mcap/TVL, per category and overall. */
export function peerAnchors(snapshot: Snapshot, model: ModelConstants = MODEL): PeerAnchors {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const allRatios = live.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalRaw = allRatios.length > 0 ? median(allRatios) : 0.2;
  const global = Math.min(model.multiple_cap, Math.max(model.multiple_floor, globalRaw));
  const groups = new Map<string, PeerRow[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const row: PeerRow = { name: p.name, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, ratio: round4(p.mcap_usd! / p.tvl_usd) };
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  const byCategory = new Map<string, { multiple: number; count: number }>();
  const peersByCategory = new Map<string, PeerRow[]>();
  for (const [category, rows] of groups) {
    if (rows.length >= model.peer_min) {
      const multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, median(rows.map((r) => r.ratio))));
      byCategory.set(category, { multiple, count: rows.length });
    }
    peersByCategory.set(category, [...rows].sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, 4));
  }
  return { global, globalCount: live.length, byCategory, peersByCategory };
}

/** The anchor one protocol gets: its category's multiple when the category has enough live peers, else the global one. */
function anchorFor(p: SnapshotProtocol, anchors: PeerAnchors): { multiple: number; count: number; basis: 'category' | 'global' } {
  const own = anchors.byCategory.get(p.category ?? 'Uncategorised');
  if (own !== undefined) return { multiple: own.multiple, count: own.count, basis: 'category' };
  return { multiple: anchors.global, count: anchors.globalCount, basis: 'global' };
}

/** One protocol's scoring parts under the model: the implied value and every factor that made it. */
export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  anchors: PeerAnchors,
  model: ModelConstants = MODEL,
): { implied: number; multiple: number; peerCount: number; basis: 'category' | 'global'; growthPct: number; growthMult: number; ageMult: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const anchor = anchorFor(p, anchors);
  const growthPct = Math.min(model.growth_cap_pct, Math.max(model.growth_floor_pct, finite(p.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const ageMult = model.age_floor + (Math.min(Math.max(ageForModel, 0), model.age_days_cap) / model.age_days_cap) * model.age_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * anchor.multiple * growthMult * ageMult));
  return { implied, multiple: anchor.multiple, peerCount: anchor.count, basis: anchor.basis, growthPct, growthMult, ageMult, age };
}

/** A 0-100 radar score for display: where a row stands among the board on scale, momentum, survival and peer strength. */
function radarScore(parts: { tvlRank: number; growthPct: number; ageMult: number; multiple: number }, boardSize: number): number {
  const scale = boardSize <= 1 ? 1 : 1 - parts.tvlRank / boardSize;
  const momentum = (Math.min(150, Math.max(-60, parts.growthPct)) + 60) / 210;
  const survival = (parts.ageMult - MODEL.age_floor) / MODEL.age_range;
  const peer = Math.min(1, parts.multiple / 1.5);
  return Math.round(100 * (0.4 * scale + 0.25 * momentum + 0.2 * survival + 0.15 * peer));
}

// ------------------------------------------------------------------ farm plans

/** Gas for one transaction on a chain, from the chain's fee tier: the snapshot names chains, the tiers are the plan's own table. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $12 of gas on Ethereum';
  if (chain === 'Solana') return 'a few cents of gas on Solana';
  if (['Arbitrum', 'Base', 'OP Mainnet', 'Optimism', 'Polygon', 'Avalanche', 'BNB Chain', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Zora', 'Fantom', 'Gnosis'].includes(chain)) return 'about $1 of gas';
  return 'about $2 of gas';
}

/** How much capital one farm position needs, from the protocol's own TVL: bigger protocols absorb bigger positions. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 300;
  if (p.tvl_usd >= 500_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  if (p.tvl_usd >= 25_000_000) return 80;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The core action and the second action for a category, in words a farmer can follow. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { core: string; second: string } {
  const c = p.category ?? '';
  const name = p.name;
  switch (c) {
    case 'Lending':
    case 'Uncollateralized Lending':
      return {
        core: `Supply $${capital} of USDC to ${name} on ${chain} so the deposit starts earning and counting.`,
        second: `Borrow a small amount (under 30% of the deposit) against the position on ${name}, hold it a week, then repay in full.`,
      };
    case 'Dexs':
      return {
        core: `Provide $${capital} of liquidity to ${name}'s most-used pool on ${chain} and keep the LP position open.`,
        second: `Route one swap a week through ${name} itself rather than an aggregator, so the volume is credited to your wallet.`,
      };
    case 'CDP':
    case 'CDP Manager':
      return {
        core: `Open a vault on ${name} on ${chain}: lock $${capital} of collateral and mint a small amount of its stablecoin.`,
        second: `Keep the vault's health factor above 2.0 and make one small mint or repay a week so the vault stays active.`,
      };
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Collateral Management':
      return {
        core: `Deposit $${capital} of USDC into a ${name} curated vault on ${chain} and keep the vault shares in the wallet.`,
        second: `Once a week, check the curator's allocation page on ${name} and re-deposit any idle balance into the same vault.`,
      };
    case 'Yield':
    case 'Yield Aggregator':
    case 'Liquidity Manager':
      return {
        core: `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the shares.`,
        second: `Compound the yield once a week: withdraw the accrued rewards and deposit them back into the same ${name} vault.`,
      };
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return {
        core: `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position (long and short the same asset).`,
        second: `Deposit a second, smaller amount into ${name}'s house vault if it has one, so you earn from both sides of the book.`,
      };
    case 'Restaking':
    case 'Staking Pool':
      return {
        core: `Stake $${capital} of ETH or its liquid staking token through ${name} on ${chain} and keep the receipt token.`,
        second: `Delegate or opt the restaked position into one of ${name}'s operator sets or services, where it offers the choice.`,
      };
    case 'Cross Chain Bridge':
      return {
        core: `Bridge $${capital} of USDC from Ethereum to ${chain === 'Ethereum' ? 'Base' : chain} through ${name}, then use the bridged funds in one app there.`,
        second: `Bridge a small amount back through ${name} a week later, so the wallet shows round-trip activity in both directions.`,
      };
    case 'RWA':
      return {
        core: `Subscribe $${capital} to ${name}'s yield-bearing asset on ${chain} after its onboarding check, and hold the asset.`,
        second: `Make one small top-up subscription on ${name} each month so the account shows recurring activity, not one visit.`,
      };
    case 'Basis Trading':
    case 'Farm':
    case 'Leveraged Farming':
      return {
        core: `Deposit $${capital} of USDC into ${name}'s main strategy vault on ${chain}; if it uses leverage, pick its lowest setting.`,
        second: `Harvest and re-deposit the strategy's rewards on ${name} once a week instead of letting them sit idle.`,
      };
    case 'Chain':
      return {
        core: `Bridge $${capital} of USDC onto ${name} and hold it there; a chain's own token, if one comes, rewards wallets that live on it.`,
        second: `Use two of ${name}'s native apps (a swap and a lend) once a week so the wallet looks like a resident, not a passer-by.`,
      };
    case 'Launchpad':
      return {
        core: `Register on ${name} and complete one participation of about $${capital} in a live launch on ${chain}.`,
        second: `Stake or hold whatever ${name} asks launch participants to hold, in the same wallet, before the next launch opens.`,
      };
    case 'Prediction Market':
      return {
        core: `Fund $${capital} on ${name} and place one position in its most liquid market.`,
        second: `Place one position a week on ${name} in a different market each time, and let each settle before withdrawing.`,
      };
    case 'Options':
    case 'Options Vault':
      return {
        core: `Deposit $${capital} of USDC into one of ${name}'s option vaults on ${chain} and keep the shares for a full epoch.`,
        second: `Roll the vault position into the next epoch on ${name} instead of withdrawing between epochs.`,
      };
    case 'Synthetics':
      return {
        core: `Mint $${capital} of a synthetic asset on ${name} against USDC collateral on ${chain} and hold it.`,
        second: `Provide the minted asset as liquidity in ${name}'s own pool, so the wallet both mints and provides.`,
      };
    case 'Algo-Stables':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Issuer':
      return {
        core: `Mint $${capital} of ${name}'s stablecoin against collateral on ${chain} and hold the stablecoin.`,
        second: `Deposit half the minted stablecoin into ${name}'s own staking or savings contract, where it offers one.`,
      };
    case 'Insurance':
      return {
        core: `Buy about $${capital} of cover from ${name} on ${chain} for a position you actually hold, and keep the policy to expiry.`,
        second: `Stake a small amount into ${name}'s underwriting pool as well, if it is open, so you appear on both sides.`,
      };
    case 'Payments':
    case 'Crypto Card Issuer':
      return {
        core: `Open a ${name} account, complete its checks, and route about $${capital} of real spending or payments through it.`,
        second: `Use ${name} for one payment a week you would have made anyway, so the history is genuine and recurring.`,
      };
    case 'Privacy':
      return {
        core: `Shield $${capital} into ${name} on ${chain} and make one private transfer to a second wallet you control.`,
        second: `Unshield a small part back through ${name} a week later, keeping the rest shielded and active.`,
      };
    case 'Indexes':
      return {
        core: `Mint $${capital} of ${name}'s index token on ${chain} and hold it.`,
        second: `Add a small amount to the index position on ${name} once a month, through rebalances, rather than trading it.`,
      };
    case 'NFT Marketplace':
      return {
        core: `List one NFT you own on ${name} and buy one floor item of about $${capital} or less, so the wallet trades both ways.`,
        second: `Make one collection offer a week on ${name} in a collection you actually follow.`,
      };
    case 'AI Agents':
    case 'Decentralized AI':
      return {
        core: `Use ${name}'s service with a wallet connected and spend about $${capital} of credits or fees on ${chain}.`,
        second: `Stake or hold whatever access asset ${name} offers its users, in the same wallet, for the full hold period.`,
      };
    case 'Governance Incentives':
      return {
        core: `Acquire about $${capital} of the governance position ${name} tracks on ${chain} and register it in its programme.`,
        second: `Vote in every ${name} governance round while you hold the position; votes are the activity it exists to count.`,
      };
    case 'Token Locker':
      return {
        core: `Lock a small token position (about $${capital}) through ${name} on ${chain} for at least the hold period below.`,
        second: `Extend the lock once on ${name} before it expires, so the wallet shows a long, continuous lock.`,
      };
    case 'Decentralized BTC':
    case 'Anchor BTC':
      return {
        core: `Deposit about $${capital} of BTC value into ${name} on ${chain} and hold the wrapped position it issues.`,
        second: `Use the issued asset in one of ${name}'s partner apps on ${chain}, so the deposit does not sit idle.`,
      };
    case 'Reserve Currency':
      return {
        core: `Bond or stake about $${capital} through ${name} on ${chain} and keep the staked position.`,
        second: `Rebase-compound on ${name} once a week: claim and restake whatever the position accrued.`,
      };
    case 'Collateral Markets':
      return {
        core: `Supply $${capital} of collateral to ${name}'s main market on ${chain} and keep it supplied.`,
        second: `Enable the collateral for borrowing on ${name} and take one small, short borrow you repay within the week.`,
      };
    default:
      return {
        core: `Deposit $${capital} of USDC into ${name} on ${chain} through its main app and keep the position open.`,
        second: `Make one more qualifying action on ${name} (a deposit, a swap or a vote) each week from the same wallet.`,
      };
  }
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: { text: string; cost: string; time: string }): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, derived from the
 * protocol's own record — its category picks the actions, its first chain picks the gas, its TVL
 * picks the capital, its age picks the hold. No name is special-cased.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const { core, second } = actionsFor(p, capital, chain);
  const multi = p.chains.length > 1 ? ` It also runs on ${p.chains[1]}, so the weekly action below can be repeated there instead.` : '';
  return [
    {
      text: `Open ${p.name}'s page on DefiLlama, follow only the official app link it lists, and check whether it runs a points or rewards page; note the snapshot date before you trust any figure.`,
      cost: 'nothing',
      time: '10 minutes',
    },
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm with, keep its seed phrase offline, and fund it with gas on ${chain}.${multi}`,
      cost: gas,
      time: '10 minutes',
    },
    { text: core, cost: `$${capital} of capital and ${gas}`, time: '20 minutes to set up' },
    { text: second, cost: `${gas} again`, time: '15 minutes' },
    {
      text: `Repeat one qualifying action on ${p.name} every week from the same wallet: consistency across weekly snapshots is what points programmes count, not one large deposit.`,
      cost: `${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days without withdrawing, so the activity appears in several weekly snapshots of ${p.name}'s TVL.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `When a token or claim is announced, claim only from the link on ${p.name}'s own page, never from a message or a search ad, and write the wallet, dates and transactions into a farm log.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
  ].map(stepText);
}

// ------------------------------------------------------------------ the board

/** The protocols the board ranks, strongest first, with ranks 1..n: every rankable pre-token protocol in the snapshot. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const anchors = peerAnchors(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter(isRankable);
  const scored = chosen.map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, anchors, model) }));
  const byTvl = [...scored].sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const tvlRank = new Map(byTvl.map((entry, i) => [entry.p.slug, i]));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((entry, i) => ({
    rank: i + 1,
    slug: entry.p.slug,
    name: entry.p.name,
    category: entry.p.category,
    chains: entry.p.chains,
    tvl_usd: entry.p.tvl_usd,
    change_7d: entry.p.change_7d,
    mcap_usd: entry.p.mcap_usd,
    listed_at: entry.p.listed_at,
    gecko_id: entry.p.gecko_id,
    symbol: entry.p.symbol,
    token_status: 'pre-token' as const,
    in_watchlist: watch.has(entry.p.slug),
    age_days: entry.s.age,
    implied_value_usd: entry.s.implied,
    radar_score: radarScore({ tvlRank: tvlRank.get(entry.p.slug) ?? scored.length, growthPct: entry.s.growthPct, ageMult: entry.s.ageMult, multiple: entry.s.multiple }, scored.length),
    model: {
      // Full precision, not rounded: the dashboard recomputes a row's implied value from these
      // very factors and must land on the board's number to the dollar.
      peer_multiple: entry.s.multiple,
      peer_count: entry.s.peerCount,
      peer_basis: entry.s.basis,
      growth_pct: entry.s.growthPct,
      growth_multiplier: entry.s.growthMult,
      age_multiplier: entry.s.ageMult,
      age_days: entry.s.age,
    },
    farm_steps: farmSteps(entry.p, entry.s.age),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live view: the anchors, shown as facts. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    in_watchlist: row.in_watchlist,
    implied_value_usd: row.implied_value_usd,
    radar_score: row.radar_score,
    peer_multiple: row.model.peer_multiple,
    peer_count: row.model.peer_count,
    peer_basis: row.model.peer_basis,
    growth_multiplier: row.model.growth_multiplier,
    age_multiplier: row.model.age_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const anchors = peerAnchors(snapshot, model);
  const boardByCategory = new Map<string, number>();
  for (const r of board) boardByCategory.set(r.category ?? 'Uncategorised', (boardByCategory.get(r.category ?? 'Uncategorised') ?? 0) + 1);
  const categories: CategoryStat[] = [...boardByCategory.entries()]
    .map(([category, rows]) => {
      const own = anchors.byCategory.get(category);
      return own !== undefined
        ? { category, multiple: round4(own.multiple), peer_count: own.count, basis: 'category' as const, board_rows: rows }
        : { category, multiple: round4(anchors.global), peer_count: anchors.globalCount, basis: 'global' as const, board_rows: rows };
    })
    .sort((a, b) => b.board_rows - a.board_rows || (a.category < b.category ? -1 : 1));
  const peers: Record<string, PeerRow[]> = {};
  for (const stat of categories) {
    const list = anchors.peersByCategory.get(stat.category);
    if (list !== undefined && list.length > 0) peers[stat.category] = list;
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: round4(anchors.global),
    global_peer_count: anchors.globalCount,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.in_watchlist).length,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
    categories,
    peers,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, spread, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice on the board';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
