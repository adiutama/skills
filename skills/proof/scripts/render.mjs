#!/usr/bin/env node
// Render a proof source (proof.md) into one self-contained proof.html.
// Node 18+, built-ins only. Usage: node render.mjs <dir>/proof.md [--out <file>]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MERMAID_CDN = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
export const CELL_TYPES = ['explain', 'code', 'run', 'request', 'screenshot', 'video', 'diagram'];
const COLLAPSE_AFTER = 30;
const IMAGE_BUDGET = 5 * 1024 * 1024;
const STATUS = { '✅': 'proven', '⚠️': 'not verified', '⚠': 'not verified', '❌': 'broken' };
const STATUS_WORDS = { proven: '✅', 'not verified': '⚠️', unverified: '⚠️', broken: '❌' };

export class ProofError extends Error {}

// ---------- escaping and inline Markdown ----------

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(url) {
  const u = url.trim();
  if (/^(https?:|mailto:|#|\.{0,2}\/|[\w.-]+(\/|$))/i.test(u) && !/^\s*(javascript|data|vbscript):/i.test(u)) return u;
  return '#';
}

export function inline(text) {
  // Code spans first, so nothing inside them is formatted.
  return String(text ?? '')
    .split(/(`[^`]+`)/)
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
      let s = esc(part);
      s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${esc(safeHref(u.replace(/&amp;/g, '&')))}">${t}</a>`);
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
      s = s.replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
      return s;
    })
    .join('');
}

// Block Markdown: paragraphs, ### headings, lists, quotes, pipe tables, fenced code.
export function markdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para.length = 0;
  };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^(`{3,}|~{3,})\s*([\w+-]*)/);
    if (fence) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(preBlock(body, { lang: fence[2] }));
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); const n = Math.min(6, h[1].length + 2); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) item += ' ' + lines[i++].trim();
        items.push(`<li>${inline(item)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${markdown(q.join('\n'))}</blockquote>`);
      continue;
    }
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      flush();
      const row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(row(lines[i++]));
      out.push(`<div class="table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`);
      continue;
    }
    para.push(line.trim());
    i++;
  }
  flush();
  return out.join('\n');
}

// A <pre> whose lines wrap, optionally numbered from `start`, collapsed after COLLAPSE_AFTER lines.
function preBlock(lines, { lang = '', start = null, cls = '' } = {}) {
  while (lines.length && !lines[lines.length - 1].trim()) lines = lines.slice(0, -1);
  const long = lines.length > COLLAPSE_AFTER;
  const body = lines
    .map((l, k) => {
      const n = start != null ? ` data-n="${start + k}"` : '';
      const more = long && k >= COLLAPSE_AFTER ? ' more' : '';
      return `<span class="l${more}"${n}>${esc(l) || ' '}</span>`;
    })
    .join('');
  const pre = `<pre class="${[cls, start != null ? 'numbered' : '', long ? 'collapsed' : ''].filter(Boolean).join(' ')}"${lang ? ` data-lang="${esc(lang)}"` : ''}>${body}</pre>`;
  return long ? `<div class="long">${pre}<button type="button" class="showall" data-total="${lines.length}">Show all ${lines.length} lines</button></div>` : pre;
}

// ---------- parsing ----------

