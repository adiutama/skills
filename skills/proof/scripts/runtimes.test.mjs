// The bb checker must start under the workflow skill's spawn guard: the command runtimes.md gives passes spawn-check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.resolve(SKILL, '../workflow/scripts/spawn-check.sh');
const guard = (cmd) => spawnSync('sh', [GUARD, cmd]).status;

test('the bb checker spawns through the workflow wrapper, which the spawn guard accepts', { skip: !fs.existsSync(GUARD) && 'workflow skill not beside this one' }, () => {
  const row = fs.readFileSync(path.join(SKILL, 'references/runtimes.md'), 'utf8').split('\n').find((l) => l.startsWith('| checker |'));
  const bb = row.split(' | ')[2];
  const cmds = [...bb.matchAll(/`([^`]*(?:runtime\.sh|bb thread spawn)[^`]*)`/g)].map((m) => m[1]).filter((c) => c.includes(' --')); // commands, not a name in prose
  const spawn = cmds.find((c) => / spawn /.test(c) && c.includes('runtime.sh'));
  assert.ok(spawn, 'a runtime.sh spawn command in the bb cell');
  for (const c of cmds) assert.equal(guard(c), 0, `refused by the guard: ${c}`);
  assert.equal(guard('bb thread spawn --parent-self --prompt-file x'), 2, 'the guard still refuses a raw spawn');
  assert.match(bb, /checked: self/, 'falls back to a self-check without the workflow skill');
});
