{
const $ = id => document.getElementById(id), el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
// a colour variable as a plain colour the canvas understands, kept until the theme changes
const probe = document.body.appendChild(el('i', { hidden: true })), colors = new Map();
const css = n => { if (!colors.has(n)) { probe.style.color = `var(${n})`; colors.set(n, getComputedStyle(probe).color); } return colors.get(n); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('pp:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('pp:' + k, JSON.stringify(v)); } catch {} } };

let score = null, songId = null, S = null, tl = null, marks = [], comps = [], library = [], db = null, tk = null, view = store.get('view', 'sheet');
let posMap = [], barBoxes = [], sheetIds = new Map(), loadNo = 0;

// ---------- sound ----------
let ctx = null, master = null, clickGain = null, buffers = new Map(), sounding = new Set(), voiceGain = new Map(), samplesReady = null;
const NAMES = { C: 0, Ds: 3, Fs: 6, A: 9 };
const SAMPLES = [];
for (let o = 0; o <= 8; o++) for (const n in NAMES) { const m = 12 * (o + 1) + NAMES[n]; if (m >= 21 && m <= 108) SAMPLES.push([m, n + o]); }
function audio() {
  if (!ctx) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} // iPhone: play with the mute switch on
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(comp); comp.connect(ctx.destination);
    clickGain = ctx.createGain(); clickGain.gain.value = 0.35; clickGain.connect(ctx.destination);
    voices();
    samplesReady = Promise.all(SAMPLES.map(async ([m, n]) => {
      const r = await fetch('samples/' + n + '.mp3'); if (!r.ok) throw new Error('samples');
      const data = await r.arrayBuffer();
      buffers.set(m, await new Promise((ok, no) => ctx.decodeAudioData(data, ok, no)));
    }));
  }
  if (ctx.state !== 'running') ctx.resume();
  return samplesReady;
}
function voices() {
  if (!ctx || !score) return;
  for (const v of score.voices) {
    if (!voiceGain.has(v.key)) { const g = ctx.createGain(); g.connect(master); voiceGain.set(v.key, g); }
    voiceGain.get(v.key).gain.setTargetAtTime(S.v[v.key].on ? S.v[v.key].vol : 0, ctx.currentTime, 0.015);
  }
}
function strike(midi, at, dur, out) {
  let best = null;
  for (const m of buffers.keys()) if (best === null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
  if (best === null) return;
  const s = ctx.createBufferSource(), g = ctx.createGain(), rel = midi > 88 ? 0.6 : 0.18;
  s.buffer = buffers.get(best); s.playbackRate.value = 2 ** ((midi - best) / 12);
  g.gain.setValueAtTime(0.75, at); g.gain.setValueAtTime(0.75, at + dur); g.gain.setTargetAtTime(0, at + dur, rel / 3);
  s.connect(g); g.connect(out); s.start(at); s.stop(at + dur + rel * 2);
  const h = { s, g, at }; sounding.add(h); s.onended = () => sounding.delete(h);
}
function tick(at, strong) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = strong ? 1760 : 1175; g.gain.setValueAtTime(1, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
  o.connect(g); g.connect(clickGain); o.start(at); o.stop(at + 0.07);
  const h = { s: o, g, at }; sounding.add(h); o.onended = () => sounding.delete(h);
}
function hush(all) { // all: stop everything; otherwise only what has not started yet
  for (const h of [...sounding]) {
    if (all || h.at > ctx.currentTime) { h.g.gain.cancelScheduledValues(ctx.currentTime); h.g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); try { h.s.stop(ctx.currentTime + 0.12); } catch {} sounding.delete(h); }
  }
}

// ---------- transport ----------
// A segment is one straight run through the timeline: score second `from` sounds at ctx time `at`.
let playing = false, rest = 0, segs = [], ni = 0, ci = 0, timer = 0, startNo = 0;
const AHEAD = 0.18;
const segAt = now => { let s = segs[0]; for (const x of segs) if (x.at <= now) s = x; return s; };
function pos() {
  if (!playing || !segs.length) return rest;
  if (counting()) return counted.from;
  const s = segAt(ctx.currentTime);
  return clamp(s.from + (ctx.currentTime - s.at) * s.speed, s.from, tl.length);
}
const lower = (a, t) => { let l = 0, h = a.length; while (l < h) { const m = l + h >> 1; a[m].t < t - 1e-4 ? l = m + 1 : h = m; } return l; };
function begin(from, at) { segs.push({ from, at, speed: S.speed / 100 }); ni = lower(tl.notes, from); ci = lower(tl.clicks, from); }
function pump() {
  const now = ctx.currentTime;
  for (let guard = 0; guard < 50; guard++) {
    const s = segs.at(-1), limit = s.from + (now + AHEAD - s.at) * s.speed, when = t => Math.max(now, s.at + (t - s.from) / s.speed);
    for (; ni < tl.notes.length && tl.notes[ni].t < limit; ni++) { const n = tl.notes[ni]; if (!n.tied) strike(n.midi + S.pitch, when(n.t), Math.max(0.06, n.hold / s.speed - 0.02), voiceGain.get(n.voice)); }
    for (; ci < tl.clicks.length && tl.clicks[ci].t < limit; ci++) if (S.click) tick(when(tl.clicks[ci].t), !tl.clicks[ci].beat);
    const end = s.at + (tl.length - s.from) / s.speed;
    if (now + AHEAD < end) break;
    if (S.loop) { if (S.ramp && S.speed < 100) { S.speed = Math.min(100, S.speed + 5); labels(); save(); } begin(0, S.loopCount ? countIn(0, end) : end); continue; }
    if (now >= end) { stop(); rest = 0; }
    break;
  }
  while (segs.length > 1 && segs[1].at <= now - 1) segs.shift();
}
let counted = null; // the count before the music: from where the music goes on, the beats { at, k }, when it starts and ends
const counting = () => counted && ctx.currentTime >= counted.at && ctx.currentTime < counted.end;
function countIn(from, at) { // one bar, or two short ones, on the beats of the bar: before the third beat it counts 3 4 1 2
  const bar = tl.bars[barIndex(from)], b = bar.unit * 6000 / bar.bpm / S.speed, start = bar.lead + (from - bar.t) * 100 / S.speed / b, n = bar.beats < 3 ? 4 : bar.beats, first = Math.ceil(start - n - 1e-3);
  counted = { from, at, beats: [], end: at + (start - first) * b };
  for (let k = first; k < start - 1e-3; k++) counted.beats.push({ at: at + (k - first) * b, k: (k % bar.beats + bar.beats) % bar.beats });
  for (const c of counted.beats) tick(c.at, !c.k);
  return counted.end;
}
// A loop counts before every round, so that the ear learns where the part begins and that it does not run on into itself.
async function play(count = S.countIn || (S.loop && S.loopCount), held = false) {
  if (!score) return;
  const no = ++startNo;
  $('play').disabled = !held; // a button that goes off under the finger does not tell when it is let go
  try { await audio(); } catch { ctx = null; note('The piano sound did not load. Check the connection and press play again.'); $('play').disabled = false; return; }
  $('play').disabled = false;
  if (no !== startNo || playing) return;
  if (rest >= tl.length - 0.01) rest = 0;
  let at = ctx.currentTime + 0.08;
  segs = [];
  counted = null;
  if (count) at = countIn(rest, at);
  begin(rest, at); playing = true; lastTop = null; pump(); timer = setInterval(pump, 30); labels();
}
function stop() {
  startNo++;
  if (!playing) return;

  rest = pos(); playing = false; counted = null; clearInterval(timer); hush(true); segs = []; labels();
}
function resync(p = pos(), all = false) { // after a change of speed, position or bars
  if (!playing) { rest = p; closeCard(); return; }
  const count = !all && counting(); // a new speed during the count: it counts again
  hush(all); counted = null; segs = []; const at = ctx.currentTime + 0.03; begin(p, count ? countIn(p, at) : at); pump();
}
const barIndex = p => { let l = 0; const b = tl.bars; let h = b.length - 1; while (l < h) { const m = l + h + 1 >> 1; b[m].t <= p + 1e-4 ? l = m : h = m - 1; } return l; };
// Of the places where something is played: this time through the song, else the next one, else the first.
function nearestTime(found) {
  const cur = barIndex(pos()), c = tl.bars[cur], b = x => tl.bars[x];
  return found.find(x => b(x).part === c.part && b(x).pass === c.pass) ?? found.find(x => x >= cur) ?? found[0];
}
function seekBar(bar, inside = 0) {
  let k = tl.bars.findIndex(b => b.bar === bar);
  if (k < 0 && S.list.length) return; // a tap beside a composition does not leave it
  if (k < 0) { S.from = 0; S.to = score.bars.length - 1; retime(); k = tl.bars.findIndex(b => b.bar === bar); }
  k = nearestTime(tl.bars.flatMap((b, i) => b.bar === bar ? [i] : []));
  resync(tl.bars[k].t + clamp(inside, 0, tl.bars[k].d - 0.001), true);
}
function stepBar(d) { // one bar on or back; in a composition, the one that is played next
  const k = barIndex(pos()); if (S.list.length) resync(tl.bars[clamp(k + d, 0, tl.bars.length - 1)].t, true); else seekBar(clamp(tl.bars[k].bar + d, 0, score.bars.length - 1));
}
function seekNote(n) {
  const found = (n.rest ? tl.rests : tl.notes).filter(x => x.id === n.id);
  if (!found.length && S.list.length) return;
  if (!found.length) { S.from = 0; S.to = score.bars.length - 1; retime(); return seekNote(n); } // outside the chosen bars: back to the whole piece
  const k = nearestTime(found.map(x => x.oi)); resync(found.find(x => x.oi === k).t, true);
}
function retime() { // the bars to play changed
  const old = tl && tl.bars[barIndex(pos())], p = tl ? pos() : 0, parts = S.list.length ? S.list : [{ from: S.from, to: S.to, verse: S.verse }];
  let order = isPart() ? parts.flatMap((x, part) => score.bars.map((_, i) => ({ bar: i, pass: ((score.form || score.strophic) && (x.verse || S.verse)) || 1, part })).slice(x.from, x.to + 1)) : score.order;
  if (score.strophic && !S.list.length) order = (S.verse ? [S.verse] : score.verses).flatMap((v, part) => order.map(o => ({ ...o, pass: v, part }))); // sung once per verse
  tl = Music.timeline(score, order);
  let k = old ? tl.bars.findIndex(b => b.bar === old.bar && b.pass === old.pass && b.part === old.part) : -1;
  if (k < 0 && old) k = tl.bars.findIndex(b => b.bar === old.bar && b.pass === old.pass);
  if (k < 0 && old) k = tl.bars.findIndex(b => b.bar === old.bar);
  resync(k >= 0 ? tl.bars[k].t + p - old.t : 0, true);
  lyricLine = null; dirty = true; drawBars(); shade(); labels(); save();
}

// ---------- state ----------
function save() { if (songId) store.set('s:' + songId, S); }
const SH = s => s.replace('#', '♯').replace('b', '♭');
const MAJ = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'], MIN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
function keyName() {
  const minor = score.mode === 'minor', pc = (((score.fifths * 7 + (minor ? 9 : 0) + S.pitch) % 12) + 12) % 12;
  return (minor ? MIN : MAJ)[pc] + (minor ? ' minor' : ' major');
}
const flats = () => /♭|^F |^[DGCF] minor/.test(keyName());
const pitchName = m => SH((flats() ? Music.FLAT : Music.SHARP)[m % 12]);
function labels() {
  if (!score) return;
  $('play').innerHTML = playing ? '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="M4 2h4v16H4zM12 2h4v16h-4z"/></svg>' : '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="M4 1.500v17L18 10z"/></svg>';
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play'); $('play').title = playing ? '' : 'Hold to count in first';
  const bpm = tl.bars[barIndex(pos())].bpm;
  $('speed').replaceChildren(S.speed + '%', el('small', { textContent: Math.round(bpm * S.speed / 100) + ' bpm' }));
  $('pitch').replaceChildren(keyName(), el('small', { textContent: S.pitch ? (S.pitch > 0 ? 'up ' : 'down ') + Math.abs(S.pitch) : 'original' }));
  const part = isRun(), no = i => score.bars[i].no;
  $('loop').setAttribute('aria-pressed', S.loop);
  $('loop').textContent = part ? (S.loop ? 'Loop ' : 'Bars ') + no(S.from) + '–' + no(S.to) : S.loop ? 'Loop all' : 'Loop';
  $('comps').setAttribute('aria-pressed', !!S.comp); $('comps').textContent = comps.find(c => c.id === S.comp)?.name || 'Compositions';
  $('click').setAttribute('aria-pressed', S.click);
  $('loopOn').checked = S.loop; $('ramp').checked = S.ramp; $('countIn').checked = S.countIn; $('loopCount').checked = S.loopCount;
  $('aNow').replaceChildren('Bar ' + no(S.from), el('small', { textContent: 'start' })); $('bNow').replaceChildren('Bar ' + no(S.to), el('small', { textContent: 'end' }));
  $('view').textContent = view === 'sheet' ? 'Falling notes' : 'Sheet music';
}
const note = t => { $('msgText').textContent = t; $('prog').hidden = true; $('msg').hidden = !t; if (t && score) setTimeout(() => { if ($('msgText').textContent === t) $('msg').hidden = true; }, 5000); };
const color = k => css('--v' + score.voices.findIndex(v => v.key === k) % 6);

function drawVoices() {
  const many = score.voices.length > 1;
  $('vis').replaceChildren(...score.voices.map((v, i) => { // the short list in the menu
    const s = S.v[v.key], press = (t, on, f) => { const b = el('button', { textContent: t, ariaLabel: `${v.name}: ${t.toLowerCase()}`, onclick: f }); b.setAttribute('aria-pressed', on); return b; };
    const row = el('div', { className: 'vis' }, el('b', { textContent: v.name }), press('Notes', s.show, () => { s.show = !s.show; changed(true); }), press('Sound', s.on, () => { s.on = !s.on; changed(); }));
    row.style.setProperty('--c', `var(--v${i % 6})`); return row;
  }));
  $('mix').replaceChildren(...score.voices.map((v, i) => {
    const s = S.v[v.key], only = score.voices.every(x => S.v[x.key].on === (x === v));
    const press = (t, on, f) => { const b = el('button', { textContent: t, onclick: f }); b.setAttribute('aria-pressed', on); return b; };
    const row = el('div', { className: 'vrow' }, el('b', { textContent: v.name }),
      press('Only this', only && many, () => { score.voices.forEach(x => S.v[x.key].on = x === v); changed(); }),
      press('All but this', many && score.voices.every(x => S.v[x.key].on === (x !== v)), () => { score.voices.forEach(x => S.v[x.key].on = x !== v); changed(); }),
      el('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: s.vol, ariaLabel: v.name + ' volume', oninput: e => { s.vol = +e.target.value; voices(); save(); } }));
    row.style.setProperty('--c', `var(--v${i % 6})`); return row;
  }));
}
function changed(layout) { voices(); drawVoices(); save(); lyricLine = null; layout ? engrave() : paint(); }

// ---------- sheet ----------
let engraveNo = 0;
const ASIDE = /^(.*\S)\s*\(([^)]{6,})\)\s*$/;
const fonts = Promise.race([Promise.all(['', 'italic ', 'bold ', 'italic bold '].map(s => document.fonts.load(s + '16px Sheet'))), new Promise(r => setTimeout(r, 3000))]).catch(() => {}); // the text is measured, so its font comes first
async function engrave(shrink = 1) {
  if (!score || !tk) return;
  const no = ++engraveNo, box = $('sheet');
  await fonts; await new Promise(r => setTimeout(r));
  if (no !== engraveNo || view !== 'sheet') return;
  const doc = score.doc.cloneNode(true), root = doc.documentElement;
  const hide = new Set([...Array(score.partCount).keys()].filter(p => { const vs = score.voices.filter(v => v.part === p); return !vs.length || vs.every(v => !S.v[v.key].show); }));
  if (hide.size < score.partCount) {
    const ids = [...root.children].filter(c => c.nodeName === 'part').map(p => p.getAttribute('id'));
    [...root.children].filter(c => c.nodeName === 'part').forEach((p, i) => hide.has(i) && p.remove());
    [...doc.querySelectorAll('part-list > score-part')].forEach(p => hide.has(ids.indexOf(p.getAttribute('id'))) && p.remove());
    if (hide.size) doc.querySelectorAll('part-list > part-group').forEach(g => g.remove());
  }
  // The file's own line breaks are for paper; the title is already at the top of the page.
  doc.querySelectorAll('print, credit, defaults' + (look.words ? '' : ', lyric')).forEach(x => x.remove());
  // "Interlude (only after verse 1)": in the sheet only the name; the rest is in the Loop window.
  doc.querySelectorAll('direction-type > words').forEach(x => { x.textContent = x.textContent.replace(ASIDE, '$1'); });
  const w = box.clientWidth - 16, scale = Math.round((w < 600 ? 36 : 44) * shrink);
  tk.setOptions({ scale, pageWidth: Math.max(600, Math.round(w * 100 / scale)), pageHeight: 60000, adjustPageHeight: true, breaks: 'auto', header: 'none', footer: 'none', pageMarginLeft: 20, pageMarginRight: 20, pageMarginTop: 30, pageMarginBottom: 30, transpose: S.pitch ? String(S.pitch) : '', lyricSize: 5, spacingSystem: 1, topMarginHarm: 0.3, bottomMarginHarm: 0.3, defaultTopMargin: 0.2, defaultBottomMargin: 0.2, lyricTopMinMargin: 1.2, svgViewBox: false, mnumInterval: 1 });
  let ok = false; try { ok = tk.loadData(new XMLSerializer().serializeToString(doc)); } catch (e) { console.error(e); }
  if (!ok) { note('This score could not be drawn as sheet music. The falling notes still work.'); return; }
  const parsed = [];
  for (let p = 1; p <= tk.getPageCount(); p++) parsed.push(document.importNode(new DOMParser().parseFromString(tk.renderToSVG(p), 'image/svg+xml').documentElement, true));
  $('svg').replaceChildren(...parsed);
  sheetIds.clear();
  $('svg').querySelectorAll('g.note, g.rest, g.mRest').forEach(g => sheetIds.set(g.id, g));
  tidy(); closeUp(); measure();
  const tall = Math.max(...barBoxes.map(b => b.bottom - b.top)) / (box.clientHeight - 6); // fit one line of music in the window if it stays readable
  if (shrink === 1 && tall > 1) return engrave(Math.max(0.72, 0.97 / tall));
  paint(); shade(); lastTop = null; lyricKey = '';
}
// Verovio sets the text for paper. On a narrow screen words run into each other, so every line of words,
// chords and section names is set again: nothing overlaps, each text stays as near its note as it can,
// a tight line gets slightly narrower letters, and a hyphen is left out where there is no room for it. The notes do not move.
function setLine(items, right) { // items: { el, em, x, w, gap }, from left to right; gap = the least room after it
  let at = [], k = 1;
  for (; ; k -= 0.04) {
    let s = 0; const blocks = []; // the nearest places in order: isotonic regression on x minus the room taken before it
    const want = items.map(i => { const o = s; s += i.w * k + i.gap; return [i.x + i.w * (1 - k) / 2 - o, o]; }), room = right - s + items.at(-1).gap;
    for (const [t] of want) {
      blocks.push([t, 1]);
      while (blocks.length > 1 && blocks.at(-2)[0] > blocks.at(-1)[0]) { const [b, m] = blocks.pop(), [a, n] = blocks.pop(); blocks.push([(a * n + b * m) / (n + m), n + m]); }
    }
    at = blocks.flatMap(([v, n]) => Array(n).fill(v)).map((v, i) => clamp(v, 0, Math.max(0, room)) + want[i][1]);
    if (k < 0.82 || items.every((i, j) => Math.abs(at[j] + i.w * k / 2 - i.x - i.w / 2) < i.em * 0.35)) break;
  }
  items.forEach((i, j) => { i.at = at[j]; i.now = i.w * k; i.el.setAttribute('transform', `matrix(${k.toFixed(3)} 0 0 1 ${(at[j] - i.x * k).toFixed(1)} 0)`); });
}
const svg = (n, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', n); for (const k in a) e.setAttribute(k, a[k]); return e; };
const size = t => parseFloat([...t.querySelectorAll('tspan[font-size]')].find(x => !x.hasAttribute('font-family'))?.getAttribute('font-size')) || 0;
function letters(e) { // where the letters are on the screen: a line box has air over them, and a sharp in a chord makes it much taller
  const { left, right, width } = e.getBoundingClientRect(), t = e.closest('text') || e.querySelector('text'), m = t.getScreenCTM(), base = m.f + m.d * t.getAttribute('y');
  return { left, right, width, top: base - size(t) * m.d * 0.7, bottom: base };
}
// Verovio gives every line of music the room of the fullest one (three verses, say). Here each line moves up to the one before it.
function closeUp(gap = 14) {
  for (const page of $('svg').children) {
    let shift = 0, last = null;
    for (const sys of page.querySelectorAll('g.system')) {
      const ink = [...[...sys.querySelectorAll('text')].filter(size).map(letters), ...[...sys.querySelectorAll('path, polygon, polyline, rect, use, ellipse')].map(e => e.getBoundingClientRect()).filter(r => r.height || r.width)];
      if (!ink.length) continue;
      const top = Math.min(...ink.map(r => r.top)), bottom = Math.max(...ink.map(r => r.bottom)); // before any move
      if (last !== null) shift = last + gap - top;
      last = bottom + shift; sys.dataset.up = shift / sys.getScreenCTM().d;
    }
    for (const sys of page.querySelectorAll('g.system[data-up]')) sys.setAttribute('transform', `translate(0 ${sys.dataset.up})`);
    const inner = page.querySelector('svg.definition-scale'), v = inner.getAttribute('viewBox').split(' ').map(Number), px = page.getBoundingClientRect().height / v[3];
    inner.setAttribute('viewBox', `${v[0]} ${v[1]} ${v[2]} ${v[3] + shift / px}`); page.setAttribute('height', page.getBoundingClientRect().height + shift + 'px');
  }
}
function tidy() {
  const more = new Map(); // the syllables that go on to the next one
  for (const n of score.notes) if (n.lyrics.length) sheetIds.get(n.id)?.querySelectorAll('g.verse').forEach((g, i) => more.set(g, n.lyrics[i]?.more));
  const item = el => { const em = size(el); return { el, em, x: +el.getAttribute('x'), y: +el.getAttribute('y'), w: el.getBoundingClientRect().width / el.getScreenCTM().a, gap: em * 0.28 }; };
  const rows = els => { const m = new Map(); for (const i of els.map(item)) if (i.w && i.em) m.set(i.y, [...(m.get(i.y) || []), i]); return [...m.values()].map(r => r.sort((a, b) => a.x - b.x)); };
  const NAMES = 'g.dir > text, g.tempo > text';
  for (const sys of $('svg').querySelectorAll('g.system')) {
    const right = +sys.closest('svg').getAttribute('viewBox').split(' ')[2] - 400, all = q => [...sys.querySelectorAll(q)];
    all('g.syl rect').forEach(r => { if (+r.getAttribute('width') < 200) r.remove(); }); // Verovio's hyphens; a longer one is the line of a held syllable
    for (const row of rows(all('g.syl > text'))) {
      for (const i of row) if (i.more = more.get(i.el.closest('g.verse'))) i.gap = i.em * 0.04;
      setLine(row, right);
      row.forEach((i, j) => {
        if (!i.more) return;
        const from = i.at + i.now, to = row[j + 1]?.at ?? from + i.em * 0.4, w = Math.min(i.em * 0.24, (to - from) * 0.6); if (to - from < i.em * 0.18) return;
        for (let c = Math.max(1, Math.round((to - from) / (i.em * 7))), d = 1; d <= c; d++) i.el.after(svg('rect', { x: from + (to - from) * d / (c + 1) - w / 2, y: i.y - i.em * 0.25, width: w, height: i.em * 0.055 }));
      });
    }
    // words under a very low note go down a little, the whole line of them
    for (const staff of [...sys.querySelector('g.measure').querySelectorAll(':scope > g.staff')].map((_, n) => all('g.measure').map(m => m.querySelectorAll(':scope > g.staff')[n]).filter(Boolean))) {
      const heads = staff.flatMap(x => [...x.querySelectorAll('g.notehead')]).map(e => e.getBoundingClientRect()), verses = staff.flatMap(x => [...x.querySelectorAll('g.verse')]);
      const down = Math.max(0, ...verses.flatMap(g => [...g.querySelectorAll('text')].filter(size).map(letters)).map(w => Math.max(0, ...heads.filter(h => h.left < w.right && h.right > w.left && h.bottom > w.top - 1 && h.top < w.bottom).map(h => h.bottom + 2 - w.top))));
      if (down) verses.forEach(g => g.setAttribute('transform', `translate(0 ${down / g.getScreenCTM().d})`));
    }
    for (const q of ['g.harm > text', NAMES]) for (const row of rows(all(q))) setLine(row, right);
    for (const g of all('g.reh')) { // a boxed name at either end of the line stays inside the picture, frame and all
      const r = g.getBoundingClientRect(), p = [...$('svg').children].find(e => e.contains(g)).getBoundingClientRect(), by = r.right > p.right - 2 ? p.right - 2 - r.right : r.left < p.left + 2 ? p.left + 2 - r.left : 0;
      if (by) g.setAttribute('transform', `translate(${by / g.getScreenCTM().a} 0)`);
    }
    // A section name gives way to a chord, and a bar number to both: to the left, where there is room over the clef.
    // A number that finds no room goes; the first one of the line always stays.
    const box = letters;
    const give = (els, others, gone) => els.forEach((g, n) => {
      const r = box(g), near = others().map(box).filter(b => b.top < r.bottom && b.bottom > r.top), hits = d => near.filter(b => b.left < r.right - d + 2 && b.right > r.left - d - 2);
      if (!hits(0).length) return;
      const d = r.right + 3 - Math.min(...hits(0).map(b => b.left)), bar = g.closest('g.measure'), first = bar === sys.querySelector('g.measure'), far = gone ? r.width * 1.3 : r.left - (first ? $('svg') : bar.querySelector('.staff > path')).getBoundingClientRect().left;
      if (d <= far && !hits(d).length) g.style.transform = `translateX(${-d / g.getScreenCTM().a}px)`; else if (gone && n) g.remove();
    });
    give(all('g.dir, g.tempo'), () => all('g.harm > text'));
    give(all('g.mNum'), () => all('g.harm > text, ' + NAMES), true);
  }
}
function measure() {
  const o = $('page').getBoundingClientRect(), byBar = score.bars.map(() => new Map());
  const rel = r => ({ x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
  const systems = [...$('svg').querySelectorAll('g.system')].map(s => rel(s.getBoundingClientRect()));
  barBoxes = [...$('svg').querySelectorAll('g.measure')].map(m => {
    const staves = [...m.children].filter(c => c.classList.contains('staff')).map(s => rel((s.querySelector(':scope > path') || s).getBoundingClientRect())), b = rel(m.getBoundingClientRect());
    const lines = [...m.children].filter(c => c.classList.contains('staff')).flatMap(s => [...s.children].filter(c => c.nodeName === 'path')).map(p => rel(p.getBoundingClientRect()));
    const src = lines.length ? lines : staves.length ? staves : [b];
    const x = Math.min(...src.map(r => r.x)), y = Math.min(...src.map(r => r.y)), x2 = Math.max(...src.map(r => r.x + r.w)), y2 = Math.max(...src.map(r => r.y + r.h));
    const sys = systems.find(s => y >= s.y - 2 && y2 <= s.y + s.h + 2);
    return { x, y, w: x2 - x, h: y2 - y, top: sys ? sys.y : b.y, bottom: sys ? sys.y + sys.h : b.y + b.h };
  });
  for (const n of score.notes) {
    const g = sheetIds.get(n.id); if (!g) continue;
    const r = rel((g.querySelector('.notehead') || g).getBoundingClientRect()), x = r.x + r.w / 2, m = byBar[n.bar];
    if (r.w && (!m.has(n.q) || m.get(n.q) > x)) m.set(n.q, x);
  }
  for (const n of score.rests) { // a place with only a rest; one for the whole bar stands in the middle of it, not where it begins
    const g = sheetIds.get(n.id), m = byBar[n.bar]; if (!g || g.classList.contains('mRest') || m.has(n.q)) continue;
    const r = rel(g.getBoundingClientRect()); if (r.w) m.set(n.q, r.x + r.w / 2);
  }
  posMap = byBar.map(m => [...m].sort((a, b) => a[0] - b[0]));
}
function paint() {
  if (!score) return;
  for (const n of score.notes) {
    const g = sheetIds.get(n.id); if (!g) continue;
    const v = S.v[n.voice], c = `var(--v${score.voices.findIndex(x => x.key === n.voice) % 6})`;
    g.style.color = c; g.style.fill = c; g.classList.toggle('off', !v.on); g.classList.toggle('gone', !v.show);
    g.querySelectorAll('path').forEach(p => p.style.stroke = c);
    const chord = g.closest('g.chord'), beam = g.closest('g.beam');
    if (chord) { chord.classList.toggle('off', !v.on); chord.querySelectorAll(':scope > .stem path').forEach(p => p.style.stroke = c); }
    if (beam) beam.querySelectorAll(':scope > polygon').forEach(p => { p.style.fill = c; p.style.opacity = v.on ? 1 : 0.22; });
  }
  dirty = true;
}
function shade() {
  $('page').querySelectorAll('.hl').forEach(x => x.remove());
  if (!score || !isPart()) return;
  for (let i = 0; i < score.bars.length; i++) { const b = barBoxes[i]; if (!b || !chosen(i)) continue; const d = el('div', { className: 'hl' }); Object.assign(d.style, { left: b.x + 'px', top: b.y - 10 + 'px', width: b.w + 'px', height: b.h + 20 + 'px' }); $('page').prepend(d); }
}
$('svg').onclick = e => {
  if (!score || small || noteAt(e)) return; // a note plays from itself; on a phone on its side other taps show or hide the controls
  const o = $('page').getBoundingClientRect(), x = e.clientX - o.left, y = e.clientY - o.top;
  const i = barBoxes.findIndex(b => x >= b.x && x <= b.x + b.w && y >= b.top && y <= b.bottom);
  if (i < 0) return;
  const near = posMap[i].reduce((a, b) => !a || Math.abs(b[1] - x) < Math.abs(a[1] - x) ? b : a, null), bar = tl.bars.find(b => b.bar === i);
  seekBar(i, near && bar ? near[0] / score.bars[i].len * bar.d : 0);
};
let lastTop = null;
function moveCursor(p) {
  const c = $('cursor'), k = barIndex(p), bar = tl.bars[k], b = barBoxes[bar.bar], m = posMap[bar.bar];
  c.hidden = !b; if (!b) return;
  const q = (p - bar.t) / bar.d * score.bars[bar.bar].len;
  let x = b.x + b.w * q / score.bars[bar.bar].len;
  if (m && m.length) {
    let i = -1; while (i + 1 < m.length && m[i + 1][0] <= q + 1e-3) i++;
    const a = i < 0 ? [0, Math.min(m[0][1], b.x + 14)] : m[i], z = m[i + 1] || [score.bars[bar.bar].len, b.x + b.w];
    x = a[1] + (z[1] - a[1]) * clamp((q - a[0]) / Math.max(1e-3, z[0] - a[0]), 0, 1);
  }
  c.style.height = b.h + 24 + 'px'; c.style.transform = `translate(${x - 7}px,${b.y - 12}px)`;
  if (picked && playing && innerWidth >= 600) { // the music has reached the card: it goes to the other side
    const k = $('card').getBoundingClientRect(), m = c.getBoundingClientRect();
    if (m.right > k.left - 20 && m.left < k.right + 20 && m.bottom > k.top && m.top < k.bottom) { cardAt.left = !cardAt.left; placeCard(); }
  }
  if (lastTop !== b.top) { lastTop = b.top;
    const s = $('sheet'), fits = b.bottom - b.top < s.clientHeight; s.scrollTo({ top: Math.max(0, fits ? b.top - Math.min(24, (s.clientHeight - (b.bottom - b.top)) / 3) : b.y - 24), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
}

// ---------- keyboard and falling notes ----------
const BLACK = [1, 3, 6, 8, 10];
let keyGeo = null, dirty = true, pressed = null;
function fit(cv) { const d = Math.min(devicePixelRatio || 1, 2.5), w = cv.clientWidth, h = cv.clientHeight; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); } const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); return [g, w, h]; }
function geometry(w) {
  let lo = 127, hi = 0;
  for (const n of score.notes) if (S.v[n.voice].show) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); }
  if (lo > hi) { lo = 60; hi = 72; }
  lo += S.pitch; hi += S.pitch;
  const want = clamp(Math.floor(w / 38), 11, 52), isW = m => !BLACK.includes(m % 12);
  while (!isW(lo)) lo--; while (!isW(hi)) hi++;
  const count = () => { let c = 0; for (let m = lo; m <= hi; m++) if (isW(m)) c++; return c; };
  for (let t = 0; count() < want && (lo > 21 || hi < 108); t++) { if (t % 2 ? lo > 21 : hi >= 108) { lo--; while (!isW(lo)) lo--; } else { hi++; while (!isW(hi)) hi++; } }
  const ww = w / count(), at = new Map(); let i = 0;
  for (let m = lo; m <= hi; m++) if (isW(m)) at.set(m, { x: i++ * ww, w: ww, black: false }); else at.set(m, { x: i * ww - ww * 0.3, w: ww * 0.6, black: true });
  return { lo, hi, ww, at };
}
const box = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)) : g.rect(x, y, w, h); };
function drawKeys(active) {
  const [g, w, h] = fit($('keys')), G = keyGeo = geometry(w), dark = '#1e1b26';
  g.clearRect(0, 0, w, h); g.textAlign = 'center';
  for (const black of [false, true]) for (const [m, k] of G.at) {
    if (k.black !== black) continue;
    const a = active.get(m), kh = black ? h * 0.62 : h;
    g.fillStyle = a ? a : black ? dark : '#fffdf8'; box(g, k.x + 0.5, -4, k.w - 1, kh + 3, 5); g.fill(); g.strokeStyle = black ? dark : '#b9b0a0'; g.lineWidth = 1; g.stroke();
    const name = pitchName(m), big = a && k.w > 13;
    if (big) { g.fillStyle = css('--on'); g.font = `bold ${Math.min(15, k.w * 0.62)}px Arimo,Arial`; g.fillText(name, k.x + k.w / 2, kh - 9); }
    else if (!black && !a && (m % 12 === 0 || k.w > 26)) { g.fillStyle = m % 12 ? '#8b8375' : '#4b453c'; g.font = `${Math.min(13, k.w * 0.45)}px Arimo,Arial`; g.fillText(m % 12 ? name : 'C' + (Math.floor(m / 12) - 1), k.x + k.w / 2, h - 7); }
  }
}
function drawRoll(p) {
  const [g, w, h] = fit($('roll')), G = keyGeo || geometry(w), sp = S.speed / 100, span = 4.2 * sp, Y = t => h - (t - p) / span * h; // the same fall speed on screen at every tempo
  const says = [];
  g.clearRect(0, 0, w, h);
  g.strokeStyle = css('--line'); g.fillStyle = css('--dim'); g.lineWidth = 1; g.font = '13px Arimo,Arial'; g.textAlign = 'left';
  for (const [m, k] of G.at) if (m % 12 === 0 || m % 12 === 5) { g.globalAlpha = m % 12 ? 0.5 : 1; g.beginPath(); g.moveTo(k.x, 0); g.lineTo(k.x, h); g.stroke(); }
  g.globalAlpha = 1;
  for (const c of tl.clicks) if (c.t >= p - 0.05 && c.t < p + span) { g.globalAlpha = c.beat ? 0.35 : 1; g.beginPath(); g.moveTo(0, Y(c.t)); g.lineTo(w, Y(c.t)); g.stroke(); }
  g.globalAlpha = 1;
  for (const b of tl.bars) if (b.t >= p - 0.05 && b.t < p + span) g.fillText(score.bars[b.bar].no, 5, Y(b.t) - 5);
  g.textAlign = 'center';
  for (const n of tl.notes) {
    if (n.t > p + span) break;
    const v = S.v[n.voice]; if (n.tied || n.t + n.hold < p || !v.show) continue;
    const k = G.at.get(n.midi + S.pitch); if (!k) continue;
    const y = Y(n.t + n.hold), hh = Math.max(6, Y(n.t) - y - 2), c = color(n.voice), bw = k.black ? k.w : k.w * 0.82, x = k.x + (k.w - bw) / 2;
    g.fillStyle = g.strokeStyle = c; g.lineWidth = 2; box(g, x, y, bw, hh, 6);
    if (n.src === picked) { g.strokeStyle = css('--ink'); g.lineWidth = 6; g.stroke(); g.strokeStyle = c; g.lineWidth = 2; }
    if (v.on) g.fill(); else { g.globalAlpha = 0.6; g.stroke(); g.globalAlpha = 1; }
    if (hh > 18) { g.fillStyle = v.on ? css('--on') : c; g.font = `bold ${Math.min(14, Math.max(9, bw * 0.55))}px Arimo,Arial`; g.fillText(pitchName(n.midi + S.pitch), k.x + k.w / 2, y + hh - 7); }
    if (n.lyric && look.words) says.push([n.lyric.text, x, bw, y + hh - 6]);
  }
  g.font = 'bold 15px Arimo,Arial'; g.fillStyle = css('--ink'); g.strokeStyle = css('--card'); g.lineWidth = 5; g.lineJoin = 'round';
  for (const [t, x, bw, y] of says) { const right = x + bw + g.measureText(t).width + 8 < w; g.textAlign = right ? 'left' : 'right'; const tx = right ? x + bw + 5 : x - 5; g.strokeText(t, tx, y); g.fillText(t, tx, y); }
}
$('keys').addEventListener('pointerdown', e => {
  if (!score || !keyGeo) return;
  const r = $('keys').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, hit = [...keyGeo.at].filter(([, k]) => x >= k.x && x < k.x + k.w && (!k.black || y < r.height * 0.62)).sort((a, b) => b[1].black - a[1].black)[0];
  if (!hit) return;
  pressed = hit[0]; dirty = true; setTimeout(() => { pressed = picked ? picked.midi + S.pitch : null; dirty = true; }, 350);
  audio()?.then(() => strike(hit[0], ctx.currentTime, 0.9, master)).catch(() => {});
});

