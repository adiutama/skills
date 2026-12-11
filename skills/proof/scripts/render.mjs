#!/usr/bin/env node
// Render a proof source (proof.md) into one offline proof.html: markdown-it for prose, Shiki for code, at build time.
// Setup once per machine: node render.mjs --setup (libraries go to ~/.agents/proof/deps, outside the skill). Usage: node render.mjs <dir>/proof.md [--out <file>] [--level min|medium|full]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Libraries live outside the skill folder (a skill folder full of node_modules is not discovered):
// <deps> = $PROOF_DEPS or ~/.agents/proof/deps, filled by `node render.mjs --setup`.
const DEPS = process.env.PROOF_DEPS || path.join(os.homedir(), '.agents', 'proof', 'deps');
function setup() {
  fs.mkdirSync(DEPS, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(HERE, f), path.join(DEPS, f));
  fs.writeFileSync(path.join(DEPS, 'load.mjs'), "export { default as MarkdownIt } from 'markdown-it';\nexport { createHighlighter } from 'shiki';\n");
  const r = spawnSync('npm', ['ci', '--silent', '--no-audit', '--no-fund'], { cwd: DEPS, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`render: npm ci failed in ${DEPS}`); process.exit(1); }
  console.log(`render: libraries installed in ${DEPS}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--setup')) { setup(); process.exit(0); }
let MarkdownIt, createHighlighter;
try {
  ({ MarkdownIt, createHighlighter } = await import(pathToFileURL(path.join(DEPS, 'load.mjs')).href));
} catch {
  try {
    ({ default: MarkdownIt } = await import('markdown-it'));
    ({ createHighlighter } = await import('shiki'));
  } catch {
    console.error(`render: libraries missing; run once: node ${path.join(HERE, 'render.mjs')} --setup`);
    process.exit(1);
  }
}

export const CELL_TYPES = ['code', 'run', 'request', 'screenshot', 'video', 'diagram', 'state'];
export const PARTS = { plan: 'Plan', claim: 'Claim', result: 'Result', 'not yet shown': 'Not yet shown', changed: 'Changed from the plan' };
// The walkthrough's sections, in the only order they may appear.
export const WALK = [
  { key: 'idea', title: /^the idea$/i, name: 'The idea' },
  { key: 'record', title: /^one (record|input),? step by step$/i, name: 'One record, step by step' },
  { key: 'where', title: /^where it shows$/i, name: 'Where it shows' },
  { key: 'rules', title: /^the rules$/i, name: 'The rules' },
  { key: 'not', title: /^not in this change$/i, name: 'Not in this change' },
  { key: 'runs', title: /^proof it runs$/i, name: 'Proof it runs' },
];
export const IDEA_PARTS = { before: 'Before', after: 'After', 'what it means': 'What it means' };
export const STEP_PARTS = { did: 'Did', state: 'State after', rule: 'Rule', screen: 'Screen', 'not yet shown': 'Not yet shown' };
export const LEVELS = ['min', 'medium', 'full'];
const COLLAPSE_AFTER = 30;
const IMAGE_BUDGET = 5 * 1024 * 1024;
const LANGS = ['typescript', 'tsx', 'javascript', 'jsx', 'python', 'go', 'rust', 'java', 'kotlin', 'ruby', 'php', 'shellscript', 'fish', 'sql', 'json', 'jsonc', 'yaml', 'toml', 'css', 'scss', 'html', 'xml', 'http', 'diff', 'docker', 'mermaid', 'markdown', 'graphql', 'swift', 'c', 'cpp', 'csharp', 'vue', 'svelte', 'ini'];
const THEMES = { light: 'github-light', dark: 'github-dark' };
const shiki = await createHighlighter({ themes: Object.values(THEMES), langs: LANGS });
const KNOWN = new Set(shiki.getLoadedLanguages());

export class ProofError extends Error {}

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ---------- code ----------

// The Shiki language for a fence tag, or null when it has none ('text' and unknown tags stay plain).
export function langOf(tag) {
  const t = String(tag || '').toLowerCase();
  return t && t !== 'text' && KNOWN.has(t) ? t : null;
}

// A fence tag for a code cell without one, from its path (`src/a.ts:4-9` → ts); '' when unknown.
export function tagOf(file) {
  const p = String(file || '').replace(/:[\d-]*$/, '');
  if (/(^|\/)dockerfile$/i.test(p)) return 'docker';
  const t = path.extname(p).slice(1).toLowerCase();
  return langOf(t) ? t : '';
}

// A <pre> for code or output: highlighted when the language is known, wrapped lines, optional line numbers
// from `start`, collapsed after COLLAPSE_AFTER lines. Never adds or drops a line.
export function codeBlock(text, { lang = '', start = null, cls = '' } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
  const long = lines.length > COLLAPSE_AFTER;
  const l = langOf(lang);
  const diff = l === 'diff';
  const html = shiki.codeToHtml(lines.join('\n'), {
    lang: l || 'text',
    themes: THEMES,
    defaultColor: false,
    tokenizeMaxLineLength: 4000, // a huge line (a minified body) stays plain instead of stalling
    transformers: [{
      pre(node) {
        node.properties.class = ['shiki', 'code', cls, start != null && 'numbered', long && 'collapsed'].filter(Boolean).join(' ');
        delete node.properties.style;
        delete node.properties.tabindex;
        if (lang) node.properties['data-lang'] = String(lang);
      },
      code(node) {
        node.children = node.children.filter((c) => !(c.type === 'text' && c.value === '\n'));
        if (start != null) node.properties.style = `counter-reset:ln ${start - 1}`;
      },
      line(node, n) {
        const src = lines[n - 1] ?? '';
        const add = [];
        if (diff && !/^(\+\+\+|---)( |$)/.test(src)) add.push(src[0] === '+' ? 'add' : src[0] === '-' ? 'del' : '');
        if (long && n > COLLAPSE_AFTER) add.push('more');
        for (const c of add) if (c) this.addClassToHast(node, c);
      },
    }],
  });
  return long ? `<div class="long">${html}<button type="button" class="showall" data-total="${lines.length}">Show all ${lines.length} lines</button></div>` : html;
}

// ---------- assets ----------

// A screenshot, video or image path must be a relative path under assets/; returns it normalized, else null.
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

// A Markdown image src as a file path: markdown-it URL-encodes it ("a b" → "a%20b"), so decode it; assetPath then checks the result.
const srcPath = (src) => { try { return decodeURIComponent(src); } catch { return src; } };

// URL-encode each segment so names like "demo #1.mp4" stay one path.
const urlPath = (rel) => rel.split('/').map(encodeURIComponent).join('/');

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

// Every image the page shows (screenshot cells and Markdown images) → { arg: {uri} | {problem} }, inlined within the budget.
function loadImages(refs, baseDir, warn) {
  const map = {};
  const imgs = [];
  for (const { arg, line } of refs) {
    if (map[arg]) continue;
    const rel = assetPath(arg);
    if (!rel || !insideAssets(baseDir, rel)) { warn(`line ${line}: invalid path (must be under assets/): ${arg}`); map[arg] = { problem: 'invalid' }; continue; }
    const file = path.resolve(baseDir, rel);
    const mime = MIME[path.extname(file).toLowerCase()];
    if (!fs.existsSync(file)) { warn(`line ${line}: image not found: ${arg}`); map[arg] = { problem: 'missing' }; continue; }
    if (!mime) { warn(`line ${line}: not an image type: ${arg}`); map[arg] = { problem: 'missing' }; continue; }
    map[arg] = { file, mime, data: fs.readFileSync(file) };
    imgs.push(map[arg]);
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
  for (const x of imgs) x.uri = `data:${x.mime};base64,${x.data.toString('base64')}`;
  return map;
}

function imageHtml(img, arg, alt) {
  if (img?.uri) return `<img src="${img.uri}" alt="${esc(alt)}" loading="lazy">`;
  return img?.problem === 'invalid'
    ? `<p class="missing">Invalid path, must be under assets/: <code>${esc(arg)}</code></p>`
    : `<p class="missing">Image not found at render: <code>${esc(arg)}</code></p>`;
}

// ---------- prose ----------

function markdown(images) {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false, highlight: (str, lang) => codeBlock(str, { lang }) });
  // Markdown images follow the asset rules too: inlined from assets/, never fetched.
  md.renderer.rules.image = (tokens, idx) => {
    const t = tokens[idx];
    const arg = srcPath(t.attrGet('src') || '');
    return imageHtml(images[arg] || { problem: 'invalid' }, arg, t.content);
  };
  // ==value== marks what a step changed (state tables, the idea's before/after): no space just inside the marks.
  md.inline.ruler.before('emphasis', 'changed', (state, silent) => {
    const { src, pos } = state;
    if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d) return false;
    const end = src.indexOf('==', pos + 2);
    const inner = end > pos + 2 ? src.slice(pos + 2, end) : '';
    if (!inner || /^\s|\s$/.test(inner)) return false;
    if (!silent) {
      state.push('mark_open', 'mark', 1);
      state.push('text', '', 0).content = inner;
      state.push('mark_close', 'mark', -1);
    }
    state.pos = end + 2;
    return true;
  });
  const table = md.renderer.rules.table_open || ((tokens, idx, opts, env, self) => self.renderToken(tokens, idx, opts));
  md.renderer.rules.table_open = (...a) => `<div class="table">${table(...a)}`;
  md.renderer.rules.table_close = () => '</table></div>';
  return md;
}

// ---------- parsing ----------

function frontMatter(lines) {
  const meta = {};
  if (lines[0]?.trim() !== '---') return { meta, rest: 0 };
  let i = 1;
  for (; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = lines[i].match(/^([\w-]+)\s*:\s*(.*)$/);
    if (m) meta[m[1].toLowerCase()] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  if (i >= lines.length) throw new ProofError('front matter: no closing ---');
  return { meta, rest: i + 1 };
}

const fenceOf = (line) => line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1];

// Split a cell body into its fenced blocks and the text around them.
export function fences(body) {
  const blocks = [];
  const text = [];
  for (let i = 0; i < body.length; i++) {
    const f = body[i].match(/^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)/);
    if (!f) { text.push(body[i]); continue; }
    const lines = [];
    i++;
    while (i < body.length && !body[i].trimStart().startsWith(f[1])) lines.push(body[i++]);
    blocks.push({ lang: f[2], lines });
  }
  return { blocks, text: text.join('\n').trim() };
}

// `key: value` lines right under a heading (blank lines before them allowed); returns the last line index they used.
function keyLines(lines, i, keys, into) {
  let j = i + 1;
  while (j < lines.length && !lines[j].trim()) j++;
  while (j < lines.length) {
    const m = lines[j].match(new RegExp(`^(${keys})\\s*:\\s*(.+)$`, 'i'));
    if (!m) break;
    into[m[1].toLowerCase()] = m[2].trim();
    i = j++;
  }
  return i;
}

// proof.md → { meta, preface, abstract, since, walkthrough, chapters[] }. Throws ProofError with a line number on a malformed source.
export function parse(source) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const { meta, rest } = frontMatter(lines);
  const doc = { meta, preface: [], abstract: null, since: null, walkthrough: null, chapters: [] };
  let target = doc.preface;
  let chapter = null;
  let item = null;
  let found = false;
  let walk = null; // the walkthrough while its headings are being read
  let sec = null; // its current ### section
  let step = null; // its current #### step
  let md = [];
  let mdLine = 0;
  const flush = () => {
    if (md.join('\n').trim()) target.push({ kind: 'md', text: md.join('\n'), line: mdLine });
    md = [];
  };
  const fail = (i, msg) => { throw new ProofError(`line ${i + 1}: ${msg}`); };
  const once = (list, key, i, what) => {
    if (list.some((p) => p.key === key)) fail(i, `${what} appears twice`);
    const part = { key, blocks: [], line: i + 1 };
    list.push(part);
    return part.blocks;
  };
  let fence = null;
  for (let i = rest; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (fenceOf(line) && line.trimStart().startsWith(fence)) fence = null;
      md.push(line);
      continue;
    }
    if (fenceOf(line)) { if (!md.length) mdLine = i + 1; fence = fenceOf(line); md.push(line); continue; }
    const open = line.match(/^:::\s*(\w+)\s*(.*)$/);
    if (open) {
      flush();
      const type = open[1].toLowerCase();
      if (!CELL_TYPES.includes(type)) fail(i, `unknown cell type "${open[1]}" (use ${CELL_TYPES.join(', ')})`);
      const body = [];
      let inFence = null;
      let j = i + 1;
      for (; j < lines.length; j++) {
        const f = fenceOf(lines[j]);
        if (inFence) { if (f && lines[j].trimStart().startsWith(inFence)) inFence = null; }
        else if (f) inFence = f;
        else if (/^:::\s*$/.test(lines[j])) break;
        body.push(lines[j]);
      }
      if (j >= lines.length) fail(i, `cell "${type}" has no closing :::`);
      target.push({ kind: 'cell', type, arg: open[2].trim(), body, line: i + 1 });
      i = j;
      continue;
    }
    const h = line.match(/^(#{1,5})\s+(.+?)\s*#*\s*$/);
    if (!h) { if (!md.length) mdLine = i + 1; md.push(line); continue; }
    flush();
    const [level, title] = [h[1].length, h[2]];
    if (level === 1) continue; // "# Index" and the like: the renderer builds the index
    if (level === 2) {
      item = null;
      found = false;
      walk = null;
      const ch = title.match(/^(\d+)\.\s+(.+)$/);
      if (/^abstract$/i.test(title)) { chapter = null; doc.abstract = []; target = doc.abstract; continue; }
      if (/^since your feedback$/i.test(title)) { chapter = null; doc.since = []; target = doc.since; continue; }
      if (/^walkthrough$/i.test(title)) {
        if (doc.walkthrough) fail(i, 'the walkthrough appears twice');
        chapter = null; sec = null; step = null;
        walk = doc.walkthrough = { intro: [], sections: [], line: i + 1 };
        target = walk.intro;
        continue;
      }
      if (!ch) fail(i, `unknown section "## ${title}" (use "## Abstract", "## Since your feedback", "## Walkthrough" or "## <n>. <chapter title>")`);
      const n = Number(ch[1]);
      if (doc.chapters.some((c) => c.n === n)) fail(i, `chapter ${n} appears twice`);
      chapter = { n, title: ch[2], meta: {}, intro: [], screens: [], items: [], found: [], limits: [], line: i + 1 };
      doc.chapters.push(chapter);
      target = chapter.intro;
      i = keyLines(lines, i, 'covers|minutes|at', chapter.meta);
      continue;
    }
    if (walk) {
      if (level === 3) {
        const k = WALK.findIndex((w) => w.title.test(title));
        if (k < 0) fail(i, `unknown walkthrough section "### ${title}" (use, in this order: ${WALK.map((w) => w.name).join(', ')})`);
        const last = walk.sections[walk.sections.length - 1];
        if (last && WALK.findIndex((w) => w.key === last.key) >= k) fail(i, `"### ${title}" is out of order (the walkthrough goes: ${WALK.map((w) => w.name).join(', ')})`);
        sec = { key: WALK[k].key, title, meta: {}, intro: [], parts: [], line: i + 1 };
        walk.sections.push(sec);
        step = null;
        target = sec.intro;
        i = keyLines(lines, i, 'at', sec.meta);
        continue;
      }
      if (!sec) fail(i, `"${h[1]} ${title}" outside a walkthrough section`);
      if (level === 4) {
        step = null;
        if (sec.key === 'idea') {
          const key = title.toLowerCase();
          if (!IDEA_PARTS[key]) fail(i, `unknown part "#### ${title}" in The idea (use Before, After, What it means)`);
          target = once(sec.parts, key, i, `"#### ${title}"`);
          continue;
        }
        if (sec.key === 'record') {
          const st = title.match(/^(\d+)\.\s+(.+)$/);
          if (!st) fail(i, `a step is "#### <n>. <what was done>", not "#### ${title}"`);
          const n = Number(st[1]);
          if (n !== sec.parts.length + 1) fail(i, `step ${n} is out of order (expected step ${sec.parts.length + 1})`);
          step = { key: `step-${n}`, n, title: st[2], meta: {}, intro: [], parts: [], line: i + 1 };
          sec.parts.push(step);
          target = step.intro;
          i = keyLines(lines, i, 'at', step.meta);
          continue;
        }
        if (sec.key === 'rules') {
          const card = { key: title, title, blocks: [], line: i + 1 };
          sec.parts.push(card);
          target = card.blocks;
          continue;
        }
        fail(i, `"#### ${title}" inside "### ${sec.title}" (only The idea, One record and The rules have #### headings)`);
      }
      if (level === 5) {
        if (!step) fail(i, `"##### ${title}" outside a step`);
        const key = title.replace(/:$/, '').trim().toLowerCase();
        if (!STEP_PARTS[key]) fail(i, `unknown step part "##### ${title}" (use Did, State, Rule, Screen or Not yet shown)`);
        target = once(step.parts, key, i, `"##### ${title}" in step ${step.n}`);
        continue;
      }
    }
    if (level === 5) fail(i, `"##### ${title}": only walkthrough steps use #####; use bold text in prose`);
    if (!chapter) fail(i, `"${h[1]} ${title}" outside a chapter`);
    if (level === 3) {
      item = null;
      const it = title.match(/^(\d+)\.(\d+)\s+(.+)$/);
      if (/^screens$/i.test(title)) { target = chapter.screens; continue; }
      if (/^limits (&|and) gaps$/i.test(title)) { target = chapter.limits; continue; }
      if (/^found by the checker$/i.test(title)) { found = true; target = chapter.found; continue; }
      if (!it) fail(i, `unknown heading "### ${title}" (use "### Screens", "### <n>.<k> <item>", "### Found by the checker" or "### Limits & gaps")`);
      if (Number(it[1]) !== chapter.n) fail(i, `item ${it[1]}.${it[2]} sits in chapter ${chapter.n}`);
      const id = `${it[1]}.${it[2]}`;
      if (doc.chapters.some((c) => c.items.some((x) => x.id === id))) fail(i, `item ${id} appears twice`);
      item = { id, title: it[3], found, intro: [], parts: [], line: i + 1 };
      chapter.items.push(item);
      target = item.intro;
      continue;
    }
    // level 4: a part of an item
    if (!item) fail(i, `"#### ${title}" outside an item`);
    const key = title.replace(/:$/, '').trim().toLowerCase();
    if (!PARTS[key]) fail(i, `unknown part "#### ${title}" (use ${Object.values(PARTS).slice(0, 4).join(', ')} or changed:)`);
    const part = { key, blocks: [] };
    item.parts.push(part);
    target = part.blocks;
  }
  flush();
  if (fence) throw new ProofError('a code fence is never closed');
  if (doc.walkthrough) checkWalk(doc.walkthrough);
  return doc;
}

