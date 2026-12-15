# Video

In a full proof with video, the Solution holds a narrated video, right under its comparison. It follows the proof's own order: the problem, what was asked, each step of the record as it happens in the throwaway run, and what is not yet shown. Record it against the throwaway run before it is stopped, starting from the snapshot (SKILL.md Make step 3). Everything lives in `<P>/assets/`.

1. **Scene script.** Write `<P>/assets/tour.scenes.json`: the start URL, the viewport, and the scenes in that order: one for the problem, one for the asks, one or more per step (the step's Did as actions, what changed as narration), one for what is not yet shown. Each scene is one narration line (what the viewer should notice, in the user's terms, ≤ 25 words) and the browser actions that show it. Narrate like the proof: what was built and why, what is not yet shown; no verdicts. A step marked Not yet shown is narrated as such, over its last screen. About 10–20 s per step unless the style file says otherwise; apply its voice, pace and language.
2. **Voice.** One audio file per scene with **voice**; its length sets the scene's length. No voice available → `"voice": "none"`: silent scenes timed by word count, captions only, and the Solution says "no narration" under the video.
3. **Record** with **record**: run each scene's actions first; the narration starts once they finish and the screen holds until it ends, so picture and words stay in step.
4. **Mux** with ffmpeg: H.264 + AAC mp4, the narration placed at each scene's measured start, captions burned in when ffmpeg has the `subtitles` filter, else a soft caption track.
5. **Look.** The script extracts one frame per scene, mid-scene. Open each (≤ ~10 per video) and check that it shows what its narration says. A frame that doesn't (wrong page, spinner, nothing changed yet) → fix the actions or add a wait, then re-record.
6. **Link.** The script prints each scene's start. Put the video link in the Solution, right under its comparison, with the scene list (`0:12 Step 1 · 0:31 Step 2`), as in [document.md § Evidence formats](document.md#evidence-formats). Keep the scenes file; delete the frames once checked.

## Update

After the work changed, the video shows the old commit. In `tour.scenes.json`, rewrite the narration and actions of every scene whose step or section changed, add scenes for new steps and drop those for removed ones; leave the other scenes as they are. Then, against a fresh throwaway run, run steps 2–6 again: the script records the whole video in one take, and every timestamp comes from its new output. A proof that gets its video on this update has no scenes file yet: make the video from step 1.

## Recipe

Run [scripts/video.mjs](../scripts/video.mjs) from the repo, so it finds the project's Playwright, else the shared tools folder in [runtimes.md § Playwright](runtimes.md#playwright):

```sh
node <skill dir>/scripts/video.mjs <P>/assets/tour.scenes.json <P>/assets/tour.mp4
```

It prints the video path, its length, the voice and caption mode used, each scene's start, and the frame files to look at. Exit 2 means Playwright is missing: ask the user before installing it.

`tour.scenes.json` (the `step` key is only for you, to map scenes to timestamps):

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