// ---------- tap a note: what is it? ----------
let picked = null, cardTimer = 0;
const LETTERS = { C: 'do', D: 're', E: 'mi', F: 'fa', G: 'sol', A: 'la', B: 'si' }, SIGN = { '-2': ' double flat', '-1': ' flat', 0: '', 1: ' sharp', 2: ' double sharp' };
function spelled(n) { // the name as it stands in the sheet, also after a change of pitch
  let step = n.step, alter = n.alter;
  if (S.pitch || n.shift) { const s = Music.spell(n.midi + S.pitch, flats() ? -1 : 1); step = s.step; alter = s.alter; }
  const at = S.pitch && view === 'sheet' && sheetIds.has(n.id) ? tk.getElementAttr(n.id) : null, a = at && (at['accid.ges'] || at.accid); // Verovio's own spelling
  if (at?.pname) { const st = at.pname.toUpperCase(), al = { s: 1, f: -1, ss: 2, x: 2, ff: -2 }[a] || 0; if ((({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[st] + al + 120 - n.midi - S.pitch) % 12 === 0) { step = st; alter = al; } }
  return { step, alter, text: step + ({ '-2': '♭♭', '-1': '♭', 0: '', 1: '♯', 2: '♯♯' }[alter]) };
}
function noteAt(e) { // the note or rest under a finger, or the nearest one close by
  const x = e.clientX, y = e.clientY; let best = null, far = 24;
  const see = (n, l, t, r, b) => { const d = Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b)) + Math.hypot(x - (l + r) / 2, 0) / 100; if (d < far) { far = d; best = n; } };
  if (view === 'sheet') for (const n of [...score.notes, ...score.rests]) {
    const g = S.v[n.voice].show && sheetIds.get(n.id), h = g && (n.rest ? g : g.querySelector('.notehead')); if (!h) continue;
    const r = h.getBoundingClientRect(); see(n, r.left, r.top, r.right, r.bottom);
  } else if (keyGeo) {
    const o = $('roll').getBoundingClientRect(), p = pos(), span = 4.2 * S.speed / 100, Y = t => o.bottom - (t - p) / span * o.height;
    far = 10;
    for (const n of tl.notes) { if (n.t > p + span) break; const k = keyGeo.at.get(n.midi + S.pitch); if (n.tied || !k || n.t + n.hold < p || !S.v[n.voice].show) continue; see(n.src, o.left + k.x, Y(n.t + n.hold), o.left + k.x + k.w, Y(n.t)); }
  }
  return best;
}
function keyPicture(m, c) { // from the note's octave to middle C, so its place on the piano is clear
  const lo = Math.min(m - m % 12, 60), hi = Math.max(m - m % 12 + 11, lo === 60 ? 71 : 64), W = 14; let i = 0, white = '', black = '';
  for (let k = lo; k <= hi; k++) {
    const on = k === m, x = i * W;
    if (BLACK.includes(k % 12)) black += `<rect x="${x - 4.5}" y="0" width="9" height="31" rx="1.5" fill="${on ? c : '#1e1b26'}" stroke="#1e1b26"/>`;
    else { white += `<rect x="${x + 0.5}" y="0.5" width="${W - 1}" height="49" rx="2" fill="${on ? c : '#fffdf8'}" stroke="#8b8375"/>` + (k === 60 ? `<circle cx="${x + W / 2}" cy="42" r="2.6" fill="${on ? '#fff' : '#583cbe'}"/>` : ''); i++; }
  }
  return `<svg viewBox="0 0 ${i * W} 50" style="max-height:64px" aria-hidden="true">${white}${black}</svg>`;
}
const LENGTH = { whole: 'Whole note', half: 'Half note', quarter: 'Quarter note', eighth: 'Eighth note', '16th': 'Sixteenth note', '32nd': 'Thirty-second note' };
// Upright, the piano keys on the screen already say which note it is.
const needsCard = () => small || !shownKeys();
const cardAt = { left: false, low: true }; // the side of the screen it stands on
let fromTop = 0; // which note of a chord it follows, counted from the highest
function explain(n, e) { // paused: shows the note and sounds it once, and play starts there; playing: goes on from the note, and the card goes along
  closeCard(); seekNote(n);
  if (!document.body.classList.contains('idle')) wakeUi();
  picked = n; clearTimeout(cardTimer);
  fromTop = score.notes.filter(x => x.voice === n.voice && x.bar === n.bar && Math.abs(x.q - n.q) < 1e-3 && x.midi > n.midi).length;
  if (needsCard()) {
    const r = $('stage').getBoundingClientRect();
    cardAt.left = e.clientX >= innerWidth / 2; cardAt.low = view === 'sheet' || e.clientY < r.top + r.height / 2; // the other side, so that the notes around stay in sight; upright under the line that plays, which goes to the top
    showCard(n);
  } else if (playing) cardTimer = setTimeout(closeCard, 5000); else pressed = n.rest ? null : n.midi + S.pitch;
  if (!playing && !n.rest) audio().then(() => { if (picked === n && !playing) strike(n.midi + S.pitch, ctx.currentTime + 0.01, 1.2, master); }).catch(() => {});
  sheetIds.get(n.id)?.classList.add('sel'); dirty = true;
}
function follow(p) { // the card shows the note that its voice is playing now
  let now = [];
  for (const n of tl.notes) { if (n.t > p + 0.005) break; if (n.voice === picked.voice && !n.tied) { if (now.length && n.t - now[0].t > 0.005) now = []; now.push(n); } }
  if (!now.length) return;
  if (picked.rest && tl.rests.some(r => r.src === picked && r.t <= p + 0.005 && r.t > now[0].t)) return; // a tapped rest stays until the voice goes on
  now.sort((a, b) => b.midi - a.midi); const n = now[Math.min(fromTop, now.length - 1)].src; if (n === picked) return;
  sheetIds.get(picked.id)?.classList.remove('sel'); picked = n; sheetIds.get(n.id)?.classList.add('sel'); dirty = true; showCard(n);
}
function showCard(n) {
  const v = score.voices.find(x => x.key === n.voice), i = score.voices.indexOf(v), b = score.bars[n.bar], beats = +(n.d * b.den / 4).toFixed(2), kind = n.rest ? 'rest' : 'note';
  const name = !n.type && n.rest ? 'Rest for the whole bar' : (LENGTH[n.type] || 'Note').replace('note', kind).replace('Note', n.rest ? 'Rest' : 'Note');
  const long = (n.dots ? 'Dotted ' + name.toLowerCase() : name) + ', ' + ({ 0.25: 'a quarter of a beat', 0.5: 'half a beat', 0.75: 'three quarters of a beat', 1: '1 beat' }[beats] || beats + ' beats');
  const ch = score.chords.filter(x => x.bar < n.bar || (x.bar === n.bar && x.q <= n.q + 1e-3)).pop(), chord = ch ? 'Chord here: ' + pitchName(ch.pc + ((S.pitch % 12) + 12) % 12) + ch.kind : '';
  const show = (...parts) => { $('cardBody').replaceChildren(...parts); const C = $('card'); C.style.setProperty('--c', `var(--v${i % 6})`); C.hidden = false; placeCard(); };
  const text = t => el('div', { textContent: t });
  if (n.rest) return show(el('div', { className: 'name' }, el('b', { textContent: 'Rest' })), ...[long, v.name + ', bar ' + b.no, chord].filter(Boolean).map(text));
  const s = spelled(n), m = n.midi + S.pitch;
  const other = { 'B0': 'H', 'B-1': 'B' }[s.step + s.alter], mates = score.notes.filter(x => x.voice === n.voice && x.bar === n.bar && Math.abs(x.q - n.q) < 1e-3).sort((x, y) => x.midi - y.midi);
  const oct = Math.floor((m - s.alter) / 12) - 1;
  const away = m === 60 ? 'This is middle C' : m > 60 ? 'Right of middle C' : 'Left of middle C';
  const lines = [
    LETTERS[s.step] + SIGN[s.alter] + (other ? ', ' + other + ' in Croatian naming' : ''),
    long,
    v.name + ', bar ' + b.no + (mates.length > 1 ? '. Played together: ' + mates.map(x => spelled(x).text).join(' ') : ''),
    chord].filter(Boolean);
  const pic = el('div'); pic.innerHTML = keyPicture(m, color(n.voice));
  show(el('div', { className: 'name' }, el('b', { textContent: s.text + oct }), el('span', { textContent: lines[0] })), pic, el('div', { className: 'dim', textContent: away + (m === 60 ? '' : ' (the dot)') }), ...lines.slice(1).map(text));
}
function placeCard() {
  const C = $('card'), w = C.offsetWidth, h = C.offsetHeight, r = $('stage').getBoundingClientRect(), wide = innerWidth >= 600, room = r.height - (small ? $('deck').offsetHeight : 0);
  C.style.left = (!wide ? (innerWidth - w) / 2 : cardAt.left ? 12 : innerWidth - w - 12) + 'px';
  C.style.top = Math.max(4, wide ? r.top + (room - h) / 2 : cardAt.low ? r.bottom - h - 12 : r.top + 12) + 'px';
}
function closeCard() {
  if (!picked) return false;
  sheetIds.get(picked.id)?.classList.remove('sel'); picked = null; pressed = null; $('card').hidden = true; dirty = true; return true;
}
$('cardX').onclick = closeCard;
$('deck').addEventListener('pointerdown', e => { if (!e.target.closest(playing ? '#play, #back, #bars' : '#play')) closeCard(); });