const ITEM_LINK = /\]\(\s*#(?:item-\d+-\d+|ch-\d+)\s*\)/;
const textOf = (blocks) => blocks.map((b) => (b.kind === 'md' ? b.text : b.body.join('\n'))).join('\n');

// A walkthrough holds every section, each step says what was done, the state after it, the rule and its screen (or what was not
// shown live, and why), and each rule card links to the chapter or item that proves it.
function checkWalk(w) {
  const at = (line, msg) => { throw new ProofError(`line ${line}: ${msg}`); };
  for (const s of WALK) if (!w.sections.some((x) => x.key === s.key)) at(w.line, `the walkthrough has no "### ${s.name}"`);
  const get = (key) => w.sections.find((x) => x.key === key);
  const idea = get('idea');
  for (const k of ['before', 'after']) if (!idea.parts.some((p) => p.key === k)) at(idea.line, `The idea has no "#### ${IDEA_PARTS[k]}"`);
  const record = get('record');
  if (!record.parts.length) at(record.line, 'the walkthrough has no step ("#### 1. <what was done>")');
  for (const st of record.parts) {
    const has = (k) => st.parts.some((p) => p.key === k);
    const open = has('not yet shown');
    for (const k of ['did', 'rule']) if (!has(k)) at(st.line, `step ${st.n} has no "##### ${STEP_PARTS[k].split(' ')[0]}"`);
    for (const k of ['state', 'screen']) if (!has(k) && !open) at(st.line, `step ${st.n} has no "##### ${STEP_PARTS[k].split(' ')[0]}" (when it could not be done live, say why under "##### Not yet shown")`);
  }
  const rules = get('rules');
  if (!rules.parts.length) at(rules.line, 'The rules has no rule card ("#### <rule>")');
  for (const card of rules.parts) if (!ITEM_LINK.test(textOf(card.blocks))) at(card.line, `rule "${card.title}" links to no chapter or item (add [n.k](#item-n-k) or [chapter n](#ch-n))`);
}

// ---------- feedback ----------

function clip(s, n = 60) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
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

function commentBox(id, label) {
  return `<div class="comment" data-id="${esc(id)}" data-label="${esc(label)}"><button type="button" class="ctoggle" aria-expanded="false">Comment on ${esc(id)}</button><textarea rows="3" placeholder="Comment on ${esc(id)}" hidden></textarea></div>`;
}

// ---------- HTML ----------

const seconds = (at) => {
  const p = String(at || '').trim().split(':').map(Number);
  return p.length && p.every((x) => Number.isFinite(x)) ? p.reduce((s, x) => s * 60 + x, 0) : null;
};

// A replay holding a <placeholder> (a session id, an id to fill) can't be run as written; a shell redirect (`< f`, `<<EOF`) is fine.
const PLACEHOLDER = /<([a-z][\w-]*(?: [\w-]+)*)>/i;

function renderCell(cell, ctx) {
  const { blocks, text } = fences(cell.body);
  const ph = (cell.type === 'run' || cell.type === 'request') && cell.arg.match(PLACEHOLDER);
  if (ph) ctx.warn(`line ${cell.line}: the replay holds a placeholder (${ph[0]}); write it so it runs as written, or as numbered manual steps`);
  const caption = text ? `<div class="caption">${ctx.md.render(text)}</div>` : '';
  const box = (label, inner) => `<figure class="cell ${cell.type}"><figcaption class="label">${label}</figcaption>${inner}</figure>`;
  switch (cell.type) {
    case 'code': {
      const start = Number((cell.arg.match(/:(\d+)/) || [])[1]) || null;
      return box(`<code>${esc(cell.arg)}</code>`, (text ? ctx.md.render(text) : '') + blocks.map((b) => codeBlock(b.lines.join('\n'), { lang: b.lang || tagOf(cell.arg), start })).join(''));
    }
    case 'run':
      return box(`<code>$ ${esc(cell.arg)}</code>`, (text ? ctx.md.render(text) : '') + blocks.map((b) => codeBlock(b.lines.join('\n'), { lang: b.lang, cls: 'out' })).join(''));
    case 'request':
      return box(esc(cell.arg), (text ? ctx.md.render(text) : '') + blocks.map((b) => codeBlock(b.lines.join('\n'), { lang: b.lang || 'http' })).join(''));
    case 'screenshot':
      return `<figure class="shot">${imageHtml(ctx.images[cell.arg], cell.arg, text.split('\n')[0] || cell.arg)}${caption}</figure>`;
    case 'video': {
      const rel = assetPath(cell.arg);
      if (!rel || !insideAssets(ctx.baseDir, rel)) {
        ctx.warn(`line ${cell.line}: invalid path (must be under assets/): ${cell.arg}`);
        return `<figure class="shot"><p class="missing">Invalid path, must be under assets/: <code>${esc(cell.arg)}</code></p>${caption}</figure>`;
      }
      return `<figure class="shot">${videoHtml(rel, ctx)}${caption}</figure>`;
    }
    case 'state': {
      for (const w of unredacted(cell.body)) ctx.warn(`line ${cell.line}: state column "${w}" holds a value; write it as ‹redacted›`);
      const body = ctx.md.render(cell.body.join('\n'));
      const legend = body.includes('<mark>') ? '<p class="legend"><mark>marked</mark> = changed by this step</p>' : '';
      return box(cell.arg ? `state · ${esc(cell.arg)}` : 'state', body + legend);
    }
    case 'diagram': {
      const inner = blocks.map((b) => {
        if (b.lang === 'svg') return `<img src="data:image/svg+xml;base64,${Buffer.from(b.lines.join('\n')).toString('base64')}" alt="diagram">`;
        return codeBlock(b.lines.join('\n'), { lang: b.lang });
      }).join('');
      const label = blocks.some((b) => b.lang === 'mermaid') ? 'diagram · mermaid source' : 'diagram';
      return box(label, inner + (text ? ctx.md.render(text) : ''));
    }
  }
  return '';
}

// Columns of a state table that hold secrets by their name; a value in one that is not ‹redacted› (or empty) is a leak.
const SECRET_COL = /token|secret|password|passwd|api[ _-]?key|cookie|authorization|session/i;
export function unredacted(body) {
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/^==|==$/g, '').replace(/^`|`$/g, '').trim());
  const out = new Set();
  let head = null;
  for (const l of body) {
    if (!/^\s*\|/.test(l)) { head = null; continue; }
    if (!head) { head = cells(l); continue; }
    if (/^[\s|:-]+$/.test(l)) continue;
    cells(l).forEach((v, k) => { if (SECRET_COL.test(head[k] || '') && v && !/^(‹redacted›|-|—|null)$/i.test(v)) out.add(head[k]); });
  }
  return [...out];
}

