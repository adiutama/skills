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

test('rev.sh: the short sha when clean; when dirty, a hash of the change that moves with every edit, untracked files included', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-rev-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).stdout.trim();
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); git('add', '-A'); git('commit', '-qm', 'c');
  const rev = () => spawnSync('sh', [path.join(SKILL, 'scripts/rev.sh')], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const sha = git('rev-parse', '--short', 'HEAD');
  assert.equal(rev(), sha);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  const d1 = rev();
  assert.match(d1, new RegExp(`^${sha}-dirty-[0-9a-f]{7}$`));
  assert.equal(rev(), d1, 'stable while the tree does not change');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'three\n');
  const d2 = rev();
  assert.notEqual(d2, d1, 'a changed dirty tree is a new revision');
  fs.writeFileSync(path.join(repo, 'new file.txt'), 'x\n');
  const d3 = rev();
  assert.notEqual(d3, d2, 'an untracked file counts');
  fs.writeFileSync(path.join(repo, 'new file.txt'), 'y\n');
  assert.notEqual(rev(), d3, 'an untracked file\'s content counts');
  // An untracked symlink to a folder (node_modules linked in, which `node_modules/` in .gitignore doesn't match) is hashed by its target.
  const d4 = rev();
  fs.symlinkSync(os.tmpdir(), path.join(repo, 'linked'));
  const r = spawnSync('sh', [path.join(SKILL, 'scripts/rev.sh')], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.stderr, '', 'no error on a linked folder');
  assert.notEqual(r.stdout.trim(), d4);
});

test('live-run.md: every command it hands out runs the scripts with bash, and readiness starts from ok=0', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references/live-run.md'), 'utf8');
  const calls = md.match(/\S*\s*'<P>\/live\/(?:up|down)\.sh'/g) || [];
  assert.ok(calls.length >= 3, 'prose names the scripts');
  for (const c of calls) assert.match(c, /^`?bash '<P>\/live\/(?:up|down)\.sh'$/, c);
  assert.match(md, /^ok=0; for i in/m, 'an inherited ok=1 must not count as ready');
});

test('live-run.md: a disposable-environment skill first, else a short recipe that stops only the recorded pid; limits written down', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references/live-run.md'), 'utf8');
  assert.ok(md.trimEnd().split('\n').length <= 70, 'the recipe stays short');
  assert.match(md, /installed skill that sets up disposable local environments .* that you may run yourself, not only the user/);
  assert.match(md, /mktemp -d \/tmp\/proof-XXXXXX/, 'fresh data under /tmp');
  assert.match(md, /trap .* EXIT; trap 'exit 130' INT TERM HUP/, 'up.sh stops the run on every exit until ready');
  assert.match(md, /same\(\) \{ .*ps -o lstart=,command= -p "\$PID".* = "\$CMD" \]; \}/, 'down.sh signals only while the recorded identity matches');
  assert.match(md, /\[ -z "\$left" \] \|\| \{ .*nothing removed/, 'anything left → data kept');
  assert.match(md, /## Known limits/);
  const blocks = [...md.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 2, 'up.sh and down.sh');
  for (const b of blocks) assert.match(b, /^#!\/bin\/bash\n[\s\S]*\[ -n "\$\{BASH_VERSION:-\}" \] \|\| \{ echo 'run with bash'/, 'bash only: dash ignores set -m, so the app would share up.sh\'s group');
  assert.match(blocks[0], /trap 'set \+e; /, 'the trap always reaches down.sh, even when the app already exited');
  assert.match(blocks[0], /HOST=127\.0\.0\.1 npm start/, 'the start line binds loopback');
  assert.match(blocks[0], /ours\(\) \{[\s\S]*pgrep -g "\$PID"[\s\S]*grep -qvE '\^n\(127/, 'probe only a port served by the app\'s group, on loopback only');
  assert.match(blocks[0], /\[ \$s = 0 \] && curl/, 'curl only after ours() says so');
  assert.match(blocks[1], /may not be the run's; check it with ps -p/, 'a reused pid is not handed to the user as the run\'s');
  assert.ok(!/live\.mjs|docker (run|rm|ps|volume)/.test(md), 'no live.mjs, no container recipe');
  assert.match(md, /marker record carrying `@RUN@`.*the walk never touches it/);
});

test('the checker brief is an interface: every runtime term is filled by the author, each pass starts in a new folder', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references/checker.md'), 'utf8');
  const brief = md.slice(md.indexOf('```markdown\n') + 12, md.indexOf('\n```\n', md.indexOf('```markdown')));
  assert.ok(!/\*\*[a-z ]+\*\*/.test(brief), 'no glossary term left for the checker to resolve');
  const author = ['<P>', '<C>', '<skill dir>', '<repo path>', '<commit>', '<base branch>', '<base sha>', '<apps>', '<live>', '<browser>'];
  const checker = ['<tmp dir>', '<test files>', '<n>', '<W>'];
  const found = [...new Set(brief.match(/<[a-z][a-z ]*>|<[A-Z]>/g))];
  for (const p of found) assert.ok(author.includes(p) || checker.includes(p), `unknown placeholder ${p}`);
  for (const p of author) assert.ok(found.includes(p), `the author fills ${p}`);
  assert.match(brief, /^Browser: +<browser>/m);
  assert.match(brief, /^Live run: +<live>/m);
  assert.match(brief, /replay every step in order/, 'the checker replays the walkthrough on the live run');
  assert.match(brief, /run its check command before anything that changes the run \(an item's request, the reset, each walkthrough step\)/, 'check before every change of the live run, items included');
  assert.match(brief, /When the check fails, change nothing on that run/);
  assert.match(brief, /"a --from record": no check or reset/, 'a --from record is not checked or reset');
  assert.match(brief, /"none": nothing to check or reset/);
  assert.match(brief, /Before must match the code at the base <base sha>.*After the stamped tree/, 'Before is checked against the base');
  assert.match(brief, /^Replay: /m);
  assert.ok(!/cp -R <P>\/assets <C>\/assets/.test(brief), 'never copies into an existing assets/');
  assert.match(brief, /mkdir <C>\/pass-<n>/);
  assert.match(brief, /cp -R <P>\/assets <W>\/assets/);
});


test('model invocation is on: no disable flag, Codex implicit invocation allowed, the description names the natural-language triggers', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const front = skill.slice(0, skill.indexOf('\n---', 4));
  assert.ok(!/disable-model-invocation/.test(front));
  assert.match(fs.readFileSync(path.join(SKILL, 'agents/openai.yaml'), 'utf8'), /allow_implicit_invocation: true/);
  const desc = front.match(/^description: (.*)$/m)[1];
  for (const p of ['prove it', 'prove your work', 'show me proof', 'walk me through this change', 'record my feedback', 'analyse my feedback']) assert.ok(desc.includes(`"${p}"`), p);
  assert.match(desc, /Not for proving a theorem/);
});