// ---------- lyrics ----------
let lyricLine = null, lyricKey = '';
function words(p) {
  const W = $('line'); $('words').hidden = !score.hasLyrics || !look.line; $('verse').hidden = !score.hasLyrics || (!score.strophic && !score.form && !S.list.length); $('wordBox').hidden = !score.hasLyrics; if (!score.hasLyrics) return;
  if (!lyricLine) { // sing along with the first sounding voice that has words
    const has = k => tl.notes.some(n => n.voice === k && n.lyric), v = score.voices.find(x => S.v[x.key].on && has(x.key)) || score.voices.find(x => has(x.key));
    lyricLine = v ? tl.notes.filter(n => n.voice === v.key && n.lyric) : []; lyricKey = '';
  }
  const here = tl.bars[barIndex(p)], now = here.pass, whole = !isPart();
  const line = lyricLine.filter(x => tl.bars[x.oi].part === here.part); // one verse or part at a time
  let i = -1; while (i + 1 < line.length && line[i + 1].t <= p + 0.02) i++;
  const key = [i, now, here.part, here.bar, S.verse, W.clientWidth].join(); if (key === lyricKey) return; lyricKey = key;
  if (S.list.length) { $('verse').replaceChildren(S.list[here.part].name, el('small', { textContent: here.part + 1 + ' of ' + S.list.length })); return dimVerses(now); }
  if (score.strophic) { $('verse').replaceChildren(S.verse ? 'Verse ' + S.verse : 'All verses', el('small', { textContent: S.verse ? 'only' : 'now ' + now })); dimVerses(now); }
  if (score.form) { // where we are in the song
    const f = whole ? score.form[here.part] : null, s = score.sections.find(x => here.bar >= x.from && here.bar <= x.to && x.verse === now);
    $('verse').replaceChildren(f ? f.name : s ? s.name : 'Bar ' + score.bars[here.bar].no, el('small', { textContent: f ? here.part + 1 + ' of ' + score.form.length : 'chosen bars' })); dimVerses(now);
  }
  if (!line.length) { W.replaceChildren(el('span', { className: 'past', textContent: score.bars[here.bar].verses && now > score.bars[here.bar].verses ? 'The score has no words for verse ' + now : '' })); return; }
  const n = Math.max(6, Math.floor(W.clientWidth / 45)), a = Math.floor(Math.max(0, i) / n) * n;
  W.replaceChildren(...line.slice(a, a + n).flatMap((x, j) => { const k = a + j, s = el(k === i ? 'b' : 'span', { textContent: x.lyric.text }); if (k < i) s.className = 'past'; return [s, x.lyric.more ? '' : ' ']; }));
}

