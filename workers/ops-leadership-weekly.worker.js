// Ops Leadership Weekly: a self-publishing blog in ONE Cloudflare Worker.
// It serves a website, a JSON API for the Framer widget (/api/articles, /api/article?id=), AND writes + publishes a ~450 word article every Monday.
//
// SETUP (Cloudflare dashboard, about 5 minutes):
// 1) Workers & Pages > Create > Worker. Paste this file. Deploy.
// 2) Settings > Bindings > Add > KV namespace. Variable name: STORE (create a namespace called ops-blog).
// 3) Settings > Variables and Secrets: ANTHROPIC_API_KEY and ADMIN_KEY (any long random string), both as secrets.
// 4) Settings > Trigger Events > Cron: 0 8 * * 1   (Mondays 08:00 UTC)
// 5) First article now: open  https://YOUR-WORKER.workers.dev/run?key=YOUR_ADMIN_KEY  in your browser.
//    It takes 3-5 minutes. Watch progress at  /status?key=YOUR_ADMIN_KEY  . Then open the worker URL.
// 6) Optional: Settings > Domains & Routes > add a custom domain or subdomain (e.g. weekly.yourdomain.com).

const SITE = {
  name: 'Ops Leadership Weekly',
  tagline: 'One piece a week on running operations well. Written for chiefs of staff, strategy and transformation leaders.',
  author: 'Moe Khazma',
  home: 'https://khazma.framer.ai', // link back to your portfolio
  footer: 'Researched and drafted each week by Claude from live sources, published automatically.'
};
const MODEL = 'claude-sonnet-5-5';
const SUBTOPICS = ['decision rights', 'operating cadence', 'accountability and follow-through', 'org design and spans of control', 'prioritisation and saying no', 'change fatigue', 'process improvement', 'meeting load', 'performance management', 'cross-functional handoffs', 'capacity planning', 'risk and escalation', 'middle management', 'delegation', 'metrics that mislead'];

const VOICE = `You are ghostwriting for a senior UK operator (chief of staff, strategy and transformation). British English. Voice: a practitioner talking to peers. Direct, dry, occasionally wry, evidence-led, sceptical of data, with a clear point of view. Short paragraphs (1-4 sentences) mixed with longer ones. Plain words. Speak to "you"; use "we" for the profession.
HARD RULES: use only facts, figures and sources in the BRIEF. Never invent statistics, quotes, anecdotes, meetings, named people or first-hand experience. Attribute every figure to its source by name in the same sentence. Say plainly when evidence is thin. Paraphrase; quote nothing beyond a few words. Never use em dashes (use commas or full stops). No cliches or AI tells: "in today's fast-paced", "delve", "landscape", "unlock", "leverage", "game-changer", "it's not just X, it's Y", "at the end of the day", "navigate", "tapestry".`;

// ---------- helpers ----------
async function claude(env, body) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: env.MODEL_OVERRIDE || MODEL, ...body })
  });
  if (!r.ok) throw new Error('Claude ' + r.status + ' ' + (await r.text()));
  return r.json();
}
const textOf = d => d.content.filter(b => b.type === 'text').map(b => b.text).join('');
const urlsOf = d => new Set(d.content.filter(b => b.type === 'web_search_tool_result' && Array.isArray(b.content)).flatMap(b => b.content.map(x => x.url)));
const parseJson = t => {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('No JSON in reply. Claude said: ' + String(t).slice(0, 300).replace(/\s+/g, ' '));
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('Bad JSON (' + e.message + '). Start of reply: ' + String(t).slice(0, 200).replace(/\s+/g, ' ')); }
};
const words = t => (t.match(/\S+/g) || []).length;
const clean = t => t.replace(/\s*[—–]\s*/g, ', ');
let LOG = null; // when set, progress lines are streamed to the open /run page
const setStatus = (env, state, step) => { if (env.EMIT) { env.EMIT(state, step); return Promise.resolve(); } if (LOG) LOG(state + ': ' + step); return env.STORE.put('status', JSON.stringify({ state, step, at: new Date().toISOString() })); };

