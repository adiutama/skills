// The renderer must turn proof.md into one safe, offline page: an index linked both ways to its chapters,
// no verdict marks, Not yet shown visible, code highlighted, and a feedback message with one exact shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, render, codeBlock, tagOf, langOf, compileFeedback, assetPath, insideAssets, readChapters, minutes, unredacted, CELL_TYPES } from './render.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures/sample');
const SOURCE = fs.readFileSync(path.join(FIXTURE, 'proof.md'), 'utf8');
const renderFixture = (opts = {}) => {
  const warnings = [];
  return { html: render(SOURCE, { baseDir: FIXTURE, warn: (w) => warnings.push(w), ...opts }), warnings };
};
const tmp = os.tmpdir();
const unesc = (h) => h.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

test('parses chapters, items, parts, screens, limits and the checker\'s items', () => {
  const doc = parse(SOURCE);
  assert.equal(doc.meta.proof, 'invoice-reparse');
  assert.equal(doc.meta.checked, 'checker thread on a second model');
  assert.ok(doc.abstract.length && doc.since.length);
  assert.deepEqual(doc.chapters.map((c) => [c.n, c.title, c.meta.at]), [[1, 'Invoice page', '0:00'], [2, 'Reparse API', '0:42']]);
  const [c1, c2] = doc.chapters;
  assert.equal(c1.meta.covers, 'the invoice detail and list screens after a reparse');
  assert.deepEqual(c1.items.map((i) => [i.id, i.found]), [['1.1', false], ['1.2', false], ['1.3', true]]);
  assert.deepEqual(c1.items[0].parts.map((p) => p.key), ['plan', 'claim', 'result']);
  assert.deepEqual(c2.items[1].parts.map((p) => p.key), ['plan', 'claim', 'result', 'not yet shown', 'changed']);
  assert.equal(c1.screens.filter((b) => b.type === 'screenshot').length, 2);
  assert.ok(c1.limits.length && c2.limits.length);
  const types = new Set(doc.chapters.flatMap((c) => [...c.screens, ...c.items.flatMap((i) => i.parts.flatMap((p) => p.blocks))]).filter((b) => b.kind === 'cell').map((b) => b.type));
  for (const t of CELL_TYPES.filter((t) => t !== 'video' && t !== 'state')) assert.ok(types.has(t), `fixture has a ${t} cell`);
});

test('a malformed source fails with a line number', () => {
  assert.throws(() => parse('## 1. A\n::: chart\n:::\n'), /line 2: unknown cell type "chart"/);
  assert.throws(() => parse('## 1. A\n::: run ls\nout\n'), /line 2: cell "run" has no closing :::/);
  assert.throws(() => parse('## Summary\n'), /line 1: unknown section "## Summary"/);
  assert.throws(() => parse('## 1. A\n## 1. B\n'), /line 2: chapter 1 appears twice/);
  assert.throws(() => parse('## 1. A\n### 2.1 x\n'), /line 2: item 2.1 sits in chapter 1/);
  assert.throws(() => parse('## 1. A\n### 1.1 x\n#### Verdict\n'), /line 3: unknown part "#### Verdict"/);
  assert.throws(() => parse('### 1.1 x\n'), /line 1: .* outside a chapter/);
  // A ::: or a heading inside a fence is content, not structure.
  const doc = parse('## 1. A\n### 1.1 x\n#### Result\n::: run echo\n```text\n:::\n## 9. no\n```\n:::\n');
  assert.equal(doc.chapters.length, 1);
  assert.match(doc.chapters[0].items[0].parts[0].blocks[0].body.join('\n'), /^```text\n:::\n## 9\. no\n```$/);
});

test('the index and the chapters link both ways', () => {
  const { html } = renderFixture();
  assert.match(html, /<section class="index" id="index">/);
  for (const n of [1, 2]) {
    assert.match(html, new RegExp(`<ol class="chapters">.*href="#ch-${n}"`, 's'), `index → chapter ${n}`);
    const ch = html.match(new RegExp(`<section class="chapter" id="ch-${n}">([\\s\\S]*?)</section>\\n(?=<section class="chapter"|</main>)`))[1];
    assert.match(ch, /^\s*<p class="up"><a href="#index">↑ Index<\/a><\/p>/, `chapter ${n} starts with ↑ Index`);
    assert.match(ch, /<nav class="chend"><a href="#index">↑ Index<\/a> · /, `chapter ${n} ends with ↑ Index`);
  }
  assert.match(html, /<nav class="chend"><a href="#index">↑ Index<\/a> · <a href="#ch-2">Next: 2\. Reparse API →<\/a><\/nav>/);
  assert.match(html, /End of the proof<\/span><\/nav>/);
  // Each index row says what the chapter covers, its item ids, minutes and read status.
  assert.match(html, /☐<\/span> 1\. Invoice page<\/a><p>the invoice detail and list screens after a reparse · items 1\.1–1\.3 · ~\d+ min · 1 not yet shown<\/p>/);
  assert.match(html, /items 2\.1, 2\.2 · ~\d+ min · 1 not yet shown/);
});