function dimVerses(now) {
  for (const n of score.notes) if (n.lyrics.length) sheetIds.get(n.id)?.querySelectorAll('g.verse').forEach((g, i) => g.style.opacity = score.bars[n.bar].verses === 1 || n.lyrics[i]?.no === now ? 1 : 0.4);
}
$('verse').onclick = () => { if (S.list.length) return $('comps').click(); if (score.form) return $('loop').click(); const v = [0, ...score.verses]; S.verse = v[(v.indexOf(S.verse) + 1) % v.length]; retime(); lyricKey = ''; dirty = true; };

// ---------- bar strip ----------
function drawBars() {
  const n = score.bars.length, from = new Set([...score.sections, ...marks].map(s => s.from));
  $('bars').classList.toggle('many', n > 60);
  $('bars').replaceChildren(...score.bars.map((_, i) => el('i', { className: (chosen(i) ? 'in ' : '') + (from.has(i) && i ? 'mark' : '') })), el('div', { id: 'head' }));
}
{
  const B = $('bars'); let a = null, moved = false;
  const at = e => { const r = B.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 0.9999) * score.bars.length; };
  B.onpointerdown = e => { if (!score) return; a = { x: at(e), px: e.clientX }; moved = false; B.setPointerCapture(e.pointerId); };
  B.onpointermove = e => { if (!a) return; if (Math.abs(e.clientX - a.px) > 10) moved = true; if (moved) { const [f, t] = [Math.floor(a.x), Math.floor(at(e))].sort((x, y) => x - y); a.f = f; a.t = t; B.querySelectorAll('i').forEach((c, i) => c.classList.toggle('in', i >= f && i <= t)); } };
  B.onpointerup = e => { if (!a) return; const s = a; a = null; if (moved) select(s.f, s.t, 0, true); else { const x = at(e), i = Math.floor(x), b = tl.bars.find(b => b.bar === i); seekBar(i, b ? (x - i) * b.d : 0); } };
  B.onpointercancel = () => { a = null; drawBars(); };
  B.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d || !score) return; e.preventDefault(); e.stopPropagation(); stepBar(d); };
}
// What to play: the whole piece, a run of bars (S.from to S.to), or a composition (its parts in S.list).
const isRun = () => !S.list.length && (S.from > 0 || S.to < score.bars.length - 1), isPart = () => S.list.length > 0 || isRun();
const chosen = i => S.list.length ? S.list.some(x => i >= x.from && i <= x.to) : i >= S.from && i <= S.to;
function select(f, t, verse, loop) { // going from the whole piece to a part of it turns the repeat on, going back turns it off; within a part the tick stays as it is
  const was = isRun(); S.list = []; S.comp = null; if (verse) S.verse = verse;
  S.from = clamp(f, 0, score.bars.length - 1); S.to = clamp(t, S.from, score.bars.length - 1);
  S.loop = loop ?? (isRun() === was ? S.loop : isRun()); retime(); drawSecs(); drawComps();
}
function drawSecs() {
  const asides = [...score.doc.querySelector('part').children].map(m => m.querySelector('direction-type > words')?.textContent.match(ASIDE)?.[2]);
  const last = score.bars.length - 1, no = i => score.bars[i].no;
  const row = (x, del) => {
    const dim = x.from === 0 && x.to === last && !x.verse ? '' : (x.from === x.to ? 'bar ' + no(x.from) : 'bars ' + no(x.from) + '–' + no(x.to)) + (asides[x.from] ? ', ' + asides[x.from] : '');
    const b = el('button', { className: 'item', onclick: () => { select(x.from, x.to, x.verse); resync(0, true); } }, x.name + ' ', el('span', { className: 'dim', textContent: dim }));
    const on = !S.list.length && S.from === x.from && S.to === x.to && (!x.verse || (S.verse || 1) === x.verse); b.setAttribute('aria-pressed', on); if (on) b.lastChild.style.color = 'inherit';
    return el('div', { className: 'row' }, b, ...(del ? [el('button', { textContent: 'Remove', onclick: del })] : []));
  };
  const c = comps.find(c => c.id === S.comp); $('compNow').hidden = !c; $('bounds').hidden = $('saveRow').hidden = !!c;
  if (c) $('compNow').textContent = 'The composition “' + c.name + '” is playing. A choice here leaves it.';
  $('secs').replaceChildren(row({ name: 'Whole piece', from: 0, to: last }), ...score.sections.map(s => row(s)), ...marks.map((m, i) => row(m, () => { marks = marks.filter((_, j) => j !== i); saveMarks(); })));
}
function saveMarks() { keepMarks(); drawSecs(); drawComps(); drawBars(); labels(); }
function keepMarks() {
  store.set('m:' + songId, marks); store.set('c:' + songId, comps);
  if (db) db.doc('marks/' + songId).set({ sections: marks, comps }).catch(e => console.warn(e));
}