// ---------- 1. research (notes via web search, then a forced-schema form so JSON can never be malformed) ----------
const BRIEF_TOOL = {
  name: 'submit_brief', description: 'Submit the structured research brief.',
  input_schema: { type: 'object', required: ['usable', 'angle', 'findings', 'sources'], properties: {
    usable: { type: 'boolean' }, subject: { type: 'string' },
    angle: { type: 'string', description: 'a sharp, arguable thesis' },
    named_idea: { type: 'string', description: 'a memorable 2-4 word label for the core idea' },
    findings: { type: 'array', items: { type: 'string' }, description: 'specific, attributed, figures exactly as published' },
    limitations: { type: 'array', items: { type: 'string' } }, counterpoint: { type: 'string' }, case: { type: 'string' },
    implications: { type: 'array', items: { type: 'string' } }, topics: { type: 'array', items: { type: 'string' } },
    sources: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' }, publisher: { type: 'string' }, date: { type: 'string' } } } }
  } }
};
const PLAN_TOOL = {
  name: 'submit_plan', description: 'Submit the article plan.',
  input_schema: { type: 'object', required: ['title', 'description', 'sections'], properties: {
    title: { type: 'string' }, description: { type: 'string' },
    sections: { type: 'array', items: { type: 'object', required: ['words', 'job', 'points'], properties: { heading: { type: ['string', 'null'] }, words: { type: 'number' }, job: { type: 'string' }, points: { type: 'array', items: { type: 'string' } } } } }
  } }
};
// This model rejects a forced tool_choice, so ask for the form in the prompt and retry once if it answers in prose.
async function fillForm(env, tool, max_tokens, prompt) {
  const messages = [{ role: 'user', content: prompt + `\n\nYou MUST respond by calling the ${tool.name} tool. Do not write any other text.` }];
  for (let i = 0; i < 2; i++) {
    const d = await claude(env, { max_tokens, tools: [tool], messages });
    const b = d.content.find(x => x.type === 'tool_use' && x.name === tool.name);
    if (b) return b.input;
    messages.push({ role: 'assistant', content: d.content }, { role: 'user', content: `Call the ${tool.name} tool now with the information above.` });
  }
  throw new Error('Claude did not fill in the form (' + tool.name + ')');
}
const toolInput = (d, name) => { const b = d.content.find(x => x.type === 'tool_use' && x.name === name); if (!b) throw new Error('Claude did not fill in the form. It said: ' + textOf(d).slice(0, 200)); return b.input; };

async function research(env, mode, avoid, subtopic, test) {
  const task = mode === 'fresh'
    ? 'Find the most notable NEW research, survey or credible reporting from roughly the last 3 weeks on operational leadership (how leaders run operations: execution, decision-making, org design, accountability, change). Read the primary source, not just coverage of it.'
    : `No fresh research is available this week. Find one strong, well-evidenced idea about "${subtopic}" in operational leadership. It can be from any era (a study, a book, a well-documented case). Read the primary source.`;
  const tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: test ? 1 : 5 }];
  const size = test ? '3 specific findings' : '8-12 specific findings';
  const messages = [{ role: 'user', content: `${task}\n\nAlready covered, do NOT repeat these subjects or sources:\n${avoid}\n\nWrite plain-text research notes (no JSON): ${size} with who found or said them, dates, sample sizes and figures exactly as published; the limitations of the evidence (sample, method, who funded it); one real counterpoint; one real case or parallel only if it genuinely fits; what it means for people running operations; a one-line arguable thesis; and the full URL, publisher and date of every source you used. If you cannot find credible, genuinely new material, say so plainly.` }];
  const all = []; let last;
  for (let i = 0; i < 6; i++) { // a search turn can pause; keep going until Claude finishes
    last = await claude(env, { max_tokens: test ? 1500 : 5000, tools, messages });
    all.push(...last.content);
    if (last.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: last.content });
  }
  const notes = all.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (notes.length < 200) return { usable: false, sources: [] };
  const out = await fillForm(env, BRIEF_TOOL, 3500, `Turn these research notes into the structured brief. Use only what is in the notes. Set usable to false if they show no credible, genuinely new material. Only include source URLs that appear in the notes.\n\nNOTES:\n${notes}`);
  const real = urlsOf({ content: all });
  out.sources = (out.sources || []).filter(s => real.has(s.url)); // drop any URL the search did not return
  return out;
}

