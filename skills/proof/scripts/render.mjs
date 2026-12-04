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

// ---------- syntax highlighting ----------
// One sticky regex per language scans the whole block, so a multi-line comment or string is one token;
// tokens are then split per line, each line closing its own spans. Text is escaped once, at output.

const RX = {
  slash: String.raw`\/\/[^\n]*`,
  block: String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
  hash: String.raw`#[^\n]*`,
  shHash: String.raw`(?<!\S)#[^\n]*`,
  dq: String.raw`"(?:\\.|[^"\\\n])*"?`,
  sq: String.raw`'(?:\\.|[^'\\\n])*'?`,
  bt: String.raw`\x60(?:\\[\s\S]|[^\x60\\])*\x60?`,
  tdq: String.raw`"""[\s\S]*?(?:"""|$)`,
  tsq: String.raw`'''[\s\S]*?(?:'''|$)`,
  num: String.raw`-?\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:[a-zA-Z_%]\w*)?\b%?`,
  bol: String.raw`(?<=^|\n)[ \t]*`,
};
const words = (s) => new Set(s.split(' '));
const C_KW = 'if else for while do switch case break continue return default try catch finally throw new this super null true false class static';
const LANGS = {
  js: { c: [RX.slash, RX.block], s: [RX.bt, RX.dq, RX.sq], caps: true,
    kw: `${C_KW} const let var function import export from async await typeof instanceof in of undefined void delete yield extends get set as interface type enum implements private public protected readonly declare namespace keyof satisfies abstract`,
    bi: 'console Math JSON Object Array String Number Boolean Promise Map Set Date Error RegExp Symbol window document process require module string number boolean any unknown never' },
  py: { c: [RX.hash], s: [String.raw`(?:\b[rRbBfFuU]{1,2})?(?:${RX.tdq}|${RX.tsq}|${RX.dq}|${RX.sq})`], extra: [['f', String.raw`@[\w.]+`]], caps: true,
    kw: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case self',
    bi: 'print len range int str float bool list dict set tuple type object isinstance super open enumerate zip map filter sorted any all min max sum' },
  go: { c: [RX.slash, RX.block], s: [RX.bt, RX.dq, String.raw`'(?:\\.|[^'\\\n])+'`], caps: false,
    kw: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota',
    bi: 'string int int64 int32 uint byte rune float64 bool error any len cap make append new panic recover copy delete' },
  rust: { c: [RX.slash, RX.block], s: [RX.dq, String.raw`'(?:\\.|[^'\\\n])'`], extra: [['f', String.raw`[A-Za-z_]\w*!(?=[(\[{])`]], caps: true,
    kw: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    bi: 'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Some None Result Ok Err Box' },
  jvm: { c: [RX.slash, RX.block], s: [RX.tdq, RX.dq, RX.sq], extra: [['t', String.raw`@\w+`]], caps: true,
    kw: `${C_KW} abstract assert boolean byte char double enum extends final float implements import instanceof int interface long native package private protected public short synchronized throws transient void volatile var val fun object when is in out companion data sealed open override lateinit by`,
    bi: 'String Integer Long List Map Set System Object Unit Any' },
  rb: { c: [RX.hash, String.raw`${RX.bol}=begin[\s\S]*?(?:\n=end[^\n]*|$)`], s: [RX.dq, RX.sq, String.raw`(?<![:\w]):[A-Za-z_]\w*[?!]?`], extra: [['t', String.raw`@@?\w+`]], caps: true,
    kw: 'alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_reader attr_accessor puts' },
  php: { c: [RX.slash, RX.block, RX.hash], s: [RX.dq, RX.sq], extra: [['t', String.raw`\$\w+`], ['k', String.raw`<\?php|\?>`]], caps: true,
    kw: `${C_KW} function echo foreach as array public private protected namespace use fn match readonly extends implements interface trait abstract final const require include` },
  sh: { c: [RX.shHash], s: [RX.dq, String.raw`'[^'\n]*'?`], extra: [['t', String.raw`\$(?:\{[^}\n]*\}?|\w+|[@#?$!*-])`]],
    kw: 'if then else elif fi for while until do done case esac in function return export local set unset source exit',
    bi: 'echo cd ls cat grep sed awk curl git npm pnpm node test printf read' },
  sql: { c: [String.raw`--[^\n]*`, RX.block], s: [RX.sq, RX.dq], ci: true,
    kw: 'select from where and or not insert into values update set delete create table alter drop index on join left right inner outer full cross group by order having limit offset as distinct union all null is in exists between like case when then else end primary key foreign references default begin commit rollback returning with',
    bi: 'count sum avg min max coalesce now int integer bigint text varchar boolean timestamp numeric serial uuid' },
  json: { c: [], s: [], extra: [['t', String.raw`${RX.dq}(?=\s*:)`], ['s', RX.dq]], kw: 'true false null' },
  yaml: { c: [RX.shHash], s: [RX.dq, RX.sq], extra: [['t', String.raw`(?!-\s)[^\s:#'"\[\]{},][^\n:#]*?(?=[ \t]*:(?:[ \t]|\n|$))`], ['f', String.raw`[&*][\w-]+`]], kw: 'true false null yes no on off ~' },
  toml: { c: [RX.hash], s: [RX.tdq, RX.tsq, RX.dq, RX.sq], extra: [['k', String.raw`${RX.bol}\[\[?[^\]\n]*\]\]?`], ['t', String.raw`[A-Za-z_][\w.\-]*(?=[ \t]*=)`]], kw: 'true false' },
  css: { c: [RX.block], s: [RX.dq, RX.sq], extra: [['k', String.raw`@[\w-]+|!important`], ['n', String.raw`#[\da-fA-F]{3,8}\b`], ['t', String.raw`-{0,2}[a-zA-Z][\w-]*(?=\s*:[^{};\n]*[;}\n])`]], kw: '' },
  html: { c: [String.raw`<!--[\s\S]*?(?:-->|$)`], s: [RX.dq, RX.sq], extra: [['k', String.raw`<[!?]?\/?[A-Za-z][\w:.-]*|\/?>|\?>`], ['t', String.raw`[A-Za-z_:][\w:.-]*(?==)`], ['n', String.raw`&#?\w+;`]], kw: '', plainWords: true },
  dockerfile: { c: [String.raw`${RX.bol}#[^\n]*`], s: [RX.dq, RX.sq], extra: [['k', String.raw`${RX.bol}(?:FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL|AS)\b`], ['t', String.raw`\$\{?\w+\}?`]], kw: '', plainWords: true },
};
const ALIAS = { ts: 'js', tsx: 'js', jsx: 'js', mjs: 'js', cjs: 'js', mts: 'js', cts: 'js', typescript: 'js', javascript: 'js', python: 'py', golang: 'go', rs: 'rust',
  java: 'jvm', kotlin: 'jvm', kt: 'jvm', kts: 'jvm', ruby: 'rb', bash: 'sh', zsh: 'sh', fish: 'sh', shell: 'sh', yml: 'yaml', htm: 'html', xml: 'html', svg: 'html', patch: 'diff', docker: 'dockerfile' };