// ---------- compositions ----------
// A composition is an arrangement of the song with a name: its sections in any order, each as often as wanted.
// { id, name, parts: [{ name, from, to, verse }] }; a song can have several.
let editing = null, sure = false;
const asPart = x => ({ name: x.name, from: x.from, to: x.to, ...(x.verse ? { verse: x.verse } : {}) });
const verseParts = () => score.strophic ? score.verses.map(v => ({ name: 'Verse ' + v, from: 0, to: score.bars.length - 1, verse: v })) : [];
const wholeSong = () => ({ name: 'Whole song', from: 0, to: score.bars.length - 1 });
const pieces = () => [...verseParts(), ...(score.strophic || score.sections.length ? [] : [wholeSong()]), ...score.sections, ...marks].map(asPart);
function written() { // the song as it is written, in parts; null where repeat signs make that more than its sections in a row
  if (score.form) return score.form.map(asPart);
  if (score.strophic) return verseParts();
  if (score.order.length !== score.bars.length) return null;
  const first = score.sections[0]; return first ? [...(first.from ? [{ name: 'Start', from: 0, to: first.from - 1 }] : []), ...score.sections.map(asPart)] : [wholeSong()];
}
function playComp(c, start) {
  if (!c.parts.length) { if (S.comp === c.id) { select(0, score.bars.length - 1); resync(0, true); } return; }
  if (isRun()) S.loop = false;
  S.comp = c.id; S.list = c.parts; S.from = 0; S.to = score.bars.length - 1; retime(); drawSecs(); drawComps(); if (start) resync(0, true);
}
function newComp(name, parts) {
  const names = new Set(comps.map(c => c.name)); let n = name; for (let i = 2; names.has(n); i++) n = name.replace(/ \d+$/, '') + ' ' + i;
  const c = { id: 'c' + Date.now().toString(36), name: n, parts }; comps = [...comps, c]; editing = c.id; sure = false; playComp(c, true); saveMarks();
}
function fitComps(list) { const last = score.bars.length - 1; return (list || []).filter(c => c.id && c.parts?.every(x => x.from >= 0 && x.from <= x.to && x.to <= last)); }
function syncComps(list) { // what was built on another device
  if (!list) return;
  comps = fitComps(list); store.set('c:' + songId, comps); const c = comps.find(c => c.id === S.comp && c.parts.length);
  if (S.comp && !c) select(0, score.bars.length - 1); else if (c && JSON.stringify(c.parts) !== JSON.stringify(S.list)) playComp(c);
  drawComps(); labels();
}
function drawComps() {
  const c = comps.find(c => c.id === editing), button = (text, label, onclick, more = {}) => { const b = el('button', { textContent: text, onclick, ...more }); if (label) b.setAttribute('aria-label', label); return b; };
  $('compList').hidden = !!c; $('compEdit').hidden = !c;
  if (!c) {
    const row = (name, dim, on, play, side) => { const b = el('button', { className: 'item', onclick: play }, name + ' ', el('span', { className: 'dim', textContent: dim })); b.setAttribute('aria-pressed', on); if (on) b.lastChild.style.color = 'inherit'; return el('div', { className: 'row' }, b, ...side); };
    const copy = written();
    $('compRows').replaceChildren(
      row('As written', 'the whole song', !isPart(), () => { select(0, score.bars.length - 1); resync(0, true); }, copy ? [button('Copy', 'Copy the song as it is written into a new composition', () => newComp('Composition 1', copy))] : []),
      ...comps.map(c => { const edit = () => { editing = c.id; sure = false; if (S.comp !== c.id) playComp(c, true); drawComps(); }; return row(c.name, c.parts.map(x => x.name).join(', ') || 'empty', S.comp === c.id, () => c.parts.length ? playComp(c, true) : edit(), [button('Edit', 'Edit ' + c.name, edit)]); }));
    return;
  }
  const change = parts => { c.parts = parts; sure = false; playComp(c, S.comp !== c.id); saveMarks(); }, swap = (i, j) => { const p = [...c.parts]; [p[i], p[j]] = [p[j], p[i]]; change(p); };
  if (document.activeElement !== $('compName')) $('compName').value = c.name;
  $('compAdd').replaceChildren(...pieces().map(x => button('+ ' + x.name, 'Add ' + x.name, () => change([...c.parts, x]))));
  $('compParts').replaceChildren(...c.parts.map((x, i) => el('div', { className: 'row' }, el('b', { textContent: i + 1 + '. ' + x.name }),
    button('↑', `Move ${x.name}, place ${i + 1}, up`, () => swap(i, i - 1), { className: 'icon', disabled: !i }), button('↓', `Move ${x.name}, place ${i + 1}, down`, () => swap(i, i + 1), { className: 'icon', disabled: i === c.parts.length - 1 }),
    button('×', `Take out ${x.name}, place ${i + 1}`, () => change(c.parts.filter((_, j) => j !== i)), { className: 'icon' }))));
  $('compNone').hidden = !!c.parts.length; $('compDelete').textContent = sure ? 'Really delete?' : 'Delete';
}
$('comps').onclick = () => { $('dMenu').close(); editing = null; drawComps(); $('dComp').showModal(); };
$('compNew').onclick = () => { newComp('Composition 1', []); $('dComp').scrollTop = 0; };
$('compName').oninput = e => { const c = comps.find(c => c.id === editing); if (c) { c.name = e.target.value.trim() || 'Composition'; labels(); } };
$('compName').onchange = keepMarks; // draws nothing: this comes in the middle of a tap on another button, which must stay where it is
$('compDone').onclick = () => { editing = null; drawComps(); };
$('compCopy').onclick = () => { const c = comps.find(c => c.id === editing); newComp(c.name + ' 2', c.parts.map(x => ({ ...x }))); };
$('compDelete').onclick = () => {
  if (!sure) { sure = true; return drawComps(); }
  if (S.comp === editing) { select(0, score.bars.length - 1); resync(0, true); }
  comps = comps.filter(c => c.id !== editing); editing = null; saveMarks();
};

