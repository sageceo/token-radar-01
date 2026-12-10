// Token Launch Radar dashboard. Reads window.RADAR (data.js), renders the
// board, and keeps filter/sort/detail state in the URL query string so any
// view can be linked or screenshotted: ?q= ?status= ?category= ?chain=
// ?mintvl= ?watchlist=1 ?sort=implied_value_usd ?detail=<slug> (or #<slug>).
"use strict";

const DATA = window.RADAR || { rows: [], stats: {} };
const ROWS = DATA.rows || [];
const STATS = DATA.stats || {};
const $ = (id) => document.getElementById(id);

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function fmtUsd(x) {
  if (x == null || !isFinite(x)) return "—";
  if (x >= 1e9) return "$" + (x / 1e9).toFixed(2) + "B";
  if (x >= 1e6) return "$" + (x / 1e6).toFixed(x >= 1e8 ? 0 : 1) + "M";
  if (x >= 1e3) return "$" + (x / 1e3).toFixed(0) + "K";
  return "$" + Math.round(x);
}
const fmtPct = (x) =>
  x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(1) + "%";
const fmtAge = (d) =>
  d == null ? "—" : d >= 365 ? (d / 365).toFixed(1) + "y" : Math.round(d / 30) + "mo";

// ------------------------------------------------------------------ state
const params = new URLSearchParams(location.search);
const state = {
  q: params.get("q") || "",
  status: params.get("status") || "",
  category: params.get("category") || "",
  chain: params.get("chain") || "",
  mintvl: Number(params.get("mintvl") || 0),
  watchonly: params.get("watchlist") === "1" || params.get("filter") === "watchlist",
  sort: params.get("sort") || "rank",
  dir: params.get("dir") || "",
  detail: params.get("detail") || location.hash.replace(/^#/, "") || "",
};
// Sensible default direction per column: rank/name ascending, values descending.
const ASC_DEFAULT = new Set(["rank", "name"]);
if (!state.dir) state.dir = ASC_DEFAULT.has(state.sort) ? "asc" : "desc";

function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.status) p.set("status", state.status);
  if (state.category) p.set("category", state.category);
  if (state.chain) p.set("chain", state.chain);
  if (state.mintvl) p.set("mintvl", String(state.mintvl));
  if (state.watchonly) p.set("watchlist", "1");
  if (state.sort !== "rank") { p.set("sort", state.sort); p.set("dir", state.dir); }
  if (state.detail) p.set("detail", state.detail);
  const qs = p.toString();
  history.replaceState(null, "", qs ? "?" + qs : location.pathname);
}

// ----------------------------------------------------------------- header
$("asof").textContent = DATA.as_of || "—";
$("floor-note").textContent =
  "watchlist floor " + fmtUsd(DATA.floor_usd) + " TVL · pre-token only";

const statDefs = [
  [STATS.protocols_scanned, "protocols scanned", false],
  [STATS.pre_token, "pre-token candidates", true],
  [(STATS.watchlist_covered ?? "—") + "/" + (STATS.watchlist_total ?? "—"), "watchlist on board", true],
  [STATS.board_rows, "rows ranked", false],
  [(STATS.global_multiple ?? "—") + "×", "global median mcap/TVL", false],
  [(STATS.median_implied_per_tvl ?? "—") + "×", "median implied / TVL", false],
];
$("stats").innerHTML = statDefs
  .map(([v, label, hl]) =>
    `<div class="stat${hl ? " hl" : ""}"><div class="stat-value">${esc(v)}</div>` +
    `<div class="stat-label">${esc(label)}</div></div>`)
  .join("");

// ---------------------------------------------------------------- filters
function fillSelect(id, values, current) {
  const sel = $(id);
  for (const v of values) {
    const opt = document.createElement("option");
    opt.value = v; opt.textContent = v;
    sel.appendChild(opt);
  }
  sel.value = current;
}
fillSelect("category",
  [...new Set(ROWS.map((r) => r.category))].sort(), state.category);
fillSelect("chain",
  [...new Set(ROWS.flatMap((r) => r.chains))].sort(), state.chain);
$("q").value = state.q;
$("status").value = state.status;
$("mintvl").value = String(state.mintvl);
$("watchonly").checked = state.watchonly;

