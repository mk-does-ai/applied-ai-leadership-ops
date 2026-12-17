// Executive Daily Briefing: Cloudflare Worker version of the n8n workflow
// "Executive Daily Briefing: Portfolio Demo". Same logic, no n8n, no API keys, free.
//
// SETUP (Cloudflare dashboard, about 3 minutes, no storage or secrets needed):
// 1) Workers & Pages > Create > Worker. Paste this file. Deploy.
// 2) Open https://YOUR-WORKER.workers.dev in a browser: you should see the briefing.
// 3) Put that URL in ENDPOINT in briefing-widget.html.
//
// Market data and KPIs are illustrative (random). PRA/FCA and competitor items are live RSS.

const FEEDS = {
  fca: 'https://www.fca.org.uk/news/rss.xml',
  pra: 'https://www.bankofengland.co.uk/rss/news',
  comp: 'https://news.google.com/rss/search?q=investment+bank+earnings+when:1d&hl=en-GB&gl=GB&ceid=GB:en'
};

// n8n's $now.toFormat('cccc, dd LLLL yyyy') in London time, e.g. "Saturday, 31 October 2026"
function longDate(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).formatToParts(d).map(x => [x.type, x.value]));
  return p.weekday + ', ' + p.day + ' ' + p.month + ' ' + p.year;
}