// ---------- frame ----------
let lastKeys = '', lastLamp = '';
function frame() {
  requestAnimationFrame(frame);
  if (!score) return;
  const p = pos(), act = new Map(), ids = new Set();
  for (const n of tl.notes) {
    if (n.t > p + 0.005) break;
    if (n.t + n.hold <= p + 0.005 && n.t + n.d <= p + 0.005) continue;
    const v = S.v[n.voice]; if (!v.show) continue;
    if (n.t + n.d > p) ids.add(n.id);
    if (!n.tied && v.on && n.t + n.hold > p) act.set(n.midi + S.pitch, color(n.voice));
  }
  if (pressed !== null) act.set(pressed, css('--now'));
  const key = [...act].join() + '|' + [...ids].join();
  if (key !== lastKeys || dirty) {
    lastKeys = key; if ($('keys').hidden) keyGeo = geometry($('roll').clientWidth || $('stage').clientWidth); else drawKeys(act);
    $('svg').querySelectorAll('g.note.on').forEach(g => !ids.has(g.id) && g.classList.remove('on'));
    ids.forEach(i => sheetIds.get(i)?.classList.add('on'));
  }
  if (picked && playing && !$('card').hidden) follow(p);
  if (view === 'sheet') moveCursor(p); else if (playing || dirty || p !== frame.p) drawRoll(p);
  if (p !== frame.p || dirty) { const b = tl.bars[barIndex(p)]; $('head').style.left = (b.bar + (p - b.t) / b.d) / score.bars.length * 100 + '%'; $('bars').setAttribute('aria-valuetext', 'Bar ' + score.bars[b.bar].no); words(p); }
  if (counted && ctx.currentTime >= counted.end) counted = null;
  $('lamps').hidden = !S.click && !S.countIn && !counted; if (!$('lamps').hidden) lamps(p);
  frame.p = p; dirty = false;
}
function lamps(p) {
  const b = tl.bars[barIndex(p)]; let beat = -1;
  if (playing) {
    const now = ctx.currentTime, s = segAt(now);
    if (counting()) { const c = counted.beats.findLast(c => c.at <= now); if (c && now - c.at < 0.14) beat = c.k; }
    else if (S.click) { const c = tl.clicks[lower(tl.clicks, p + 0.001) - 1]; if (c && (p - c.t) / s.speed < 0.14) beat = c.beat; }
  }
  const k = b.beats + ':' + beat; if (k === lastLamp) return; lastLamp = k;
  $('lamps').replaceChildren(...Array.from({ length: b.beats }, (_, i) => el('i', { className: i === beat ? 'hit' : '' })));
}