function videoHtml(rel, ctx, id = '') {
  const src = esc(urlPath(rel));
  const exists = fs.existsSync(path.resolve(ctx.baseDir, rel));
  if (!exists) ctx.warn(`video not found: ${rel}`);
  return `<video${id ? ` id="${id}"` : ''} controls preload="metadata" playsinline src="${src}"><a href="${src}">Open the video</a></video><p class="fallback"><a href="${src}">Open ${esc(path.basename(rel))}</a>${exists ? '' : ' · <span class="missing">file not found at render</span>'}</p>`;
}

const blocksHtml = (blocks, ctx) => blocks.map((b) => (b.kind === 'md' ? ctx.md.render(b.text) : renderCell(b, ctx))).join('\n');

function words(blocks) {
  return blocks.reduce((n, b) => n + (b.kind === 'md' ? b.text : b.body.join(' ')).split(/\s+/).filter(Boolean).length, 0);
}
const allBlocks = (ch) => [...ch.intro, ...ch.screens, ...ch.items.flatMap((it) => [...it.intro, ...it.parts.flatMap((p) => p.blocks)]), ...ch.found, ...ch.limits];

// Reading time: the chapter's own estimate, else ~200 words a minute plus half a minute per screen.
export function minutes(ch) {
  if (Number(ch.meta.minutes) > 0) return Number(ch.meta.minutes);
  const b = allBlocks(ch);
  const shots = b.filter((x) => x.kind === 'cell' && x.type === 'screenshot').length;
  return Math.max(1, Math.round(words(b) / 200 + shots * 0.5));
}