function frontMatter(lines) {
  const meta = {};
  if (lines[0]?.trim() !== '---') return { meta, rest: 0 };
  let i = 1;
  for (; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = lines[i].match(/^([\w-]+)\s*:\s*(.*)$/);
    if (m) meta[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  if (i >= lines.length) throw new ProofError('front matter: no closing ---');
  return { meta, rest: i + 1 };
}

function parseStatusLine(line) {
  const out = {};
  for (const part of line.split(/\s+·\s+/)) {
    const m = part.match(/^\s*(status|source|quote)\s*:\s*(.*)$/i);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

// Only an exact status token counts; anything else (extra words, inherited keys) stays ⚠️.
export function normalizeStatus(s) {
  const v = String(s ?? '').trim();
  if (Object.hasOwn(STATUS, v)) return v === '⚠' ? '⚠️' : v;
  const k = v.toLowerCase();
  return Object.hasOwn(STATUS_WORDS, k) ? STATUS_WORDS[k] : '⚠️';
}

// A screenshot or video argument must be a relative path under assets/; returns it normalized, else null.
export function assetPath(arg) {
  const v = String(arg ?? '').trim();
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v) || /^[\\/]/.test(v) || v.includes('\\')) return null;
  const n = path.posix.normalize(v);
  return n.startsWith('assets/') && !n.split('/').includes('..') ? n : null;
}

// An existing asset must really live inside <baseDir>/assets/ (no symlink out); a missing one passes, to show "not found".
export function insideAssets(baseDir, rel) {
  const file = path.resolve(baseDir, rel);
  if (!fs.existsSync(file)) return true;
  try {
    const root = fs.realpathSync(path.resolve(baseDir, 'assets'));
    return fs.realpathSync(file).startsWith(root + path.sep);
  } catch { return false; }
}

// URL-encode each segment so names like "demo #1.mp4" stay one path.
const urlPath = (rel) => rel.split('/').map(encodeURIComponent).join('/');

// Split fenced blocks out of a cell body: [{lang, lines}] plus the remaining text lines.
function fences(body) {
  const blocks = [];
  const text = [];
  for (let i = 0; i < body.length; i++) {
    const f = body[i].match(/^(`{3,}|~{3,})\s*([\w+-]*)/);
    if (!f) { text.push(body[i]); continue; }
    const lines = [];
    i++;
    while (i < body.length && !body[i].startsWith(f[1])) lines.push(body[i++]);
    blocks.push({ lang: f[2], lines });
  }
  return { blocks, text: text.join('\n').trim() };
}

export function parse(source) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const { meta, rest } = frontMatter(lines);
  const sections = [];
  let current = { kind: 'intro', title: '', items: [] };
  sections.push(current);
  let loose = [];
  const flushLoose = () => {
    const t = loose.join('\n').trim();
    if (t) current.items.push({ type: 'explain', arg: '', body: loose.slice(), loose: true });
    loose = [];
  };
  for (let i = rest; i < lines.length; i++) {
    const line = lines[i];
    const claim = line.match(/^##\s+Claim\s+(\d+)\s*[·:.\-—]\s*(.+)$/i);
    const heading = !claim && line.match(/^##\s+(.+)$/);
    if (claim || heading) {
      flushLoose();
      if (claim) {
        current = { kind: 'claim', n: Number(claim[1]), title: claim[2].trim(), items: [] };
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (/^\s*status\s*:/i.test(lines[j] ?? '')) {
          const st = parseStatusLine(lines[j]);
          current.status = normalizeStatus(st.status);
          current.source = st.source || 'inferred';
          if (st.quote) current.quote = st.quote.replace(/^(["“])(.*)(["”])$/, '$2');
          i = j;
        } else {
          current.status = '⚠️';
          current.source = 'inferred';
        }
      } else {
        current = { kind: 'section', title: heading[1].trim(), items: [] };
      }
      sections.push(current);
      continue;
    }
    const open = line.match(/^:::\s*(\w+)\s*(.*)$/);
    if (open) {
      flushLoose();
      const type = open[1].toLowerCase();
      if (!CELL_TYPES.includes(type)) throw new ProofError(`line ${i + 1}: unknown cell type "${open[1]}" (use ${CELL_TYPES.join(', ')})`);
      const body = [];
      let inFence = null;
      let j = i + 1;
      for (; j < lines.length; j++) {
        const f = lines[j].match(/^(`{3,}|~{3,})/);
        if (inFence) { if (f && lines[j].startsWith(inFence)) inFence = null; }
        else if (f) inFence = f[1];
        else if (/^:::\s*$/.test(lines[j])) break;
        body.push(lines[j]);
      }
      if (j >= lines.length) throw new ProofError(`line ${i + 1}: cell "${type}" has no closing :::`);
      current.items.push({ type, arg: open[2].trim(), body, line: i + 1 });
      i = j;
      continue;
    }
    loose.push(line);
  }
  flushLoose();

  // Ids: claim N → C<N>.<k>; everything outside claims counts as claim 0.
  const counters = {};
  for (const s of sections) {
    const key = s.kind === 'claim' ? s.n : 0;
    for (const it of s.items) {
      counters[key] = (counters[key] || 0) + 1;
      it.id = `C${key}.${counters[key]}`;
    }
  }
  const claims = sections.filter((s) => s.kind === 'claim');
  const seen = new Set();
  for (const c of claims) {
    if (seen.has(c.n)) throw new ProofError(`claim ${c.n} appears twice`);
    seen.add(c.n);
  }
  return { meta, sections, claims };
}