test('read status comes from progress.md', () => {
  assert.deepEqual([...readChapters('- chapter 1: read 2026-12-08\n- Chapter 3: read\n- chapter 2: open\n')], [1, 3]);
  const dir = fs.mkdtempSync(path.join(tmp, 'proof-progress-'));
  fs.writeFileSync(path.join(dir, 'progress.md'), '- chapter 2: read 2026-12-08\n');
  const html = render('## 1. A\n\n## 2. B\n', { baseDir: dir });
  assert.match(html, /<li><a href="#ch-1"><span class="box" aria-label="not read yet">☐<\/span> 1\. A/);
  assert.match(html, /<li class="read"><a href="#ch-2"><span class="box" aria-label="read">☑<\/span> 2\. B/);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(minutes({ meta: { minutes: '12' } }), 12);
});

test('no verdict marks or scores in the page', () => {
  for (const level of ['min', 'medium', 'full']) {
    const { html } = renderFixture({ level });
    const text = unesc(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ''));
    for (const mark of ['✅', '⚠️', '⚠', '❌', '🟢', '🟡', '🔴']) assert.ok(!html.includes(mark), `${level}: ${mark} in output`);
    assert.ok(!/\bscores?\b|\b\d+\s*\/\s*10\b|\bverdict\b|\bproven\b|\bbroken\b|\blooks good\b/i.test(text), `${level}: verdict wording in output`);
  }
});