$("q").addEventListener("input", (e) => { state.q = e.target.value; render(); });
$("status").addEventListener("change", (e) => { state.status = e.target.value; render(); });
$("category").addEventListener("change", (e) => { state.category = e.target.value; render(); });
$("chain").addEventListener("change", (e) => { state.chain = e.target.value; render(); });
$("mintvl").addEventListener("change", (e) => { state.mintvl = Number(e.target.value); render(); });
$("watchonly").addEventListener("change", (e) => { state.watchonly = e.target.checked; render(); });

document.querySelectorAll("th.sortable").forEach((th) => {
  th.addEventListener("click", () => {
    const key = th.dataset.sort;
    if (state.sort === key) state.dir = state.dir === "asc" ? "desc" : "asc";
    else { state.sort = key; state.dir = ASC_DEFAULT.has(key) ? "asc" : "desc"; }
    render();
  });
});

// ------------------------------------------------------------------ board
const maxImplied = Math.max(...ROWS.map((r) => r.implied_value_usd), 1);
const logMax = Math.log10(maxImplied);

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  const rows = ROWS.filter((r) =>
    (!q || (r.name + " " + r.slug + " " + r.category).toLowerCase().includes(q)) &&
    (!state.status || r.status === state.status) &&
    (!state.category || r.category === state.category) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    r.tvl_usd >= state.mintvl &&
    (!state.watchonly || r.watchlist));
  const dir = state.dir === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const av = a[state.sort], bv = b[state.sort];
    if (av == null && bv == null) return a.rank - b.rank;
    if (av == null) return 1;           // missing values always sink
    if (bv == null) return -1;
    const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
    return cmp * dir || a.rank - b.rank;
  });
  return rows;
}

function statusPill(r) {
  if (r.status === "pre-token")
    return `<span class="pill pre">${r.watchlist ? "watchlist" : "pre-token"}</span>`;
  if (r.status === "token trading") return `<span class="pill warn">token trading</span>`;
  return `<span class="pill warn">wrapped / cex</span>`;
}

function renderBoard() {
  const rows = visibleRows();
  $("showing").textContent = `showing ${rows.length} of ${ROWS.length}`;
  $("empty").hidden = rows.length > 0;
  document.querySelectorAll("th.sortable").forEach((th) => {
    const active = th.dataset.sort === state.sort;
    th.classList.toggle("sorted", active);
    th.textContent = th.textContent.replace(/ [▲▼]$/, "") +
      (active ? (state.dir === "asc" ? " ▲" : " ▼") : "");
  });
  $("rows").innerHTML = rows.map((r) => {
    const barPct = Math.max(2, (Math.log10(Math.max(r.implied_value_usd, 1)) / logMax) * 100);
    const chg = r.change_7d == null ? "flat" : r.change_7d > 0.05 ? "pos" : r.change_7d < -0.05 ? "neg" : "flat";
    const shownChains = r.chains.length > 3 ? 2 : r.chains.length;
    const chainText = r.chains.slice(0, shownChains).join(", ") +
      (r.chains.length > shownChains ? ` +${r.chains.length - shownChains}` : "");
    return `<tr data-slug="${esc(r.slug)}" class="${r.rank <= 3 ? "top3" : ""}` +
      `${r.status !== "pre-token" ? " dim" : ""}${r.slug === state.detail ? " selected" : ""}">` +
      `<td class="num rank">${r.rank}</td>` +
      `<td><span class="proto-name">${r.watchlist ? '<span class="watch-dot">●</span>' : ""}${esc(r.name)}</span>${statusPill(r)}` +
      `<span class="proto-slug">${esc(r.slug)}</span></td>` +
      `<td class="cat">${esc(r.category)}</td>` +
      `<td class="chains" title="${esc(r.chains.join(", "))}">${esc(chainText)}</td>` +
      `<td class="num">${fmtUsd(r.tvl_usd)}</td>` +
      `<td class="num ${chg}">${fmtPct(r.change_7d)}</td>` +
      `<td class="num bar-cell"><span class="implied">${fmtUsd(r.implied_value_usd)}</span>` +
      `<div class="bar"><i style="width:${barPct.toFixed(1)}%"></i></div></td>` +
      `<td class="num">${r.implied_per_tvl.toFixed(2)}×</td>` +
      `<td class="num">${fmtAge(r.age_days)}</td>` +
      `<td><span class="conf ${r.confidence}">${r.confidence}</span></td></tr>`;
  }).join("");
  document.querySelectorAll("#rows tr").forEach((tr) =>
    tr.addEventListener("click", () => {
      state.detail = tr.dataset.slug;
      render();
    }));
}

