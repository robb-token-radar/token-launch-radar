// Token Launch Radar — the dashboard. Reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, filters, a per-protocol detail view and the live anchors the
// model is built from. No network: every byte it shows is in data.js. The farm plan and the
// implied value are re-derived here from the same inputs main.ts used, so the page's arithmetic
// and board.json's numbers are visibly one model, not two copies that can drift.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var M = DATA.model;
  var state = { q: '', category: 'all', chain: 'all', tier: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null };

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return 'x' + Number(n).toFixed(3); }

  // The model, recomputed in the page: peer multiple x growth x age over TVL. Uses the row's own
  // stored multiple and the model's constants, in the same order main.ts multiplies them.
  function impliedOf(row) {
    var growthPct = Math.min(M.growth_cap_pct, Math.max(M.growth_floor_pct, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growthPct / 100) * M.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    var ageMult = M.age_floor + (Math.min(Math.max(age, 0), M.age_days_cap) / M.age_days_cap) * M.age_range;
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * ageMult));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---- the farm plan, derived exactly as lib/model.ts derives it: category picks the actions,
  // ---- first chain picks the gas, TVL picks the capital, age picks the hold. No name is special.
  function gasFor(chain) {
    if (chain === 'Ethereum') return 'about $12 of gas on Ethereum';
    if (chain === 'Solana') return 'a few cents of gas on Solana';
    var cheap = ['Arbitrum', 'Base', 'OP Mainnet', 'Optimism', 'Polygon', 'Avalanche', 'BNB Chain', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Zora', 'Fantom', 'Gnosis'];
    if (cheap.indexOf(chain) >= 0) return 'about $1 of gas';
    return 'about $2 of gas';
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 2e9) return 300;
    if (p.tvl_usd >= 5e8) return 200;
    if (p.tvl_usd >= 1e8) return 120;
    if (p.tvl_usd >= 2.5e7) return 80;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 75;
    if (age < 365) return 60;
    if (age < 730) return 45;
    return 30;
  }
  function actionsFor(p, capital, chain) {
    var c = p.category || '';
    var name = p.name;
    switch (c) {
      case 'Lending': case 'Uncollateralized Lending':
        return { core: 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' so the deposit starts earning and counting.', second: 'Borrow a small amount (under 30% of the deposit) against the position on ' + name + ', hold it a week, then repay in full.' };
      case 'Dexs':
        return { core: 'Provide $' + capital + " of liquidity to " + name + "'s most-used pool on " + chain + ' and keep the LP position open.', second: 'Route one swap a week through ' + name + ' itself rather than an aggregator, so the volume is credited to your wallet.' };
      case 'CDP': case 'CDP Manager':
        return { core: 'Open a vault on ' + name + ' on ' + chain + ': lock $' + capital + ' of collateral and mint a small amount of its stablecoin.', second: "Keep the vault's health factor above 2.0 and make one small mint or repay a week so the vault stays active." };
      case 'Risk Curators': case 'Onchain Capital Allocator': case 'Collateral Management':
        return { core: 'Deposit $' + capital + ' of USDC into a ' + name + ' curated vault on ' + chain + ' and keep the vault shares in the wallet.', second: "Once a week, check the curator's allocation page on " + name + ' and re-deposit any idle balance into the same vault.' };
      case 'Yield': case 'Yield Aggregator': case 'Liquidity Manager':
        return { core: 'Deposit $' + capital + " of USDC into " + name + "'s main vault on " + chain + ' and keep the shares.', second: "Compound the yield once a week: withdraw the accrued rewards and deposit them back into the same " + name + ' vault.' };
      case 'Derivatives': case 'Interest Rate Derivatives':
        return { core: 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position (long and short the same asset).', second: "Deposit a second, smaller amount into " + name + "'s house vault if it has one, so you earn from both sides of the book." };
      case 'Restaking': case 'Staking Pool':
        return { core: 'Stake $' + capital + ' of ETH or its liquid staking token through ' + name + ' on ' + chain + ' and keep the receipt token.', second: "Delegate or opt the restaked position into one of " + name + "'s operator sets or services, where it offers the choice." };
      case 'Cross Chain Bridge':
        return { core: 'Bridge $' + capital + ' of USDC from Ethereum to ' + (chain === 'Ethereum' ? 'Base' : chain) + ' through ' + name + ', then use the bridged funds in one app there.', second: 'Bridge a small amount back through ' + name + ' a week later, so the wallet shows round-trip activity in both directions.' };
      case 'RWA':
        return { core: "Subscribe $" + capital + ' to ' + name + "'s yield-bearing asset on " + chain + ' after its onboarding check, and hold the asset.', second: 'Make one small top-up subscription on ' + name + ' each month so the account shows recurring activity, not one visit.' };
      case 'Basis Trading': case 'Farm': case 'Leveraged Farming':
        return { core: 'Deposit $' + capital + " of USDC into " + name + "'s main strategy vault on " + chain + '; if it uses leverage, pick its lowest setting.', second: "Harvest and re-deposit the strategy's rewards on " + name + ' once a week instead of letting them sit idle.' };
      case 'Chain':
        return { core: 'Bridge $' + capital + ' of USDC onto ' + name + " and hold it there; a chain's own token, if one comes, rewards wallets that live on it.", second: 'Use two of ' + name + "'s native apps (a swap and a lend) once a week so the wallet looks like a resident, not a passer-by." };
      case 'Launchpad':
        return { core: 'Register on ' + name + ' and complete one participation of about $' + capital + ' in a live launch on ' + chain + '.', second: 'Stake or hold whatever ' + name + ' asks launch participants to hold, in the same wallet, before the next launch opens.' };
      case 'Prediction Market':
        return { core: 'Fund $' + capital + ' on ' + name + ' and place one position in its most liquid market.', second: 'Place one position a week on ' + name + ' in a different market each time, and let each settle before withdrawing.' };
      case 'Options': case 'Options Vault':
        return { core: 'Deposit $' + capital + " of USDC into one of " + name + "'s option vaults on " + chain + ' and keep the shares for a full epoch.', second: 'Roll the vault position into the next epoch on ' + name + ' instead of withdrawing between epochs.' };
      case 'Synthetics':
        return { core: 'Mint $' + capital + ' of a synthetic asset on ' + name + ' against USDC collateral on ' + chain + ' and hold it.', second: "Provide the minted asset as liquidity in " + name + "'s own pool, so the wallet both mints and provides." };
      case 'Algo-Stables': case 'Dual-Token Stablecoin': case 'Stablecoin Issuer':
        return { core: 'Mint $' + capital + ' of ' + name + "'s stablecoin against collateral on " + chain + ' and hold the stablecoin.', second: "Deposit half the minted stablecoin into " + name + "'s own staking or savings contract, where it offers one." };
      case 'Insurance':
        return { core: 'Buy about $' + capital + ' of cover from ' + name + ' on ' + chain + ' for a position you actually hold, and keep the policy to expiry.', second: 'Stake a small amount into ' + name + "'s underwriting pool as well, if it is open, so you appear on both sides." };
      case 'Payments': case 'Crypto Card Issuer':
        return { core: 'Open a ' + name + ' account, complete its checks, and route about $' + capital + ' of real spending or payments through it.', second: 'Use ' + name + ' for one payment a week you would have made anyway, so the history is genuine and recurring.' };
      case 'Privacy':
        return { core: 'Shield $' + capital + ' into ' + name + ' on ' + chain + ' and make one private transfer to a second wallet you control.', second: 'Unshield a small part back through ' + name + ' a week later, keeping the rest shielded and active.' };
      case 'Indexes':
        return { core: 'Mint $' + capital + ' of ' + name + "'s index token on " + chain + ' and hold it.', second: 'Add a small amount to the index position on ' + name + ' once a month, through rebalances, rather than trading it.' };
      case 'NFT Marketplace':
        return { core: 'List one NFT you own on ' + name + ' and buy one floor item of about $' + capital + ' or less, so the wallet trades both ways.', second: 'Make one collection offer a week on ' + name + ' in a collection you actually follow.' };
      case 'AI Agents': case 'Decentralized AI':
        return { core: 'Use ' + name + "'s service with a wallet connected and spend about $" + capital + ' of credits or fees on ' + chain + '.', second: 'Stake or hold whatever access asset ' + name + ' offers its users, in the same wallet, for the full hold period.' };
      case 'Governance Incentives':
        return { core: 'Acquire about $' + capital + ' of the governance position ' + name + ' tracks on ' + chain + ' and register it in its programme.', second: 'Vote in every ' + name + ' governance round while you hold the position; votes are the activity it exists to count.' };
      case 'Token Locker':
        return { core: 'Lock a small token position (about $' + capital + ') through ' + name + ' on ' + chain + ' for at least the hold period below.', second: 'Extend the lock once on ' + name + ' before it expires, so the wallet shows a long, continuous lock.' };
      case 'Decentralized BTC': case 'Anchor BTC':
        return { core: 'Deposit about $' + capital + ' of BTC value into ' + name + ' on ' + chain + ' and hold the wrapped position it issues.', second: "Use the issued asset in one of " + name + "'s partner apps on " + chain + ', so the deposit does not sit idle.' };
      case 'Reserve Currency':
        return { core: 'Bond or stake about $' + capital + ' through ' + name + ' on ' + chain + ' and keep the staked position.', second: 'Rebase-compound on ' + name + ' once a week: claim and restake whatever the position accrued.' };
      case 'Collateral Markets':
        return { core: 'Supply $' + capital + ' of collateral to ' + name + "'s main market on " + chain + ' and keep it supplied.', second: 'Enable the collateral for borrowing on ' + name + ' and take one small, short borrow you repay within the week.' };
      default:
        return { core: 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' through its main app and keep the position open.', second: 'Make one more qualifying action on ' + name + ' (a deposit, a swap or a vote) each week from the same wallet.' };
    }
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    var a = actionsFor(p, capital, chain);
    var multi = p.chains && p.chains.length > 1 ? ' It also runs on ' + p.chains[1] + ', so the weekly action below can be repeated there instead.' : '';
    return [
      { text: "Open " + p.name + "'s page on DefiLlama, follow only the official app link it lists, and check whether it runs a points or rewards page; note the snapshot date before you trust any figure.", cost: 'nothing', time: '10 minutes' },
      { text: 'Use a fresh wallet that holds only the funds you plan to farm with, keep its seed phrase offline, and fund it with gas on ' + chain + '.' + multi, cost: gas, time: '10 minutes' },
      { text: a.core, cost: '$' + capital + ' of capital and ' + gas, time: '20 minutes to set up' },
      { text: a.second, cost: gas + ' again', time: '15 minutes' },
      { text: 'Repeat one qualifying action on ' + p.name + ' every week from the same wallet: consistency across weekly snapshots is what points programmes count, not one large deposit.', cost: gas + ' a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + " days without withdrawing, so the activity appears in several weekly snapshots of " + p.name + "'s TVL.", cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "When a token or claim is announced, claim only from the link on " + p.name + "'s own page, never from a message or a search ad, and write the wallet, dates and transactions into a farm log.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' }
    ].map(stepText);
  }

  // ---- view state in the hash, so a view can be linked, screenshotted and restored
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    ['q', 'category', 'chain', 'tier', 'tab', 'p'].forEach(function (k) {
      var v = params.get(k);
      if (v === null) return;
      if (k === 'p') state.selected = v;
      else state[k] = v;
    });
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tier !== 'all') params.set('tier', state.tier);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.tier === 'watchlist' && !r.in_watchlist) return false;
      if (state.tier === 'early' && r.in_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'score') { av = a.radar_score; bv = b.radar_score; }
      else if (key === 'mult') { av = a.peer_multiple; bv = b.peer_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Launch Radar' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Source ', el('b', { text: 'DefiLlama protocol index' })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function lede() {
    var total = DATA.rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, DATA.board_size + ' protocols with no token on record, ranked by ', el('em', { text: 'what their launch would be worth' })),
        el('p', { text: 'Each implied value is anchored to the market itself: the median market-cap-to-TVL multiple of live protocols in the same category, adjusted for seven-day growth and for how long the protocol has run with no token. The watchlist of ' + DATA.watchlist_size + ' protocols above the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor is covered in full; the other ' + DATA.early_size + ' rows are the early radar below it. An implied value is the model\u2019s claim, not a price and not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Board rows' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Combined implied value' }), el('b', { text: fmtUsd(total) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live anchors used' }), el('b', { text: String(DATA.global_peer_count) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function select(id, label, values, current, onChange) {
      var s = el('select', { id: id, 'aria-label': label },
        el('option', { value: 'all', text: label === 'Category' ? 'All categories' : 'All chains' }),
        values.map(function (v) { return el('option', { value: v, text: v, selected: v === current ? 'selected' : null }); })
      );
      s.addEventListener('change', function () { onChange(s.value); writeHash(); render(); });
      return s;
    }
    function tabButton(tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; writeHash(); render(); } });
    }
    function tierButton(tier, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tier === tier ? 'true' : 'false', text: label, onclick: function () { state.tier = tier; writeHash(); render(); } });
    }
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select('category', 'Category', categories, state.category, function (v) { state.category = v; })),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), select('chain', 'Chain', chains, state.chain, function (v) { state.chain = v; })),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Radar tier' }), el('div', { class: 'tabs' }, tierButton('all', 'All rows'), tierButton('watchlist', 'Watchlist'), tierButton('early', 'Early'))),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }), el('div', { class: 'tabs' }, tabButton('board', 'Pre-token board'), tabButton('live', 'Live anchors'))),
      el('span', { class: 'count', text: state.tab === 'board' ? rows().length + ' of ' + DATA.board_size + ' rows shown' : DATA.live.length + ' live anchors shown' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or tier to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.tier = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.peer_multiple) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'score', text: String(r.radar_score) })),
        el('td', null, el('span', { class: 'pill' + (r.in_watchlist ? '' : ' early'), text: r.in_watchlist ? 'watchlist' : 'early' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols ranked by implied value. The peer multiple is the median market cap per TVL dollar of live protocols in the same category. Select a row for its model, its live peers and its farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('mult', 'Peer x'),
            sortHeader('implied', 'Implied value'),
            sortHeader('score', 'Score'),
            el('th', { scope: 'col', text: 'Tier' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'pill live', text: 'trades' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.ratio === null ? 'n/a' : fmtMult(r.ratio) })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'The anchors: these protocols already trade, so their market caps are facts, not models. The board\u2019s multiples are the medians of this set, per category. They are never ranked as launches.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var body = DATA.categories.map(function (c) {
      return el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: fmtMult(c.multiple) }),
        el('td', { class: 'num', text: String(c.peer_count) }),
        el('td', { text: c.basis === 'category' ? 'category median' : 'global fallback' }),
        el('td', { class: 'num', text: String(c.board_rows) })
      );
    });
    var tbody = el('tbody');
    body.forEach(function (tr) { tbody.appendChild(tr); });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How an implied value is made' }),
      el('p', { class: 'sub', text: 'One function scores every row from the snapshot\u2019s own figures. No protocol name is special-cased, no row is hand-picked, and the page recomputes each row\u2019s number from the same inputs, so the code and the board cannot drift apart.' }),
      el('div', { class: 'formula', text: 'implied = round( tvl x peer_multiple x (1 + clamp(7d%, ' + M.growth_floor_pct + ', ' + M.growth_cap_pct + ') / 100 x ' + M.growth_weight + ') x (' + M.age_floor + ' + min(age_days, ' + M.age_days_cap + ') / ' + M.age_days_cap + ' x ' + M.age_range + ') )' }),
      el('p', { class: 'sub', text: 'peer_multiple is the median market-cap-to-TVL ratio of live protocols in the same category (at least ' + M.peer_min + ' peers, clamped to ' + M.multiple_floor + '\u2013' + M.multiple_cap + '); a category with fewer live peers uses the global median, ' + fmtMult(DATA.global_multiple) + ' over ' + DATA.global_peer_count + ' live protocols. Age is the time since DefiLlama first tracked the protocol; an unknown age counts as ' + M.unknown_age_days + ' days. Wrapped, staked, bridged and exchange products of tokens that already trade are excluded from the board, as they are from the watchlist: their launch already happened, inside another token.' }),
      el('div', { class: 'scroll' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Multiple' }), el('th', { scope: 'col', text: 'Live peers' }), el('th', { scope: 'col', text: 'Basis' }), el('th', { scope: 'col', text: 'Board rows' }))),
          tbody
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' \u00b7 ' + (row.in_watchlist ? 'watchlist' : 'early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' \u00b7 no token on record' })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var recomputed = impliedOf(row);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, step by step' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Peer multiple (' + row.peer_basis + ', ' + row.peer_count + ' peers)' }), el('b', { class: 'num', text: fmtMult(row.peer_multiple) })),
        el('div', null, el('span', { text: '7d growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: fmtMult(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Age tokenless' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Age multiplier' }), el('b', { class: 'num', text: fmtMult(row.age_multiplier) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Radar score' }), el('b', { class: 'num', text: String(row.radar_score) + ' / 100' })),
        el('div', null, el('span', { text: 'First tracked' }), el('b', { class: 'num', text: row.listed_at || 'unknown' }))
      ),
      el('p', { class: 'sub', text: 'The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ' \u2014 the same number board.json carries.' : ' \u2014 which differs from the board, so the data would be stale.') + ' An estimate from the snapshot\u2019s figures, not a price.' })
    ));
    var peers = (DATA.peers && row.category && DATA.peers[row.category]) || [];
    if (peers.length > 0) {
      var ptbody = el('tbody');
      peers.forEach(function (p) {
        ptbody.appendChild(el('tr', null,
          el('td', { text: p.name }),
          el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
          el('td', { class: 'num', text: fmtUsd(p.mcap_usd) }),
          el('td', { class: 'num', text: fmtMult(p.ratio) })
        ));
      });
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: row.peer_basis === 'category' ? 'The live peers behind the multiple' : 'Live protocols in its category' }),
        el('table', { class: 'peers' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Live protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
          ptbody
        ),
        el('p', { class: 'sub', text: row.peer_basis === 'category'
          ? 'The multiple is the median across every live ' + (row.category || '') + ' protocol in the snapshot, not only the largest shown here.'
          : 'Only ' + peers.length + ' live ' + (row.category || '') + ' protocol' + (peers.length === 1 ? '' : 's') + ' with a market cap appear in the snapshot \u2014 fewer than the ' + M.peer_min + ' the model requires for a category median \u2014 so this row\u2019s multiple is the global median across ' + DATA.global_peer_count + ' live protocols instead. The category\u2019s own live protocols are shown for scale.' })
      ));
    }
    var steps = farmSteps(row);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('p', { class: 'foot', text: 'Farming is a bet, not a wage: a protocol may never issue a token, and a position can lose value. The plan\u2019s costs are the plan\u2019s own estimates from the protocol\u2019s chain and size.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    var selected = state.selected;
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'board' ? boardTable() : liveTable());
    if (state.tab === 'board') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (selected) openDetail(selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