// progress.md → the set of chapter numbers the user has read ("- chapter 2: read 2026-12-08").
export function readChapters(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/^\s*[-*]?\s*chapter\s+(\d+)\s*:\s*read\b/gim)) out.add(Number(m[1]));
  return out;
}

function tourHtml(doc, ctx) {
  const rel = assetPath(doc.meta.video);
  if (!rel || !insideAssets(ctx.baseDir, rel)) {
    ctx.warn(`front matter video: invalid path (must be under assets/): ${doc.meta.video}`);
    return `<section class="tour"><p class="missing">Invalid path, must be under assets/: <code>${esc(doc.meta.video)}</code></p></section>`;
  }
  const walk = doc.walkthrough ? doc.walkthrough.sections.flatMap((s) => [s, ...(s.key === 'record' ? s.parts : [])]) : [];
  const marks = [...walk.map((x) => [x.meta.at, x.n ? `Step ${x.n}. ${x.title}` : x.title]), ...doc.chapters.map((ch) => [ch.meta.at, `${ch.n}. ${ch.title}`])]
    .filter(([at]) => seconds(at) != null)
    .map(([at, label]) => `<li><a href="#tour" data-seek="${seconds(at)}">▶ ${esc(at)}</a> ${ctx.md.renderInline(label)}</li>`).join('');
  return `<section class="tour" aria-label="Narrated tour">${videoHtml(rel, ctx, 'tour')}${marks ? `<ol class="marks">${marks}</ol>` : ''}</section>`;
}