test('Not yet shown and changed: are rendered visibly, with their own labels', () => {
  const { html } = renderFixture();
  assert.equal((html.match(/<div class="part p-not-yet-shown"><p class="plabel">Not yet shown<\/p>/g) || []).length, 2);
  assert.match(html, /<div class="part p-not-yet-shown"><p class="plabel">Not yet shown<\/p><p>The list updating by itself\./);
  assert.match(html, /<div class="part p-changed"><p class="plabel">Changed from the plan<\/p>/);
  assert.match(html, /\.p-not-yet-shown\{[^}]*border-left:3px solid/);
  assert.match(html, /<p class="plabel">Found by the checker<\/p>/);
  assert.match(html, /1\.3<\/a> Reparse keeps the invoice&#39;s manual note<span class="tag">found by the checker<\/span>|1\.3<\/a> Reparse keeps the invoice's manual note<span class="tag">found by the checker<\/span>/);
});

test('code is highlighted by highlight.js for ts, py, sh, json, http, diff; output stays plain', () => {
  const colored = (h) => /<span class="hljs-[a-z_]+/.test(h);
  const samples = { ts: 'const x: number = 1;', py: 'def f(x):\n    return x', sh: 'echo "$HOME" | grep x', json: '{ "a": 1 }', http: 'GET /a HTTP/1.1\nHost: x', diff: '@@ -1 +1 @@\n-old\n+new' };
  for (const [lang, src] of Object.entries(samples)) {
    const h = codeBlock(src, { lang });
    assert.ok(colored(h), `${lang} highlighted`);
    assert.equal(unesc(h.replace(/<button[\s\S]*<\/button>/, '')), src.replace(/\n/g, ''), `${lang} text round-trips`);
  }
  assert.ok(!colored(codeBlock('plain output', { lang: 'text' })), 'text stays plain');
  assert.ok(!colored(codeBlock('x = 1', { lang: 'nosuchlang' })), 'unknown tags stay plain');
  const known = ['typescript', 'ts', 'tsx', 'javascript', 'js', 'python', 'py', 'go', 'rust', 'java', 'kotlin', 'ruby', 'php', 'bash', 'sh', 'shell', 'sql', 'json', 'yaml', 'toml', 'ini', 'css', 'html', 'xml', 'http', 'diff', 'dockerfile', 'docker', 'markdown'];
  assert.deepEqual(known.filter((l) => !langOf(l)), [], 'every vendored language resolves');
  assert.match(codeBlock('-old\n+new\n same', { lang: 'diff' }), /<span class="line del">.*<span class="line add">.*<span class="line">/s);
  // A span that crosses a line break is closed and reopened, so each line stands alone.
  const multi = codeBlock('/* a\nb */ x', { lang: 'ts' });
  assert.match(multi, /<span class="line"><span class="hljs-comment">\/\* a<\/span><\/span><span class="line"><span class="hljs-comment">b \*\/<\/span> x<\/span>/);
  assert.deepEqual([tagOf('scripts/seed_invoices.py:3-9'), tagOf('Dockerfile'), tagOf('notes.txt:1'), tagOf('a.ts')], ['py', 'docker', '', 'ts']);
  const { html } = renderFixture();
  assert.match(html, /<pre class="hl code numbered" data-lang="py"><code style="counter-reset:ln 2"><span class="line"><span class="hljs-keyword">/);
  assert.match(html, /<pre class="hl code" data-lang="sh">/);
  assert.match(html, /<pre class="hl code" data-lang="json">/);
  assert.match(html, /<pre class="hl code" data-lang="http">/);
  assert.match(html, /<pre class="hl code out" data-lang="diff">/);
  assert.match(html, /<pre class="hl code" data-lang="ts">|<pre class="hl code numbered" data-lang="ts">/);
  assert.match(html, /<span class="line add">/);
  assert.match(html, /\.hljs-keyword[^{]*\{color:var\(--hk\)\}/);
  assert.match(html, /prefers-color-scheme:dark\)\{:root\{--hk:/);
  assert.ok(!/<script[^>]*src=|hljs\.|highlightAll/.test(html), 'highlighting needs no script in the page');
});

test('the skill needs no install and stays small', () => {
  const skill = path.join(HERE, '..');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(skill);
  assert.ok(!files.some((f) => /(^|\/)(node_modules|package(-lock)?\.json)(\/|$)/.test(path.relative(skill, f))), 'no package.json, lock or node_modules');
  const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(total < 1024 * 1024, `skill folder is ${total} bytes, over 1 MB`);
  const vendor = files.filter((f) => f.includes(`${path.sep}vendor${path.sep}`)).reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(vendor < 500 * 1024, `vendor/ is ${vendor} bytes, over 500 KB`);
  for (const n of ['markdown-it', 'highlight.js', 'entities', 'linkify-it', 'mdurl', 'punycode.js', 'uc.micro']) {
    const f = path.join(HERE, 'vendor', `LICENSE-${n}`);
    assert.ok(fs.existsSync(f) && fs.statSync(f).size > 200, `license notice for ${n} ships in vendor/`);
  }
});

test('code never gains or loses a line; long output collapses; huge lines render', () => {
  const lines = (h) => (h.match(/<span class="line[ "]/g) || []).length;
  for (const src of ['', 'a', 'a\n\nb', '\nGET /a HTTP/1.1\nHost: x\n\n{\n  "a": 1\n}']) {
    for (const lang of ['ts', 'http', 'json', 'text', 'diff']) assert.equal(lines(codeBlock(src, { lang })), src.split('\n').length, `${lang}: ${JSON.stringify(src)}`);
  }
  const { html } = renderFixture();
  assert.match(html, /Show all 33 lines/);
  assert.equal((html.match(/class="line more"/g) || []).length, 3);
  const big = `[${'1,'.repeat(65000)}1]`;
  const hl = codeBlock(`HTTP/1.1 200 OK\ncontent-type: application/json\n\n${big}`, { lang: 'http' });
  assert.equal(lines(hl), 4);
  assert.ok(unesc(hl).includes(big));
});

test('escapes HTML in every piece of user text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const src = `---\nproof: p\ntitle: ${evil}\ncommit: ${evil}\nbranch: ${evil}\nenvironment: ${evil}\nchecked: ${evil}\n---\n## Abstract\n${evil} [x](javascript:alert(1))\n\n## 1. ${evil}\ncovers: ${evil}\n\n### 1.1 ${evil}\n#### Claim\n${evil}\n\n::: code ${evil}:1\n\`\`\`ts\n${evil}\n\`\`\`\n:::\n\n::: run ${evil}\n\`\`\`\n${evil}\n\`\`\`\n:::\n\n::: request ${evil}\n\`\`\`http\n${evil}\n\`\`\`\n:::\n\n::: video ${evil}\n${evil}\n:::\n\n::: diagram\n\`\`\`mermaid\n${evil}\n\`\`\`\n:::\n\n![${evil}](${evil})\n\n#### Not yet shown\n- ${evil}\n`;
  for (const level of ['min', 'medium']) {
    const html = render(src, { baseDir: tmp, level });
    assert.ok(!html.includes('<img src=x'), 'raw tag leaked');
    assert.ok(!/href="javascript:/i.test(html), 'javascript: link leaked');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  }
  // The data block can't be closed early by a </script> in the proof name.
  const breakout = render('---\nproof: a</script><script>alert(1)//\ncommit: c\n---\n', { baseDir: tmp });
  assert.ok(!breakout.includes('a</script><script>'));
});

test('images are inlined; missing files are marked instead of dropped', () => {
  const { html, warnings } = renderFixture();
  assert.equal((html.match(/<img src="data:image\/jpeg;base64,\/9j\//g) || []).length, 3 + 2 + 2); // 3 in chapters, 2 in steps, 2 in Where it shows
  assert.equal(renderFixture({ level: 'min' }).html.match(/<img src="data:image/g).length, 3, 'min has no walkthrough images');
  assert.ok(!html.includes('src="assets/'));
  assert.deepEqual(warnings, []);
  const missing = render('## 1. A\n::: screenshot assets/nope.png\nshot\n:::\n\n![x](assets/gone.png)\n', { baseDir: tmp, warn: () => {} });
  assert.equal((missing.match(/Image not found at render/g) || []).length, 2); // chapter cell + md image
});

test('screenshot, video and image paths must be relative and under assets/; anything else renders inert', () => {
  assert.equal(assetPath('assets/a.mp4'), 'assets/a.mp4');
  assert.equal(assetPath('./assets/x/../b.jpg'), 'assets/b.jpg');
  for (const bad of ['https://evil.example/x.mp4', '//evil.example/x.mp4', 'javascript:alert(7)', '/etc/passwd', '../../secret.png', 'assets/../../x.png', 'other/a.mp4', 'assets\\a.mp4', '']) {
    assert.equal(assetPath(bad), null, bad);
  }
  const warnings = [];
  const html = render('## 1. A\n::: video https://evil.example/x.mp4\ncap\n:::\n\n::: video javascript:alert(7)\ncap\n:::\n\n::: screenshot ../../../etc/hosts.png\ncap\n:::\n\n![r](https://evil.example/r.png)\n', { baseDir: FIXTURE, warn: (w) => warnings.push(w), level: 'min' });
  assert.ok(!/(?:src|href)="(?:https?:|javascript:|\/\/)/i.test(html), 'unsafe src/href');
  assert.ok(!html.includes('<video'), 'no player for an invalid path');
  assert.equal((html.match(/Invalid path, must be under assets\//g) || []).length, 4);
  assert.deepEqual(warnings.sort(), [
    'line 10: invalid path (must be under assets/): ../../../etc/hosts.png',
    'line 13: invalid path (must be under assets/): https://evil.example/r.png',
    'line 2: invalid path (must be under assets/): https://evil.example/x.mp4',
    'line 6: invalid path (must be under assets/): javascript:alert(7)',
  ]);
});

test('an asset symlinked out of assets/ is refused', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'proof-link-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'secret.png'), 'x');
  fs.writeFileSync(path.join(dir, 'assets', 'ok.png'), 'x');
  fs.symlinkSync(path.join(dir, 'secret.png'), path.join(dir, 'assets', 'out.png'));
  assert.equal(insideAssets(dir, 'assets/ok.png'), true);
  assert.equal(insideAssets(dir, 'assets/out.png'), false);
  assert.equal(insideAssets(dir, 'assets/missing.png'), true);
  const html = render('## 1. A\n::: screenshot assets/out.png\ncap\n:::\n\n::: video assets/out.png\ncap\n:::\n', { baseDir: dir, warn: () => {}, level: 'min' });
  assert.equal((html.match(/Invalid path, must be under assets\//g) || []).length, 2);
  assert.ok(!html.includes('<video') && !html.includes('data:image'), 'symlinked file was used');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('video paths are URL-encoded per segment', () => {
  const html = render('## 1. A\n::: video assets/demo #1.mp4\ncap\n:::\n', { baseDir: tmp, warn: () => {} });
  assert.match(html, /src="assets\/demo%20%231\.mp4"/);
});

test('no network resource in the page, at any level', () => {
  for (const level of ['min', 'medium', 'full']) {
    const { html } = renderFixture({ level });
    const refs = [...html.matchAll(/\bsrc\s*=\s*["']?(?:[a-z]+:)?\/\/|srcset=|url\(\s*["']?(?:[a-z]+:)?\/\/|import\s*\(|@import|<link\b|<iframe\b|<object\b|<embed\b|cdn\./gi)].map((m) => m[0]);
    assert.deepEqual(refs, [], level);
  }
});

test('levels: min is the chapters only; medium puts the walkthrough on top; full adds the narrated walkthrough above it', () => {
  const min = renderFixture({ level: 'min' }).html;
  assert.ok(!min.includes('id="walkthrough"') && !min.includes('id="tour"'), 'min: no walkthrough, no video');
  const { html, warnings } = renderFixture({ level: 'medium' });
  assert.deepEqual(warnings, []);
  for (const h of [min, html]) assert.ok(!h.includes('class="deck"') && !h.includes('class="slide'), 'no slide deck at any level');
  const top = html.slice(html.indexOf('</header>'), html.indexOf('id="index"'));
  assert.match(top, /^<\/header>\s*<section class="walkthrough" id="walkthrough"/, 'the walkthrough is the top of the page');
  assert.ok(!html.includes('id="tour"'));
  assert.match(html, /<p class="wlink"><a href="#walkthrough">↑ Walkthrough<\/a>: the change on one record, 3 steps<\/p>/, 'the index links back to it');
  const full = renderFixture({ level: 'full' });
  assert.match(full.html, /<\/header>\s*<section class="tour" aria-label="Narrated tour"><video id="tour" controls preload="metadata" playsinline src="assets\/tour\.mp4">[\s\S]*?<\/section>\s*<section class="walkthrough"/, 'full: the video, then the walkthrough');
  assert.match(full.html, /<li><a href="#tour" data-seek="12">▶ 0:12<\/a> Step 2\. Press Reparse<\/li>/, 'a walkthrough step is a mark under the player');
  assert.match(full.html, /<h4>Press Reparse <a class="seek" href="#tour" data-seek="12">▶ 0:12<\/a><\/h4>/, 'and has a seek link');
  assert.match(full.html, /<a href="#tour" data-seek="42">▶ 0:42<\/a> 2\. Reparse API/);
  assert.match(full.html, /<h2>2\. Reparse API <a class="seek" href="#tour" data-seek="42">▶ 0:42<\/a><\/h2>/);
  assert.ok(!full.html.includes('class="deck"'));
  assert.deepEqual(full.warnings, ['video not found: assets/tour.mp4']);
  assert.throws(() => render('## 1. A\n', { baseDir: tmp, level: 'max' }), /level "max"/);
});

test('a missing video or walkthrough is said on the page as not yet shown, never left out silently', () => {
  const warnings = [];
  const src = SOURCE.replace(/^video: .*\n/m, '').replace(/^level: .*\n/m, 'level: full\n');
  const html = render(src, { baseDir: FIXTURE, warn: (w) => warnings.push(w) });
  assert.deepEqual(warnings, ['level full needs a front matter "video:"; the page says the narrated walkthrough is not yet shown']);
  const top = html.slice(html.indexOf('</header>'), html.indexOf('id="index"'));
  assert.match(top, /<section class="tour" aria-label="Narrated walkthrough"><div class="part p-not-yet-shown"><p class="plabel">Not yet shown<\/p><p>The narrated walkthrough: this proof is at level full, but its video has not been made yet\. The walkthrough below stands in for it\.<\/p><\/div><\/section>\s*<section class="walkthrough"/);
  assert.ok(!html.includes('id="tour"'), 'no player without a video');
  assert.ok(!/<a [^>]*data-seek/.test(html), 'no seek links without a video');
  const bare = [];
  const none = render('## 1. A\n', { baseDir: tmp, warn: (w) => bare.push(w) });
  assert.deepEqual(bare, ['level medium needs a "## Walkthrough"; the page says the walkthrough is not yet shown']);
  assert.match(none, /<section class="walkthrough" id="walkthrough" aria-label="Walkthrough"><div class="part p-not-yet-shown"><p class="plabel">Not yet shown<\/p><p>The walkthrough: this proof is at level medium, but it has no walkthrough yet\./);
});

test('header stamps commit, branch, base, environment and who checked', () => {
  const { html } = renderFixture();
  assert.match(html, /<p class="stamp">commit <code>a1b2c3d<\/code> · branch <code>fix\/invoice-reparse-totals<\/code> · base <code>main @ 9f8e7d6<\/code> · local · node 22 · postgres 16 \(seeded, disposable\) · checked by checker thread on a second model<\/p>/);
  assert.match(render('---\nchecked: self\n---\n', { baseDir: tmp }), /· self-checked<\/p>/);
  assert.match(render('---\ncommit: c\n---\n', { baseDir: tmp }), /· not checked yet<\/p>/);
});

test('feedback: a box per chapter and item; general note first, then document order', () => {
  const { html } = renderFixture();
  const ids = [...html.matchAll(/<div class="comment" data-id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['Step 1', 'Step 2', 'Step 3', 'Walkthrough', '1.1', '1.2', '1.3', 'Chapter 1', '2.1', '2.2', 'Chapter 2']);
  assert.match(html, /data-id="Step 2" data-label="Press Reparse"/);
  assert.match(html, /data-id="1\.2" data-label="The list shows the new total without a reload"/);
  const msg = compileFeedback('invoice-reparse', 'a1b2c3d', 'Good overall.\nOne more thing.', [
    { id: '1.1', label: 'Reparse fixes a wrong total, without touching the UI', comment: 'show the base run' },
    { id: '1.2', label: 'The list shows the new total without a reload', comment: '' },
    { id: 'Chapter 2', label: 'Reparse API', comment: '  too slow  ' },
  ]);
  assert.equal(msg, [
    'Feedback on proof `invoice-reparse` @ a1b2c3d',
    '',
    'Overall: Good overall.',
    '  One more thing.',
    '',
    '- **1.1** (Reparse fixes a wrong total, without touching the UI): show the base run',
    '- **Chapter 2** (Reparse API): too slow',
    '',
  ].join('\n'));
  assert.equal(compileFeedback('p', 'c', '', []), 'Feedback on proof `p` @ c\n');
  // The page ships the same function, and the copy bar stays hidden until there is a comment.
  assert.ok(html.includes(compileFeedback.toString()));
  assert.match(html, /"proof":"invoice-reparse","commit":"a1b2c3d"/);
  assert.match(html, /<footer class="bar" hidden>/);
});

test('CLI writes proof.html next to proof.md and fails cleanly on a bad source', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'proof-test-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), path.join(dir, 'proof.md'), '--level', 'min'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(dir, 'proof.html'));
  assert.ok(fs.statSync(path.join(dir, 'proof.html')).size > 10000);
  fs.writeFileSync(path.join(dir, 'proof.md'), '## 1. A\n::: bogus\n:::\n');
  const bad = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), path.join(dir, 'proof.md')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /line 2: unknown cell type/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('asset names with spaces render (macOS screenshot names); every other path rule still holds', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'proof-space-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  const jpg = fs.readdirSync(path.join(FIXTURE, 'assets')).find((f) => f.endsWith('.jpg'));
  const name = 'CleanShot 2026-12-07 at 00.51.46.jpg';
  fs.copyFileSync(path.join(FIXTURE, 'assets', jpg), path.join(dir, 'assets', name));
  fs.writeFileSync(path.join(dir, 'secret two.png'), 'x');
  fs.symlinkSync(path.join(dir, 'secret two.png'), path.join(dir, 'assets', 'out link.png'));
  assert.equal(assetPath(`assets/${name}`), `assets/${name}`);
  const warnings = [];
  const html = render([
    '## 1. A',
    `::: screenshot assets/${name}`, 'cell', ':::', '',
    `![angle](<assets/${name}>)`, '',
    `![encoded](assets/${name.replace(/ /g, '%20')})`, '',
    '::: video assets/tour one.mp4', 'cap', ':::', '',
    '![up](<assets/../../x y.png>)', '',
    '![dots](assets/%2e%2e/%2e%2e/secret%20two.png)', '',
    '![link](<assets/out link.png>)', '',
  ].join('\n'), { baseDir: dir, warn: (w) => warnings.push(w), level: 'min' });
  assert.equal((html.match(/<img src="data:image\/jpeg;base64,/g) || []).length, 3, 'cell, <angle> and %20 forms all inline the file');
  assert.match(html, /src="assets\/tour%20one\.mp4"/, 'video src is URL-encoded');
  assert.equal((html.match(/Invalid path, must be under assets\//g) || []).length, 3, 'escape, encoded escape and symlink stay refused');
  assert.ok(!warnings.some((w) => w.includes(name)), warnings.join('\n'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a replay with a placeholder is flagged: a run or request argument holding <name> cannot run as written', () => {
  const warnings = [];
  const src = '## 1. A\n### 1.1 B\n#### Result\n::: run bb browser-automation run <session> --script x\n```text\nok\n```\n:::\n::: request GET /items/<id> → 200\n```http\nGET /\n```\n:::\n::: run sort < in.txt\n```text\na\n```\n:::\n::: run cat <<EOF\n```text\na\n```\n:::\n';
  render(src, { baseDir: tmp, warn: (w) => warnings.push(w), level: 'min' });
  assert.deepEqual(warnings, [
    'line 4: the replay holds a placeholder (<session>); write it so it runs as written, or as numbered manual steps',
    'line 9: the replay holds a placeholder (<id>); write it so it runs as written, or as numbered manual steps',
  ]);
});

// ---------- walkthrough ----------

const walkOf = (html) => html.slice(html.indexOf('<section class="walkthrough"'), html.indexOf('<section class="index"'));
const MIN_WALK = (over = {}) => {
  const parts = {
    idea: '### The idea\n#### Before\n| a |\n|---|\n| 1 |\n#### After\n| a |\n|---|\n| ==2== |\n',
    record: '### One record, step by step\n#### 1. Do it\n##### Did\nd\n##### State\n::: state t\n| a |\n|---|\n| ==2== |\n:::\n##### Rule\nr [1.1](#item-1-1)\n##### Screen\nNo screen: an API call.\n',
    where: '### Where it shows\nNo screen changed.\n',
    rules: '### The rules\n#### R\nx [1.1](#item-1-1)\n',
    not: '### Not in this change\n- n\n',
    runs: '### Proof it runs\n- 1 test ran\n',
    ...over,
  };
  return `## Walkthrough\n${Object.values(parts).join('')}\n## 1. C\n### 1.1 I\n#### Plan\np\n`;
};

test('walkthrough: the five parts render in order at the top, ids in place, and the index points back', () => {
  const doc = parse(SOURCE);
  assert.deepEqual(doc.walkthrough.sections.map((s) => s.key), ['idea', 'record', 'where', 'rules', 'not', 'runs']);
  const w = walkOf(renderFixture().html);
  const order = ['id="wt-idea"', 'class="panel before"', 'class="panel after"', 'class="means"', 'id="wt-record"', 'id="step-1"', 'id="step-2"', 'id="step-3"', 'id="wt-where"', 'class="gallery"', 'id="wt-rules"', 'class="rcard"', 'id="wt-not"', 'id="wt-runs"'];
  const at = order.map((s) => w.indexOf(s));
  assert.ok(at.every((x) => x >= 0), `missing: ${order.filter((_, k) => at[k] < 0)}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in order');
  assert.match(w, /<section class="wsec rules"><h3 id="wt-rules">The rules<\/h3><div class="rcards"><div class="rcard">/, 'the heading sits above the card grid, not in it');
  assert.ok(!/(^|\})\.rules\{/.test(renderFixture().html.match(/<style>([\s\S]*?)<\/style>/)[1]), 'no grid on the section itself');
  assert.match(w, /<section class="wsec two"><div class="panel" id="wt-not-box">.*<div class="panel" id="wt-runs-box">/s, 'Not in this change beside Proof it runs');
  assert.equal((w.match(/<figure class="shot">/g) || []).length, 2 + 2, 'two step screens and two in the gallery');
  // Each gallery tile keeps a screen with the prose after it (its replay); prose before the first screen stays above.
  const g = render(MIN_WALK({ where: '### Where it shows\nLead line.\n::: screenshot assets/a.jpg\ncap a\n:::\n1. replay a\n::: screenshot assets/b.jpg\ncap b\n:::\n' }), { baseDir: tmp, warn: () => {} });
  assert.match(g, /<h3 id="wt-where">Where it shows<\/h3><p>Lead line\.<\/p>\n<div class="gallery"><div class="tile"><figure class="shot">[\s\S]*?cap a[\s\S]*?<ol>\n<li>replay a<\/li>\n<\/ol>\n<\/div><div class="tile"><figure class="shot">[\s\S]*?cap b/);
  // The source decides nothing about order: a section out of place, missing or unknown is an error with its line.
  assert.throws(() => parse(MIN_WALK({ idea: '', where: '### Where it shows\nx\n### The idea\n#### Before\nb\n#### After\na\n' })), /line \d+: "### The idea" is out of order/);
  assert.throws(() => parse(MIN_WALK({ not: '' })), /line 1: the walkthrough has no "### Not in this change"/);
  assert.throws(() => parse(MIN_WALK({ runs: '### Summary\n' })), /unknown walkthrough section "### Summary"/);
  assert.throws(() => parse(MIN_WALK({ idea: '### The idea\n#### Before\nb\n' })), /The idea has no "#### After"/);
  assert.throws(() => parse(MIN_WALK({ where: '### Where it shows\n#### Gallery\n' })), /"#### Gallery" inside "### Where it shows"/);
  assert.throws(() => parse('## 1. C\n### 1.1 I\n#### Plan\n##### Did\n'), /only walkthrough steps use #####/);
  assert.deepEqual(render(MIN_WALK(), { baseDir: tmp, warn: (x) => assert.fail(x) }).match(/id="step-\d"/g), ['id="step-1"']);
});

test('walkthrough steps: did, state after (a table, changed cells marked), rule, screen; or not yet shown with why', () => {
  const w = walkOf(renderFixture().html);
  const step = (n) => w.slice(w.indexOf(`id="step-${n}"`), w.indexOf('</li>', w.indexOf(`id="step-${n}"`)));
  const s2 = step(2);
  const labels = [...s2.matchAll(/<p class="plabel">([^<]+)<\/p>/g)].map((m) => m[1]);
  assert.deepEqual(labels.slice(0, 4), ['Did', 'State after', 'Rule', 'Screen']);
  assert.match(s2, /<p class="scount">Step 2 of 3<\/p><h4>Press Reparse<\/h4>/);
  assert.match(s2, /<figure class="cell state"><figcaption class="label">state · invoices and audit events after Reparse<\/figcaption><div class="table"><table>/, 'state is a table in a labelled box');
  assert.equal((s2.match(/<table>/g) || []).length, 2, 'rows and audit events');
  assert.match(s2, /<td><mark>120<\/mark><\/td>/, 'a changed cell is marked');
  assert.match(s2, /<p class="legend"><mark>marked<\/mark> = changed by this step<\/p>/);
  assert.match(s2, /<div class="spart s-rule"><p class="plabel">Rule<\/p><p>The total comes from the shared resolver \(<a href="#item-1-1">1\.1<\/a>\)/);
  assert.match(s2, /<div class="sright"><div class="spart s-screen"><p class="plabel">Screen<\/p><figure class="shot"><img src="data:image\/jpeg/);
  assert.ok(!/<mark>/.test(step(1).replace(/<p class="legend">.*?<\/p>/, '')), 'nothing marked in a step that changed nothing');
  const s3 = step(3);
  assert.match(s3, /<div class="spart p-not-yet-shown"><p class="plabel">Not yet shown<\/p><p>The list kept 145 until a reload/);
  assert.ok(!s3.includes('s-state') && !s3.includes('class="sright"'), 'a step not shown live has no state or screen box');
  // A step must say what was done, the state after it and its screen, unless it says why it was not shown live.
  const one = (body) => MIN_WALK({ record: `### One record, step by step\n#### 1. Do it\n${body}` });
  assert.throws(() => parse(one('##### Did\nd\n##### Rule\nr\n##### Screen\ns\n')), /step 1 has no "##### State" \(when it could not be done live, say why under "##### Not yet shown"\)/);
  assert.throws(() => parse(one('##### Did\nd\n##### State\ns\n##### Screen\ns\n')), /step 1 has no "##### Rule"/);
  assert.throws(() => parse(one('##### Did\nd\n##### Did\nd\n')), /"##### Did" in step 1 appears twice/);
  assert.throws(() => parse(one('##### Verdict\nv\n')), /unknown step part "##### Verdict"/);
  assert.throws(() => parse(MIN_WALK({ record: '### One record, step by step\n#### 2. Skip\n' })), /step 2 is out of order \(expected step 1\)/);
  assert.doesNotThrow(() => parse(one('##### Did\nd\n##### Rule\nr\n##### Not yet shown\nnot reproduced live; covered by test M-219\n')));
  // ==x== needs text right inside the marks; a lone == stays text.
  const h = render(MIN_WALK({ runs: '### Proof it runs\na == b and ==c== and == d ==\n' }), { baseDir: tmp });
  assert.match(h, /a == b and <mark>c<\/mark> and == d ==/);
});

test('a state table holding a secret by its column name is flagged unless redacted', () => {
  assert.deepEqual(unredacted(['| id | api_key | Password | note |', '|---|---|---|---|', '| 1 | ‹redacted› | hunter2 | x |', '| 2 | | ==s3cret== | y |']), ['Password']);
  assert.deepEqual(unredacted(['| id | token |', '|---|---|', '| 1 | ‹redacted› |', '', 'text', '| session | b |', '|---|---|', '| abc | 1 |']), ['session']);
  const warnings = [];
  const src = MIN_WALK({ record: '### One record, step by step\n#### 1. Do it\n##### Did\nd\n##### State\n::: state users\n| id | auth_token |\n|---|---|\n| 1 | eyJhbGci |\n:::\n##### Rule\nr\n##### Screen\ns\n' });
  render(src, { baseDir: tmp, warn: (w) => warnings.push(w) });
  assert.deepEqual(warnings, [`line ${src.split('\n').indexOf('::: state users') + 1}: state column "auth_token" holds a value; write it as ‹redacted›`]);
});

test('rule cards link to the chapter or item that proves them; links to anything the page lacks are flagged', () => {
  const w = walkOf(renderFixture().html);
  const cards = [...w.matchAll(/<div class="rcard">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  assert.equal(cards.length, 3);
  const html = renderFixture().html;
  for (const c of cards) {
    const targets = [...c.matchAll(/href="#((?:item|ch)-[\d-]+)"/g)].map((m) => m[1]);
    assert.ok(targets.length, `card links nowhere: ${c}`);
    for (const t of targets) assert.match(html, new RegExp(`id="${t}"`), `#${t} exists`);
  }
  assert.throws(() => parse(MIN_WALK({ rules: '### The rules\n#### Tax drafted\nno link here\n' })), /rule "Tax drafted" links to no chapter or item/);
  assert.throws(() => parse(MIN_WALK({ rules: '### The rules\n' })), /The rules has no rule card/);
  const warnings = [];
  render(MIN_WALK({ rules: '### The rules\n#### R\nx [9.9](#item-9-9)\n' }), { baseDir: tmp, warn: (x) => warnings.push(x) });
  assert.deepEqual(warnings, [`line ${MIN_WALK().split('\n').indexOf('#### R') + 2}: link to #item-9-9, which this page does not have`]);
});

test('without JS every step shows as a list; the script only adds the one-at-a-time stepper', () => {
  const html = renderFixture().html;
  const noJs = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const w = walkOf(noJs);
  assert.match(w, /<section class="wsec stepper">/);
  assert.ok(!/<section class="wsec stepper[^"]*\bjs\b/.test(w), 'the js class is added by the script, not the page');
  const items = [...w.matchAll(/<li class="step" id="step-(\d+)"/g)].map((m) => m[1]);
  assert.deepEqual(items, ['1', '2', '3'], 'every step is a list item in an <ol>');
  assert.match(w, /<ol class="steps"><li class="step" id="step-1">/);
  assert.ok(!/<li class="step[^>]*hidden/.test(w), 'no step is hidden by markup');
  assert.match(w, /<p class="stepbtns" hidden><button type="button" data-go="-1">← Back<\/button> <span class="stepcount">Step 1 of 3<\/span> <button type="button" data-go="1">Next →<\/button><\/p>/, 'Back / Next stay hidden without the script');
  assert.match(w, /<nav class="stepnav" aria-label="Steps"><a href="#step-1">1\. Seed INV-42<\/a><a href="#step-2">2\. Press Reparse<\/a><a href="#step-3">3\. Open the list<\/a><\/nav>/, 'step chips are plain anchors');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.stepper\.js \.step\{display:none\}/);
  assert.match(css, /\.stepper\.js \.step\.on\{display:block\}/);
  assert.ok(!/(^|\})\.step\{[^}]*display:none/.test(css), 'steps are only hidden under .js');
  assert.match(html, /stepper\.classList\.add\('js'\);\s*btns\.hidden = false;/, 'the script turns the stepper on');
});

test('walkthrough text is escaped and holds no verdict words', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const src = MIN_WALK({ record: `### One record, step by step\n#### 1. ${evil}\n##### Did\n${evil}\n##### State\n::: state ${evil}\n| a |\n|---|\n| ==${evil}== |\n:::\n##### Rule\n${evil} [1.1](#item-1-1)\n##### Screen\n${evil}\n`, rules: `### The rules\n#### ${evil}\n${evil} [1.1](#item-1-1)\n` });
  const html = render(src, { baseDir: tmp, warn: () => {} });
  assert.ok(!html.includes('<img src=x'), 'raw tag leaked');
  assert.ok(html.includes('<mark>&lt;img src=x onerror=alert(1)&gt;</mark>'));
  for (const level of ['medium', 'full']) {
    const text = unesc(walkOf(renderFixture({ level }).html));
    assert.ok(!/✅|⚠|❌|\bscores?\b|\bverdict\b|\bproven\b|\bbroken\b|\blooks good\b|\bworks\b|\bclean\b|\bnice\b|\bgreen\b/i.test(text), `${level}: verdict wording in the walkthrough`);
  }
});