// ---------- 2. plan, then write section by section ----------
async function plan(env, brief, test) {
  const sizes = test ? [35, 50, 35, 30] : [90, 150, 110, 100];
  const p = await fillForm(env, PLAN_TOOL, 1500, `${VOICE}\n\nPlan a tight thought leadership piece of about ${test ? 150 : 450} words (hard maximum ${test ? 180 : 500}) from this BRIEF. Pick ONE sharp idea and cut the rest.\n\nTitle: a claim or sharp question, specific, under 12 words. Description: ONE sentence under 22 words that makes someone want to read it.\n\nExactly four sections, with these word budgets in order: ${sizes.join(', ')}.\n1. heading null. Opening: the single most surprising fact or tension from the brief. State the thesis by the end.\n2. A claim-style subheading. The evidence: who found what, with exact attributed figures.\n3. A claim-style subheading. The catch: what the evidence cannot show, plus the strongest counterpoint.\n4. Heading "What to try this week". One specific action with who to involve and what to look for, then a closing line that returns to the opening. Do not summarise.\nHeadings are sentence case. Each section's points must come from the BRIEF.\n\nBRIEF:\n${JSON.stringify(brief)}`);
  if (!p.title || !Array.isArray(p.sections) || p.sections.length < 4) throw new Error('Bad plan');
  return p;
}

async function writeArticle(env, brief, p) {
  let body = '';
  for (let i = 0; i < p.sections.length; i++) {
    await setStatus(env, 'running', `writing section ${i + 1} of ${p.sections.length}`);
    const s = p.sections[i];
    const d = await claude(env, {
      max_tokens: 700,
      messages: [{ role: 'user', content: `${VOICE}\n\nYou are writing section ${i + 1} of ${p.sections.length} of an article titled "${p.title}".\n\nWrite ONLY this section, about ${s.words} words (never more than ${Math.round(s.words * 1.1)}). ${s.heading ? `Do not output the heading; it is added for you ("${s.heading}").` : 'It has no heading.'} Output markdown paragraphs (and short bullets only if the job needs steps). No preamble, no sign-off.\n\nJOB: ${s.job}\nPOINTS TO USE: ${JSON.stringify(s.points)}\n\nBRIEF (your only source of facts):\n${JSON.stringify(brief)}\n\nARTICLE SO FAR (continue it, do not repeat it, do not restate its facts):\n${body || '(this is the opening)'}` }]
    });
    const txt = clean(textOf(d)).trim();
    body += (body ? '\n\n' : '') + (s.heading ? `## ${clean(s.heading)}\n\n` : '') + txt;
  }
  return body;
}

// ---------- 3. pipeline (test = tiny and cheap, prints the result, publishes nothing) ----------
async function runPipeline(env, force, test = false) {
  await setStatus(env, 'running', test ? 'TEST MODE: short and cheap, nothing will be published' : 'starting');
  const index = JSON.parse(await env.STORE.get('index') || '[]');
  if (!force && !test && index[0] && Date.now() - new Date(index[0].date) < 5 * 864e5) { await setStatus(env, 'idle', 'skipped: recent article exists'); return; }
  const used = new Set(index.flatMap(a => (a.sources || []).map(s => s.url)));
  const avoid = index.slice(0, 40).map(a => `- ${a.title} (${a.subtopic || (a.topics || []).join(', ')})`).join('\n') || '(none yet)';
  const ok = b => b.usable && (b.sources || []).length && (test || !b.sources.some(s => used.has(s.url)));

  await setStatus(env, 'running', 'researching latest material');
  let mode = 'fresh', subtopic = null;
  let brief = await research(env, 'fresh', avoid, null, test).catch(async e => { await setStatus(env, 'running', 'fresh research failed (' + e.message.slice(0, 200) + ')'); return { usable: false, sources: [] }; });
  if (!ok(brief)) {
    await setStatus(env, 'running', 'no fresh research, finding an evergreen idea');
    const counts = Object.fromEntries(SUBTOPICS.map(s => [s, 0]));
    index.forEach(a => { if (a.subtopic in counts) counts[a.subtopic]++; });
    subtopic = [...SUBTOPICS].sort((a, b) => counts[a] - counts[b])[0];
    mode = 'evergreen';
    brief = await research(env, 'evergreen', avoid, subtopic, test);
    if (!ok(brief)) throw new Error('No usable, non-repeating source found this week');
  }

  await setStatus(env, 'running', 'planning the article');
  const p = await plan(env, brief, test);
  let body = await writeArticle(env, brief, p);

  if (!test && (words(body) > 500 || words(body) < 380)) { // keep it between ~380 and 500 words
    await setStatus(env, 'running', 'adjusting length');
    const d = await claude(env, { max_tokens: 1500, messages: [{ role: 'user', content: `${VOICE}\n\nThis draft is ${words(body)} words. Rewrite it to 440-480 words, keeping the headings, structure and every attributed figure that matters. Use only facts in the BRIEF. Output the article body in markdown only.\n\nBRIEF:\n${JSON.stringify(brief)}\n\nDRAFT:\n${body}` }] });
    const fixed = clean(textOf(d)).trim();
    if (words(fixed) <= 520 && words(fixed) > 300) body = fixed;
  }

  const date = new Date().toISOString();
  const title = clean(p.title).trim();
  if (test) { await setStatus(env, 'done', `TEST OK (not published). Title: "${title}" | ${words(body)} words | ${brief.sources.length} sources`); if (LOG) LOG('\n--- TEST ARTICLE ---\n' + title + '\n' + clean(p.description || '') + '\n\n' + body); return; }
  const id = date.slice(0, 10) + '-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const article = { id, title, description: clean(p.description || '').trim(), date, mode, subtopic, topics: brief.topics || [], sources: brief.sources, minutes: Math.max(1, Math.round(words(body) / 220)), words: words(body), body };
  await env.STORE.put('article:' + id, JSON.stringify(article));
  const { body: _b, ...meta } = article;
  await env.STORE.put('index', JSON.stringify([meta, ...index]));
  await setStatus(env, 'done', `published "${title}" (${article.words} words)`);
}