// A fence tag for a code cell without one, from its path (`src/a.ts:4-9` → ts); '' when unknown.
export function tagOf(file) {
  const p = String(file || '').replace(/:[\d-]*$/, '');
  const t = /(^|\/)dockerfile$/i.test(p) ? 'dockerfile' : path.extname(p).slice(1).toLowerCase();
  return langOf(t) ? t : '';
}

// The highlighter's language for a fence tag; null when it has none.
export function langOf(tag) {
  let l = String(tag || '').toLowerCase();
  l = ALIAS[l] || l;
  return LANGS[l] || l === 'diff' || l === 'http' ? l : null;
}

const compiled = {};
function scanner(l) {
  if (compiled[l]) return compiled[l];
  const spec = LANGS[l];
  const rules = [...spec.c.map((r) => ['c', r]), ...(spec.extra || []), ...spec.s.map((r) => ['s', r]), ['n', RX.num], ['w', String.raw`[A-Za-z_$][\w$]*`], ['p', String.raw`[^\w\s]`], ['', String.raw`[\s\S]`]];
  return (compiled[l] = { rules, re: new RegExp(rules.map(([, r]) => `(${r})`).join('|'), 'y'), kw: words(spec.kw), bi: words(spec.bi || ''), spec });
}

function tokenize(text, l) {
  const { rules, re, kw, bi, spec } = scanner(l);
  const out = [];
  re.lastIndex = 0;
  let m;
  while (re.lastIndex < text.length && (m = re.exec(text))) {
    let k = 1;
    while (m[k] === undefined) k++;
    let cls = rules[k - 1][0];
    if (cls === 'w') {
      const w = spec.ci ? m[0].toLowerCase() : m[0];
      cls = spec.plainWords ? '' : kw.has(w) ? 'k' : bi.has(w) ? 't' : /^\s*\(/.test(text.slice(re.lastIndex, re.lastIndex + 40)) ? 'f' : spec.caps && /^[A-Z]\w*[a-z]\w*$/.test(m[0]) ? 't' : '';
    }
    if (spec.plainWords && cls === 'p') cls = '';
    out.push([cls, m[0]]);
  }
  return out;
}

function httpTokens(lines) {
  const blank = lines.findIndex((x) => !x.trim());
  const head = blank < 0 ? lines : lines.slice(0, blank);
  const out = [];
  head.forEach((line, k) => {
    if (k) out.push(['', '\n']);
    const m = k === 0 ? line.match(/^(HTTP\/[\d.]+)(\s+)(\d{3})(.*)$/) || line.match(/^([A-Z]+)(\s+)(\S+)(.*)$/) : line.match(/^([\w-]+)(:)(.*)$/);
    if (!m) return out.push(['', line]);
    if (k) out.push(['t', m[1]], ['p', m[2]], ['', m[3]]);
    else if (m[1].startsWith('HTTP/')) out.push(['t', m[1]], ['', m[2]], ['n', m[3]], ['', m[4]]);
    else out.push(['k', m[1]], ['', m[2]], ['s', m[3]], ['', m[4]]);
  });
  if (blank >= 0) {
    const body = lines.slice(blank).join('\n');
    if (head.length) out.push(['', '\n']); // separates the last header from the body; none when the fence starts blank
    for (const t of /^\s*[[{]/.test(body) ? tokenize(body, 'json') : [['', body]]) out.push(t); // a spread overflows the stack on big bodies
  }
  return out;
}

// Highlighted lines as [{html, cls}] for a known language, else null.
export function highlight(lines, lang) {
  const l = langOf(lang);
  if (!l) return null;
  if (l === 'diff') {
    return lines.map((x) => {
      const head = /^(diff |index |\+\+\+ |--- |\+\+\+$|---$)/.test(x);
      const cls = head ? '' : x[0] === '+' ? 'add' : x[0] === '-' ? 'del' : '';
      const tok = head ? 'c' : x.startsWith('@@') ? 'k' : '';
      return { cls, html: tok ? `<span class="t${tok}">${esc(x)}</span>` : esc(x) };
    });
  }
  const tokens = l === 'http' ? httpTokens(lines) : tokenize(lines.join('\n'), l);
  const out = [[]];
  for (const [cls, text] of tokens) {
    text.split('\n').forEach((part, k) => {
      if (k) out.push([]);
      if (!part) return;
      const line = out[out.length - 1];
      const last = line[line.length - 1];
      if (last && last[0] === cls) last[1] += part;
      else line.push([cls, part]);
    });
  }
  return out.map((line) => ({ cls: '', html: line.map(([c, t]) => (c ? `<span class="t${c}">${esc(t)}</span>` : esc(t))).join('') }));
}

// A <pre> whose lines wrap, optionally numbered from `start`, collapsed after COLLAPSE_AFTER lines.
function preBlock(lines, { lang = '', start = null, cls = '' } = {}) {
  while (lines.length && !lines[lines.length - 1].trim()) lines = lines.slice(0, -1);
  const long = lines.length > COLLAPSE_AFTER;
  let hl = highlight(lines, lang);
  if (hl && hl.length !== lines.length) hl = null; // never shift lines: fall back to plain text
  const body = lines
    .map((l, k) => {
      const n = start != null ? ` data-n="${start + k}"` : '';
      const more = long && k >= COLLAPSE_AFTER ? ' more' : '';
      const add = hl?.[k].cls ? ` ${hl[k].cls}` : '';
      return `<span class="l${add}${more}"${n}>${(hl ? hl[k].html : esc(l)) || ' '}</span>`;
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
      inner = (text ? markdown(text) : '') + blocks.map((b) => preBlock(b.lines, { lang: b.lang || tagOf(cell.arg), start })).join('');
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
:root{--bg:#fff;--fg:#1c1e21;--muted:#5b616b;--line:#dfe2e6;--card:#f6f7f9;--code:#f1f3f5;--accent:#1f5fbf;--ok:#1a7f37;--warn:#9a6700;--bad:#c62828;--okbg:#e9f6ec;--warnbg:#fff6dd;--badbg:#fdecec;--hc:#5c6670;--hs:#0b7330;--hn:#a14a00;--hk:#9a2a99;--ht:#0a6b80;--hf:#1f5bb8;--hp:#4d5560;--hadd:#17692e;--haddbg:#e3f4e7;--hdel:#b42318;--hdelbg:#fbe4e2}
@media (prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e6e8eb;--muted:#a0a6ae;--line:#30343a;--card:#1d2024;--code:#1a1d21;--accent:#7cb3ff;--ok:#5fd17a;--warn:#e3b341;--bad:#ff7b72;--okbg:#14291b;--warnbg:#2d2510;--badbg:#341a1a;--hc:#8b949e;--hs:#7ee0a0;--hn:#f2a66b;--hk:#d7a6ff;--ht:#5fd0e6;--hf:#82b8ff;--hp:#b0b7c0;--hadd:#6fdc8c;--haddbg:#16301f;--hdel:#ff8b82;--hdelbg:#3a1c1c}}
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
.tc{color:var(--hc);font-style:italic}.ts{color:var(--hs)}.tn{color:var(--hn)}.tk{color:var(--hk)}.tt{color:var(--ht)}.tf{color:var(--hf)}.tp{color:var(--hp)}
pre .l.add{color:var(--hadd);background:var(--haddbg)}pre .l.del{color:var(--hdel);background:var(--hdelbg)}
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
