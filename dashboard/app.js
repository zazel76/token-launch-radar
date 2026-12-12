// Token Launch Radar dashboard. Static, no network: everything renders from
// window.RADAR (data.js, written by main.ts from the sealed snapshot).
// The board ranks pre-token protocols by implied launch value; the model is
// calibrated on the snapshot's own live-token protocols (see Methodology).
(function () {
  'use strict';
  var R = window.RADAR;
  var rows = R.rows;
  var app = document.getElementById('app');
  var drawer = document.getElementById('drawer');

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    cat: params.get('cat') || '',
    chain: params.get('chain') || '',
    tier: params.get('tier') || '',
    watchOnly: params.get('watch') === '1',
    sort: params.get('sort') || 'rank',
    dir: params.get('dir') === 'asc' ? 1 : -1,
  };
  if (state.sort === 'rank') state.dir = 1;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n == null) return '<span class="delta flat">—</span>';
    var cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
    var sign = n > 0 ? '+' : '';
    return '<span class="delta ' + cls + '">' + sign + n.toFixed(1) + '%</span>';
  }
  function ageLabel(days) {
    if (days == null) return 'unknown';
    if (days < 60) return days + 'd';
    if (days < 730) return Math.round(days / 30.4) + ' mo';
    return (days / 365).toFixed(1) + ' yr';
  }
  function tierBadge(r) {
    return '<span class="tier tier-' + r.priority_tier + '" title="Farm priority ' + r.priority_score + '/100">' + r.priority_tier + '</span>';
  }

  var categories = [...new Set(rows.map(function (r) { return r.category || 'Uncategorised'; }))].sort();
  var chains = [...new Set(rows.flatMap(function (r) { return r.chains; }))].sort();
  var maxImplied = rows[0].implied_value_usd;
  var topPicks = [...rows].sort(function (a, b) { return b.priority_score - a.priority_score || a.rank - b.rank; }).slice(0, 3);

  // Category implied-value totals for the chart (click to filter).
  var catTotals = {};
  rows.forEach(function (r) {
    var k = r.category || 'Uncategorised';
    catTotals[k] = catTotals[k] || { total: 0, count: 0 };
    catTotals[k].total += r.implied_value_usd;
    catTotals[k].count += 1;
  });
  var catChart = Object.entries(catTotals).sort(function (a, b) { return b[1].total - a[1].total; }).slice(0, 8);
  var catMax = catChart[0][1].total;

  function pickWhy(r) {
    var bits = [];
    bits.push(money(r.tvl_usd) + ' TVL with no token after ' + ageLabel(r.age_days));
    if (r.change_7d != null && r.change_7d > 3) bits.push('TVL up ' + r.change_7d.toFixed(1) + '% in 7 days');
    if (r.model.token_propensity >= 0.5) bits.push(Math.round(r.model.token_propensity * 100) + '% of ' + (r.category || 'its category') + ' already issued a token');
    if (r.chains.length >= 5) bits.push('live on ' + r.chains.length + ' chains');
    return bits.join(' · ') + '.';
  }

  function headerHtml() {
    return '' +
    '<span class="eyebrow">Pre-token radar · snapshot ' + esc(R.as_of) + '</span>' +
    '<h1>Which protocol launches <span class="accent">next</span> —<br>and what would its token be worth?</h1>' +
    '<p class="sub">Every protocol DefiLlama tracks that still records <b>no token</b>, ranked by an implied launch value ' +
    'calibrated on the market caps of comparable protocols whose token already trades. Each row carries a concrete farm plan: ' +
    'what to do, what it costs, how long to hold. <span class="watch-dot"></span>= on the house watchlist (TVL ≥ ' + money(R.floor_usd) + ').</p>' +
    '<section class="stats">' +
      stat(R.board_size, 'pre-token protocols ranked') +
      stat(R.watchlist_size + ' <small>+ ' + R.early_size + ' early</small>', 'watchlist + below the floor') +
      stat(money(R.implied_total_usd), 'combined implied launch value') +
      stat(R.calibration.global_multiple.toFixed(2) + 'x', 'median live mcap / TVL (n=' + R.calibration.live_sample + ')') +
      stat(money(rows[0].implied_value_usd), 'largest single implied launch') +
    '</section>';
  }
  function stat(v, k) { return '<div class="stat"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>'; }

  function picksHtml() {
    return '<section class="card"><h2>Farm next: highest priority score</h2><div class="picks">' +
      topPicks.map(function (r) {
        return '<button class="pick" data-detail="' + esc(r.slug) + '">' +
          '<div class="rankline"><span>Board rank #' + r.rank + ' · ' + esc(r.category || 'Uncategorised') + '</span>' + tierBadge(r) + '</div>' +
          '<div class="name">' + esc(r.name) + '</div>' +
          '<div class="meta">' + money(r.tvl_usd) + ' TVL · ' + pct(r.change_7d) + ' 7d · ' + r.chains.length + ' chains · priority ' + r.priority_score + '/100</div>' +
          '<div class="implied">' + money(r.implied_value_usd) + ' <span style="font-size:13px;color:var(--muted);font-weight:600">implied launch</span></div>' +
          '<div class="why">' + esc(pickWhy(r)) + '</div></button>';
      }).join('') + '</div></section>';
  }

  function methodHtml() {
    var chips = R.calibration.categories.map(function (c) {
      return '<span class="chip">' + esc(c.name) + ' <b>' + c.multiple.toFixed(2) + 'x</b> · n=' + c.sample + '</span>';
    }).join('');
    return '<section class="card"><h2>Methodology — calibrated, not guessed</h2>' +
      '<div class="formula">implied = TVL × category multiple × momentum × maturity × breadth</div>' +
      '<div class="factors">' +
        '<div><b>Category multiple</b> — median mcap/TVL of live-token protocols in the same category, shrunk toward the global ' + R.calibration.global_multiple.toFixed(2) + 'x when the sample is small.</div>' +
        '<div><b>Momentum</b> — 1 + 0.35·tanh(7d TVL change / 40): growth helps, one wild week cannot dominate.</div>' +
        '<div><b>Maturity</b> — rises with age toward 1.0: a protocol that ran for years with no token has a launch to price.</div>' +
        '<div><b>Breadth</b> — +2% per extra chain, capped at +20%: distribution is worth something at launch.</div>' +
        '<div><b>Priority score</b> — separate 0–100 blend of size, momentum, age, chain breadth and the category’s token propensity, so “biggest” and “best to farm” stay distinct.</div>' +
        '<div><b>Coverage</b> — all ' + R.watchlist_size + ' watchlist protocols plus every rankable pre-token protocol below the floor (' + R.early_size + ' more). Wrapped, staked, bridged and CEX products are excluded; live-token protocols are shown separately below, never ranked.</div>' +
      '</div><h3 style="margin-top:16px">Measured category multiples</h3><div class="chips">' + chips + '</div></section>';
  }

  function chartHtml() {
    return '<section class="card"><h2>Implied value by category</h2><div class="bars">' +
      catChart.map(function (entry) {
        var name = entry[0], v = entry[1];
        return '<button class="bar-row" data-cat="' + esc(name) + '" title="Filter the board to ' + esc(name) + '">' +
          '<span class="bar-name">' + esc(name) + ' (' + v.count + ')</span>' +
          '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + Math.max(2, (v.total / catMax) * 100) + '%"></span></span>' +
          '<span class="bar-val">' + money(v.total) + '</span></button>';
      }).join('') + '</div><p class="legend">Click a category to filter the board. Totals are the board’s implied values, not a market quote.</p></section>';
  }

  function controlsHtml() {
    function options(list, current, allLabel) {
      return '<option value="">' + allLabel + '</option>' + list.map(function (v) {
        return '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
      }).join('');
    }
    return '<div class="controls">' +
      '<label>Search<input type="search" id="f-q" placeholder="Protocol name…" value="' + esc(state.q) + '"></label>' +
      '<label>Category<select id="f-cat">' + options(categories, state.cat, 'All categories') + '</select></label>' +
      '<label>Chain<select id="f-chain">' + options(chains, state.chain, 'All chains') + '</select></label>' +
      '<label>Priority tier<select id="f-tier">' + options(['S', 'A', 'B', 'C'], state.tier, 'All tiers') + '</select></label>' +
      '<label class="toggle"><input type="checkbox" id="f-watch"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>' +
      '<span class="result-count" id="result-count"></span></div>';
  }

  var SORTS = {
    rank: function (r) { return r.rank; },
    name: function (r) { return r.name.toLowerCase(); },
    tvl: function (r) { return r.tvl_usd; },
    change: function (r) { return r.change_7d == null ? -999 : r.change_7d; },
    implied: function (r) { return r.implied_value_usd; },
    priority: function (r) { return r.priority_score; },
    age: function (r) { return r.age_days == null ? -1 : r.age_days; },
  };

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      if (state.cat && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.tier && r.priority_tier !== state.tier) return false;
      if (state.watchOnly && !r.watchlist) return false;
      return true;
    });
    var key = SORTS[state.sort] || SORTS.rank;
    out.sort(function (a, b) {
      var va = key(a), vb = key(b);
      var cmp = va < vb ? -1 : va > vb ? 1 : a.rank - b.rank;
      return state.dir * cmp;
    });
    return out;
  }

  function boardHtml() {
    var list = filtered();
    var head = [
      ['rank', '#', ''], ['name', 'Protocol', ''], ['tvl', 'TVL', 'num'], ['change', '7d', 'num'],
      ['implied', 'Implied launch', 'num'], ['priority', 'Priority', 'num'], ['age', 'Age', 'num'],
    ].map(function (col) {
      var arrow = state.sort === col[0] ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
      return '<th class="' + col[2] + '"><button data-sort="' + col[0] + '">' + col[1] + arrow + '</button></th>';
    }).join('') + '<th>Chains</th>';
    var body = list.map(function (r) {
      var width = Math.max(2, (Math.log10(r.implied_value_usd) / Math.log10(maxImplied)) * 100);
      return '<tr data-detail="' + esc(r.slug) + '" tabindex="0">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="pname">' + (r.watchlist ? '<span class="watch-dot"></span>' : '') + esc(r.name) + '</span><div class="pcat">' + esc(r.category || 'Uncategorised') + '</div></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num"><span class="implied-cell">' + money(r.implied_value_usd) + '</span><div class="mini-bar"><div class="mini-fill" style="width:' + width + '%"></div></div></td>' +
        '<td class="num">' + tierBadge(r) + ' <span class="score">' + r.priority_score + '</span></td>' +
        '<td class="num">' + ageLabel(r.age_days) + '</td>' +
        '<td class="chain-count">' + r.chains.length + ' · ' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? '…' : '') + '</td></tr>';
    }).join('');
    return '<table><thead><tr>' + head + '</tr></thead><tbody>' +
      (body || '<tr><td colspan="8" style="color:var(--muted);padding:22px">No protocol matches these filters. Clear the search or pick another category.</td></tr>') +
      '</tbody></table>';
  }

  function liveHtml() {
    return '<section class="card"><h2>Already launched — the calibration set</h2>' +
      '<p class="legend" style="margin:0 0 10px">These tokens already trade, so they are never ranked above. Their mcap/TVL ratios are what the model measures to price the pre-token board.</p>' +
      '<table class="live-table"><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' +
      R.live.slice(0, 10).map(function (r) {
        return '<tr style="cursor:default"><td><span class="pname">' + esc(r.name) + '</span>' + (r.symbol ? ' <span class="pcat">' + esc(r.symbol) + '</span>' : '') + '</td>' +
          '<td>' + esc(r.category || '—') + '</td><td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num">' + money(r.mcap_usd) + '</td><td class="num">' + r.ratio.toFixed(2) + 'x</td></tr>';
      }).join('') + '</tbody></table></section>';
  }

  function render() {
    app.innerHTML =
      headerHtml() +
      picksHtml() +
      '<div class="grid"><div>' + methodHtml() + '</div><div>' + chartHtml() + '</div></div>' +
      '<section class="card" id="board-card"><h2>The board — ' + R.board_size + ' pre-token protocols</h2>' + controlsHtml() +
      '<div id="board-wrap">' + boardHtml() + '</div>' +
      '<p class="legend">Click any row for its value breakdown and step-by-step farm plan. Implied value is this model’s estimate if a token launched at the snapshot’s figures — not a promise that one will.</p></section>' +
      liveHtml() +
      '<footer>Source: ' + esc(R.source) + ' · Model ' + esc(R.model_version) + ' · ' + R.protocols_total +
      ' protocols in the snapshot, ' + R.board_size + ' ranked, live-token protocols kept apart. Farming carries smart-contract, market and Sybil-filter risk; never farm with money you cannot lock up.</footer>';
    app.setAttribute('aria-busy', 'false');
    bindControls();
    updateCount();
  }

  function updateCount() {
    var el = document.getElementById('result-count');
    if (el) el.innerHTML = 'Showing <b>' + filtered().length + '</b> of ' + R.board_size;
  }
  function refreshBoard() {
    document.getElementById('board-wrap').innerHTML = boardHtml();
    updateCount();
    bindRows();
  }
  function bindControls() {
    var q = document.getElementById('f-q');
    q.addEventListener('input', function () { state.q = q.value; refreshBoard(); });
    [['f-cat', 'cat'], ['f-chain', 'chain'], ['f-tier', 'tier']].forEach(function (pair) {
      document.getElementById(pair[0]).addEventListener('change', function (e) { state[pair[1]] = e.target.value; refreshBoard(); });
    });
    document.getElementById('f-watch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; refreshBoard(); });
    bindRows();
  }
  function bindRows() {
    document.querySelectorAll('[data-sort]').forEach(function (btn) {
      btn.onclick = function () {
        var key = btn.getAttribute('data-sort');
        if (state.sort === key) state.dir *= -1;
        else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
        refreshBoard();
      };
    });
    document.querySelectorAll('[data-detail]').forEach(function (el) {
      el.onclick = function () { openDetail(el.getAttribute('data-detail')); };
      el.onkeydown = function (e) { if (e.key === 'Enter') openDetail(el.getAttribute('data-detail')); };
    });
    document.querySelectorAll('[data-cat]').forEach(function (el) {
      el.onclick = function () {
        state.cat = el.getAttribute('data-cat');
        var sel = document.getElementById('f-cat');
        if (sel) sel.value = state.cat;
        refreshBoard();
        document.getElementById('board-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  }

  function breakdownRow(name, value, frac) {
    return '<div class="bd-row"><span class="bd-name">' + name + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + Math.round(clamp01(frac) * 100) + '%"></span></span>' +
      '<span class="bd-val">' + value + '</span></div>';
  }
  function clamp01(n) { return Math.min(1, Math.max(0, n)); }

  function openDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    var m = r.model;
    var capital = r.tvl_usd >= 1e9 ? 250 : r.tvl_usd >= 2e8 ? 150 : r.tvl_usd >= 5e7 ? 100 : 50;
    drawer.innerHTML =
      '<div class="drawer-panel" role="dialog" aria-label="' + esc(r.name) + ' detail">' +
      '<button class="drawer-close" id="drawer-close" aria-label="Close">×</button>' +
      '<span class="eyebrow">Rank #' + r.rank + (r.watchlist ? ' · watchlist' : ' · early radar') + '</span>' +
      '<h2>' + esc(r.name) + ' ' + tierBadge(r) + '</h2>' +
      '<p class="sub" style="margin-bottom:6px">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</p>' +
      '<div class="detail-implied">' + money(r.implied_value_usd) + '</div>' +
      '<p class="sub">implied launch value if a token priced like its live category peers today</p>' +
      '<div class="kv">' +
        kv('TVL', money(r.tvl_usd)) + kv('7d change', r.change_7d == null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') +
        kv('Age, no token', ageLabel(r.age_days)) + kv('Priority', r.priority_score + '/100 · tier ' + r.priority_tier) +
        kv('Category multiple', m.category_multiple.toFixed(2) + 'x (n=' + m.calibration_sample + ')') +
        kv('Category token rate', Math.round(m.token_propensity * 100) + '% issued') +
      '</div>' +
      '<h3>How the number is built</h3><div class="breakdown">' +
        breakdownRow('TVL base', money(r.tvl_usd), Math.log10(r.tvl_usd) / 10) +
        breakdownRow('× category multiple', m.category_multiple.toFixed(2) + 'x', m.category_multiple / 1.2) +
        breakdownRow('× momentum (7d)', m.momentum_factor.toFixed(2) + 'x', (m.momentum_factor - 0.65) / 0.75) +
        breakdownRow('× maturity (age)', m.maturity_factor.toFixed(2) + 'x', m.maturity_factor) +
        breakdownRow('× chain breadth', m.breadth_factor.toFixed(2) + 'x', (m.breadth_factor - 1) / 0.2) +
      '</div>' +
      '<h3>Farm plan — step by step</h3><ol class="farm">' +
        r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>' +
      '<div class="budgets">' +
        '<div class="budget"><b>$' + capital + '</b>Starter position used in this plan, plus ~$15 gas money.</div>' +
        '<div class="budget"><b>$' + capital * 4 + '</b>Committed farmer: same steps, larger position, second product added.</div>' +
        '<div class="budget"><b>$' + capital * 10 + '</b>Whale-lite: split across two wallets only if the protocol’s rules allow it.</div>' +
      '</div>' +
      '<div class="risk"><b>Before you farm:</b> a token may never launch, points may be worth nothing, and deposits carry smart-contract and market risk. Verify every link from the protocol’s official site, keep the seed phrase offline, and never pay anyone to “claim”.</div>' +
      '</div>';
    drawer.hidden = false;
    document.getElementById('drawer-close').onclick = closeDetail;
    drawer.onclick = function (e) { if (e.target === drawer) closeDetail(); };
  }
  function kv(k, v) { return '<div><div class="k">' + k + '</div><div class="v">' + esc(v) + '</div></div>'; }
  function closeDetail() { drawer.hidden = true; drawer.innerHTML = ''; }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  render();
  var detail = params.get('detail');
  if (detail) openDetail(detail);
  // Deep links land on the board itself: ?view=board, or any filter parameter.
  if (!detail && (params.get('view') === 'board' || state.cat || state.chain || state.tier || state.q || state.watchOnly)) {
    var card = document.getElementById('board-card');
    if (card) card.scrollIntoView({ block: 'start' });
  }
})();
