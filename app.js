'use strict';
// CodeLens — heuristic (offline) architecture analysis. No dependencies.
// ponytail: regex parsing, not real ASTs; swap parse functions for tree-sitter if precision matters.

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, p) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); p && p.appendChild(e); return e; };

const KINDS = {
  entry:   { label: 'Entry / API',  c: '#3b82f6', txt: 'Entry point: receives requests/commands and routes them into the system.' },
  ui:      { label: 'UI',           c: '#22d3ee', txt: 'Presentation layer: renders views and handles user interaction.' },
  service: { label: 'Service',      c: '#818cf8', txt: 'Business logic: orchestrates work between other modules.' },
  db:      { label: 'Data access',  c: '#f59e0b', txt: 'Data access: reads/writes persistent storage.' },
  queue:   { label: 'Queue / Event', c: '#ec4899', txt: 'Messaging/eventing: decouples producers from consumers.' },
  util:    { label: 'Util / Config', c: '#34d399', txt: 'Shared helpers or configuration used across modules.' },
  test:    { label: 'Test',         c: '#64748b', txt: 'Test code.' },
  ext:     { label: 'External pkg', c: '#a78bfa', txt: 'Third-party / standard dependency.' },
};
const ET = {
  import: { c: '#3b82f6', d: 'none', t: 'IMPORT' },
  call:   { c: '#3b82f6', d: 'none', t: 'CALL' },
  data:   { c: '#f59e0b', d: '2 4', t: 'DATA' },
  event:  { c: '#22c55e', d: '6 4', t: 'EVENT' },
  pkg:    { c: '#a78bfa', d: '6 4', t: 'PKG' },
  cycle:  { c: '#ef4444', d: 'none', t: 'CYCLE' },
};
const W = 200, H = 66;

