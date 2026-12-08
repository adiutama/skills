// The bb checker must start under the workflow skill's spawn guard wherever that skill is installed: find-workflow.sh finds it
// beside this skill, in a repo or user skill folder, or in a plugin; the spawn command runtimes.md gives passes spawn-check.sh;
// the raw fallback (no workflow found) is a plain bb thread spawn, which an installed guard refuses, so a subagent comes next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = path.resolve(SKILL, '../workflow');
const GUARD = path.join(WORKFLOW, 'scripts/spawn-check.sh');
const guard = (cmd) => spawnSync('sh', [GUARD, cmd]).status;
const skip = !fs.existsSync(GUARD) && 'workflow skill not beside this one';
const bbCell = () => fs.readFileSync(path.join(SKILL, 'references/runtimes.md'), 'utf8').split('\n').find((l) => l.startsWith('| checker |')).split(' | ')[2];

// A fake skills layout: copies of this skill and of workflow, a HOME, and a cwd outside any repo.
function layout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-find-'));
  const put = (dir, src) => { fs.mkdirSync(path.dirname(dir), { recursive: true }); fs.cpSync(src, dir, { recursive: true, filter: (f) => !f.includes('node_modules') }); };
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const find = (proofDir) => {
    const r = spawnSync('sh', [path.join(proofDir, 'scripts/find-workflow.sh')], { cwd: root, env: { ...process.env, HOME: home, CODEX_HOME: '' }, encoding: 'utf8' });
    const out = r.stdout.trim();
    return { status: r.status, out: out && fs.realpathSync(out) };
  };
  return { root, home, put, find };
}

test('find-workflow.sh finds workflow beside, in another skill folder, in a plugin, and prints nothing when it is missing', { skip }, (t) => {
  const { root, home, put, find } = layout(t);
  put(path.join(root, 'a/proof'), SKILL);
  put(path.join(root, 'a/workflow'), WORKFLOW);
  put(path.join(root, 'b/proof'), SKILL);
  const real = (p) => fs.realpathSync(p);
  assert.deepEqual(find(path.join(root, 'a/proof')), { status: 0, out: path.join(real(root), 'a/workflow/scripts/runtime.sh') }, 'beside');
  assert.deepEqual(find(path.join(root, 'b/proof')), { status: 1, out: '' }, 'missing');
  put(path.join(home, '.claude/plugins/cache/x/wf/1.0/skills/workflow'), WORKFLOW);
  assert.equal(find(path.join(root, 'b/proof')).out, path.join(real(home), '.claude/plugins/cache/x/wf/1.0/skills/workflow/scripts/runtime.sh'), 'plugin');
  put(path.join(home, '.bb/skills/workflow'), WORKFLOW);
  assert.equal(find(path.join(root, 'b/proof')).out, path.join(real(home), '.bb/skills/workflow/scripts/runtime.sh'), 'another skill folder wins over a plugin');
  // A folder named workflow that is not the workflow skill does not count.
  put(path.join(root, 'c/proof'), SKILL);
  fs.mkdirSync(path.join(root, 'c/workflow/scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'c/workflow/scripts/runtime.sh'), '');
  assert.equal(find(path.join(root, 'c/proof')).out, path.join(real(home), '.bb/skills/workflow/scripts/runtime.sh'));
});

test('the bb checker spawns through the path find-workflow.sh prints, per revision, and the guard accepts it', { skip }, () => {
  const bb = bbCell();
  const cmds = [...bb.matchAll(/`([^`]*(?:<printed path>|bb thread spawn)[^`]*)`/g)].map((m) => m[1]).filter((c) => c.includes(' --'));
  const spawn = cmds.find((c) => c.startsWith('sh <printed path> spawn '));
  assert.ok(spawn, 'a spawn through the printed path');
  assert.match(spawn, /--slice <slug>-<rev>/, 'one slice per revision');
  assert.ok(!/--force/.test(spawn), 'no --force: the duplicate guard stays on');
  assert.match(bb, /`sh <skill dir>\/scripts\/find-workflow\.sh`/);
  const real = path.join(WORKFLOW, 'scripts/runtime.sh');
  for (const c of cmds.filter((c) => c.includes('<printed path>'))) assert.equal(guard(c.replace('<printed path>', real)), 0, `refused by the guard: ${c}`);
  const raw = cmds.find((c) => c.startsWith('bb thread spawn '));
  assert.ok(raw, 'a raw spawn when no workflow is found');
  assert.equal(guard(raw), 2, 'an installed guard refuses the raw spawn, so the cell must go on to a subagent');
  assert.match(bb, /subagent \(the Agent tool\)/);
  assert.match(bb, /`checked: self`\) only when none of these can run/);
});