// ---------- labels used in the feedback message ----------

function clip(s, n = 60) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

export function cellLabel(cell) {
  const { blocks, text } = fences(cell.body);
  switch (cell.type) {
    case 'code': return `code · \`${cell.arg}\``;
    case 'run': return `run · \`${clip(cell.arg)}\``;
    case 'request': return `request · ${clip(cell.arg)}`;
    case 'screenshot':
    case 'video': return `${cell.type} · ${clip(text.split('\n')[0] || path.basename(cell.arg))}`;
    case 'diagram': return `diagram${blocks[0]?.lang ? ` · ${blocks[0].lang}` : ''}`;
    default: return cell.loose ? 'text' : 'explain';
  }
}

// Pure: also injected into the page, so the message format has one source.
export function compileFeedback(proof, commit, general, items) {
  const out = [`Feedback on proof \`${proof}\` @ ${commit}`, ''];
  const g = String(general ?? '').trim();
  if (g) out.push(`Overall: ${g.replace(/\n/g, '\n  ')}`, '');
  for (const it of items) {
    const c = String(it.comment ?? '').trim();
    if (!c) continue;
    const head = it.label ? `**${it.id}** (${it.label})` : `**${it.id}**`;
    out.push(`- ${head}: ${c.replace(/\n/g, '\n  ')}`);
  }
  while (out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

// ---------- images ----------

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function shrink(file) {
  // Downscale to a JPEG ≤1400px wide with whatever tool exists; null when none does.
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'proof-')), 'img.jpg');
  const tries = [
    ['ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', "scale='min(1400,iw)':-2", '-q:v', '5', out]],
    ['sips', ['-Z', '1400', '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', file, '--out', out]],
  ];
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, args, { stdio: 'ignore' });
    if (r.status === 0 && fs.existsSync(out)) return fs.readFileSync(out);
  }
  return null;
}

function loadImages(sections, baseDir, warn) {
  const imgs = [];
  for (const s of sections) for (const it of s.items) if (it.type === 'screenshot') {
    const rel = assetPath(it.arg);
    if (!rel || !insideAssets(baseDir, rel)) { warn(`${it.id}: invalid path (must be under assets/): ${it.arg}`); it.invalid = true; continue; }
    const file = path.resolve(baseDir, rel);
    const mime = MIME[path.extname(file).toLowerCase()];
    if (!fs.existsSync(file)) { warn(`${it.id}: image not found: ${it.arg}`); it.missing = true; continue; }
    if (!mime) { warn(`${it.id}: not an image type: ${it.arg}`); it.missing = true; continue; }
    imgs.push({ it, file, mime, data: fs.readFileSync(file) });
  }
  let total = imgs.reduce((n, x) => n + x.data.length, 0);
  if (total > IMAGE_BUDGET) {
    for (const x of [...imgs].sort((a, b) => b.data.length - a.data.length)) {
      if (total <= IMAGE_BUDGET || x.mime === 'image/svg+xml') continue;
      const small = shrink(x.file);
      if (small && small.length < x.data.length) { total -= x.data.length - small.length; x.data = small; x.mime = 'image/jpeg'; }
    }
    if (total > IMAGE_BUDGET) warn(`images total ${(total / 1048576).toFixed(1)} MB after downscaling (budget 5 MB)`);
  }
  for (const x of imgs) x.it.dataUri = `data:${x.mime};base64,${x.data.toString('base64')}`;
}

// ---------- HTML ----------

function commentBox(id, label) {
  return `<div class="comment" data-id="${esc(id)}" data-label="${esc(label)}"><button type="button" class="ctoggle" aria-expanded="false">Comment</button><textarea rows="3" placeholder="Comment on ${esc(id)}" hidden></textarea></div>`;
}

