# Video

At `full` the page opens with a narrated video of the walkthrough, above the walkthrough itself (`min` has neither, `medium` the walkthrough only). It is made from the walkthrough's own sections and steps: the idea, each step of the record as it happens in the live run, then where it shows, and what is not in this change. Record it against the live run after the check and before the run is stopped ([live-run.md](live-run.md)): run its reset command first, so the video starts from the seed. Everything lives in `<P>/assets/`.

1. **Scene script.** Write `<P>/assets/tour.scenes.json`: the start URL, the viewport, and the scenes in walkthrough order: one for the idea, one or more per step (the step's Did as actions, its rule as narration), one for where it shows, one for what is not in this change. Each scene is one narration line (what the viewer should notice, in the user's terms, ≤ 25 words) and the browser actions that show it. Narrate like the proof: what was built and why, what is not yet shown; no verdicts. A step marked Not yet shown is narrated as such, over its last screen. About 10–20 s per step unless the style file says otherwise; apply its voice, pace and language.
2. **Voice.** One audio file per scene with **voice**; its length sets the scene's length. No voice available → `"voice": "none"`: silent scenes timed by word count, captions only, and the page says "no narration" in the Abstract.
3. **Record** with **record**: run each scene's actions, then hold until its narration ends, so picture and words stay in step.
4. **Mux** with ffmpeg: H.264 + AAC mp4, the narration placed at each scene's measured start, captions burned in when ffmpeg has the `subtitles` filter, else a soft caption track.
5. **Look.** The script extracts one frame per scene, mid-scene. Open each (≤ ~10 per video) and check that it shows what its narration says. A frame that doesn't (wrong page, spinner, nothing changed yet) → fix the actions or add a wait, then re-record.
6. **Marks.** The script prints each scene's start. Put `video: assets/tour.mp4` in the front matter and each step's first scene start as `at: m:ss` under its `#### <n>.` heading (and under a walkthrough section's `###` heading when it has its own scene); the page lists them under the player and puts a ▶ seek link on each. Keep the scenes file; delete the frames once checked.

## Update

After the work changed, the video shows the old commit. In `tour.scenes.json`, rewrite the narration and actions of every scene whose step or section changed, add scenes for new steps and drop those for removed ones; leave the other scenes as they are. Then, against the new live run, run steps 2–6 again: the recipe records the whole video in one take, so it re-records every scene, and every `at:` comes from its new output, not the old one. A level that turned `full` on this update has no scenes file yet: make the video from step 1.

## Recipe

Save as `<P>/assets/video.mjs` and run it from the repo (so it finds the project's Playwright, else the shared tools folder in [runtimes.md § Playwright](runtimes.md#playwright)):

```sh
node <P>/assets/video.mjs <P>/assets/tour.scenes.json <P>/assets/tour.mp4
```

It prints the video path, its length, the voice and caption mode used, each scene's start, and the frame files to look at. Exit 2 means Playwright is missing: ask the user before installing it.

`tour.scenes.json` (the `step` key is only for you, to map scenes to `at:`):

```json
{
  "url": "http://localhost:4100/invoices/42",
  "size": [1280, 720],
  "scenes": [
    { "say": "Invoice 42 shows a total of 145: the bundle discount was lost on the sum." },
    { "step": 2, "say": "I press Reparse. The total is now 120, from the shared resolver.", "do": [ { "click": "button:has-text('Reparse')" }, { "wait": 800 } ] },
    { "step": 3, "say": "The list still shows 145 until a reload: not yet shown.", "do": [ { "goto": "http://localhost:4100/invoices" } ] }
  ]
}
```

Actions: `goto` (URL), `click` (selector), `fill` (`[selector, text]`), `press` (key), `scroll` (selector into view), `wait` (ms). Set `"voice"` to a voice name, or `"none"`.

`video.mjs`:

```js
// Narrated browser video. Run from the repo: node <P>/assets/video.mjs <scenes.json> <out.mp4>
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
  s.start = (Date.now() - t0) / 1000;
  for (const a of s.do || []) {
    if (a.goto) await page.goto(a.goto);
    if (a.click) await page.click(a.click);
    if (a.fill) await page.fill(a.fill[0], a.fill[1]);
    if (a.press) await page.keyboard.press(a.press);
    if (a.scroll) await page.locator(a.scroll).scrollIntoViewIfNeeded();
    if (a.wait) await page.waitForTimeout(a.wait);
  }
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
fs.rmSync(work, { recursive: true, force: true });
```