// ---------- what is on the screen ----------
// One layout for every screen: the music, and one strip of controls under it.
// Everything else is in the menu. The keys start hidden over sheet music and shown under falling notes,
// which need them; a choice by hand wins.
const look = { keys: null, words: true, line: false, ...store.get('look', {}) };
const shownKeys = () => look.keys ?? view !== 'sheet';
let small = false, idleTimer = 0, leftFull = false; // small: a phone on its side, where the strip lies over the music
const ICON = { in: 'M3 8V3h5M14 3h5v5M19 14v5h-5M8 19H3v-5', out: 'M8 3v5H3M19 8h-5V3M14 19v-5h5M3 14h5v5' };
function layout() {
  closeCard(); document.body.classList.toggle('small', small); document.body.classList.toggle('falling', view !== 'sheet');
  if (small !== ($('deck').parentNode === $('stage'))) small ? $('stage').append($('deck')) : $('keys').after($('deck')); // over the music, so never over the keys or the words
  $('keys').hidden = !shownKeys();
  $('showKeys').checked = shownKeys(); $('showWords').checked = look.words; $('showLine').checked = look.line;
  lyricKey = ''; dirty = true; if (score) { drawVoices(); labels(); } wakeUi();
}
for (const k of ['Keys', 'Words', 'Line']) $('show' + k).onchange = e => { look[k.toLowerCase()] = e.target.checked; store.set('look', look); layout(); if (k === 'Words') engrave(); };
function wakeUi() { // show the strip; on its side it goes away again after 3 seconds of playing
  document.body.classList.remove('idle'); clearTimeout(idleTimer);
  if (small) idleTimer = setTimeout(() => { if (playing && !document.querySelector('dialog[open]')) document.body.classList.add('idle'); else if (playing) wakeUi(); }, 3000);
}
const goFull = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => {}); }; // where the browser allows it
function fullIcon() {
  const on = !!document.fullscreenElement;
  $('full').hidden = !document.fullscreenEnabled;
  $('full').innerHTML = `<svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${on ? ICON.out : ICON.in}"/></svg>`;
  $('full').setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
}
$('full').onclick = () => { document.fullscreenElement ? document.exitFullscreen().catch(() => {}) : goFull(); };
document.addEventListener('fullscreenchange', () => { leftFull = !document.fullscreenElement; fullIcon(); }); fullIcon(); // left once, it does not come back by itself
$('menu').onclick = () => $('dMenu').showModal();
$('stage').addEventListener('click', e => { if (e.composedPath().includes($('deck'))) return; const n = score && noteAt(e); if (n) { explain(n, e); return; } if (closeCard()) return; if (small && e.pointerType !== 'mouse') document.body.classList.contains('idle') ? wakeUi() : (clearTimeout(idleTimer), document.body.classList.add('idle')); });
addEventListener('pointermove', e => { if (small && e.pointerType === 'mouse') wakeUi(); });
for (const id of ['deck', 'dMenu']) $(id).addEventListener('pointerdown', wakeUi);
document.addEventListener('focusin', e => { if (small && e.target.closest('#deck')) wakeUi(); });
const side = matchMedia('(orientation:landscape) and (max-height:500px)');
side.addEventListener('change', () => { small = side.matches; layout(); });

