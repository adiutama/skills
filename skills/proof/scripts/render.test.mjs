// The renderer must turn proof.md into one safe, self-contained page whose feedback message has one exact shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, render, highlight, tagOf, compileFeedback, cellLabel, normalizeStatus, assetPath, insideAssets, CELL_TYPES, MERMAID_CDN } from './render.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures/sample');
const SOURCE = fs.readFileSync(path.join(FIXTURE, 'proof.md'), 'utf8');
const renderFixture = () => {
  const warnings = [];
  return { html: render(SOURCE, { baseDir: FIXTURE, warn: (w) => warnings.push(w) }), warnings };
};

test('parses every cell type and assigns ids per claim, claim 0 outside claims', () => {
  const { meta, sections, claims } = parse(SOURCE);
  assert.equal(meta.proof, 'invoice-reparse');
  assert.equal(meta.request, 'make reparse fix totals without patching the UI');
  const cells = sections.flatMap((s) => s.items);
  for (const t of CELL_TYPES) assert.ok(cells.some((c) => c.type === t), `fixture has a ${t} cell`);
  assert.deepEqual(cells.map((c) => c.id), ['C0.1', 'C1.1', 'C1.2', 'C1.3', 'C1.4', 'C1.5', 'C2.1', 'C2.2', 'C3.1', 'C3.2', 'C3.3', 'C4.1', 'C0.2']);
  assert.deepEqual(claims.map((c) => [c.n, c.status, c.source]), [
    [1, '✅', 'user'], [2, '✅', 'spec: R4 in docs/specs/reparse.md'], [3, '⚠️', 'inferred'], [4, '❌', 'user'],
  ]);
  assert.equal(claims[0].quote, 'reparse should fix it, never patch the UI');
});

test('a ::: inside a code fence does not close the cell; bad cells fail with a line number', () => {
  const doc = parse('## Claim 1 · x\nstatus: ✅\n\n::: run echo\n```text\n:::\n```\n:::\n');
  assert.equal(doc.claims[0].items.length, 1);
  assert.match(doc.claims[0].items[0].body.join('\n'), /^```text\n:::\n```$/);
  assert.throws(() => parse('::: chart\n:::\n'), /line 1: unknown cell type "chart"/);
  assert.throws(() => parse('::: run ls\nout\n'), /line 1: cell "run" has no closing :::/);
});

test('status accepts icons or words; a missing or odd status is never upgraded', () => {
  assert.equal(normalizeStatus('✅'), '✅');
  assert.equal(normalizeStatus('broken'), '❌');
  assert.equal(normalizeStatus('⚠ partial'), '⚠️');
  assert.equal(normalizeStatus('looks fine'), '⚠️');
  assert.equal(parse('## Claim 1 · no status line\n').claims[0].status, '⚠️');
  // Only the exact token counts: extra words and inherited object keys stay ⚠️.
  assert.equal(normalizeStatus('✅ but reproduction failed'), '⚠️');
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal(normalizeStatus(k), '⚠️', k);
  const { claims } = parse('## Claim 1 · x\nstatus: constructor\n');
  assert.equal(claims[0].status, '⚠️');
  assert.match(render('## Claim 1 · x\nstatus: constructor\n', { baseDir: os.tmpdir() }), /⚠️ 1 not verified/);
});

test('escapes HTML in every piece of user text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const src = `---\nproof: p\ntitle: ${evil}\ncommit: c\nrequest: ${evil}\n---\n## Claim 1 · ${evil}\nstatus: ✅ · source: ${evil} · quote: ${evil}\n\n::: explain\n${evil} [x](javascript:alert(1))\n:::\n\n::: code ${evil}:1\n\`\`\`ts\n${evil}\n\`\`\`\n:::\n\n::: run ${evil}\n\`\`\`\n${evil}\n\`\`\`\n:::\n\n::: request ${evil}\n\`\`\`http\n${evil}\n\`\`\`\n:::\n\n::: video ${evil}\n${evil}\n:::\n\n::: diagram\n\`\`\`mermaid\n${evil}\n\`\`\`\n:::\n\n${evil}\n\n## ${evil}\n- ${evil}\n`;
  const html = render(src, { baseDir: os.tmpdir() });
  assert.ok(!html.includes('<img src=x'), 'raw tag leaked');
  assert.ok(!/href="javascript:/i.test(html), 'javascript: link leaked');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  // The data block can't be closed early by a </script> in the proof name.
  const breakout = render('---\nproof: a</script><script>alert(1)//\ncommit: c\n---\n', { baseDir: os.tmpdir() });
  assert.ok(!breakout.includes('a</script><script>'));
});