const seekHtml = (at, ctx) => (ctx.tour && seconds(at) != null ? ` <a class="seek" href="#tour" data-seek="${seconds(at)}">▶ ${esc(at)}</a>` : '');
const WALK_ID = { idea: 'wt-idea', record: 'wt-record', where: 'wt-where', rules: 'wt-rules', not: 'wt-not', runs: 'wt-runs' };

function stepHtml(st, total, ctx) {
  const part = (k) => st.parts.find((p) => p.key === k);
  const box = (k, cls) => (part(k) ? `<div class="spart ${cls}"><p class="plabel">${STEP_PARTS[k]}</p>${blocksHtml(part(k).blocks, ctx)}</div>` : '');
  const left = box('did', 's-did') + box('state', 's-state') + box('rule', 's-rule') + box('not yet shown', 'p-not-yet-shown');
  return `<li class="step" id="step-${st.n}"><p class="scount">Step ${st.n} of ${total}</p><h4>${ctx.md.renderInline(st.title)}${seekHtml(st.meta.at, ctx)}</h4>${blocksHtml(st.intro, ctx)}<div class="sbody"><div class="sleft">${left}</div>${part('screen') ? `<div class="sright">${box('screen', 's-screen')}</div>` : ''}</div>${commentBox(`Step ${st.n}`, clip(st.title))}</li>`;
}

// The walkthrough: the idea, one record step by step, where it shows, the rules, and what is not in it beside proof it runs.
// Without JS the steps are one list; the client script turns it into a stepper (one step at a time, Back / Next).
function walkHtml(w, ctx) {
  const get = (key) => w.sections.find((s) => s.key === key);
  const head = (s) => `<h3 id="${WALK_ID[s.key]}">${ctx.md.renderInline(s.title)}${seekHtml(s.meta.at, ctx)}</h3>${blocksHtml(s.intro, ctx)}`;
  const idea = get('idea');
  const ip = (k) => idea.parts.find((p) => p.key === k);
  const panel = (k) => `<div class="panel ${k}"><p class="plabel">${IDEA_PARTS[k]}</p>${blocksHtml(ip(k).blocks, ctx)}</div>`;
  const record = get('record');
  const steps = record.parts;
  const chips = steps.map((st) => `<a href="#step-${st.n}">${st.n}. ${ctx.md.renderInline(st.title)}</a>`).join('');
  const where = get('where');
  // A gallery tile is a cell and the prose after it (its replay); prose before the first cell stays above the gallery.
  const first = where.intro.findIndex((b) => b.kind === 'cell');
  const lead = first < 0 ? where.intro : where.intro.slice(0, first);
  const tiles = [];
  for (const b of first < 0 ? [] : where.intro.slice(first)) (b.kind === 'cell' ? tiles.push([b]) : tiles[tiles.length - 1].push(b));
  const rules = get('rules');
  const cards = rules.parts.map((c) => `<div class="rcard"><p class="rname">${ctx.md.renderInline(c.title)}</p>${blocksHtml(c.blocks, ctx)}</div>`).join('');
  const side = (s) => `<div class="panel" id="${WALK_ID[s.key]}-box"><h3 id="${WALK_ID[s.key]}">${ctx.md.renderInline(s.title)}${seekHtml(s.meta.at, ctx)}</h3>${blocksHtml(s.intro, ctx)}</div>`;
  return `<section class="walkthrough" id="walkthrough" aria-label="Walkthrough">
<h2>Walkthrough</h2>
${blocksHtml(w.intro, ctx)}
<section class="wsec idea">${head(idea)}<div class="two">${panel('before')}${panel('after')}</div>${ip('what it means') ? `<div class="means">${blocksHtml(ip('what it means').blocks, ctx)}</div>` : ''}</section>
<section class="wsec stepper">${head(record)}<nav class="stepnav" aria-label="Steps">${chips}</nav><ol class="steps">${steps.map((st) => stepHtml(st, steps.length, ctx)).join('\n')}</ol><p class="stepbtns" hidden><button type="button" data-go="-1">← Back</button> <span class="stepcount">Step 1 of ${steps.length}</span> <button type="button" data-go="1">Next →</button></p></section>
<section class="wsec where"><h3 id="wt-where">${ctx.md.renderInline(where.title)}${seekHtml(where.meta.at, ctx)}</h3>${blocksHtml(lead, ctx)}${tiles.length ? `<div class="gallery">${tiles.map((t) => `<div class="tile">${blocksHtml(t, ctx)}</div>`).join('')}</div>` : ''}</section>
<section class="wsec rules">${head(rules)}<div class="rcards">${cards}</div></section>
<section class="wsec two">${side(get('not'))}${side(get('runs'))}</section>
${commentBox('Walkthrough', 'the walkthrough as a whole')}
<nav class="chend"><a href="#index">Index and chapters ↓</a></nav>
</section>`;
}

const walkBlocks = (w) => (w ? [...w.intro, ...w.sections.flatMap((s) => [...s.intro, ...s.parts.flatMap((p) => [...(p.blocks || []), ...(p.intro || []), ...(p.parts || []).flatMap((q) => q.blocks)])])] : []);