// ---------- songs ----------
const gz = async s => { const b = new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); let o = ''; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(o); };
const ungz = async s => new Response(new Blob([Uint8Array.from(atob(s), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
const all = () => [...library, ...SONGS];
// What MusicXML has no place for (sections, playing order, a remark) can stand in the file as a miscellaneous field, see hands.js.
function pageField(sc) {
  try {
    const f = JSON.parse(sc.doc.querySelector('miscellaneous-field[name="piano-practice"]')?.textContent || '{}'), last = sc.bars.length, fits = (a, b) => a >= 1 && b >= a && b <= last;
    if (f.sections && !f.sections.every(x => fits(x.from, x.to))) delete f.sections;
    if (f.form && !f.form.split(' ').every(k => f.parts?.[k[0]] && fits(f.parts[k[0]][1], f.parts[k[0]][2]))) delete f.form;
    return f;
  } catch { return {}; }
}
async function open(item) {
  const no = ++loadNo; stop(); closeCard();
  try {
    let xml = item.xml || (item.gz && await ungz(item.gz));
    if (!xml && item.url) { const q = await fetch(item.url); if (!q.ok) throw new Error(item.url); xml = await q.text(); }
    const next = Music.parseScore(xml || Music.songToXml(item.song || item));
    if (no !== loadNo) return;
    score = next; songId = item.id; if (item.title) score.title = item.title;
    const own = pageField(score);
    if (own.sections) score.sections = own.sections.map(x => ({ name: x.name, from: x.from - 1, to: x.to - 1 }));
    score.verses = [...new Set(score.notes.flatMap(n => n.lyrics.map(l => l.no)))].sort((a, b) => a - b);
    score.strophic = score.verses.length > 1 && score.order.length === score.bars.length; // verses written under one another, no repeat signs
    score.form = null;
    if (own.form) {
      const part = k => own.parts[k[0]], name = k => part(k)[0] + (k[1] ? ' ' + k[1] : '');
      score.form = own.form.split(' ').map(k => ({ name: name(k), key: k[0], from: part(k)[1] - 1, to: part(k)[2] - 1, verse: +k[1] || 1 }));
      score.order = own.form.split(' ').flatMap((k, i) => { const [, a, b] = part(k); return Array.from({ length: b - a + 1 }, (_, j) => ({ bar: a - 1 + j, pass: +k[1] || 1, part: i })); });
      score.strophic = false;
      const seen = new Set();
      score.sections = own.form.split(' ').filter(k => !(k[1] > score.verses.length) && !seen.has(k) && seen.add(k)).map(k => ({ name: name(k), from: part(k)[1] - 1, to: part(k)[2] - 1, verse: +k[1] || 1 }));
    }
    $('about').textContent = own.about || '';
  } catch (e) { console.error(e); if (!score) note('This song could not be opened.'); throw e; }
  const old = store.get('s:' + songId, {}), last = score.bars.length - 1;
  S = { speed: 100, pitch: 0, loop: false, click: false, countIn: false, ramp: false, loopCount: true, comp: null, list: [], verse: 0, from: 0, to: last, ...old, v: {} };
  if (!score.verses.includes(S.verse)) S.verse = 0;
  S.to = clamp(S.to, 0, last); S.from = clamp(S.from, 0, S.to);
  for (const v of score.voices) S.v[v.key] = { on: true, show: true, vol: 1, ...(old.v || {})[v.key] };
  marks = store.get('m:' + songId, []); comps = fitComps(store.get('c:' + songId, [])); editing = null;
  const now = comps.find(c => c.id === S.comp && c.parts.length); S.comp = now?.id || null; S.list = now?.parts || [];
  if (!S.parts) { S.parts = 1; if (isRun()) S.loop = true; } // bars chosen before a part repeated by itself
  voiceGain.forEach(g => g.disconnect()); voiceGain.clear(); voices();
  rest = 0; tl = null; sheetIds.clear(); barBoxes = []; posMap = []; $('svg').replaceChildren(); $('sheet').scrollTop = 0; lastTop = null;
  $('title').textContent = score.title; store.set('last', songId);
  retime(); drawVoices(); drawSecs(); dirty = true; $('msg').hidden = view !== 'sheet' || !!tk; engrave();
  if (db) db.doc('marks/' + songId).get().then(s => { if (no === loadNo && s.exists) { marks = [...(s.data().sections || [])].filter(m => m.from <= m.to && m.to <= last); store.set('m:' + songId, marks); syncComps(s.data().comps); drawSecs(); drawBars(); } }).catch(() => {});
}
// Outside Claude there is no database: the added songs stay in this browser.
function keep() { try { localStorage.setItem('pp:library', JSON.stringify(library.map(({ id, title, gz }) => ({ id, title, gz })))); return true; } catch { return false; } }
function drawList() {
  $('list').replaceChildren(...all().map(s => {
    const b = el('button', { className: 'item', textContent: s.title, onclick: () => { open(s).then(() => $('dSongs').close(), () => { $('err').textContent = 'This song could not be opened.'; }); drawList(); } });
    b.setAttribute('aria-pressed', s.id === songId);
    const row = el('div', { className: 'row' }, b);
    if (library.includes(s)) { let sure = false; row.append(el('button', { textContent: 'Remove', onclick: async e => {
      if (!sure) { sure = true; e.target.textContent = 'Really remove?'; return; }
      try { if (db && !s.local) await db.doc('songs/' + s.id).delete(); library = library.filter(x => x !== s); if (!db) keep(); if (songId === s.id) await open(SONGS[0]); drawList(); } catch { $('err').textContent = 'The song could not be removed. Try again.'; } } })); }
    return row;
  }));
  $('where').textContent = db ? 'It is saved here, so it opens on your phone and computer.' : 'It is kept in this browser, on this device.';
}
$('pick').onclick = () => $('file').click();
async function add(f) {
  $('err').textContent = '';
  try {
    const xml = await Music.fileToXml(f.name, await f.arrayBuffer()), sc = Music.parseScore(xml);
    const title = sc.title !== 'Untitled' ? sc.title : f.name.replace(/\.[^.]+$/, ''), item = { id: 'u' + Date.now().toString(36), title, xml, local: true };
    library.unshift(item); await open(item); drawList(); $('dSongs').close();
    if (db) try { await db.doc('songs/' + item.id).set({ title, gz: await gz(xml), added: Date.now() }); item.local = false; } catch (e) { console.warn(e); $('err').textContent = 'The song is open, but it could not be saved for your other devices.'; $('dSongs').showModal(); }
    else { item.gz = await gz(xml); if (!keep()) { $('err').textContent = 'The song is open, but this browser could not keep it. It goes when you close the page.'; $('dSongs').showModal(); } }
  } catch (e) { $('err').textContent = e.message; if (!$('dSongs').open) $('dSongs').showModal(); }
}
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) add(f); };
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) add(f); });

// ---------- controls ----------
const speed = v => { const p = pos(); S.speed = clamp(v, 25, 200); resync(p); labels(); save(); };
const pitch = v => { const p = pos(); S.pitch = clamp(v, -12, 12); closeCard(); resync(p); dirty = true; labels(); save(); engrave(); };
// Play held down: the metronome counts first, then the music starts, so there is time to get ready.
// A phone may keep the sound off until the finger is up; the count waits for that, so none of it is lost.
let hold = 0, held = false, down = false; // held: it was a long press; down: and the finger is still there
$('play').onpointerdown = e => {
  held = false; clearTimeout(hold); if (e.button || playing) return;
  hold = setTimeout(() => { held = down = true; play(true, true); wakeUi(); }, 450);
};
$('play').onpointerleave = $('play').onpointercancel = () => { if (!held) clearTimeout(hold); };
addEventListener('pointerup', () => { clearTimeout(hold); if (down) { down = false; ctx?.resume(); if (small && !leftFull) goFull(); } });
$('play').oncontextmenu = e => e.preventDefault();
$('play').onclick = e => { if (held && e.detail) { held = false; return; } if (!playing && small && !leftFull) goFull(); playing ? stop() : play(); wakeUi(); };
$('back').onclick = () => { resync(0, true); lastTop = null; };
$('slower').onclick = () => speed(S.speed - 5); $('faster').onclick = () => speed(S.speed + 5); $('speed').onclick = () => speed(100);
$('down').onclick = () => pitch(S.pitch - 1); $('up').onclick = () => pitch(S.pitch + 1); $('pitch').onclick = () => pitch(0);
$('click').onclick = () => { S.click = !S.click; labels(); save(); };
$('view').onclick = () => { $('dMenu').close(); view = view === 'sheet' ? 'roll' : 'sheet'; store.set('view', view); showView(); layout(); };
function showView() { closeCard(); $('sheet').hidden = view !== 'sheet'; $('roll').hidden = view === 'sheet'; dirty = true; if (view !== 'sheet') $('msg').hidden = true; else { $('msg').hidden = !!tk; engrave(); } labels(); }
$('song').onclick = () => { $('dMenu').close(); drawList(); $('dSongs').showModal(); };
$('loop').onclick = () => { $('dMenu').close(); drawSecs(); $('dLoop').showModal(); };
$('mixer').onclick = () => { $('dMenu').close(); $('dMix').showModal(); };
$('loopOn').onchange = e => { S.loop = e.target.checked; labels(); save(); };
$('ramp').onchange = e => { S.ramp = e.target.checked; if (S.ramp) S.loop = true; labels(); save(); };
$('loopCount').onchange = e => { S.loopCount = e.target.checked; labels(); save(); };
$('countIn').onchange = e => { S.countIn = e.target.checked; labels(); save(); };
$('aDown').onclick = () => select(S.from - 1, S.to); $('aUp').onclick = () => select(Math.min(S.from + 1, S.to), S.to);
$('bDown').onclick = () => select(S.from, Math.max(S.to - 1, S.from)); $('bUp').onclick = () => select(S.from, S.to + 1);
$('saveSec').onclick = () => { marks = [...marks, { name: $('secName').value.trim() || 'My bars', from: S.from, to: S.to }]; $('secName').value = ''; saveMarks(); };
$('allOn').onclick = () => { score.voices.forEach(v => Object.assign(S.v[v.key], { on: true, show: true })); changed(true); };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.onclick = e => { if (e.target === d) d.close(); });
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || document.querySelector('dialog[open]') || !score || e.ctrlKey || e.metaKey || e.altKey) return;
  const f = { ' ': () => { playing ? stop() : play(); }, f: () => $('full').click(), ArrowLeft: () => stepBar(-1), ArrowRight: () => stepBar(1), ArrowUp: () => speed(S.speed + 5), ArrowDown: () => speed(S.speed - 5), l: () => { S.loop = !S.loop; labels(); save(); }, m: () => $('click').click() }[e.key];
  if (f) { e.preventDefault(); f(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && playing) stop(); });
let rt; new ResizeObserver(() => { dirty = true; clearTimeout(rt); rt = setTimeout(() => { engrave(); dirty = true; }, 200); }).observe($('stage'));
new MutationObserver(() => { colors.clear(); dirty = true; }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { colors.clear(); dirty = true; });

// ---------- start ----------
const ready = () => { if (tk) return; tk = new verovio.toolkit(); if (view === 'sheet') $('msg').hidden = true; engrave(); };
const hook = () => { if (tk) return; if (verovio.module.calledRun) ready(); else verovio.module.onRuntimeInitialized = ready; };
if (window.verovio) hook(); else { $('vrv').onload = hook; $('vrv').onerror = () => { note('The sheet music part did not load. Showing falling notes.'); view = 'roll'; showView(); }; }
const wanted = store.get('last', null);
open(SONGS.find(s => s.id === wanted) || SONGS[0]).catch(() => {});
small = side.matches; showView(); layout(); requestAnimationFrame(frame);
(async () => {
  const d = await window.claude?.use?.('db').catch(() => null);
  if (!d) { library = store.get('library', []); const w = library.find(s => s.id === wanted); if (w && !playing && loadNo === 1) open(w).catch(() => {}); return; }
  db = d;
  db.collection('songs').onSnapshot(q => {
    const was = library.filter(s => s.local);
    library = [...was, ...q.docs.filter(x => !was.some(s => s.id === x.id)).map(x => ({ ...x.data(), id: x.id })).sort((a, b) => (b.added || 0) - (a.added || 0))];
    if (!onSnap.done) { onSnap.done = true; const w = library.find(s => s.id === wanted); if (w && !playing && loadNo === 1) open(w).catch(() => {}); }
    if ($('dSongs').open) drawList();
  }, e => console.warn(e));
})();
const onSnap = {};
window.__pp = { get s() { return { score, S, tl, pos: score && pos(), playing, posMap, barBoxes, segs }; }, open, add };
}