test('inlines images as data URIs and marks missing files instead of dropping them', () => {
  const { html, warnings } = renderFixture();
  assert.match(html, /<img src="data:image\/jpeg;base64,\/9j\//);
  assert.ok(!html.includes('src="assets/invoice-42.jpg"'));
  assert.deepEqual(warnings, ['C4.1: video not found: assets/claim4.mp4']);
  const missing = render('::: screenshot assets/nope.png\nshot\n:::\n', { baseDir: os.tmpdir(), warn: () => {} });
  assert.match(missing, /Image not found at render/);
});

test('screenshot and video paths must be relative and under assets/; anything else renders inert', () => {
  assert.equal(assetPath('assets/a.mp4'), 'assets/a.mp4');
  assert.equal(assetPath('./assets/x/../b.jpg'), 'assets/b.jpg');
  for (const bad of ['https://evil.example/x.mp4', '//evil.example/x.mp4', 'javascript:alert(7)', '/etc/passwd', '../../secret.png', 'assets/../../x.png', 'other/a.mp4', 'assets\\a.mp4', '']) {
    assert.equal(assetPath(bad), null, bad);
  }
  const warnings = [];
  const html = render('::: video https://evil.example/x.mp4\ncap\n:::\n\n::: video javascript:alert(7)\ncap\n:::\n\n::: screenshot ../../../etc/hosts.png\ncap\n:::\n', { baseDir: FIXTURE, warn: (w) => warnings.push(w) });
  assert.ok(!html.includes('evil.example/x.mp4"'), 'remote video became a src/href');
  assert.ok(!/(?:src|href)="(?:https?:|javascript:|\/\/)/i.test(html), 'unsafe src/href');
  assert.ok(!html.includes('<video'), 'no player for an invalid path');
  assert.equal((html.match(/Invalid path, must be under assets\//g) || []).length, 3);
  assert.deepEqual(warnings, [
    'C0.3: invalid path (must be under assets/): ../../../etc/hosts.png',
    'C0.1: invalid path (must be under assets/): https://evil.example/x.mp4',
    'C0.2: invalid path (must be under assets/): javascript:alert(7)',
  ]);
});

test('an asset symlinked out of assets/ is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-link-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'secret.png'), 'x');
  fs.writeFileSync(path.join(dir, 'assets', 'ok.png'), 'x');
  fs.symlinkSync(path.join(dir, 'secret.png'), path.join(dir, 'assets', 'out.png'));
  assert.equal(insideAssets(dir, 'assets/ok.png'), true);
  assert.equal(insideAssets(dir, 'assets/out.png'), false);
  assert.equal(insideAssets(dir, 'assets/missing.png'), true);
  const warnings = [];
  const html = render('::: screenshot assets/out.png\ncap\n:::\n\n::: video assets/out.png\ncap\n:::\n', { baseDir: dir, warn: (w) => warnings.push(w) });
  assert.equal((html.match(/Invalid path, must be under assets\//g) || []).length, 2);
  assert.ok(!html.includes('<video') && !html.includes('data:image'), 'symlinked file was used');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('video paths are URL-encoded per segment', () => {
  const html = render('::: video assets/demo #1.mp4\ncap\n:::\n', { baseDir: os.tmpdir(), warn: () => {} });
  assert.match(html, /src="assets\/demo%20%231\.mp4"/);
  assert.ok(!html.includes('src="assets/demo #1.mp4"'));
});

test('no network references except the optional mermaid CDN', () => {
  const { html } = renderFixture();
  const refs = [...html.matchAll(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\/[^"'\s>]+|url\(\s*["']?(?:https?:)?\/\/[^)]+|import\s*\(\s*['"][^'"]+['"]\s*\)|@import[^;]+/gi)].map((m) => m[0]);
  assert.deepEqual(refs, [`import('${MERMAID_CDN}')`]);
  assert.match(html, /<video controls[^>]*src="assets\/claim4.mp4"/);
  const noMermaid = render('::: explain\nhi\n:::\n', { baseDir: os.tmpdir() });
  assert.ok(!noMermaid.includes(MERMAID_CDN), 'CDN only when a mermaid diagram exists');
});

test('page has summary, counts, cell labels, a comment box per claim and cell, and collapses long output', () => {
  const { html } = renderFixture();
  assert.match(html, /✅ 2 proven.*⚠️ 1 not verified.*❌ 1 broken/s);
  assert.match(html, /href="#claim-3"/);
  assert.match(html, />C1\.3 · run</);
  assert.equal((html.match(/class="comment"/g) || []).length, 4 + 13);
  assert.match(html, /Show all 33 lines/);
  assert.match(html, /data-n="42"/);
  // The how-to-give-feedback hint lives in the page, so the chat reply stays three lines.
  assert.match(html, /<p class="hint">Comment on any claim or cell, then Copy feedback and paste it into the chat\.<\/p>/);
});

test('code is highlighted per language; hostile text stays inert and round-trips exactly', () => {
  const unesc = (h) => h.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const evil = `</script><img src=x onerror=alert(1)> "it's" 'a"b' & &amp;`;
  const src = `// ${evil}\n/* ${evil}\n${evil} */ const s = "${evil.replace(/"/g, '\\"')}";\n# ${evil}\n<a title="${evil}">x</a>\n-- ${evil}\n+ ${evil}`;
  for (const lang of ['ts', 'tsx', 'js', 'jsx', 'mjs', 'py', 'go', 'rust', 'java', 'kotlin', 'rb', 'php', 'sh', 'bash', 'zsh', 'fish', 'sql', 'json', 'yaml', 'toml', 'css', 'html', 'xml', 'http', 'diff', 'dockerfile']) {
    const lines = highlight(src.split('\n'), lang);
    assert.ok(lines, `${lang} is known`);
    const html = lines.map((l) => l.html).join('\n');
    assert.ok(!/<(?!\/?span[ >])/.test(html), `${lang}: only span tags`);
    assert.equal(unesc(html), src, `${lang}: text round-trips`);
  }
  assert.equal(highlight(['x'], 'text'), null);
  assert.equal(highlight(['x'], ''), null);
  // A multi-line comment or string colours its own lines and stops there.
  const ts = highlight(['/* a', ' b */ const x = 1;', 'let t = `q', 'r` + 2 // c', 'const y = "open', 'return 3'], 'ts').map((l) => l.html);
  assert.equal(ts[1], '<span class="tc"> b */</span> <span class="tk">const</span> x <span class="tp">=</span> <span class="tn">1</span><span class="tp">;</span>');
  assert.equal(ts[3], '<span class="ts">r`</span> <span class="tp">+</span> <span class="tn">2</span> <span class="tc">// c</span>');
  assert.equal(ts[5], '<span class="tk">return</span> <span class="tn">3</span>');
  const py = highlight(['x = """doc', 'more"""', 'y = 1  # n'], 'py').map((l) => l.html);
  assert.equal(py[1], '<span class="ts">more&quot;&quot;&quot;</span>');
  assert.match(py[2], /<span class="tc"># n<\/span>$/);
  assert.deepEqual(highlight(['@@ -1 +1 @@', '-old', '+new', ' same'], 'diff').map((l) => l.cls), ['', 'del', 'add', '']);
  // In the page: an untagged code cell takes its language from the path; text output stays plain.
  assert.deepEqual([tagOf('scripts/seed_invoices.py:3-9'), tagOf('Dockerfile'), tagOf('notes.txt:1')], ['py', 'dockerfile', '']);
  const { html } = renderFixture();
  assert.match(html, /<pre class="numbered" data-lang="py"><span class="l" data-n="3"><span class="tk">def<\/span>/);
  assert.match(html, /<span class="l add">\+  const net = lines.map\(\(l\) =&gt; /);
  assert.match(html, /data-lang="text"><span class="l">--- at base 9f8e7d6/);
});

test('highlighting never shifts or drops lines, and big bodies render', () => {
  const unesc = (h) => h.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const samples = ['', 'GET /a HTTP/1.1', 'Host: x', '', '{', '  "a": 1', '}', '', '/* c', 'd */ "s', '"""t', 'u"""', '-x', '+y', '@@ z'];
  for (const lang of ['ts', 'py', 'go', 'rust', 'java', 'rb', 'php', 'sh', 'sql', 'json', 'yaml', 'toml', 'css', 'html', 'http', 'diff', 'dockerfile']) {
    for (let a = 0; a < samples.length; a++) {
      const lines = samples.slice(a);
      assert.equal(highlight(lines, lang).length, lines.length, `${lang} from line ${a}`);
    }
  }
  // An http fence that starts blank keeps every line, body included.
  const src = ['', 'GET /a HTTP/1.1', 'Host: x', '', '{', '  "a": 1', '}'];
  const page = render(`::: request GET /a → 200\n\`\`\`http\n${src.join('\n')}\n\`\`\`\n:::\n`, { baseDir: os.tmpdir() });
  const pre = page.match(/<pre[^>]*data-lang="http">([\s\S]*?)<\/pre>/)[1];
  const shown = pre.split('</span><span class="l">').map((l) => unesc(l));
  assert.deepEqual(shown, src.map((l) => l || ' '));
  // A ~130 KB JSON response body (~130k tokens) highlights without overflowing the stack.
  const big = `[${'1,'.repeat(65000)}1]`;
  assert.ok(big.length > 130000);
  const hl = highlight(['HTTP/1.1 200 OK', 'content-type: application/json', '', big], 'http');
  assert.equal(hl.length, 4);
  assert.equal(unesc(hl[3].html), big);
});

test('feedback: general note first, then document order, claim comments included', () => {
  const { sections } = parse(SOURCE);
  const labels = Object.fromEntries(sections.flatMap((s) => s.items).map((c) => [c.id, cellLabel(c)]));
  assert.equal(labels['C1.3'], 'run · `pnpm test resolver`');
  assert.equal(labels['C1.4'], 'screenshot · Invoice 42 after reparse, total 120');
  assert.equal(labels['C2.1'], 'request · POST /invoices/42/reparse → 200');
  const msg = compileFeedback('invoice-reparse', 'a1b2c3d', 'Good overall.\nOne more thing.', [
    { id: 'Claim 1', label: '', comment: 'agree' },
    { id: 'C1.3', label: labels['C1.3'], comment: 'show the base run' },
    { id: 'C1.4', label: labels['C1.4'], comment: '' },
    { id: 'Claim 3', label: '', comment: '  too slow  ' },
  ]);
  assert.equal(msg, [
    'Feedback on proof `invoice-reparse` @ a1b2c3d',
    '',
    'Overall: Good overall.',
    '  One more thing.',
    '',
    '- **Claim 1**: agree',
    '- **C1.3** (run · `pnpm test resolver`): show the base run',
    '- **Claim 3**: too slow',
    '',
  ].join('\n'));
  assert.equal(compileFeedback('p', 'c', '', []), 'Feedback on proof `p` @ c\n');
});

test('the page ships the same compileFeedback the tests check', () => {
  const { html } = renderFixture();
  assert.ok(html.includes(compileFeedback.toString()));
  assert.match(html, /"proof":"invoice-reparse","commit":"a1b2c3d"/);
});

test('CLI writes proof.html next to proof.md and fails cleanly on a bad source', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-test-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), path.join(dir, 'proof.md')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(dir, 'proof.html'));
  assert.ok(fs.statSync(path.join(dir, 'proof.html')).size > 10000);
  fs.writeFileSync(path.join(dir, 'proof.md'), '::: bogus\n:::\n');
  const bad = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), path.join(dir, 'proof.md')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown cell type/);
  fs.rmSync(dir, { recursive: true, force: true });
});