/* ---------- parsing ---------- */
const EXT = { js: 'js', jsx: 'js', ts: 'js', tsx: 'js', mjs: 'js', cjs: 'js', vue: 'js', svelte: 'js', py: 'py', go: 'go', java: 'java', kt: 'java', c: 'c', h: 'c', cpp: 'c', hpp: 'c', cc: 'c' };
const DEFEXT = { js: 'js', py: 'py', go: 'go', java: 'java', c: 'c' };
const detect = t =>
  /^\s*(def \w+\(|from [\w.]+ import|import \w+\s*$)/m.test(t) ? 'py' :
  /^package \w+|^func \w+/m.test(t) ? 'go' :
  /^import [\w.]+;/m.test(t) || /^\s*public\s+(final\s+)?class\s/m.test(t) ? 'java' : 'js';
const langOf = f => EXT[(f.path.split('.').pop() || '').toLowerCase()] || detect(f.text);

const RE = {
  db: /\b(mongoose|mongodb|prisma|sequelize|typeorm|knex|sqlalchemy|psycopg2?|pymongo|redis|ioredis|sqlite3?|mysql2?|pg|firebase|supabase|gorm|jdbc|hibernate|drizzle)\b|\b(SELECT\s[\s\S]{1,80}?\sFROM|INSERT\s+INTO|CREATE\s+TABLE)\b/i,
  queue: /\b(kafka(js)?|amqplib?|rabbitmq|bullmq?|sqs|pubsub|nats|celery|socket\.io|EventEmitter)\b/i,
  entry: /\bexpress\s*\(|\bapp\.(get|post|put|patch|delete|use|listen)\s*\(|\brouter\.(get|post|put|patch|delete)\s*\(|@app\.route|\bFastAPI\s*\(|@(Get|Post|Put|Delete|Controller|RestController)\b|ListenAndServe|createServer\s*\(|__name__\s*==\s*['"]__main__|func\s+main\s*\(|public\s+static\s+void\s+main/,
  ui: /from\s+['"](react|vue|preact|svelte)|\bdocument\.(getElementById|querySelector|createElement)|\buseState\b|<template>/,
};
const SECRET = /(?:api[_-]?key|secret|passw(?:or)?d|token)\w*\s*[:=]\s*['"][^'"\s]{8,}['"]|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk_live_\w+/i;
const RISKY = /\beval\s*\(|new Function\(|child_process|os\.system\(|shell\s*=\s*True|\.innerHTML\s*=|dangerouslySetInnerHTML/;

function classify(f) {
  const p = f.path;
  if (/(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.|_test\./i.test(p)) return 'test';
  if (RE.entry.test(f.text)) return 'entry';
  if (/(^|\/)(models?|schemas?|repos?|repositor(y|ies)|dao|stores?|db|database|migrations?)(\/|\.|$)/i.test(p) || RE.db.test(f.text)) return 'db';
  if (RE.queue.test(f.text)) return 'queue';
  if (/\.(jsx|tsx|vue|svelte|html)$/i.test(p) || RE.ui.test(f.text)) return 'ui';
  if (/(^|\/)(utils?|helpers?|config|constants?|lib|common|shared)(\/|\.|$)/i.test(p)) return 'util';
  return 'service';
}

function imports(t, L) {
  const out = [], m = (re, fn) => { for (const x of t.matchAll(re)) fn(x); };
  if (L === 'js') m(/(?:\bfrom\s+|\bimport\s+|\brequire\(\s*|\bimport\(\s*)['"]([^'"\n]+)['"]/g, x => out.push(x[1]));
  else if (L === 'py') {
    m(/^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+([^\n#]+)/gm, x => {
      if (/^\.+$/.test(x[1])) x[2].replace(/[()]/g, '').split(',').forEach(n => { n = n.trim().split(/\s+as\s+/)[0]; n && out.push(x[1] + n); });
      else out.push(x[1]);
    });
    m(/^[ \t]*import[ \t]+([\w., \t]+)/gm, x => x[1].split(',').forEach(n => { n = n.trim().split(/\s+as\s+/)[0]; n && out.push(n); }));
  } else if (L === 'go') {
    m(/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm, x => out.push(x[1]));
    m(/^\s*import\s*\(([\s\S]*?)\)/gm, x => { for (const y of x[1].matchAll(/"([^"]+)"/g)) out.push(y[1]); });
  } else if (L === 'java') m(/^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?\s*;/gm, x => out.push(x[1]));
  else if (L === 'c') m(/^\s*#\s*include\s*"([^"]+)"/gm, x => out.push(x[1]));
  return out;
}

const SYM = {
  js: [/^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/gm, /^[ \t]*(?:export\s+)?(?:default\s+)?class\s+(\w+)/gm, /^[ \t]*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/gm],
  py: [/^[ \t]*(?:async\s+)?def\s+(\w+)/gm, /^[ \t]*class\s+(\w+)/gm],
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/gm, /^type\s+(\w+)\s+(?:struct|interface)/gm],
  java: [/^[ \t]*(?:public|private|protected)[\w<>\[\], \t]*?\s(\w+)\s*\([^)]*\)\s*(?:throws[\w, ]+)?\{/gm, /\bclass\s+(\w+)/gm],
  c: [/^[\w*][\w\s*]*?\s\**(\w+)\s*\([^;)]*\)\s*\{/gm],
};
const SKIP = new Set('if for while switch catch constructor return else function'.split(' '));
function symbols(t, L) {
  const seen = new Set(), out = [];
  for (const re of SYM[L] || []) for (const x of t.matchAll(re)) {
    if (SKIP.has(x[1]) || seen.has(x[1])) continue;
    seen.add(x[1]);
    out.push({ name: x[1], idx: x.index, type: /\b(class|struct|interface)\b/.test(x[0]) ? 'class' : 'fn' });
  }
  return out.sort((a, b) => a.idx - b.idx);
}

const norm = p => { const o = []; for (const s of p.split('/')) { if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); } return o.join('/'); };
const TRY = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '.py', '.go', '.java', '.kt', '.h', '.c', '.cpp', '/index.js', '/index.ts', '/index.tsx', '/index.jsx', '/__init__.py'];
function resolve(spec, f, paths) {
  const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
  const L = f.lang; let base, rel = false;
  if (L === 'js' || L === 'c') {
    rel = /^\.\.?(\/|$)/.test(spec);
    if (rel) base = norm(dir + '/' + spec);
    else if (L === 'js' && /^[@~]\//.test(spec)) base = spec.slice(2);
    else if (L === 'js') return null; // bare package
    else base = norm(dir + '/' + spec);
  } else if (L === 'py') {
    const dots = spec.match(/^\.*/)[0].length, rest = spec.slice(dots).replace(/\./g, '/');
    let d = dir; for (let i = 1; i < dots; i++) d = d.slice(0, Math.max(0, d.lastIndexOf('/')));
    rel = dots > 0; base = rel ? norm(d + '/' + rest) : rest;
  } else if (L === 'go') {
    base = spec.split('/').slice(-2).join('/');
    for (const p of paths) if (p !== f.path && p.includes('/') && p.slice(0, p.lastIndexOf('/')).endsWith(base)) return p;
    return null;
  } else base = spec.replace(/\./g, '/');
  for (const e of TRY) if (paths.has(base + e) && base + e !== f.path) return base + e;
  if (!rel) for (const p of paths) for (const e of TRY) if (p !== f.path && (p === base + e || p.endsWith('/' + base + e))) return p;
  return null;
}

const STD = new Set('fs path http https os crypto util events stream url child_process zlib net assert buffer readline querystring sys re json time typing collections datetime logging math random itertools functools pathlib subprocess asyncio argparse dataclasses abc io uuid hashlib copy enum string'.split(' '));
function pkgName(s, L) {
  if (L === 'js') { s = s.replace(/^node:/, ''); const p = s.split('/'); return s[0] === '@' ? p.slice(0, 2).join('/') : p[0]; }
  if (L === 'py') return s.split('.')[0];
  if (L === 'go') return s.split('/').slice(0, 3).join('/');
  if (L === 'java') return s.split('.').slice(0, 2).join('.');
  return s;
}

function parseFiles(text) {
  const files = []; let cur = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:\/\/|#|\/\*|<!--|={3})\s*file:\s*([^\s*>=]+)/i);
    if (m) { cur = { path: m[1].replace(/^\.?\//, ''), lines: [] }; files.push(cur); }
    else { if (!cur) { cur = { path: '', lines: [] }; files.push(cur); } cur.lines.push(line); }
  }
  return files.map(f => ({ path: f.path, text: f.lines.join('\n') })).filter(f => f.text.trim())
    .map(f => f.path ? f : { path: 'main.' + DEFEXT[detect(f.text)], text: f.text });
}

/* ---------- analysis ---------- */
function analyze(files) {
  files = files.map(f => ({ ...f, lang: langOf(f) }));
  files.forEach(f => { f.kind = classify(f); f.imps = imports(f.text, f.lang); f.syms = symbols(f.text, f.lang); f.loc = f.text.split('\n').length; });
  const fmap = new Map(files.map(f => [f.path, f])), paths = new Set(fmap.keys());
  const nodes = [], edges = [], byId = {};
  const addN = n => { Object.assign(n, { x: 0, y: 0, issues: [], fi: 0, fo: 0 }); nodes.push(n); byId[n.id] = n; return n; };
  const addE = (from, to, type) => { if (from !== to && !edges.some(e => e.from === from && e.to === to)) edges.push({ from, to, type }); };
  const single = files.length === 1 && files[0].syms.length >= 2;

  // external packages
  const ext = new Map();
  files.forEach(f => f.imps.forEach(s => {
    if (resolve(s, f, paths)) return;
    if (s.startsWith('.') || (f.lang === 'js' && /^[@~]\//.test(s)) || f.lang === 'c') return;
    if (f.lang === 'java' && /^javax?\./.test(s)) return;
    const p = pkgName(s, f.lang);
    if (!p || STD.has(p) || (f.lang === 'go' && !p.split('/')[0].includes('.'))) return;
    (ext.get(p) || ext.set(p, new Set()).get(p)).add(f.path);
  }));
  const extTop = [...ext].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)).slice(0, 15);
  const hiddenExt = ext.size - extTop.length;
  const extType = p => RE.db.test(p) ? 'data' : RE.queue.test(p) ? 'event' : 'pkg';

  if (single) {
    const f = files[0], S = f.syms, end = i => (S[i + 1] || { idx: f.text.length }).idx;
    const body = S.map((s, i) => f.text.slice(s.idx, end(i)));
    S.forEach((s, i) => addN({ id: 's:' + s.name, label: s.name, sub: `${s.type} · line ${f.text.slice(0, s.idx).split('\n').length}`, kind: classify({ path: '', text: body[i] }), loc: body[i].split('\n').length, syms: 0 }));
    S.forEach((a, i) => S.forEach((b, j) => { if (i !== j && new RegExp('(?<![\\w$])' + b.name + '\\s*\\(|\\bnew\\s+' + b.name + '\\b').test(body[i])) addE('s:' + a.name, 's:' + b.name, 'call'); }));
    const called = new Set(edges.map(e => e.to));
    nodes.forEach(n => { if (!called.has(n.id) && n.kind === 'service') n.kind = 'entry'; });
    extTop.forEach(([p]) => {
      addN({ id: 'pkg:' + p, label: p, sub: 'package', kind: 'ext', loc: 0, syms: 0 });
      const w = new RegExp('\\b' + (p.split(/[/.]/).pop().replace(/\W/g, '') || p) + '\\b');
      let users = S.filter((s, i) => w.test(body[i]));
      if (!users.length) users = [S[0]]; // ponytail: package→symbol link is a name-match guess
      users.forEach(u => addE('s:' + u.name, 'pkg:' + p, extType(p)));
    });
  } else {
    files.forEach(f => {
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '.';
      addN({ id: f.path, path: f.path, label: f.path.split('/').pop(), sub: dir, kind: f.kind, lang: f.lang, loc: f.loc, syms: f.syms.length });
    });
    files.forEach(f => f.imps.forEach(s => {
      const t = resolve(s, f, paths); if (!t) return;
      const k = fmap.get(t).kind;
      addE(f.path, t, k === 'db' ? 'data' : k === 'queue' ? 'event' : 'import');
    }));
    extTop.forEach(([p, users]) => {
      addN({ id: 'pkg:' + p, label: p, sub: `package · ${users.size} user${users.size > 1 ? 's' : ''}`, kind: 'ext', loc: 0, syms: 0 });
      users.forEach(u => addE(u, 'pkg:' + p, extType(p)));
    });
  }

  edges.forEach(e => { byId[e.from].fo++; byId[e.to].fi++; });

  // cycles via DFS back-edges
  const adj = new Map(nodes.map(n => [n.id, []])); edges.forEach(e => adj.get(e.from).push(e));
  const st = new Map(), stack = [], cycles = [];
  const dfs = u => {
    st.set(u, 1); stack.push(u);
    for (const e of adj.get(u)) { const s = st.get(e.to); if (s === 1) { e.cycle = true; cycles.push(stack.slice(stack.indexOf(e.to))); } else if (!s) dfs(e.to); }
    stack.pop(); st.set(u, 2);
  };
  nodes.forEach(n => st.get(n.id) || dfs(n.id));

  const M = { files, nodes, edges, byId, cycles, single, hiddenExt };
  layout(M); audit(M); return M;
}

function layout(M) {
  const { nodes, edges, byId } = M, inc = new Map(nodes.map(n => [n.id, []]));
  edges.forEach(e => inc.get(e.to).push(e));
  const lay = {};
  const L = id => { if (id in lay) return lay[id]; lay[id] = 0; let m = 0; for (const e of inc.get(id)) if (!e.cycle) m = Math.max(m, L(e.from) + 1); return lay[id] = m; };
  nodes.forEach(n => L(n.id));
  const maxInt = Math.max(0, ...nodes.filter(n => n.kind !== 'ext').map(n => lay[n.id]));
  nodes.forEach(n => n.layer = n.kind === 'ext' ? maxInt + 1 : lay[n.id]);
  const cols = [];
  nodes.slice().sort((a, b) => a.id < b.id ? -1 : 1).forEach(n => (cols[n.layer] = cols[n.layer] || []).push(n));
  const nb = new Map(nodes.map(n => [n.id, []]));
  edges.forEach(e => { nb.get(e.from).push(byId[e.to]); nb.get(e.to).push(byId[e.from]); });
  for (let p = 0; p < 3; p++) cols.forEach(c => {
    if (!c) return;
    c.forEach((n, i) => n.pos = i / Math.max(1, c.length - 1));
    c.forEach(n => { const a = nb.get(n.id).filter(m => m.pos != null && m.layer !== n.layer); n.key = a.length ? a.reduce((s, m) => s + m.pos, 0) / a.length : n.pos; });
    c.sort((a, b) => a.key - b.key);
  });
  cols.forEach((c, x) => c && c.forEach((n, i) => { n.x = x * 280; n.y = (i - (c.length - 1) / 2) * 96; }));
}

function audit(M) {
  const F = [], add = (sev, title, detail, ids = []) => { F.push({ sev, title, detail, nodes: ids }); ids.forEach(id => M.byId[id] && M.byId[id].issues.push({ sev, title })); };
  const lbl = id => M.byId[id].label;
  M.cycles.forEach(c => add('high', 'Circular dependency', [...c.map(lbl), lbl(c[0])].join(' → '), c));
  M.files.forEach(f => {
    const lines = f.text.split('\n'), hit = re => lines.reduce((a, l, i) => (re.test(l) && a.push(i + 1), a), []);
    const ids = M.single ? [] : [f.path], at = h => `${f.path}: line ${h.slice(0, 5).join(', ')}${h.length > 5 ? '…' : ''}`;
    let h = hit(SECRET); if (h.length) add('high', 'Possible hard-coded secret', at(h), ids);
    h = hit(RISKY); if (h.length) add('med', 'Risky API usage (eval/exec/innerHTML)', at(h), ids);
    h = hit(/\b(TODO|FIXME|HACK)\b/); if (h.length >= 3) add('low', `${h.length} TODO/FIXME markers`, f.path, ids);
    if (f.loc > 500) add('med', 'Very large file', `${f.path} has ${f.loc} lines`, ids);
  });
  M.nodes.forEach(n => {
    if (n.kind === 'ext') return;
    const intFo = M.edges.filter(e => e.from === n.id && M.byId[e.to].kind !== 'ext').length;
    if (intFo > 10) add('med', 'High fan-out', `${n.label} depends on ${intFo} modules`, [n.id]);
    if (n.fi >= 5) add('info', 'Dependency hotspot', `${n.label} is used by ${n.fi} modules`, [n.id]);
    if (!M.single && !n.fi && !n.fo && n.kind !== 'entry' && n.kind !== 'test') add('low', 'Isolated module', `${n.label} has no detected dependencies`, [n.id]);
  });
  M.edges.forEach(e => { if (M.byId[e.from].kind === 'ui' && M.byId[e.to].kind === 'db') add('med', 'Layering violation: UI → data', `${lbl(e.from)} reaches ${lbl(e.to)} directly`, [e.from, e.to]); });
  const order = { high: 0, med: 1, low: 2, info: 3 };
  F.sort((a, b) => order[a.sev] - order[b.sev]);
  const n = s => F.filter(f => f.sev === s).length;
  M.findings = F; M.score = Math.max(0, 100 - 12 * n('high') - 5 * n('med') - n('low'));
}

/* ---------- explanations ---------- */
function summary(M) {
  const fl = M.nodes.filter(n => n.kind !== 'ext'), by = k => fl.filter(n => n.kind === k);
  const langs = [...new Set(M.files.map(f => f.lang))].join(', ');
  const p = [`${M.single ? `Single module with ${fl.length} top-level symbols` : `${fl.length} modules`} (${langs}), ${M.edges.length} dependency edges, ${M.nodes.length - fl.length} external packages${M.hiddenExt > 0 ? ` (+${M.hiddenExt} less-used not shown)` : ''}.`];
  const layers = ['entry', 'ui', 'service', 'db', 'queue'].filter(k => by(k).length).map(k => `${KINDS[k].label} (${by(k).length})`);
  if (layers.length) p.push('Detected layers: ' + layers.join(', ') + '.');
  if (by('entry').length) p.push('Entry points: ' + by('entry').slice(0, 4).map(n => n.label).join(', ') + '.');
  const top = fl.slice().sort((a, b) => b.fi - a.fi)[0];
  if (top && top.fi > 1) p.push(`Most depended-on: ${top.label} (${top.fi} dependants) — changes here have the widest blast radius.`);
  if (M.cycles.length) p.push(`${M.cycles.length} dependency cycle(s) make these modules hard to test and change in isolation.`);
  return p;
}
function explain(M, n) {
  const names = ids => ids.map(i => M.byId[i].label).join(', ');
  const dep = M.edges.filter(e => e.from === n.id).map(e => e.to), used = M.edges.filter(e => e.to === n.id).map(e => e.from);
  return `${KINDS[n.kind].txt} ${n.kind === 'ext' ? '' : `${n.loc} lines${n.syms ? `, ${n.syms} symbols` : ''}. `}Depends on ${dep.length ? names(dep) : 'nothing detected'}; used by ${used.length ? names(used) : 'nothing detected'}.`;
}

/* ---------- rendering ---------- */
let M = null, sel = null, view = { x: 0, y: 0, k: 1 };
const svg = $('#cv'), vp = $('#vp'), hidden = new Set();

$('#defs').innerHTML = Object.entries(ET).map(([k, v]) => `<marker id="m-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${v.c}"/></marker>`).join('');
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const vis = e => e.cycle ? 'cycle' : e.type;

function place(e) {
  const a = M.byId[e.from], b = M.byId[e.to], x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2;
  const c = Math.max(50, Math.abs(x2 - x1) / 2);
  e.el.setAttribute('d', `M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}`);
  e.lab.setAttribute('transform', `translate(${(x1 + 3 * (x1 + c) + 3 * (x2 - c) + x2) / 8} ${(y1 + 3 * y1 + 3 * y2 + y2) / 8})`);
}

function draw() {
  vp.replaceChildren();
  const gE = el('g', {}, vp), gN = el('g', {}, vp);
  M.edges.forEach(e => {
    const s = ET[vis(e)];
    e.el = el('path', { fill: 'none', stroke: s.c, 'stroke-width': 1.6, 'stroke-dasharray': s.d, 'marker-end': `url(#m-${vis(e)})` }, gE);
    e.lab = el('g', { 'pointer-events': 'none' }, gE);
    const w = s.t.length * 6.4 + 14;
    el('rect', { x: -w / 2, y: -8, width: w, height: 16, rx: 8, fill: s.c }, e.lab);
    el('text', { 'text-anchor': 'middle', y: 4, 'font-size': 9.5, 'font-weight': 700, fill: '#fff' }, e.lab).textContent = s.t;
    place(e);
  });
  M.nodes.forEach(n => {
    const g = n.el = el('g', { 'data-id': n.id, cursor: 'grab', transform: `translate(${n.x} ${n.y})` }, gN), k = KINDS[n.kind];
    el('rect', { width: W, height: H, rx: 10, fill: '#0f1629', stroke: k.c, 'stroke-width': 1.6, 'stroke-dasharray': n.kind === 'ext' ? '5 3' : 'none' }, g);
    el('text', { x: 14, y: 24, 'font-size': 13.5, 'font-weight': 700, fill: '#e5eaf5' }, g).textContent = trunc(n.label, 24);
    el('text', { x: 14, y: 41, 'font-size': 10.5, fill: '#8a97b3' }, g).textContent = trunc(n.sub || '', 30);
    el('text', { x: 14, y: 56, 'font-size': 10, fill: k.c }, g).textContent = `${k.label}${n.kind === 'ext' ? '' : ` · ${n.loc} LOC · ↘${n.fi} ↗${n.fo}`}`;
    if (n.issues.some(i => i.sev === 'high' || i.sev === 'med')) el('text', { x: W - 20, y: 24, 'font-size': 14 }, g).textContent = '⚠';
  });
  select(sel && M.byId[sel] ? sel : null);
  applyFilters();
}

function select(id) {
  sel = id;
  const conn = new Set([id]);
  M.edges.forEach(e => {
    const on = id && (e.from === id || e.to === id); if (on) { conn.add(e.from); conn.add(e.to); }
    e.el.classList.toggle('dim', !!id && !on);
    e.el.setAttribute('stroke-width', on ? 2.6 : 1.6);
    e.lab.style.display = on || (!id && M.edges.length <= 40) ? '' : 'none';
  });
  M.nodes.forEach(n => { n.el.classList.toggle('dim', !!id && !conn.has(n.id)); n.el.classList.toggle('sel', n.id === id); });
  panel();
}

function applyFilters() {
  const q = $('#q').value.trim().toLowerCase(), off = n => hidden.has(n.kind);
  M.nodes.forEach(n => { n.el.style.display = off(n) ? 'none' : ''; n.el.style.opacity = q && !(n.label + ' ' + (n.sub || '')).toLowerCase().includes(q) ? .2 : ''; });
  M.edges.forEach(e => { const h = off(M.byId[e.from]) || off(M.byId[e.to]); e.el.style.display = h ? 'none' : ''; if (h) e.lab.style.display = 'none'; });
}

function filters() {
  const cnt = {}; M.nodes.forEach(n => cnt[n.kind] = (cnt[n.kind] || 0) + 1);
  $('#filters').innerHTML = Object.keys(KINDS).filter(k => cnt[k]).map(k => `<label class="flt"><input type="checkbox" data-k="${k}" ${hidden.has(k) ? '' : 'checked'} style="width:auto"><span class="dot" style="background:${KINDS[k].c}"></span>${KINDS[k].label}<small>${cnt[k]}</small></label>`).join('');
}
$('#legend').innerHTML = Object.entries(ET).filter(([k]) => k !== 'call').map(([k, v]) => `<div class="leg"><i style="border-color:${v.c};border-top-style:${v.d === 'none' ? 'solid' : 'dashed'}"></i>${v.t.toLowerCase()}</div>`).join('');

function panel() {
  const R = $('#right');
  if (!M) { R.innerHTML = ''; return; }
  const n = sel && M.byId[sel];
  if (!n) {
    const sc = M.score, col = sc >= 80 ? '#22c55e' : sc >= 50 ? '#f59e0b' : '#ef4444';
    R.innerHTML = `<h2>Architecture audit</h2>
      <div class="score"><b style="color:${col}">${sc}</b><span>/ 100 health score</span></div>
      ${summary(M).map(t => `<p>${esc(t)}</p>`).join('')}
      ${M.ai ? `<h2>AI review</h2><div class="ai">${esc(M.ai)}</div>` : ''}
      <h2>Findings (${M.findings.length})</h2>
      ${M.findings.map(f => `<div class="card ${f.sev}" ${f.nodes[0] ? `data-focus="${esc(f.nodes[0])}"` : ''}><b>${esc(f.title)}</b><small>${esc(f.detail)}</small></div>`).join('') || '<p>No issues detected 🎉</p>'}`;
    return;
  }
  const k = KINDS[n.kind], chips = ids => ids.length ? ids.map(i => `<button class="chip" data-focus="${esc(i)}">${esc(M.byId[i].label)}</button>`).join('') : '<small>none</small>';
  R.innerHTML = `<button data-back>← Overview</button>
    <h2 style="margin-top:14px">Properties</h2>
    <h3 style="margin:0">${esc(n.label)}</h3>
    <span class="kind" style="color:${k.c}">${k.label}</span>
    <div class="path">${esc(n.path || n.sub || '')}</div>
    ${n.kind === 'ext' ? '' : `<div class="grid"><div><b>${n.loc}</b><span>lines</span></div><div><b>${n.syms}</b><span>symbols</span></div><div><b>${n.fi}</b><span>used by</span></div><div><b>${n.fo}</b><span>depends on</span></div></div>`}
    <h2>Explanation</h2><p>${esc(explain(M, n))}</p>
    ${n.ai ? `<h2>AI review</h2><div class="ai">${esc(n.ai)}</div>` : ''}
    <h2>Depends on</h2>${chips(M.edges.filter(e => e.from === n.id).map(e => e.to))}
    <h2>Used by</h2>${chips(M.edges.filter(e => e.to === n.id).map(e => e.from))}
    ${n.issues.length ? `<h2>Issues</h2>${n.issues.map(i => `<div class="card ${i.sev}"><b>${esc(i.title)}</b></div>`).join('')}` : ''}`;
}

/* ---------- view / interaction ---------- */
function applyView() { vp.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`); $('#zoom').textContent = Math.round(view.k * 100) + '%'; }
function bbox() {
  const v = M.nodes.filter(n => !hidden.has(n.kind)), a = v.length ? v : M.nodes;
  const x0 = Math.min(...a.map(n => n.x)), y0 = Math.min(...a.map(n => n.y)), x1 = Math.max(...a.map(n => n.x + W)), y1 = Math.max(...a.map(n => n.y + H));
  return { x0, y0, w: x1 - x0, h: y1 - y0 };
}
function fit() {
  if (!M || !M.nodes.length) return;
  const r = svg.getBoundingClientRect(), b = bbox(), k = Math.min((r.width - 80) / b.w, (r.height - 80) / b.h, 1.2);
  view = { k, x: (r.width - b.w * k) / 2 - b.x0 * k, y: (r.height - b.h * k) / 2 - b.y0 * k }; applyView();
}
function zoomAt(f, cx, cy) {
  const r = svg.getBoundingClientRect(); cx ??= r.width / 2; cy ??= r.height / 2;
  const k = Math.min(3, Math.max(.1, view.k * f)), s = k / view.k;
  view = { k, x: cx - (cx - view.x) * s, y: cy - (cy - view.y) * s }; applyView();
}
function focusNode(id) {
  const n = M.byId[id], r = svg.getBoundingClientRect();
  view.x = r.width / 2 - (n.x + W / 2) * view.k; view.y = r.height / 2 - (n.y + H / 2) * view.k; applyView(); select(id);
}

let drag = null;
svg.addEventListener('pointerdown', ev => {
  if (!M) return;
  const g = ev.target.closest('[data-id]'), n = g && M.byId[g.dataset.id];
  drag = { n, sx: ev.clientX, sy: ev.clientY, ox: n ? n.x : view.x, oy: n ? n.y : view.y, moved: false };
  svg.setPointerCapture(ev.pointerId);
});
svg.addEventListener('pointermove', ev => {
  if (!drag) return;
  const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
  if (!drag.moved) return;
  if (drag.n) {
    drag.n.x = drag.ox + dx / view.k; drag.n.y = drag.oy + dy / view.k;
    drag.n.el.setAttribute('transform', `translate(${drag.n.x} ${drag.n.y})`);
    M.edges.forEach(e => (e.from === drag.n.id || e.to === drag.n.id) && place(e));
  } else { view.x = drag.ox + dx; view.y = drag.oy + dy; applyView(); }
});
svg.addEventListener('pointerup', () => { if (drag && !drag.moved) select(drag.n ? drag.n.id : null); drag = null; });
svg.addEventListener('wheel', ev => { ev.preventDefault(); const r = svg.getBoundingClientRect(); zoomAt(ev.deltaY < 0 ? 1.12 : 1 / 1.12, ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
addEventListener('keydown', ev => { if (ev.key === 'Escape' && M) select(null); });

$('#zi').onclick = () => zoomAt(1.2); $('#zo').onclick = () => zoomAt(1 / 1.2); $('#fit').onclick = fit;
$('#relayout').onclick = () => { if (M) { layout(M); draw(); fit(); } };
$('#q').oninput = () => M && applyFilters();
$('#filters').onchange = ev => { const k = ev.target.dataset.k; ev.target.checked ? hidden.delete(k) : hidden.add(k); applyFilters(); };
$('#right').onclick = ev => {
  const f = ev.target.closest('[data-focus]'); if (f) return focusNode(f.dataset.focus);
  if (ev.target.closest('[data-back]')) select(null);
};

/* ---------- optional AI review (any OpenAI-compatible endpoint) ---------- */
const AIP = {
  pollinations: { url: 'https://text.pollinations.ai/openai', model: 'openai' },
  ollama: { url: 'http://localhost:11434/v1', model: 'llama3.2' }, // needs OLLAMA_ORIGINS=* when opened from file://
  groq: { url: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  custom: { url: '', model: '' },
};
const store = { get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
function aiPreset() { const p = AIP[$('#aip').value]; $('#aiurl').value = p.url; $('#aimodel').value = p.model; store.set('cl.aip', $('#aip').value); }
$('#aip').value = store.get('cl.aip') || 'pollinations'; aiPreset();
$('#aip').onchange = aiPreset;
$('#aikey').value = store.get('cl.aikey');
$('#aigo').onclick = async () => {
  if (!M) return setStatus('Analyze something first.', true);
  const b = $('#aigo'), base = $('#aiurl').value.trim().replace(/\/$/, ''), key = $('#aikey').value.trim();
  if (!/^https?:\/\//.test(base)) return setStatus('Enter a valid base URL.', true);
  store.set('cl.aikey', key); b.disabled = true; b.textContent = '⏳ Thinking…';
  const file = sel && M.files.find(f => f.path === sel), node = file && M.byId[sel]; // file node selected → review that file
  const data = node ? {
    file: file.path, kind: node.kind, dependsOn: M.edges.filter(e => e.from === sel).map(e => e.to), usedBy: M.edges.filter(e => e.to === sel).map(e => e.from),
    issues: node.issues.map(i => i.title), code: file.text.slice(0, 4000), // ponytail: first 4000 chars only
  } : {
    summary: summary(M), score: M.score,
    nodes: M.nodes.slice(0, 120).map(n => ({ id: n.id, kind: n.kind, loc: n.loc, usedBy: n.fi, dependsOn: n.fo })),
    edges: M.edges.slice(0, 200).map(e => `${e.from} -> ${e.to}${e.cycle ? ' (cycle)' : ''}`),
    findings: M.findings.map(f => `${f.sev}: ${f.title} — ${f.detail}`),
  };
  try {
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify({ model: $('#aimodel').value.trim(), messages: [
        { role: 'system', content: 'You are a senior software architect reviewing a dependency graph extracted by a static tool. Be concrete and concise. Use plain text, no markdown tables.' },
        { role: 'user', content: (node ? 'Given this file (code truncated) and its place in the graph, explain what it does, its responsibilities, risks, and up to 3 concrete improvements.' : 'Given this analysis JSON, give: 1) a 3-sentence explanation of the architecture, 2) the top 5 risks, 3) up to 5 specific refactoring suggestions naming files.') + '\n\n' + JSON.stringify(data) },
      ] }),
    });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 160)}`);
    const out = (await r.json()).choices?.[0]?.message?.content || '(empty response)';
    if (node) node.ai = out; else M.ai = out;
    select(sel); setStatus(node ? 'AI review added to the selected node.' : 'AI review added to the overview panel.');
  } catch (e) { setStatus('AI request failed: ' + e.message + (/Failed to fetch/.test(e.message) ? ' (network/CORS — for Ollama set OLLAMA_ORIGINS=*)' : ''), true); }
  b.disabled = false; b.textContent = '✨ Explain with AI';
};

/* ---------- export ---------- */
function download(name, type, data) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
$('#expsvg').onclick = () => {
  if (!M) return; const b = bbox(), r = svg.cloneNode(true), p = 40;
  r.querySelector('#vp').removeAttribute('transform');
  [...r.querySelectorAll('*')].filter(e => e.style && e.style.display === 'none').forEach(e => e.remove());
  r.querySelectorAll('.dim').forEach(e => e.classList.remove('dim'));
  r.setAttribute('viewBox', `${b.x0 - p} ${b.y0 - p} ${b.w + 2 * p} ${b.h + 2 * p}`);
  r.setAttribute('width', b.w + 2 * p); r.setAttribute('height', b.h + 2 * p); r.setAttribute('font-family', 'Inter,system-ui,sans-serif');
  const bg = el('rect', { x: b.x0 - p, y: b.y0 - p, width: b.w + 2 * p, height: b.h + 2 * p, fill: '#0b1020' });
  r.insertBefore(bg, r.querySelector('#vp'));
  download('codelens.svg', 'image/svg+xml', new XMLSerializer().serializeToString(r));
};
$('#expjson').onclick = () => M && download('codelens.json', 'application/json', JSON.stringify({
  score: M.score, summary: summary(M), findings: M.findings,
  nodes: M.nodes.map(n => ({ id: n.id, label: n.label, kind: n.kind, loc: n.loc, usedBy: n.fi, dependsOn: n.fo })),
  edges: M.edges.map(e => ({ from: e.from, to: e.to, type: e.type, cycle: !!e.cycle })),
}, null, 2));

/* ---------- inputs ---------- */
const setStatus = (t, err) => { const s = $('#status'); s.textContent = t; s.className = 'status' + (err ? ' err' : ''); };
function run(files) {
  if (!files.length) return setStatus('Nothing to analyze — paste some code first.', true);
  try { M = analyze(files); } catch (e) { return setStatus('Analysis failed: ' + e.message, true); }
  sel = null; filters(); $('#empty').style.display = 'none'; draw(); fit();
}
$('#analyze').onclick = () => run(parseFiles($('#src').value));
$('#clear').onclick = () => { $('#src').value = ''; };

async function gj(u) {
  const r = await fetch(u);
  if (r.status === 403 || r.status === 429) throw new Error('GitHub API rate limit hit (60 req/h unauthenticated). Try again later.');
  if (!r.ok) throw new Error(`GitHub ${r.status}: repo not found or private`);
  return r.json();
}
async function loadGitHub(input) {
  const parts = input.trim().replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/\.git$/, '').split('/');
  const [o, r] = parts, branch0 = parts[2] === 'tree' ? parts.slice(3).join('/') : '';
  if (!/^[\w.-]+$/.test(o || '') || !/^[\w.-]+$/.test(r || '')) throw new Error('Use owner/repo or a github.com URL');
  const branch = branch0 || (await gj(`https://api.github.com/repos/${o}/${r}`)).default_branch;
  const tree = await gj(`https://api.github.com/repos/${o}/${r}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const SRC = /\.(jsx?|tsx?|mjs|cjs|py|go|java|kt|vue|svelte|c|h|cpp|hpp)$/i;
  const SKIPP = /(^|\/)(node_modules|dist|build|vendor|__pycache__|coverage|docs?|examples?)\/|\.min\.|\.d\.ts$|\.(test|spec)\./i;
  const all = tree.tree.filter(t => t.type === 'blob' && SRC.test(t.path) && !SKIPP.test(t.path) && (t.size || 0) < 150000)
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : 1));
  const pick = all.slice(0, 80), files = [];
  for (let i = 0; i < pick.length; i += 8) {
    setStatus(`Fetching ${Math.min(i + 8, pick.length)}/${pick.length} files…`);
    files.push(...await Promise.all(pick.slice(i, i + 8).map(async t => {
      const res = await fetch(`https://raw.githubusercontent.com/${o}/${r}/${encodeURIComponent(branch)}/${t.path.split('/').map(encodeURIComponent).join('/')}`);
      return res.ok ? { path: t.path, text: await res.text() } : null;
    })));
  }
  return { files: files.filter(Boolean), total: all.length, name: `${o}/${r}@${branch}`, truncated: tree.truncated };
}
$('#ghgo').onclick = async () => {
  const b = $('#ghgo'); b.disabled = true;
  try {
    setStatus('Reading repository tree…');
    const g = await loadGitHub($('#gh').value);
    if (!g.files.length) throw new Error('No supported source files found (js/ts/py/go/java/kt/c/cpp/vue/svelte).');
    $('#src').value = '';
    run(g.files);
    setStatus(`${g.name}: analyzed ${g.files.length} of ${g.total} source files${g.files.length < g.total ? ' (capped at 80, shallowest first)' : ''}${g.truncated ? '; GitHub truncated the tree' : ''}.`);
  } catch (e) { setStatus(e.message, true); }
  b.disabled = false;
};
$('#gh').addEventListener('keydown', ev => ev.key === 'Enter' && $('#ghgo').click());

const SAMPLE = `// FILE: src/server.js
const express = require('express');
const orders = require('./routes/orders');
const users = require('./routes/users');
const app = express();
app.use('/orders', orders);
app.use('/users', users);
app.listen(3000);

// FILE: src/routes/orders.js
const router = require('express').Router();
const orderService = require('../services/orderService');
const auth = require('../middleware/auth');
router.get('/', auth, async (req, res) => res.json(await orderService.list()));
router.post('/', auth, async (req, res) => res.json(await orderService.create(req.body)));
module.exports = router;

// FILE: src/routes/users.js
const router = require('express').Router();
const userService = require('../services/userService');
router.get('/:id', async (req, res) => res.json(await userService.get(req.params.id)));
module.exports = router;

// FILE: src/middleware/auth.js
const userService = require('../services/userService');
module.exports = async (req, res, next) => { req.user = await userService.verify(req.headers.authorization); next(); };

// FILE: src/services/orderService.js
const db = require('../db/orders');
const bus = require('../events/bus');
const userService = require('./userService');
const { fmt } = require('../utils/format');
async function create(o) { const saved = await db.insert(o); bus.publish('order.created', saved); return fmt(saved); }
async function list() { return (await db.all()).map(fmt); }
module.exports = { create, list };

// FILE: src/services/userService.js
const db = require('../db/users');
const orderService = require('./orderService');
const jwt = require('jsonwebtoken');
const SECRET = "supersecretvalue123";
async function get(id) { return db.byId(id); }
async function verify(h) { return jwt.verify(h, SECRET); }
module.exports = { get, verify };

// FILE: src/db/orders.js
const { Pool } = require('pg');
const pool = new Pool();
exports.insert = o => pool.query('INSERT INTO orders VALUES ($1)', [o]);
exports.all = () => pool.query('SELECT * FROM orders');

// FILE: src/db/users.js
const { Pool } = require('pg');
const pool = new Pool();
exports.byId = id => pool.query('SELECT * FROM users WHERE id=$1', [id]);

// FILE: src/events/bus.js
const { Kafka } = require('kafkajs');
const kafka = new Kafka({ brokers: ['localhost:9092'] });
exports.publish = (topic, msg) => kafka.producer().send({ topic, messages: [{ value: JSON.stringify(msg) }] });

// FILE: src/ui/Dashboard.jsx
import React, { useState } from 'react';
import { all } from '../db/orders';
import { fmt } from '../utils/format';
export default function Dashboard() { const [rows] = useState([]); return null; }

// FILE: src/utils/format.js
exports.fmt = o => ({ ...o, label: String(o.id) });
`;
$('#sample').onclick = () => { $('#src').value = SAMPLE; run(parseFiles(SAMPLE)); };

addEventListener('resize', () => M && fit());
$('#sample').click();