// ----------------------------------------------------------------- detail
function factorBar(label, value, scaleMax, suffix) {
  const pct = Math.min(100, (value / scaleMax) * 100);
  const down = value < 1 && suffix === "×";
  return `<div class="factor"><span class="fname">${esc(label)}</span>` +
    `<span class="fbar"><i class="${down ? "down" : ""}" style="width:${pct.toFixed(1)}%"></i></span>` +
    `<span class="fval">${value.toFixed(2)}${suffix}</span></div>`;
}

function renderDetail() {
  const r = ROWS.find((x) => x.slug === state.detail);
  $("detail").hidden = !r;
  document.body.classList.toggle("detail-open", Boolean(r));
  if (!r) return;
  const s = r.score;
  $("detail-body").innerHTML =
    `<h2>${esc(r.name)}</h2>` +
    `<p class="slug">#${r.rank} · ${esc(r.slug)} · ${esc(r.category)}${statusPill(r)}</p>` +
    `<div class="big-label">Implied launch value (probability-weighted)</div>` +
    `<div class="big-value">${fmtUsd(r.implied_value_usd)}</div>` +
    `<p class="thesis">${esc(r.thesis)}</p>` +
    `<dl class="kv">` +
    `<div><dt>TVL</dt><dd>${fmtUsd(r.tvl_usd)}</dd></div>` +
    `<div><dt>7d change</dt><dd>${fmtPct(r.change_7d)}</dd></div>` +
    `<div><dt>Implied / TVL</dt><dd>${r.implied_per_tvl.toFixed(2)}×</dd></div>` +
    `<div><dt>Modelled (pre-probability)</dt><dd>${fmtUsd(s.modelled_value_usd)}</dd></div>` +
    `<div><dt>Listed</dt><dd>${esc(r.listed_at || "unrecorded")}${r.age_days != null ? " · " + fmtAge(r.age_days) : ""}</dd></div>` +
    `<div><dt>Confidence</dt><dd>${r.confidence} (${r.confidence_score.toFixed(2)})</dd></div>` +
    `<div><dt>Chains (${r.chains.length})</dt><dd>${esc(r.chains.join(", ") || "—")}</dd></div>` +
    `<div><dt>Status</dt><dd>${esc(r.status)}${r.watchlist ? " · watchlist" : ""}</dd></div>` +
    `</dl>` +
    `<h3>Model breakdown</h3>` +
    factorBar(`Category multiple (${s.category_peers} peers)`, s.category_multiple, 2.5, "×") +
    factorBar("Momentum (7d)", s.momentum_factor, 1.35, "×") +
    factorBar("Longevity", s.longevity_factor, 1.15, "×") +
    factorBar("Chain breadth", s.chain_factor, 1.2, "×") +
    factorBar("Launch probability", s.launch_probability, 1, "×") +
    `<h3>${r.status === "pre-token" ? "Positioning plan" : "Why not farm this"}</h3>` +
    `<ol class="farm">${r.farm_steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol>` +
    `<div class="farm-meta"><span>Est. cost (gas/fees)<b>${r.farm_cost_usd ? "$" + r.farm_cost_usd : "$0"}</b></span>` +
    `<span>Time<b>${esc(r.farm_time)}</b></span></div>` +
    `<h3>Risks</h3><ul class="risks">${r.risks.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
}
$("detail-close").addEventListener("click", () => { state.detail = ""; render(); });

// ------------------------------------------------------------------ misc
const mults = (STATS.category_multiples || []).filter((m) => m.peers >= 5).slice(0, 6);
$("foot-note").textContent =
  "Strongest peer samples: " +
  mults.map((m) => `${m.category} ${m.applied.toFixed(2)}× (n=${m.peers})`).join(" · ") +
  ` · snapshot ${DATA.as_of || ""} · deterministic build from snapshot figures only`;

function render() { syncUrl(); renderBoard(); renderDetail(); }
render();
