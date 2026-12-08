// The renderer must turn proof.md into one safe, offline page: an index linked both ways to its chapters,
// no verdict marks, Not yet shown visible, code highlighted, and a feedback message with one exact shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, render, codeBlock, tagOf, compileFeedback, assetPath, insideAssets, readChapters, minutes, CELL_TYPES } from './render.mjs';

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
  for (const t of CELL_TYPES.filter((t) => t !== 'video')) assert.ok(types.has(t), `fixture has a ${t} cell`);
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

test('code is highlighted by Shiki for ts, py, sh, json, http, diff; output stays plain', () => {
  const colored = (h) => /style="--shiki-light:#[0-9A-Fa-f]{6};--shiki-dark:#[0-9A-Fa-f]{6}"/.test(h);
  const samples = { ts: 'const x: number = 1;', py: 'def f(x):\n    return x', sh: 'echo "$HOME" | grep x', json: '{ "a": 1 }', http: 'GET /a HTTP/1.1\nHost: x', diff: '@@ -1 +1 @@\n-old\n+new' };
  for (const [lang, src] of Object.entries(samples)) {
    const h = codeBlock(src, { lang });
    assert.ok(colored(h), `${lang} highlighted`);
    assert.equal(unesc(h.replace(/<button[\s\S]*<\/button>/, '')), src.replace(/\n/g, ''), `${lang} text round-trips`);
  }
  assert.ok(!colored(codeBlock('plain output', { lang: 'text' })), 'text stays plain');
  assert.ok(!colored(codeBlock('x = 1', { lang: 'nosuchlang' })), 'unknown tags stay plain');
  assert.match(codeBlock('-old\n+new\n same', { lang: 'diff' }), /<span class="line del">.*<span class="line add">.*<span class="line">/s);
  assert.deepEqual([tagOf('scripts/seed_invoices.py:3-9'), tagOf('Dockerfile'), tagOf('notes.txt:1'), tagOf('a.ts')], ['py', 'docker', '', 'ts']);
  const { html } = renderFixture();
  assert.match(html, /<pre class="shiki code numbered" data-lang="py"><code style="counter-reset:ln 2"><span class="line"><span style="--shiki-light:#D73A49/);
  assert.match(html, /<pre class="shiki code" data-lang="sh">/);
  assert.match(html, /<pre class="shiki code" data-lang="json">/);
  assert.match(html, /<pre class="shiki code" data-lang="http">/);
  assert.match(html, /<pre class="shiki code out" data-lang="diff">/);
  assert.match(html, /<pre class="shiki code" data-lang="ts">|<pre class="shiki code numbered" data-lang="ts">/);
  assert.match(html, /<span class="line add">/);
  assert.match(html, /\.shiki span\{color:var\(--shiki-light\)\}/);
  assert.match(html, /prefers-color-scheme:dark\)\{\.shiki span\{color:var\(--shiki-dark\)\}/);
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
  assert.equal((html.match(/<img src="data:image\/jpeg;base64,\/9j\//g) || []).length, 3 + 2); // 3 in chapters, 2 on slide 1
  assert.ok(!html.includes('src="assets/'));
  assert.deepEqual(warnings, []);
  const missing = render('## 1. A\n::: screenshot assets/nope.png\nshot\n:::\n\n![x](assets/gone.png)\n', { baseDir: tmp, warn: () => {} });
  assert.equal((missing.match(/Image not found at render/g) || []).length, 2 + 1); // chapter cell + md image + slide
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

test('levels: min has no deck; medium has one slide per chapter; full has the narrated tour with seek links', () => {
  assert.ok(!renderFixture({ level: 'min' }).html.includes('class="deck"'));
  const { html } = renderFixture({ level: 'medium' });
  assert.equal((html.match(/<li class="slide" id="slide-\d+">/g) || []).length, 2);
  assert.match(html, /<li class="slide" id="slide-1"><p class="count">1 \/ 2<\/p><h3>1\. Invoice page<\/h3><div class="screens"><figure><img src="data:image\/jpeg/);
  assert.match(html, /<p class="line">the invoice detail and list screens after a reparse<\/p><a class="go" href="#ch-1">Read chapter 1 →<\/a>/);
  assert.ok(!html.includes('id="tour"'));
  const full = renderFixture({ level: 'full' });
  assert.match(full.html, /<video id="tour" controls preload="metadata" playsinline src="assets\/tour\.mp4">/);
  assert.match(full.html, /<a href="#tour" data-seek="42">▶ 0:42<\/a> 2\. Reparse API/);
  assert.match(full.html, /<h2>2\. Reparse API <a class="seek" href="#tour" data-seek="42">▶ 0:42<\/a><\/h2>/);
  assert.ok(!full.html.includes('class="deck"'));
  assert.deepEqual(full.warnings, ['video not found: assets/tour.mp4']);
  assert.throws(() => render('## 1. A\n', { baseDir: tmp, level: 'max' }), /level "max"/);
});

test('level full with no video says the tour is not yet shown, above the slides that stand in for it', () => {
  const warnings = [];
  const src = SOURCE.replace(/^video: .*\n/m, '').replace(/^level: .*\n/m, 'level: full\n');
  const html = render(src, { baseDir: FIXTURE, warn: (w) => warnings.push(w) });
  assert.deepEqual(warnings, ['level full needs a front matter "video:"; the page says the tour is not yet shown and shows slides']);
  const top = html.slice(html.indexOf('</header>'), html.indexOf('id="index"'));
  assert.match(top, /<section class="tour" aria-label="Narrated tour"><div class="part p-not-yet-shown"><p class="plabel">Not yet shown<\/p><p>The narrated tour: this proof is at level full, but its video has not been made yet\. The slides below stand in for it\.<\/p><\/div><\/section>\s*<section class="deck"/);
  assert.ok(!html.includes('id="tour"'), 'no player without a video');
  assert.ok(!/<a [^>]*data-seek/.test(html), 'no seek links without a video');
});

test('a slide never shows an image the checker moved out of Screens: Limits & gaps and Not yet shown are skipped', () => {
  const md = (body) => `---\nproof: p\n---\n## 1. Page\ncovers: c\n${body}`;
  const slide = (src) => {
    const h = render(src, { baseDir: FIXTURE, level: 'medium' });
    return h.slice(h.indexOf('id="slide-1"'), h.indexOf('</li>', h.indexOf('id="slide-1"')));
  };
  // The stale image was the chapter's only Screens image; the checker left it in Limits & gaps and an item's Not yet shown.
  const stale = md('### 1.1 Item\n#### Plan\np\n#### Not yet shown\n::: screenshot assets/invoice-42.jpg\nstale: shows the old total\n:::\n### Limits & gaps\n::: screenshot assets/reparse-before.jpg\nstale screen\n:::\n');
  assert.match(slide(stale), /No screens in this chapter\./);
  assert.ok(!slide(stale).includes('<img'), 'no stale image on the slide');
  // A screenshot in an item's Result still feeds the slide when Screens is empty.
  const fresh = md('### 1.1 Item\n#### Result\n::: screenshot assets/invoice-list.jpg\nthe list now\n:::\n### Limits & gaps\n::: screenshot assets/reparse-before.jpg\nstale\n:::\n');
  assert.equal((slide(fresh).match(/<img/g) || []).length, 1);
  assert.match(slide(fresh), /alt="the list now"/);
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
  assert.deepEqual(ids, ['1.1', '1.2', '1.3', 'Chapter 1', '2.1', '2.2', 'Chapter 2']);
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
  render(src, { baseDir: tmp, warn: (w) => warnings.push(w) });
  assert.deepEqual(warnings, [
    'line 4: the replay holds a placeholder (<session>); write it so it runs as written, or as numbered manual steps',
    'line 9: the replay holds a placeholder (<id>); write it so it runs as written, or as numbered manual steps',
  ]);
});