function renderCell(cell, baseDir, warn) {
  const { blocks, text } = fences(cell.body);
  const label = cellLabel(cell);
  let inner = '';
  let argHtml = '';
  switch (cell.type) {
    case 'explain':
      inner = markdown(cell.body.join('\n'));
      break;
    case 'code': {
      argHtml = `<code class="arg">${esc(cell.arg)}</code>`;
      const start = Number((cell.arg.match(/:(\d+)/) || [])[1]) || null;
      inner = (text ? markdown(text) : '') + blocks.map((b) => preBlock(b.lines, { lang: b.lang, start })).join('');
      break;
    }
    case 'run':
      argHtml = `<code class="arg">$ ${esc(cell.arg)}</code>`;
      inner = (text ? markdown(text) : '') + blocks.map((b) => preBlock(b.lines, { lang: b.lang, cls: 'out' })).join('');
      break;
    case 'request':
      argHtml = `<span class="arg">${esc(cell.arg)}</span>`;
      inner = (text ? markdown(text) : '') + blocks.map((b) => preBlock(b.lines, { lang: b.lang })).join('');
      break;
    case 'screenshot':
      argHtml = `<code class="arg">${esc(cell.arg)}</code>`;
      inner = cell.invalid
        ? `<p class="missing">Invalid path, must be under assets/: <code>${esc(cell.arg)}</code></p>`
        : cell.missing
        ? `<p class="missing">Image not found at render: <code>${esc(cell.arg)}</code></p>`
        : `<figure><img src="${cell.dataUri}" alt="${esc(text.split('\n')[0] || cell.arg)}" loading="lazy"></figure>`;
      if (text) inner += `<div class="caption">${markdown(text)}</div>`;
      break;
    case 'video': {
      argHtml = `<code class="arg">${esc(cell.arg)}</code>`;
      const rel = assetPath(cell.arg);
      if (!rel || !insideAssets(baseDir, rel)) {
        warn(`${cell.id}: invalid path (must be under assets/): ${cell.arg}`);
        inner = `<p class="missing">Invalid path, must be under assets/: <code>${esc(cell.arg)}</code></p>`;
        if (text) inner += `<div class="caption">${markdown(text)}</div>`;
        break;
      }
      const src = esc(urlPath(rel));
      const exists = fs.existsSync(path.resolve(baseDir, rel));
      if (!exists) warn(`${cell.id}: video not found: ${cell.arg}`);
      inner = `<figure><video controls preload="metadata" playsinline src="${src}"><a href="${src}">Open the video</a></video></figure><p class="fallback"><a href="${src}">Open ${esc(path.basename(rel))}</a>${exists ? '' : ' · <span class="missing">file not found at render</span>'}</p>`;
      if (text) inner += `<div class="caption">${markdown(text)}</div>`;
      break;
    }
    case 'diagram':
      inner = blocks.map((b) => {
        if (b.lang === 'mermaid') return `<div class="mermaid-wrap"><pre class="mermaid">${esc(b.lines.join('\n'))}</pre></div>`;
        if (b.lang === 'svg') return `<figure><img src="data:image/svg+xml;base64,${Buffer.from(b.lines.join('\n')).toString('base64')}" alt="diagram"></figure>`;
        return preBlock(b.lines, { lang: b.lang });
      }).join('');
      if (!blocks.length && /^\s*<svg[\s>]/.test(text)) inner = `<figure><img src="data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}" alt="diagram"></figure>`;
      else if (text) inner += markdown(text);
      break;
  }
  const typeName = cell.loose ? 'text' : cell.type;
  return `<section class="cell ${cell.type}" id="${esc(cell.id.replace('.', '-'))}"><header><a class="cid" href="#${esc(cell.id.replace('.', '-'))}">${esc(cell.id)} · ${esc(typeName)}</a>${argHtml}</header><div class="body">${inner}</div>${commentBox(cell.id, label)}</section>`;
}

const STATUS_CLASS = { '✅': 'st-ok', '⚠️': 'st-warn', '❌': 'st-bad' };