// ---------- RSS (replaces n8n's RSS Feed Read node) ----------
const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const strip = s => decode(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (block, name) => { const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i')); return m ? m[1] : ''; };
function parseRss(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map(b => ({ title: strip(tag(b, 'title')), contentSnippet: strip(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content')) })).filter(x => x.title);
}
async function getFeed(url) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KhazmaBriefingDemo/1.0)', 'Accept': 'application/rss+xml, application/xml, text/xml, */*' }, cf: { cacheTtl: 600, cacheEverything: true } });
    clearTimeout(t);
    return r.ok ? parseRss(await r.text()) : [];
  } catch (e) { return []; } // a dead feed should not break the briefing
}

// ---------- data nodes (verbatim from the workflow, n8n wrappers removed) ----------

function marketData() {
  const jitter = (base, spread, dp) => { const v = base + (Math.random() * 2 - 1) * spread; return Number(v.toFixed(dp)); };
  const pct = () => Number(((Math.random() * 2 - 1) * 0.9).toFixed(2));
  return {
    asOf: new Date().toISOString(),
    indices: {
      FTSE100: { last: jitter(8412, 60, 1), chgPct: pct() },
      SP500: { last: jitter(5623, 40, 1), chgPct: pct() },
      STOXX600: { last: jitter(519, 4, 1), chgPct: pct() },
      NIKKEI225: { last: jitter(39120, 300, 0), chgPct: pct() },
    },
    rates: { UK10Y: jitter(4.18, 0.08, 2), US10Y: jitter(4.35, 0.08, 2), BUND10Y: jitter(2.61, 0.06, 2), SONIA: 4.45 },
    fx: { GBPUSD: jitter(1.271, 0.006, 4), EURUSD: jitter(1.084, 0.005, 4), USDJPY: jitter(151.2, 0.8, 2) },
    commodities: { BrentUSD: jitter(82.4, 1.5, 1), GoldUSD: jitter(2380.5, 20, 1) },
    headlines: ['US CPI print due 13:30 BST', 'ECB commentary hints at extended pause'],
  };
}
function kpiTelemetry() {
  const jitter = (base, spread, dp) => { const v = base + (Math.random() * 2 - 1) * spread; return Number(v.toFixed(dp)); };
  const slaPool = [
    { system: 'Payments Gateway (CHAPS)', severity: 'P2', detail: 'Latency > SLA in 07:00-07:20 window', status: 'Monitoring' },
    { system: 'Trade Capture (FX)', severity: 'P3', detail: 'Delayed batch reconciliation', status: 'Resolved' },
    { system: 'Regulatory Reporting (COREP)', severity: 'P3', detail: 'Feed lag from finance data lake', status: 'Monitoring' },
  ];
  const outagePool = [
    { system: 'Client Portal (EMEA)', severity: 'P1', detail: 'Intermittent auth failures overnight', status: 'Restored 05:40 BST' },
    { system: 'Market Data Feed (APAC)', severity: 'P2', detail: 'Vendor failover triggered', status: 'Restored 04:10 BST' },
  ];
  const slaBreaches = slaPool.slice(0, 1 + Math.floor(Math.random() * slaPool.length));
  const outages = Math.random() < 0.6 ? outagePool.slice(0, 1 + Math.floor(Math.random() * outagePool.length)) : [];
  return {
    asOf: new Date().toISOString(),
    capital: {
      CET1_pct: jitter(13.8, 0.3, 1), CET1_target: 13.0,
      LCR_pct: jitter(142, 5, 0), NSFR_pct: jitter(118, 3, 0),
      NIM_pct: jitter(1.62, 0.05, 2), RoTE_pct: jitter(12.4, 0.6, 1),
      RWA_bn: jitter(312.5, 4, 1), leverageRatio_pct: jitter(5.1, 0.15, 1),
    },
    liquidity: { HQLA_bn: jitter(118.2, 3, 1), netOutflows_bn: jitter(83.2, 3, 1) },
    operational: { slaBreaches, outages, cyberAlerts: Math.random() < 0.2 ? 1 : 0 },
  };
}

// ---------- Build Executive Brief (verbatim from the workflow) ----------
function buildBrief(fca, pra, comp, market, kpi) {
  const dateStr = longDate(new Date());
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const sign = (n) => (n >= 0 ? '+' : '') + n + '%';
    const signPt = (n) => (n >= 0 ? '+' : '') + n + 'pt';
  const chgColor = (n) => (n > 0 ? '#0a7d33' : (n < 0 ? '#c0392b' : '#666'));
  const prioColor = { Critical: '#c0392b', High: '#d35400', Medium: '#2c7fb8', Low: '#6b7280' };
  const sevColor = { P1: '#c0392b', P2: '#d35400', P3: '#b7950b' };
  const badge = (text, bg) => '<span class="badge" style="background:' + bg + ';">' + esc(text) + '</span>';

  // --- Section 2: Market metrics as responsive grid ---
  const idx = market.indices;
  const tile = (label, value, chg) => '<div class="tile">' +
    '<div class="tile-l">' + esc(label) + '</div>' +
    '<div class="tile-v">' + esc(value) + '</div>' +
    (chg == null ? '' : '<div class="tile-c" style="color:' + chgColor(chg) + ';">' + sign(chg) + '</div>') + '</div>';
  const idxGrid = '<div class="grid">' +
    tile('FTSE 100', idx.FTSE100.last, idx.FTSE100.chgPct) +
    tile('S&P 500', idx.SP500.last, idx.SP500.chgPct) +
    tile('STOXX 600', idx.STOXX600.last, idx.STOXX600.chgPct) +
    tile('Nikkei 225', idx.NIKKEI225.last, idx.NIKKEI225.chgPct) +
  '</div>';
  const r = market.rates, fx = market.fx, cm = market.commodities;
  const ratesLine = '<div class="lines">' +
    '<div><strong>Rates:</strong> UK 10Y ' + r.UK10Y + '% &nbsp;•&nbsp; US 10Y ' + r.US10Y + '% &nbsp;•&nbsp; Bund 10Y ' + r.BUND10Y + '% &nbsp;•&nbsp; SONIA ' + r.SONIA + '%</div>' +
    '<div><strong>FX:</strong> GBPUSD ' + fx.GBPUSD + ' &nbsp;•&nbsp; EURUSD ' + fx.EURUSD + ' &nbsp;•&nbsp; USDJPY ' + fx.USDJPY + '</div>' +
    '<div><strong>Commodities:</strong> Brent $' + cm.BrentUSD + ' &nbsp;•&nbsp; Gold $' + cm.GoldUSD + '</div></div>';
  const macroWatch = (market.headlines && market.headlines.length) ? '<div class="note"><strong>Macro watch:</strong> ' + esc(market.headlines.join('; ')) + '</div>' : '';

  const regItem = (tag, tagBg, r0) => '<li>' + badge(tag, tagBg) + ' <strong>' + esc(clip(r0.title, 140)) + '</strong>' + (r0.contentSnippet ? '<span class="dim">: ' + esc(clip(r0.contentSnippet, 160)) + '</span>' : '') + '</li>';
  const regItems = pra.slice(0, 4).map(x => regItem('PRA', '#34495e', x)).join('') + fca.slice(0, 4).map(x => regItem('FCA', '#2c7fb8', x)).join('');
  const regList = regItems ? '<ul class="feed">' + regItems + '</ul>' : '<div class="note dim">Regulatory feeds are temporarily unavailable.</div>';
  const compItems = comp.slice(0, 5).map(x => '<li>' + esc(clip(x.title, 150)) + '</li>').join('');
  const compList = compItems ? '<ul class="feed">' + compItems + '</ul>' : '<div class="note dim">Competitor feed is temporarily unavailable.</div>';

  // --- Section 3: KPI grid + ops as stacked cards ---
  const c = kpi.capital;
  const cet1Delta = Number((c.CET1_pct - c.CET1_target).toFixed(1));
  const kpiTile = (label, value, note, noteColor) => '<div class="tile">' +
    '<div class="tile-l">' + esc(label) + '</div>' +
    '<div class="tile-v">' + esc(value) + '</div>' +
    (note ? '<div class="tile-c" style="color:' + (noteColor || '#666') + ';">' + esc(note) + '</div>' : '') + '</div>';
  const kpiGrid = '<div class="grid">' +
    kpiTile('CET1', c.CET1_pct + '%', signPt(cet1Delta) + ' vs target', cet1Delta >= 1 ? '#0a7d33' : '#d35400') +
    kpiTile('LCR', c.LCR_pct + '%', null) +
    kpiTile('NSFR', c.NSFR_pct + '%', null) +
    kpiTile('NIM', c.NIM_pct + '%', null) +
    kpiTile('RoTE', c.RoTE_pct + '%', null) +
    kpiTile('RWA', '£' + c.RWA_bn + 'bn', null) +
    kpiTile('Leverage', c.leverageRatio_pct + '%', null) +
    kpiTile('HQLA', '£' + kpi.liquidity.HQLA_bn + 'bn', 'outflows £' + kpi.liquidity.netOutflows_bn + 'bn') +
  '</div>';
  const op = kpi.operational;
  const opCard = (sev, system, detail, status) => '<div class="op">' +
    '<div class="op-h">' + badge(sev, sevColor[sev] || '#6b7280') + '<span class="op-sys">' + esc(system) + '</span></div>' +
    '<div class="op-d">' + esc(detail) + '</div>' +
    '<div class="op-s">' + esc(status) + '</div></div>';
  const allOps = op.outages.map(o => opCard(o.severity, o.system + ' (OUTAGE)', o.detail, o.status)).concat(op.slaBreaches.map(s => opCard(s.severity, s.system, s.detail, s.status)));
  const opBlock = allOps.length
    ? '<div class="ops">' + allOps.join('') + '</div>'
    : '<div class="alert alert-ok">No overnight outages or SLA breaches.</div>';
  const cyberBlock = '<div class="note"><strong>Cyber alerts:</strong> ' + (op.cyberAlerts > 0 ? badge(op.cyberAlerts + ' active', '#c0392b') : badge('0', '#0a7d33')) + '</div>';

  // --- Read-across for strategy (simple rules on the data above) ---
  const curve = Number((r.UK10Y - r.SONIA).toFixed(2));
  const readAcross = '<div class="note"><strong>Read-across:</strong> UK 10Y is ' + (curve >= 0 ? curve + 'pt above' : Math.abs(curve) + 'pt below') + ' SONIA' + (curve >= 0 ? ', which is supportive for net interest margin.' : ', so watch margin pressure.') +
    ' ' + (pra.length + fca.length) + ' regulator updates and ' + comp.length + ' peer headlines to scan.</div>';

  // --- Priority actions ---
  const actions = [];
  if (cet1Delta < 1.0) actions.push('Flag CET1 headroom (' + signPt(cet1Delta) + ' vs target) to the CFO and ALCO ahead of capital planning.');
  if (op.outages.length) actions.push('Get status on ' + op.outages.map(o => o.system).join(', ') + ' from Group Operations and check any impact on strategic programmes.');
  if (op.cyberAlerts > 0) actions.push('Check the overnight cyber alert with the CISO.');
  if (pra.length + fca.length > 0) actions.push('Review PRA / FCA developments for impact on strategy and capital plans, and brief the relevant business heads.');
  if (comp.length > 0) actions.push('Scan peer headlines for read-across to our own performance benchmarks.');
  actions.push('Prepare market and regulatory talking points ahead of ExCo.');
  const actionList = '<ol class="actions">' + actions.slice(0, 6).map(a => '<li>' + esc(a) + '</li>').join('') + '</ol>';

  const section = (num, title, body) => '<section class="sec"><div class="sec-h"><span class="sec-n">' + num + '</span><span class="sec-t">' + esc(title) + '</span></div>' + body + '</section>';

  const css = 'html,body{margin:0;padding:0}' +
    '*{box-sizing:border-box}' +
    'body{background:#fff;color:#1a1a1a;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;word-wrap:break-word;overflow-wrap:anywhere}' +
    '.doc{max-width:760px;margin:0 auto;padding:0 0 24px}' +
    '.hero{background:#0b2e4f;padding:22px 20px}' +
    '.hero .k{font-size:11px;letter-spacing:.12em;color:#8fb3d6;text-transform:uppercase}' +
    '.hero .t{font-size:20px;font-weight:800;color:#fff;margin-top:4px}' +
    '.hero .d{font-size:13px;color:#c9d8e8;margin-top:4px}' +
    '.sec{padding:0 20px;margin-top:22px}' +
    '.sec-h{display:flex;align-items:center;gap:8px;margin-bottom:10px}' +
    '.sec-n{flex:0 0 auto;width:24px;height:24px;line-height:24px;text-align:center;background:#0b2e4f;color:#fff;border-radius:50%;font-size:13px;font-weight:700}' +
    '.sec-t{font-size:16px;font-weight:700;color:#0b2e4f}' +
    '.badge{display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;font-size:11px;font-weight:600;line-height:1.6;white-space:nowrap}' +
    '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}' +
    '.tile{border:1px solid #eee;border-radius:8px;background:#fafafa;padding:10px 12px}' +
    '.tile-l{font-size:11px;color:#777;text-transform:uppercase;letter-spacing:.04em}' +
    '.tile-v{font-size:17px;font-weight:700;color:#111;font-variant-numeric:tabular-nums}' +
    '.tile-c{font-size:12px;font-weight:600}' +
    '.warn{color:#c0392b}' +
    '.alert{margin-top:12px;padding:10px 14px;border-radius:6px;font-size:13px}' +
    '.alert-bad{background:#fdf2f2;border-left:4px solid #c0392b}' +
    '.alert-ok{background:#f0f9f2;border-left:4px solid #0a7d33;color:#0a7d33;font-weight:600}' +
    '.alert-h{font-weight:700;color:#c0392b;margin-bottom:4px}' +
    '.tight{margin:0;padding-left:18px;color:#333}' +
    '.note{margin-top:10px;font-size:13px;color:#333}' +
    '.lines{margin-top:12px;font-size:13px;color:#333;line-height:1.7}' +
    '.lines div{margin:2px 0}' +
    '.subh{margin-top:16px;font-size:13px;font-weight:700;color:#0b2e4f}' +
    '.feed{margin:8px 0 0;padding-left:0;list-style:none}' +
    '.feed li{margin:8px 0;font-size:13px;line-height:1.5;color:#333}' +
    '.dim{color:#666}' +
    '.ops{margin-top:10px;display:flex;flex-direction:column;gap:8px}' +
    '.op{border:1px solid #eee;border-radius:8px;padding:10px 12px;background:#fff}' +
    '.op-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
    '.op-sys{font-weight:700;color:#111;font-size:14px}' +
    '.op-d{font-size:13px;color:#555;margin-top:4px}' +
    '.op-s{font-size:12px;color:#888;margin-top:2px}' +
    '.actions{margin:8px 0 0;padding-left:20px}' +
    '.actions li{margin:6px 0;font-size:13px;color:#333;line-height:1.5}' +
    '.foot{margin-top:24px;padding:16px 20px 0;border-top:1px solid #eee;font-size:11px;color:#9aa5b1;line-height:1.6}' +
    '@media (max-width:480px){.hero .t{font-size:18px}}';

  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Strategy Daily Briefing</title><style>' + css + '</style></head>' +
  '<body><div class="doc">' +
  '<div class="hero"><div class="k">Prepared for the Group Head of Strategy</div><div class="t">Strategy Daily Briefing</div><div class="d">' + esc(dateStr) + ' &nbsp;·&nbsp; 07:00 BST</div></div>' +
  section('1', 'Overnight: Markets, Regulators & Peers', idxGrid + ratesLine + macroWatch + readAcross + '<div class="subh">PRA / FCA developments</div>' + regList + '<div class="subh">Peer and competitor news</div>' + compList) +
  section('2', 'Group Performance & Risk Indicators', kpiGrid + opBlock + cyberBlock) +
  section('&#9733;', 'Priorities for Today', actionList) +
  '<div class="foot">Live demo, regenerated on every page load. Market data &amp; internal KPIs are illustrative; PRA/FCA &amp; competitor items are live RSS. Prototyped as an n8n workflow; now running on a free Cloudflare Worker. Built by Khazma.</div>' +
  '</div></body></html>';

  return html;
}

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
    const [fca, pra, comp] = await Promise.all([getFeed(FEEDS.fca), getFeed(FEEDS.pra), getFeed(FEEDS.comp)]);
    const html = buildBrief(fca, pra, comp, marketData(), kpiTelemetry());
    return new Response(html, { headers: { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
};