function itemHtml(it, ctx) {
  const parts = it.parts.map((p) => `<div class="part p-${p.key.replace(/\s+/g, '-')}"><p class="plabel">${PARTS[p.key]}</p>${blocksHtml(p.blocks, ctx)}</div>`).join('\n');
  const tag = it.found ? '<span class="tag">found by the checker</span>' : '';
  return `<section class="item" id="item-${it.id.replace('.', '-')}"><h3><a class="iid" href="#item-${it.id.replace('.', '-')}">${esc(it.id)}</a> ${ctx.md.renderInline(it.title)}${tag}</h3>${blocksHtml(it.intro, ctx)}${parts}${commentBox(it.id, clip(it.title))}</section>`;
}

function chapterHtml(ch, next, ctx) {
  const at = seekHtml(ch.meta.at, ctx);
  const screens = ch.screens.length ? `<div class="screens-part"><p class="plabel">Screens</p>${blocksHtml(ch.screens, ctx)}</div>` : '';
  const limits = ch.limits.length ? `<div class="part p-limits"><p class="plabel">Limits &amp; gaps</p>${blocksHtml(ch.limits, ctx)}</div>` : '';
  const end = next ? `<a href="#ch-${next.n}">Next: ${next.n}. ${ctx.md.renderInline(next.title)} →</a>` : '<span class="muted">End of the proof</span>';
  return `<section class="chapter" id="ch-${ch.n}">
<p class="up"><a href="#index">↑ Index</a></p>
<h2>${ch.n}. ${ctx.md.renderInline(ch.title)}${at}</h2>
${ch.meta.covers ? `<p class="covers">${ctx.md.renderInline(ch.meta.covers)}</p>` : ''}
${blocksHtml(ch.intro, ctx)}
${screens}
${ch.items.filter((it) => !it.found).map((it) => itemHtml(it, ctx)).join('\n')}
${ch.items.some((it) => it.found) ? `<div class="found"><p class="plabel">Found by the checker</p>${blocksHtml(ch.found, ctx)}${ch.items.filter((it) => it.found).map((it) => itemHtml(it, ctx)).join('\n')}</div>` : ''}
${limits}
${commentBox(`Chapter ${ch.n}`, clip(ch.title))}
<nav class="chend"><a href="#index">↑ Index</a> · ${end}</nav>
</section>`;
}