export function render(source, { baseDir = '.', warn = () => {} } = {}) {
  const doc = parse(source);
  const { meta, sections, claims } = doc;
  const proof = meta.proof || 'proof';
  const commit = meta.commit || 'unknown';
  const title = meta.title || proof;
  loadImages(sections, baseDir, warn);
  const hasMermaid = sections.some((s) => s.items.some((it) => it.type === 'diagram' && fences(it.body).blocks.some((b) => b.lang === 'mermaid')));

  const counts = { '✅': 0, '⚠️': 0, '❌': 0 };
  for (const c of claims) counts[c.status]++;
  const summary = claims.length
    ? `<ol class="summary">${claims.map((c) => `<li class="${STATUS_CLASS[c.status]}"><a href="#claim-${c.n}"><span class="icon" aria-label="${STATUS[c.status]}">${c.status}</span> <span>${inline(c.title)}</span></a></li>`).join('')}</ol>`
    : '<p class="muted">No claims.</p>';

  const body = sections.map((s) => {
    const cells = s.items.map((it) => renderCell(it, baseDir, warn)).join('\n');
    if (s.kind === 'intro') return cells ? `<div class="intro">${cells}</div>` : '';
    if (s.kind === 'section') return `<section class="part"><h2>${inline(s.title)}</h2>${cells}</section>`;
    const src = s.source || 'inferred';
    const srcHtml = /^inferred/i.test(src)
      ? `<span class="src inferred">inferred — my reading; reject it if wrong</span>`
      : `<span class="src">source: ${inline(src)}</span>`;
    const quote = s.quote ? `<blockquote class="quote">${inline(s.quote)}</blockquote>` : '';
    return `<section class="claim ${STATUS_CLASS[s.status]}" id="claim-${s.n}"><h2><span class="icon" aria-label="${STATUS[s.status]}">${s.status}</span> <span class="cn">Claim ${s.n}</span> ${inline(s.title)}</h2><p class="meta">${STATUS[s.status]} · ${srcHtml}</p>${quote}${commentBox(`Claim ${s.n}`, '')}${cells}</section>`;
  }).join('\n');

  const stamp = [`commit <code>${esc(commit)}</code>`, meta.base && `base <code>${esc(meta.base)}</code>`, meta.created && esc(meta.created)].filter(Boolean).join(' · ');
  const request = meta.request ? `<blockquote class="quote">${inline(meta.request)}</blockquote>` : '';
  const data = JSON.stringify({ proof, commit }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} · proof</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header class="top">
<p class="kicker">Proof · <code>${esc(proof)}</code></p>
<h1>${inline(title)}</h1>
<p class="stamp">${stamp}</p>
${request}
<p class="counts"><span class="ok">✅ ${counts['✅']} proven</span> <span class="warn">⚠️ ${counts['⚠️']} not verified</span> <span class="bad">❌ ${counts['❌']} broken</span></p>
${summary}
<div class="general"><label for="general">General note</label><textarea id="general" rows="3" placeholder="Anything about the whole proof"></textarea><p class="hint">Comment on any claim or cell, then Copy feedback and paste it into the chat.</p></div>
</header>
${body}
</main>
<footer class="bar"><span id="count">0 comments</span> · <button type="button" id="copy">Copy feedback</button><span id="copied" role="status"></span></footer>
<div id="manual" hidden><p>Copy this and paste it into the chat:</p><textarea readonly rows="10"></textarea><button type="button" id="closeManual">Close</button></div>
<script id="proof-data" type="application/json">${data}</script>
<script>
${compileFeedback.toString()}
${CLIENT}
</script>
${hasMermaid ? `<script type="module">
try {
  const { default: mermaid } = await import('${MERMAID_CDN}');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
  await mermaid.run({ querySelector: 'pre.mermaid' });
} catch (e) { /* offline: the source stays visible as code */ }
</script>` : ''}
</body>
</html>
`;
}

const CLIENT = String.raw`
(function () {
  var meta = JSON.parse(document.getElementById('proof-data').textContent);
  var KEY = 'proof:' + meta.proof + '@' + meta.commit;
  var store = {};
  try { store = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { store = {}; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }
  var general = document.getElementById('general');
  var boxes = Array.prototype.slice.call(document.querySelectorAll('.comment'));
  function count() {
    var n = (general.value.trim() ? 1 : 0);
    boxes.forEach(function (b) { if (b.querySelector('textarea').value.trim()) n++; });
    document.getElementById('count').textContent = n + (n === 1 ? ' comment' : ' comments');
  }
  general.value = store.__general || '';
  general.addEventListener('input', function () { store.__general = general.value; save(); count(); });
  boxes.forEach(function (b) {
    var id = b.getAttribute('data-id');
    var ta = b.querySelector('textarea');
    var btn = b.querySelector('.ctoggle');
    function show(on) { ta.hidden = !on; btn.setAttribute('aria-expanded', String(on)); b.classList.toggle('open', on); }
    if (store[id]) { ta.value = store[id]; show(true); b.classList.add('has'); }
    btn.addEventListener('click', function () { show(ta.hidden); if (!ta.hidden) ta.focus(); });
    ta.addEventListener('input', function () { store[id] = ta.value; b.classList.toggle('has', !!ta.value.trim()); save(); count(); });
  });
  document.querySelectorAll('.showall').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var pre = btn.previousElementSibling;
      var on = pre.classList.toggle('collapsed');
      btn.textContent = on ? 'Show all ' + btn.getAttribute('data-total') + ' lines' : 'Show less';
    });
  });
  function message() {
    var items = boxes.map(function (b) {
      return { id: b.getAttribute('data-id'), label: b.getAttribute('data-label'), comment: b.querySelector('textarea').value };
    });
    return compileFeedback(meta.proof, meta.commit, general.value, items);
  }
  var manual = document.getElementById('manual');
  function fallback(text) {
    manual.hidden = false;
    var ta = manual.querySelector('textarea');
    ta.value = text; ta.focus(); ta.select();
  }
  document.getElementById('closeManual').addEventListener('click', function () { manual.hidden = true; });
  document.getElementById('copy').addEventListener('click', function () {
    var text = message();
    var note = document.getElementById('copied');
    try {
      navigator.clipboard.writeText(text).then(function () {
        note.textContent = ' Copied — paste it into the chat';
        setTimeout(function () { note.textContent = ''; }, 4000);
      }, function () { fallback(text); });
    } catch (e) { fallback(text); }
  });
  count();
})();
`;

const CSS = `
:root{--bg:#fff;--fg:#1c1e21;--muted:#5b616b;--line:#dfe2e6;--card:#f6f7f9;--code:#f1f3f5;--accent:#1f5fbf;--ok:#1a7f37;--warn:#9a6700;--bad:#c62828;--okbg:#e9f6ec;--warnbg:#fff6dd;--badbg:#fdecec}
@media (prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e6e8eb;--muted:#a0a6ae;--line:#30343a;--card:#1d2024;--code:#1a1d21;--accent:#7cb3ff;--ok:#5fd17a;--warn:#e3b341;--bad:#ff7b72;--okbg:#14291b;--warnbg:#2d2510;--badbg:#341a1a}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-wrap:anywhere}
main{max-width:860px;margin:0 auto;padding:16px 14px 72px}
a{color:var(--accent)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:12.5px}
:not(pre)>code{background:var(--code);padding:1px 4px;border-radius:4px}
h1{font-size:21px;line-height:1.25;margin:2px 0 6px}
h2{font-size:17px;line-height:1.3;margin:0 0 4px}
h3,h4,h5,h6{font-size:15px;margin:12px 0 4px}
p{margin:6px 0}
.kicker,.stamp,.meta,.muted{color:var(--muted);font-size:13px;margin:2px 0}
blockquote{margin:8px 0;padding:2px 10px;border-left:3px solid var(--line);color:var(--muted)}
.counts{display:flex;flex-wrap:wrap;gap:6px 12px;font-size:13px;font-weight:600;margin:10px 0 4px}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}
.summary{list-style:none;padding:0;margin:6px 0 12px;border:1px solid var(--line);border-radius:8px}
.summary li{border-top:1px solid var(--line)}.summary li:first-child{border-top:0}
.summary a{display:flex;gap:8px;padding:7px 10px;color:var(--fg);text-decoration:none}
.summary a:hover{background:var(--card)}
.general label{display:block;font-weight:600;font-size:13px;margin:8px 0 4px}
.hint{font-size:12px;color:var(--muted);margin:4px 0 0}
textarea{width:100%;font:inherit;font-size:14px;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;resize:vertical}
textarea:focus{outline:2px solid var(--accent);outline-offset:0}
.claim,.part{margin:22px 0 0;padding-top:14px;border-top:2px solid var(--line)}
.claim.st-ok{border-top-color:var(--ok)}.claim.st-warn{border-top-color:var(--warn)}.claim.st-bad{border-top-color:var(--bad)}
.claim h2 .cn{color:var(--muted);font-weight:600}
.src.inferred{color:var(--warn);font-weight:600}
.cell{margin:12px 0;border:1px solid var(--line);border-radius:8px;background:var(--card);min-width:0}
.cell>header{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;padding:6px 10px;border-bottom:1px solid var(--line);font-size:12px}
.cell .cid{color:var(--muted);font-weight:600;text-decoration:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;white-space:nowrap}
.cell .arg{background:none;padding:0;min-width:0}
.cell .body{padding:4px 10px 8px;min-width:0}
.cell.explain .body,.cell.explain>header{background:var(--bg)}
.cell.explain{background:var(--bg)}
pre{margin:8px 0;padding:8px 0;background:var(--code);border:1px solid var(--line);border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;line-height:1.45}
pre .l{display:block;padding:0 10px;min-height:1.45em}
pre.numbered .l{position:relative;padding-left:46px}
pre.numbered .l::before{content:attr(data-n);position:absolute;left:0;width:36px;text-align:right;color:var(--muted);opacity:.8}
pre.out{border-left:3px solid var(--muted)}
pre.collapsed .more{display:none}
.showall,.ctoggle,#copy,#closeManual{font:inherit;font-size:12.5px;color:var(--accent);background:none;border:1px solid var(--line);border-radius:6px;padding:3px 9px;cursor:pointer}
.showall{margin:-2px 0 6px}
figure{margin:8px 0}
img,video{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px;background:var(--code)}
video{width:100%}
.caption,.fallback{font-size:13px;color:var(--muted)}
.caption p{margin:2px 0}
.missing{color:var(--bad)}
.table{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;font-size:13px;margin:8px 0}
th,td{border:1px solid var(--line);padding:4px 8px;text-align:left}
.mermaid-wrap{overflow-x:auto;max-width:100%}
pre.mermaid{padding:8px 10px}
pre.mermaid[data-processed]{background:none;border:0;white-space:normal}
.comment{padding:0 10px 8px}
.claim>.comment{padding:4px 0 0}
.comment.has .ctoggle{border-color:var(--accent);font-weight:600}
.comment textarea{margin-top:6px}
.bar{position:fixed;left:0;right:0;bottom:0;padding:8px 14px;background:var(--bg);border-top:1px solid var(--line);font-size:13px;text-align:center}
#copy{font-weight:600;color:#fff;background:var(--accent);border-color:var(--accent)}
@media (prefers-color-scheme:dark){#copy{color:#0b1220}}
#copied{color:var(--ok)}
#manual{position:fixed;left:8px;right:8px;bottom:52px;padding:10px;background:var(--card);border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.25)}
#manual textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
`;

// ---------- CLI ----------

function main(argv) {
  const args = argv.slice(2);
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    console.log('usage: node render.mjs <dir>/proof.md [--out <file>]   → writes <dir>/proof.html');
    return 0;
  }
  const src = path.resolve(args[0]);
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? path.resolve(args[oi + 1]) : path.join(path.dirname(src), 'proof.html');
  const warnings = [];
  let html;
  try {
    html = render(fs.readFileSync(src, 'utf8'), { baseDir: path.dirname(src), warn: (w) => warnings.push(w) });
  } catch (e) {
    if (e instanceof ProofError || e.code === 'ENOENT') { console.error(`render: ${e.message}`); return 1; }
    throw e;
  }
  fs.writeFileSync(out, html);
  for (const w of warnings) console.error(`warning: ${w}`);
  console.log(out);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
