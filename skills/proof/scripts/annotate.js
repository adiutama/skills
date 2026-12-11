// Draws numbered marks on the live page before a screenshot; nothing is saved to the app.
// Pass this file's text and the marks to the page's evaluate, e.g.
//   await page.evaluate(`${src}; annotate(${JSON.stringify(marks)})`)
// marks: [{ sel: "css selector", n: 1, note: "optional short label", tone: "change" | "same" }]
// Returns the marks it could not find, so a missing element is never silently skipped.
function annotate(marks) {
  document.querySelectorAll('[data-proof-mark]').forEach((e) => e.remove());
  const tones = { change: '#e11d48', same: '#2563eb' }; // red: what to notice; blue: kept the same, for reference
  const missing = [];
  for (const m of marks) {
    const el = document.querySelector(m.sel);
    if (!el) { missing.push(m.sel); continue; }
    const r = el.getBoundingClientRect();
    const c = tones[m.tone] || tones.change;
    const box = document.createElement('div');
    box.dataset.proofMark = '';
    Object.assign(box.style, {
      position: 'absolute', left: `${r.left + scrollX - 4}px`, top: `${r.top + scrollY - 4}px`,
      width: `${r.width + 8}px`, height: `${r.height + 8}px`, border: `3px solid ${c}`, borderRadius: '6px',
      pointerEvents: 'none', zIndex: 2147483647, boxSizing: 'border-box',
    });
    const tag = document.createElement('div');
    tag.textContent = m.note ? `${m.n}  ${m.note}` : String(m.n);
    Object.assign(tag.style, {
      background: c, color: '#fff', whiteSpace: 'nowrap', position: 'absolute', left: '-3px',
      top: r.top + scrollY < 30 ? 'calc(100% + 4px)' : '-26px', // below the box when there is no room above
      font: '600 13px/20px system-ui, sans-serif', padding: '1px 8px', borderRadius: '10px',
    });
    box.append(tag);
    document.body.append(box);
  }
  return missing;
}