// ---------- 4. the website ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
function inline(t) {
  return esc(t)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener" target="_blank">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
}
function md(src) {
  const out = []; let list = [];
  const flush = () => { if (list.length) { out.push('<ul>' + list.map(x => `<li>${inline(x)}</li>`).join('') + '</ul>'); list = []; } };
  for (const block of String(src).split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      const l = line.trim();
      if (!l) continue;
      if (/^#{2,3}\s/.test(l)) { flush(); out.push(`<h2>${inline(l.replace(/^#+\s*/, ''))}</h2>`); }
      else if (/^[-*]\s+/.test(l)) list.push(l.replace(/^[-*]\s+/, ''));
      else if (/^\d+[.)]\s+/.test(l)) list.push(l.replace(/^\d+[.)]\s+/, ''));
      else { flush(); out.push(`<p>${inline(l)}</p>`); }
    }
    flush();
  }
  return out.join('\n');
}

const CSS = `
:root{--bg:#fbfaf7;--fg:#161616;--mut:#6b6b66;--line:#e6e3dc;--acc:#d9480f}
@media(prefers-color-scheme:dark){:root{--bg:#111110;--fg:#f0eee9;--mut:#9a988f;--line:#2a2927;--acc:#ff8a4c}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 Inter,system-ui,-apple-system,Segoe UI,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:720px;margin:0 auto;padding:0 20px}
header.top{padding:28px 0 0;display:flex;justify-content:space-between;align-items:center;font-size:14px;color:var(--mut)}
header.top a{color:var(--mut);text-decoration:none}header.top a:hover{color:var(--fg)}
.brand{font-weight:600;color:var(--fg)!important;letter-spacing:-.01em}
.hero{padding:72px 0 40px;border-bottom:1px solid var(--line)}
.hero h1{font:400 clamp(40px,8vw,64px)/1.05 "Instrument Serif",Georgia,serif;letter-spacing:-.02em;margin:0 0 16px}
.hero p{margin:0;color:var(--mut);font-size:18px;max-width:34em}
.post{display:block;padding:28px 0;border-bottom:1px solid var(--line);text-decoration:none;color:inherit}
.post time{font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.08em}
.post h2{font:400 clamp(26px,5vw,34px)/1.15 "Instrument Serif",Georgia,serif;margin:6px 0 8px;letter-spacing:-.01em}
.post p{margin:0;color:var(--mut)}
.post:hover h2{color:var(--acc)}
.empty{padding:60px 0;color:var(--mut)}
article{padding:56px 0 24px}
article .date{font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.08em}
article h1{font:400 clamp(34px,7vw,52px)/1.08 "Instrument Serif",Georgia,serif;letter-spacing:-.02em;margin:10px 0 14px}
article .lede{font-size:20px;color:var(--mut);margin:0 0 36px;line-height:1.5}
article h2{font:400 28px/1.2 "Instrument Serif",Georgia,serif;margin:44px 0 10px}
article p{margin:0 0 20px}article ul{padding-left:22px;margin:0 0 20px}article li{margin-bottom:8px}
article a{color:var(--acc)}
.sources{border-top:1px solid var(--line);margin-top:40px;padding-top:20px;font-size:14px;color:var(--mut)}
.sources h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;margin:0 0 8px}
.sources li{margin-bottom:4px}
.back{display:inline-block;margin-top:40px;color:var(--mut);text-decoration:none;font-size:14px}.back:hover{color:var(--fg)}
footer{padding:48px 0 56px;color:var(--mut);font-size:14px}
`;
function page({ title, desc, body, path = '/', type = 'website' }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="${type}">
<link rel="alternate" type="application/rss+xml" title="${esc(SITE.name)}" href="/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Instrument+Serif&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body><div class="wrap">
<header class="top"><a class="brand" href="/">${esc(SITE.name)}</a><a href="${esc(SITE.home)}" rel="noopener">${esc(SITE.author)} &rarr;</a></header>
${body}
<footer>${esc(SITE.footer)} <a href="/feed.xml" style="color:inherit">RSS</a></footer></div></body></html>`;
}
const html = (s, status = 200) => new Response(s, { status, headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'public, max-age=300' } });

function homePage(list) {
  const items = list.length ? list.map(a => `<a class="post" href="/a/${esc(a.id)}"><time datetime="${esc(a.date)}">${fmtDate(a.date)}</time><h2>${esc(a.title)}</h2><p>${esc(a.description || a.summary || '')}</p></a>`).join('')
    : '<div class="empty">The first article publishes on Monday.</div>';
  return html(page({ title: SITE.name, desc: SITE.tagline, body: `<section class="hero"><h1>${esc(SITE.name)}</h1><p>${esc(SITE.tagline)}</p></section><main>${items}</main>` }));
}
function articlePage(a) {
  const src = (a.sources || []).length ? `<div class="sources"><h3>Sources</h3><ul>${a.sources.map(s => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.title || s.url)}</a>${s.publisher ? ', ' + esc(s.publisher) : ''}${s.date ? ' (' + esc(s.date) + ')' : ''}</li>`).join('')}</ul></div>` : '';
  const desc = a.description || a.summary || '';
  return html(page({ title: `${a.title} | ${SITE.name}`, desc, type: 'article', body: `<article><div class="date">${fmtDate(a.date)}${a.minutes ? ' &middot; ' + a.minutes + ' min read' : ''}</div><h1>${esc(a.title)}</h1><p class="lede">${esc(desc)}</p>${md(a.body || '')}${src}<a class="back" href="/">&larr; All articles</a></article>` }));
}
function feed(list, origin) {
  const items = list.slice(0, 30).map(a => `<item><title>${esc(a.title)}</title><link>${origin}/a/${esc(a.id)}</link><guid>${origin}/a/${esc(a.id)}</guid><pubDate>${new Date(a.date).toUTCString()}</pubDate><description>${esc(a.description || a.summary || '')}</description></item>`).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(SITE.name)}</title><link>${origin}</link><description>${esc(SITE.tagline)}</description>${items}</channel></rss>`, { headers: { 'Content-Type': 'application/rss+xml;charset=utf-8' } });
}


// ---------- 4b. portfolio demo (OFF unless DEMO_ENABLED = "true") ----------
// Default mode "replay": serves a stored REAL run (zero API credit per click). Seed runs with /demo-seed.
// Optional DEMO_MODE = "live": runs the pipeline on a cheap model with per-visitor and daily caps.
const ndjson = (obj, status = 200) => new Response(JSON.stringify(obj) + '\n', { status, headers: { 'Content-Type': 'application/x-ndjson', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// One demo run. emit(event) receives step events; returns the article. Used by both seeding and live mode.
async function demoRun(env, sub, emit) {
  const e2 = { ...env, EMIT: (_s, step) => emit({ type: 'step', id: 'write', state: 'run', detail: step }) };
  emit({ type: 'step', id: 'research', state: 'run', detail: `Searching the web: ${sub}` });
  const brief = await research(e2, 'evergreen', '(none)', sub, true);
  if (!brief.usable || !(brief.sources || []).length) throw new Error('No credible source turned up for that topic. Try another one.');
  emit({ type: 'step', id: 'research', state: 'done', detail: `${(brief.findings || []).length} findings, ${brief.sources.length} verified source${brief.sources.length > 1 ? 's' : ''}` });
  emit({ type: 'step', id: 'plan', state: 'run', detail: 'Planning four sections' });
  const p = await plan(e2, brief, true);
  emit({ type: 'step', id: 'plan', state: 'done', detail: clean(p.title) });
  const body = await writeArticle(e2, brief, p);
  emit({ type: 'step', id: 'write', state: 'done', detail: `${words(body)} words` });
  emit({ type: 'step', id: 'check', state: 'done', detail: 'Sources checked against the search results' });
  return { type: 'article', title: clean(p.title).trim(), description: clean(p.description || '').trim(), body, sources: brief.sources, words: words(body), topic: sub };
}

function stream(ctx, fn) {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(), enc = new TextEncoder();
  const emit = o => w.write(enc.encode(JSON.stringify(o) + '\n')).catch(() => {});
  ctx.waitUntil((async () => { try { await fn(emit); } catch (e) { emit({ type: 'error', message: String(e.message || e).slice(0, 240) }); } finally { await w.close().catch(() => {}); } })());
  return new Response(readable, { headers: { 'Content-Type': 'application/x-ndjson', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
}

async function seededTopics(env) {
  const l = await env.STORE.list({ prefix: 'demo:' });
  return l.keys.map(k => +k.name.slice(5)).filter(i => SUBTOPICS[i]).sort((a, b) => a - b);
}

// Admin: run the real pipeline once and store it for replay.  /demo-seed?key=ADMIN_KEY&topic=3   (add &cheap=1 for the cheap model)
async function demoSeed(req, env, ctx) {
  const u = new URL(req.url);
  const i = parseInt(u.searchParams.get('topic'), 10);
  if (!SUBTOPICS[i]) return new Response('Pick a topic number 0-' + (SUBTOPICS.length - 1) + ':\n' + SUBTOPICS.map((t, n) => n + ' = ' + t).join('\n'), { status: 400 });
  const e = u.searchParams.get('cheap') === '1' ? { ...env, MODEL_OVERRIDE: env.DEMO_MODEL || 'claude-haiku-5-5' } : env;
  return stream(ctx, async emit => {
    emit({ type: 'log', message: `Seeding "${SUBTOPICS[i]}" with ${e.MODEL_OVERRIDE || MODEL}. Keep this tab open, about 1 minute.` });
    const steps = [];
    const article = await demoRun(e, SUBTOPICS[i], ev => { steps.push(ev); emit({ type: 'log', message: (ev.detail || ev.id) }); });
    await env.STORE.put('demo:' + i, JSON.stringify({ steps, article, at: new Date().toISOString() }));
    emit({ type: 'log', message: `STORED. "${article.title}" (${article.words} words). Replays are now free.` });
  });
}

async function demo(req, env, ctx) {
  const u = new URL(req.url);
  if (env.DEMO_ENABLED !== 'true') return ndjson({ type: 'error', message: 'The live demo is switched off right now. Check back soon.' }, 503);
  const t = parseInt(u.searchParams.get('topic'), 10);

  if (env.DEMO_MODE !== 'live') { // REPLAY: zero API credit
    const have = await seededTopics(env);
    if (!have.length) return ndjson({ type: 'error', message: 'No demo has been recorded yet.' }, 503);
    const i = have.includes(t) ? t : have[Math.floor(Math.random() * have.length)];
    const rec = JSON.parse(await env.STORE.get('demo:' + i));
    return stream(ctx, async emit => {
      for (const ev of rec.steps) { emit(ev); await sleep(ev.state === 'done' ? 500 : 1100); }
      emit({ ...rec.article, replay: true });
    });
  }

  // LIVE (optional): cheap model, per-visitor and daily caps
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  const perIp = +(env.DEMO_PER_IP || 2), cap = +(env.DEMO_DAILY_CAP || 10);
  const kIp = `rl:${day}:${ip}`, kAll = `rl:${day}:all`;
  const [nIp, nAll] = [+(await env.STORE.get(kIp) || 0), +(await env.STORE.get(kAll) || 0)];
  if (nIp >= perIp) return ndjson({ type: 'error', message: `That's your ${perIp} demos for today. Come back tomorrow, or read how it works below.` }, 429);
  if (nAll >= cap) return ndjson({ type: 'error', message: "Today's demo budget has been used up. It resets tomorrow." }, 429);
  await env.STORE.put(kIp, String(nIp + 1), { expirationTtl: 172800 });
  await env.STORE.put(kAll, String(nAll + 1), { expirationTtl: 172800 });
  const sub = SUBTOPICS[t] || SUBTOPICS[Math.floor(Math.random() * SUBTOPICS.length)];
  const e = { ...env, MODEL_OVERRIDE: env.DEMO_MODEL || 'claude-haiku-5-5' };
  return stream(ctx, async emit => { emit(await demoRun(e, sub, emit)); });
}

