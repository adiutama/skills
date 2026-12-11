// Narrated browser video. Run from the repo: node <skill dir>/scripts/video.mjs <scenes.json> <out.mp4>
// scenes.json: { "url": "...", "size": [1280, 720], "voice": "Samantha",
//   ("voice": "none" → silent, captions only)
//   "scenes": [ { "say": "narration", "do": [ {"goto": url} | {"click": sel} | {"fill": [sel, text]} | {"press": key} | {"scroll": sel} | {"wait": ms} ] } ] }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const [scenesFile, outFile] = process.argv.slice(2);
const spec = JSON.parse(fs.readFileSync(scenesFile, 'utf8'));
const [W, H] = spec.size || [1280, 720];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-video-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true })); // also on a failed step
const has = (cmd, args = ['-h']) => spawnSync(cmd, args, { stdio: 'ignore' }).error === undefined;
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr}`); return r.stdout; };
const seconds = (f) => Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]));

// Playwright: the project's own (run this from the repo), else the proof tools folder.
let pw;
for (const from of [process.cwd(), path.join(os.homedir(), '.agents/proof/tools')]) {
  try { pw = createRequire(path.join(from, 'package.json'))('playwright'); break; } catch {}
}
if (!pw) { console.error('playwright not found: ask the user, then install it (runtimes.md § Playwright)'); process.exit(2); }

// 1. Voice: one audio file per scene; no TTS → silent scenes timed by word count.
const tts = spec.voice === 'none' ? null : process.platform === 'darwin' && has('say', ['-v', '?']) ? 'say' : has('espeak-ng', ['--version']) ? 'espeak-ng' : null;
const scenes = spec.scenes.map((s, i) => {
  const words = s.say.split(/\s+/).length;
  let audio = null;
  let dur = Math.max(2, words / 2.6);
  if (tts) {
    audio = path.join(work, `s${i}.wav`);
    if (tts === 'say') {
      const aiff = path.join(work, `s${i}.aiff`);
      run('say', [...(spec.voice ? ['-v', spec.voice] : []), '-o', aiff, s.say]);
      run('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ar', '44100', '-ac', '1', audio]);
    } else run('espeak-ng', ['-w', audio, s.say]);
    dur = seconds(audio);
  }
  return { ...s, audio, dur };
});

// 2. Record: actions first, then hold until the scene's narration ends.
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: work, size: { width: W, height: H } } });
const page = await ctx.newPage();
const t0 = Date.now();
if (spec.url) await page.goto(spec.url);
for (const s of scenes) {
  // Actions first, then the scene (narration, caption, frame) starts on the settled screen.
  for (const a of s.do || []) {
    if (a.goto) await page.goto(a.goto);
    if (a.click) await page.click(a.click);
    if (a.fill) await page.fill(a.fill[0], a.fill[1]);
    if (a.press) await page.keyboard.press(a.press);
    if (a.scroll) await page.locator(a.scroll).scrollIntoViewIfNeeded();
    if (a.wait) await page.waitForTimeout(a.wait);
  }
  s.start = (Date.now() - t0) / 1000;
  const left = s.start + s.dur + 0.4 - (Date.now() - t0) / 1000;
  if (left > 0) await page.waitForTimeout(left * 1000);
}
const webm = await page.video().path();
await ctx.close();
await browser.close();

// 3. Captions (SRT) at the measured scene starts.
const ts = (t) => new Date(t * 1000).toISOString().slice(11, 23).replace('.', ',');
fs.writeFileSync(path.join(work, 'captions.srt'), scenes.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.start + s.dur)}\n${s.say}\n`).join('\n'));

// 4. Mux: H.264 + AAC; captions burned in when ffmpeg has libass, else a soft mov_text track.
const burn = /\bsubtitles\b/.test(run('ffmpeg', ['-hide_banner', '-filters']));
const args = ['-v', 'error', '-y', '-i', webm];
const voiced = scenes.filter((s) => s.audio);
voiced.forEach((s) => args.push('-i', s.audio));
const srt = path.join(work, 'captions.srt');
if (!burn) args.push('-i', srt);
const filters = [];
if (voiced.length) {
  voiced.forEach((s, k) => filters.push(`[${k + 1}:a]adelay=${Math.round(s.start * 1000)}:all=1[a${k}]`));
  filters.push(`${voiced.map((_, k) => `[a${k}]`).join('')}amix=inputs=${voiced.length}:normalize=0[aout]`);
}
if (burn) filters.push(`[0:v]subtitles=${srt.replace(/:/g, '\\:')}[vout]`);
if (filters.length) args.push('-filter_complex', filters.join(';'));
args.push('-map', burn ? '[vout]' : '0:v');
if (voiced.length) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '96k');
if (!burn) args.push('-map', `${voiced.length + 1}:s`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng');
args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-preset', 'veryfast', '-movflags', '+faststart', outFile);
run('ffmpeg', args);

// 5. One frame per scene, mid-scene, to look at.
const frames = scenes.map((s, i) => {
  const f = outFile.replace(/\.mp4$/, `-scene${i + 1}.jpg`);
  run('ffmpeg', ['-v', 'error', '-y', '-ss', String(s.start + s.dur / 2), '-i', outFile, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '5', f]);
  return f;
});
console.log(JSON.stringify({ video: outFile, seconds: seconds(outFile), voice: tts || 'none', captions: burn ? 'burned' : 'track', starts: scenes.map((s) => ({ step: s.step, at: `${Math.floor(s.start / 60)}:${String(Math.floor(s.start % 60)).padStart(2, '0')}` })), frames }, null, 2));