// A link to #… inside the proof must land on something the page has; a missing target is a warning, not an error.
function checkAnchors(doc, walk, warn) {
  const ids = new Set(['index', 'tour', 'walkthrough', ...Object.values(WALK_ID)]);
  for (const ch of doc.chapters) { ids.add(`ch-${ch.n}`); for (const it of ch.items) ids.add(`item-${it.id.replace('.', '-')}`); }
  for (const st of walk ? walk.sections.find((s) => s.key === 'record').parts : []) ids.add(`step-${st.n}`);
  const blocks = [doc.preface, doc.abstract || [], doc.since || [], walkBlocks(walk || null), ...doc.chapters.map(allBlocks)].flat();
  for (const b of blocks) {
    for (const m of textOf([b]).matchAll(/\]\(\s*#([^)\s]+)\s*\)/g)) if (!ids.has(m[1])) warn(`line ${b.line}: link to #${m[1]}, which this page does not have`);
  }
}

export function render(source, { baseDir = '.', warn = () => {}, level } = {}) {
  const doc = parse(source);
  const { meta } = doc;
  const lv = level || meta.level || 'medium';
  if (!LEVELS.includes(lv)) throw new ProofError(`level "${lv}" (use ${LEVELS.join(', ')})`);
  const proof = meta.proof || 'proof';
  const commit = meta.commit || 'unknown';
  const title = meta.title || proof;
  // Images: screenshot cells and Markdown images, all inlined.
  const walk = lv !== 'min' && doc.walkthrough;
  const every = [doc.preface, doc.abstract || [], doc.since || [], walkBlocks(walk || null), ...doc.chapters.map(allBlocks)].flat();
  const refs = [];
  for (const b of every) {
    if (b.kind === 'cell' && b.type === 'screenshot') refs.push({ arg: b.arg, line: b.line });
    // <angle> form may hold spaces; the bare form ends at whitespace, as in CommonMark.
    if (b.kind === 'md') for (const m of b.text.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))/g)) refs.push({ arg: srcPath(m[1] ?? m[2]), line: b.line });
  }
  const images = loadImages(refs, baseDir, warn);
  const ctx = { md: markdown(images), images, baseDir, warn, tour: false };
  const missing = (what) => `<div class="part p-not-yet-shown"><p class="plabel">Not yet shown</p><p>${what}</p></div>`;
  let top = '';
  if (lv === 'full' && meta.video) { ctx.tour = true; top = tourHtml(doc, ctx); }
  else if (lv === 'full') {
    warn('level full needs a front matter "video:"; the page says the narrated walkthrough is not yet shown');
    top = `<section class="tour" aria-label="Narrated walkthrough">${missing('The narrated walkthrough: this proof is at level full, but its video has not been made yet. The walkthrough below stands in for it.')}</section>`;
  }
  if (walk) top += `\n${walkHtml(walk, ctx)}`;
  else if (lv !== 'min') {
    warn(`level ${lv} needs a "## Walkthrough"; the page says the walkthrough is not yet shown`);
    top += `\n<section class="walkthrough" id="walkthrough" aria-label="Walkthrough">${missing(`The walkthrough: this proof is at level ${lv}, but it has no walkthrough yet. The chapters below hold the evidence.`)}</section>`;
  }
  checkAnchors(doc, walk, warn);
  let read = new Set();
  try { read = readChapters(fs.readFileSync(path.join(baseDir, 'progress.md'), 'utf8')); } catch {}
  const rows = doc.chapters.map((ch) => {
    const ids = ch.items.map((it) => it.id);
    const open = ch.items.filter((it) => it.parts.some((p) => p.key === 'not yet shown')).length;
    const bits = [ch.meta.covers && ctx.md.renderInline(ch.meta.covers), ids.length && `items ${ids.length > 2 ? `${ids[0]}–${ids[ids.length - 1]}` : ids.join(', ')}`, `~${minutes(ch)} min`, open && `${open} not yet shown`].filter(Boolean);
    const done = read.has(ch.n);
    return `<li${done ? ' class="read"' : ''}><a href="#ch-${ch.n}"><span class="box" aria-label="${done ? 'read' : 'not read yet'}">${done ? '☑' : '☐'}</span> ${ch.n}. ${ctx.md.renderInline(ch.title)}</a><p>${bits.join(' · ')}</p></li>`;
  }).join('');
  const checked = !meta.checked ? 'not checked yet' : /^self(-checked)?$/i.test(meta.checked) ? 'self-checked' : `checked by ${esc(meta.checked)}`;
  const stamp = [`commit <code>${esc(commit)}</code>`, meta.branch && `branch <code>${esc(meta.branch)}</code>`, meta.base && `base <code>${esc(meta.base)}</code>`, meta.environment && esc(meta.environment), checked].filter(Boolean).join(' · ');
  const data = JSON.stringify({ proof, commit }).replace(/</g, '\\u003c');
  const body = doc.chapters.map((ch, k) => chapterHtml(ch, doc.chapters[k + 1], ctx)).join('\n');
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
<h1>${ctx.md.renderInline(title)}</h1>
<p class="stamp">${stamp}</p>
</header>
${top}
<section class="index" id="index">
<h2>Index</h2>
${blocksHtml(doc.preface, ctx)}
${doc.abstract ? `<div class="abstract"><p class="plabel">Abstract</p>${blocksHtml(doc.abstract, ctx)}</div>` : ''}
${doc.since ? `<div class="since"><p class="plabel">Since your feedback</p>${blocksHtml(doc.since, ctx)}</div>` : ''}
${walk ? `<p class="wlink"><a href="#walkthrough">↑ Walkthrough</a>: the change on one record, ${walk.sections.find((s) => s.key === 'record').parts.length} steps</p>` : ''}
<p class="plabel">Chapters</p>
<ol class="chapters">${rows}</ol>
<p class="hint">Read a chapter, then tell me in the chat what you think. To mark passages here instead, use the Comment buttons and Copy feedback.</p>
<details class="general"><summary>Note on the whole proof</summary><textarea id="general" rows="3" placeholder="Anything about the whole proof"></textarea></details>
</section>
${body}
</main>
<footer class="bar" hidden><span id="count">0 comments</span> · <button type="button" id="copy">Copy feedback</button><span id="copied" role="status"></span></footer>
<div id="manual" hidden><p>Copy this and paste it into the chat:</p><textarea readonly rows="10"></textarea><button type="button" id="closeManual">Close</button></div>
<script id="proof-data" type="application/json">${data}</script>
<script>
${compileFeedback.toString()}
${CLIENT}
</script>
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
  var bar = document.querySelector('.bar');
  var boxes = Array.prototype.slice.call(document.querySelectorAll('.comment'));
  function count() {
    var n = (general.value.trim() ? 1 : 0);
    boxes.forEach(function (b) { if (b.querySelector('textarea').value.trim()) n++; });
    document.getElementById('count').textContent = n + (n === 1 ? ' comment' : ' comments');
    bar.hidden = n === 0;
  }
  general.value = store.__general || '';
  if (general.value) general.parentNode.open = true;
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
  // The stepper: without this script every step shows as a list item; with it, one step at a time.
  var stepper = document.querySelector('.stepper');
  if (stepper) {
    var steps = Array.prototype.slice.call(stepper.querySelectorAll('.step'));
    var chips = Array.prototype.slice.call(stepper.querySelectorAll('.stepnav a'));
    var btns = stepper.querySelector('.stepbtns');
    var cur = 0;
    var go = function (k, scroll) {
      cur = Math.max(0, Math.min(steps.length - 1, k));
      steps.forEach(function (s, j) { s.classList.toggle('on', j === cur); });
      chips.forEach(function (c, j) { if (j === cur) c.setAttribute('aria-current', 'step'); else c.removeAttribute('aria-current'); });
      btns.querySelector('[data-go="-1"]').disabled = cur === 0;
      btns.querySelector('[data-go="1"]').disabled = cur === steps.length - 1;
      btns.querySelector('.stepcount').textContent = 'Step ' + (cur + 1) + ' of ' + steps.length;
      if (scroll) stepper.scrollIntoView({ block: 'start' });
    };
    stepper.classList.add('js');
    btns.hidden = false;
    chips.forEach(function (c, j) { c.addEventListener('click', function (e) { e.preventDefault(); go(j); }); });
    Array.prototype.forEach.call(btns.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { go(cur + Number(b.getAttribute('data-go'))); });
    });
    var fromHash = function () { var m = /^#step-(\d+)$/.exec(location.hash); if (m) go(Number(m[1]) - 1, true); return !!m; };
    window.addEventListener('hashchange', fromHash);
    if (!fromHash()) go(0);
  }
  var tour = document.getElementById('tour');
  document.querySelectorAll('[data-seek]').forEach(function (a) {
    a.addEventListener('click', function () { if (!tour) return; tour.currentTime = Number(a.getAttribute('data-seek')); tour.play(); });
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
:root{--bg:#fff;--fg:#1c1e21;--muted:#5b616b;--line:#e2e5e9;--soft:#f6f7f9;--code:#f6f8fa;--accent:#1f5fbf;--open:#8a5a00;--openbg:#fdf7e8;--add:#e6f4ea;--del:#fbe9e7;--mark:#fff1b8}
@media (prefers-color-scheme:dark){:root{--bg:#16181b;--fg:#e6e8eb;--muted:#a0a6ae;--line:#2e3238;--soft:#1d2024;--code:#1b1e22;--accent:#7cb3ff;--open:#e0b45a;--openbg:#2a2414;--add:#15301f;--del:#3a1d1d;--mark:#4a3d10}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-wrap:anywhere}
main{max-width:780px;margin:0 auto;padding:18px 16px 80px}
a{color:var(--accent)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:12.5px}
:not(pre)>code{background:var(--soft);padding:1px 4px;border-radius:4px}
h1{font-size:22px;line-height:1.25;margin:2px 0 6px}
h2{font-size:19px;line-height:1.3;margin:6px 0 4px}
h3{font-size:16px;line-height:1.35;margin:0 0 4px}
h4,h5,h6{font-size:15px;margin:12px 0 4px}
p{margin:8px 0}
ul,ol{padding-left:22px}
.kicker,.stamp,.muted,.covers,.hint{color:var(--muted);font-size:13px;margin:2px 0}
.covers{font-size:14px;margin-bottom:10px}
blockquote{margin:8px 0;padding:2px 12px;border-left:3px solid var(--line);color:var(--muted)}
.plabel{font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:16px 0 2px}
.index{margin-top:18px;padding-top:6px;border-top:1px solid var(--line)}
.chapters{list-style:none;padding:0;margin:4px 0 10px}
.chapters li{padding:8px 0;border-bottom:1px solid var(--line)}
.chapters li a{font-weight:600;text-decoration:none}
.chapters li p{margin:2px 0 0 26px;font-size:13px;color:var(--muted)}
.chapters .box{display:inline-block;width:20px;color:var(--muted);font-weight:400}
.chapters li.read a{color:var(--muted)}
.general summary{font-size:13px;color:var(--muted);cursor:pointer}
textarea{width:100%;font:inherit;font-size:14px;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;resize:vertical}
textarea:focus{outline:2px solid var(--accent);outline-offset:0}
.chapter{margin:34px 0 0;padding-top:10px;border-top:2px solid var(--line)}
.up{margin:0;font-size:12.5px;text-align:right}
.up a,.chend a{text-decoration:none}
.seek{font-size:13px;font-weight:400;margin-left:6px;text-decoration:none}
.item{margin:26px 0 0}
.item h3 .iid{color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;text-decoration:none;margin-right:4px}
.tag{display:inline-block;margin-left:8px;font-size:11.5px;font-weight:500;color:var(--muted);border:1px solid var(--line);border-radius:10px;padding:0 7px;vertical-align:2px}
.part>.plabel:first-child{margin-top:12px}
.p-not-yet-shown{margin:12px 0;padding:2px 12px 4px;background:var(--openbg);border-left:3px solid var(--open);border-radius:0 6px 6px 0}
.p-not-yet-shown>.plabel{color:var(--open)}
.p-changed>.plabel{color:var(--open)}
.p-limits{margin-top:22px}
.cell{margin:10px 0;border:1px solid var(--line);border-radius:6px;background:var(--code);min-width:0;overflow:hidden}
.cell>.label{padding:4px 10px;font-size:11.5px;color:var(--muted);border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.cell>.label code{background:none;padding:0;font-size:11.5px}
.cell>p,.cell>ul{margin:6px 10px}
pre.code{margin:0;padding:8px 0;background:var(--code);white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;line-height:1.5}
:not(.cell)>pre.code,.long>pre.code{border-radius:6px}
:not(.cell)>pre.code{border:1px solid var(--line);margin:10px 0}
.cell .long>pre.code{border:0;margin:0}
.cell pre.code+pre.code,.cell pre.code+.long,.cell .long+pre.code{border-top:1px dashed var(--line)}
pre.code .line{display:block;padding:0 10px;min-height:1.5em}
pre.code.numbered .line{position:relative;padding-left:48px}
pre.code.numbered .line::before{counter-increment:ln;content:counter(ln);position:absolute;left:0;width:38px;text-align:right;color:var(--muted);opacity:.7}
pre.code.collapsed .line.more{display:none}
pre.code .line.add{background:var(--add)}pre.code .line.del{background:var(--del)}
.shiki span{color:var(--shiki-light)}
@media (prefers-color-scheme:dark){.shiki span{color:var(--shiki-dark)}}
.showall,.ctoggle,#copy,#closeManual,.stepbtns button{font:inherit;font-size:12.5px;color:var(--accent);background:none;border:1px solid var(--line);border-radius:6px;padding:2px 9px;cursor:pointer}
.showall{margin:6px 10px}
.shot{margin:12px 0}
img,video{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px;background:var(--soft)}
video{width:100%}
.caption,.fallback{font-size:13px;color:var(--muted)}
.caption p{margin:4px 0}
.missing{color:var(--open);font-weight:600}
.table{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;font-size:13.5px;margin:10px 0}
th,td{border:1px solid var(--line);padding:4px 8px;text-align:left;vertical-align:top;overflow-wrap:break-word;word-break:normal}
.comment{margin:10px 0 0}
.ctoggle{border:0;padding:0;color:var(--muted);font-size:12px;text-decoration:underline dotted}
.comment.has .ctoggle{color:var(--accent);font-weight:600}
.comment textarea{margin-top:6px}
.chend{margin:22px 0 0;font-size:14px}
.walkthrough{margin:14px 0 4px}
.walkthrough>h2{margin-top:10px}
.wsec{margin:22px 0 0}
.wsec h3{font-size:16px}
.two{display:grid;grid-template-columns:1fr;gap:12px}
@media (min-width:560px){.two{grid-template-columns:1fr 1fr}}
.wsec.two{margin-top:22px}
.panel{border:1px solid var(--line);border-radius:8px;padding:4px 12px 8px;background:var(--soft);min-width:0}
.panel>.plabel:first-child{margin-top:8px}
.panel.after{border-color:var(--accent)}
.panel.after>.plabel{color:var(--accent)}
.panel h3{margin-top:8px}
.means{margin-top:8px}
mark{background:var(--mark);color:inherit;border-radius:3px;padding:0 3px;font-weight:600}
.legend{font-size:12px;color:var(--muted);margin:2px 10px 6px}
.cell.state .table{margin:0 10px}
.cell.state table{margin:8px 0}
.stepnav{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 10px}
.stepnav a{font-size:12.5px;text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:3px 10px;background:var(--soft)}
.stepnav a[aria-current]{background:var(--accent);border-color:var(--accent);color:var(--bg)}
.steps{list-style:none;padding:0;margin:0}
.step{border:1px solid var(--line);border-radius:8px;padding:6px 12px 10px;margin:0 0 12px;min-width:0}
.step h4{font-size:15px;margin:2px 0 4px}
.scount{margin:4px 0 0;font-size:12px;color:var(--muted)}
.sbody{display:grid;grid-template-columns:minmax(0,1fr);gap:4px 16px}
@media (min-width:760px){.sbody{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}}
.spart>.plabel{margin-top:10px}
.s-rule{margin:10px 0 0;padding:2px 10px 4px;border-left:3px solid var(--accent);background:var(--soft);border-radius:0 6px 6px 0}
.s-rule>.plabel{margin-top:6px}
.stepper.js .step{display:none}
.stepper.js .step.on{display:block}
.stepbtns{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12.5px;color:var(--muted);margin:0}
.stepbtns[hidden]{display:none}
.stepbtns button:disabled{opacity:.4;cursor:default}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.gallery .tile{min-width:0;font-size:13.5px}
.gallery .shot{margin:0}
.rcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.rcard{border:1px solid var(--line);border-radius:8px;padding:4px 12px 8px;font-size:14px;min-width:0}
.rname{font-weight:600;margin:8px 0 2px}
.wlink{font-size:13.5px;margin:12px 0 0}
.wlink a{font-weight:600;text-decoration:none}
.tour{margin:14px 0 4px}
.marks{list-style:none;padding:0;margin:6px 0;font-size:13.5px}
.marks a{text-decoration:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;margin-right:4px}
.bar{position:fixed;left:0;right:0;bottom:0;padding:7px 14px;background:var(--bg);border-top:1px solid var(--line);font-size:13px;text-align:center}
.bar[hidden]{display:none}
#copy{font-weight:600;color:#fff;background:var(--accent);border-color:var(--accent)}
@media (prefers-color-scheme:dark){#copy{color:#0b1220}}
#manual{position:fixed;left:8px;right:8px;bottom:52px;padding:10px;background:var(--soft);border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.25)}
#manual textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
`;

// ---------- CLI ----------

function main(argv) {
  const args = argv.slice(2);
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    console.log('usage: node render.mjs <dir>/proof.md [--out <file>] [--level min|medium|full]   → writes <dir>/proof.html');
    return 0;
  }
  const src = path.resolve(args[0]);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt('--out') ? path.resolve(opt('--out')) : path.join(path.dirname(src), 'proof.html');
  const warnings = [];
  let html;
  try {
    html = render(fs.readFileSync(src, 'utf8'), { baseDir: path.dirname(src), warn: (w) => warnings.push(w), level: opt('--level') });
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