async function demoInfo(env) {
  const live = env.DEMO_MODE === 'live';
  const topics = live ? SUBTOPICS.map((name, i) => ({ i, name })) : (await seededTopics(env)).map(i => ({ i, name: SUBTOPICS[i] }));
  return new Response(JSON.stringify({ enabled: env.DEMO_ENABLED === 'true' && topics.length > 0, mode: live ? 'live' : 'replay', topics }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
}

// ---------- 5. routes ----------
const KEY = env => String(env.ADMIN_KEY || '').trim();
const denied = (req, env) => new Response(!KEY(env) ? 'unauthorized: this Worker has NO ADMIN_KEY secret set (or it was saved but not deployed).' : `unauthorized: the key in your address does not match. The saved ADMIN_KEY is ${KEY(env).length} characters long; the key you sent is ${(new URL(req.url).searchParams.get('key') || '').trim().length} characters.`, { status: 401 });
const authed = (req, env) => KEY(env) && (req.headers.get('Authorization') === 'Bearer ' + KEY(env) || (new URL(req.url).searchParams.get('key') || '').trim() === KEY(env));
export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    try {
      if (u.pathname === '/run') {
        if (!authed(req, env)) return denied(req, env);
        // Stream progress so the request stays open; Cloudflare cuts background work ~30s after a normal response.
        const { readable, writable } = new TransformStream();
        const w = writable.getWriter(); const enc = new TextEncoder();
        LOG = m => w.write(enc.encode(new Date().toLocaleTimeString('en-GB') + '  ' + m + '\n')).catch(() => {});
        ctx.waitUntil((async () => {
          try { await w.write(enc.encode('Started' + (u.searchParams.get('test') === '1' ? ' in TEST MODE (about 1-2 minutes, nothing is published)' : '. KEEP THIS TAB OPEN for 3-5 minutes') + '. Progress appears below.\n\n')); await runPipeline(env, true, u.searchParams.get('test') === '1'); LOG('FINISHED. Open the main page to see your article (test mode publishes nothing).'); }
          catch (e) { await setStatus(env, 'error', e.message); }
          finally { LOG = null; await w.close().catch(() => {}); }
        })());
        return new Response(readable, { headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
      }
      if (u.pathname === '/status') {
        if (!authed(req, env)) return denied(req, env);
        return new Response((await env.STORE.get('status')) || '{"state":"never run"}', { headers: { 'Content-Type': 'application/json' } });
      }
      if (u.pathname === '/demo') return demo(req, env, ctx);
      if (u.pathname === '/demo-info') return demoInfo(env);
      if (u.pathname === '/demo-seed') { if (!authed(req, env)) return denied(req, env); return demoSeed(req, env, ctx); }
      const list = JSON.parse(await env.STORE.get('index') || '[]');
      const J = (b, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' } });
      if (u.pathname === '/api/articles') return J(list);
      if (u.pathname === '/api/article') { const raw = await env.STORE.get('article:' + u.searchParams.get('id')); return raw ? J(JSON.parse(raw)) : J({ error: 'not found' }, 404); }
      if (u.pathname === '/') return homePage(list);
      if (u.pathname === '/feed.xml') return feed(list, u.origin);
      const m = u.pathname.match(/^\/a\/([a-z0-9-]+)$/);
      if (m) {
        const raw = await env.STORE.get('article:' + m[1]);
        if (raw) return articlePage(JSON.parse(raw));
      }
      return html(page({ title: 'Not found', desc: '', body: '<div class="empty">That page does not exist. <a href="/">Back to all articles</a></div>' }), 404);
    } catch (e) { return new Response('Error: ' + e.message, { status: 500 }); }
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(runPipeline(env, false).catch(e => setStatus(env, 'error', e.message))); }
};
