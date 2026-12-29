// Scores in, one model out. Everything becomes MusicXML first; parseScore() reads that into notes
// with times, so the sheet on screen and the sound always come from the same source.
const Music = (() => {
  const DIV = 12; // ticks per quarter in the MusicXML we write: fits 16ths and eighth triplets
  const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const spell = (midi, fifths) => {
    const n = (fifths < 0 ? FLAT : SHARP)[midi % 12];
    return { step: n[0], alter: n[1] === '#' ? 1 : n[1] === 'b' ? -1 : 0, octave: Math.floor(midi / 12) - 1 };
  };

  // --- compact song -> MusicXML -------------------------------------------------------------
  // "F#4/1=Freu-  G4/.5  r/2  D3+A3/2": pitch(es) / quarters = syllable; "-" at the end joins it to the
  // next syllable; "|" is ignored.
  function parseLine(text) {
    let t = 0, joined = false;
    const out = [];
    for (const tok of text.split(/\s+/)) {
      if (!tok || tok === '|') continue;
      const m = tok.match(/^([^/]+)\/([\d.]+)(?:=(.*))?$/);
      if (!m) throw new Error('Cannot read "' + tok + '"');
      const d = Math.round(+m[2] * DIV);
      if (m[1] !== 'r') {
        const pitches = m[1].split('+').map(p => {
          const q = p.match(/^([A-G])(##|bb|#|b)?(-?\d)$/);
          if (!q) throw new Error('Cannot read the note "' + p + '"');
          return { step: q[1], alter: { '#': 1, '##': 2, b: -1, bb: -2 }[q[2]] || 0, octave: +q[3] };
        });
        const n = { t, d, pitches };
        if (m[3]) {
          const more = m[3].endsWith('-');
          n.lyric = { text: m[3].replace(/-$/, '').replace(/_/g, ' '), syl: joined ? (more ? 'middle' : 'end') : (more ? 'begin' : 'single') };
          joined = more;
        }
        out.push(n);
      }
      t += d;
    }
    return { notes: out, end: t };
  }

  function songToXml(song) {
    const [num, den] = song.time || [4, 4], len = num * DIV * 4 / den;
    const parts = song.parts.map(p => ({ name: p.name, clef: p.clef, ...parseLine(p.line) }));
    const end = Math.max(...parts.map(p => p.end)), bars = [];
    let t = 0;
    if (song.pickup) { bars.push({ t: 0, len: Math.round(song.pickup * DIV), num, den, pickup: true }); t = bars[0].len; }
    for (; t < end; t += len) bars.push({ t, len, num, den });
    for (const s of song.sections || []) bars[s.from - (song.pickup ? 0 : 1)].mark = s.name;
    return writeXml({ title: song.title, composer: song.composer, fifths: song.fifths || 0, mode: song.mode || 'major', bars, parts, tempos: [{ t: 0, bpm: song.tempo || 90 }] });
  }

  const TYPES = [[48, 'whole', 0], [36, 'half', 1], [24, 'half', 0], [18, 'quarter', 1], [12, 'quarter', 0], [9, 'eighth', 1], [6, 'eighth', 0], [3, '16th', 0]];
  function pieces(t, d, beat) { // t is counted from the start of the bar
    const out = [];
    while (d > 0) {
      const inBeat = t % 12;
      if (inBeat % 3 || (d < 12 && d % 3)) {
        const room = Math.min(d, 12 - inBeat), p = room >= 8 ? 8 : room >= 4 ? 4 : room;
        out.push({ t, d: p, type: p === 8 ? 'quarter' : p === 4 ? 'eighth' : '16th', dots: 0, trip: true });
        t += p; d -= p; continue;
      }
      const cap = t % beat ? beat - t % beat : Infinity;
      const want = d > cap && t % 3 === 0 && (d > beat || beat === 18) ? cap : d;
      const [p, type, dots] = TYPES.find(x => x[0] <= want) || [want, '16th', 0];
      out.push({ t, d: p, type, dots });
      t += p; d -= p;
    }
    return out;
  }

  function writeXml({ title, composer, fifths, mode, bars, parts, tempos }) {
    const partXml = parts.map((part, pi) => {
      const mids = part.notes.flatMap(n => n.pitches.map(p => p.octave * 12 + STEPS[p.step]));
      const mean = mids.reduce((a, b) => a + b, 0) / (mids.length || 1);
      const clef = part.clef || (mean < 45 ? 'bass' : 'treble');
      let i = 0, carry = null;
      const xml = bars.map((bar, bi) => {
        const prev = bars[bi - 1], stop = bar.t + bar.len, items = [];
        const comp = bar.den === 8 && bar.num % 3 === 0 && bar.num > 3, beat = comp ? 18 : 12;
        let at = bar.t;
        const put = (n, from, to, tieIn, tieOut) => {
          const ps = pieces(from - bar.t, to - from, beat);
          ps.forEach((p, k) => items.push({ ...p, n, tieIn: n && (k > 0 || tieIn), tieOut: n && (k < ps.length - 1 || tieOut), first: k === 0 && !tieIn }));
        };
        if (carry) { const e = Math.min(carry.end, stop); put(carry.n, at, e, true, carry.end > stop); at = e; if (carry.end <= stop) carry = null; }
        while (!carry && i < part.notes.length && part.notes[i].t < stop) {
          const n = part.notes[i++], e = n.t + n.d;
          if (n.t > at) put(null, at, n.t);
          put(n, n.t, Math.min(e, stop), false, e > stop);
          at = Math.min(e, stop);
          if (e > stop) carry = { n, end: e };
        }
        const empty = !items.length;
        if (at < stop && !empty) put(null, at, stop);
        const short = x => x && x.n && /eighth|16th/.test(x.type);
        const same = (a, b) => short(a) && short(b) && Math.floor(a.t / beat) === Math.floor(b.t / beat);
        const notes = empty ? `<note><rest measure="yes"/><duration>${bar.len}</duration><voice>1</voice></note>` : items.map((x, k) => {
          const l = same(items[k - 1], x), r = same(x, items[k + 1]);
          const beam = l || r ? `<beam number="1">${l && r ? 'continue' : l ? 'end' : 'begin'}</beam>` : '';
          const tail = `<voice>1</voice><type>${x.type}</type>${'<dot/>'.repeat(x.dots)}`;
          const mod = x.trip ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
          if (!x.n) return `<note><rest/><duration>${x.d}</duration>${tail}${mod}</note>`;
          const tie = (x.tieIn ? '<tie type="stop"/>' : '') + (x.tieOut ? '<tie type="start"/>' : '');
          const tied = tie ? '<notations>' + tie.replace(/tie /g, 'tied ') + '</notations>' : '';
          return x.n.pitches.map((p, c) => `<note>${c ? '<chord/>' : ''}<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ''}<octave>${p.octave}</octave></pitch><duration>${x.d}</duration>${tie}${tail}${mod}${c ? '' : beam}${tied}${!c && x.first && x.n.lyric ? `<lyric number="1"><syllabic>${x.n.lyric.syl}</syllabic><text>${esc(x.n.lyric.text)}</text></lyric>` : ''}</note>`).join('');
        }).join('');
        const newTime = !prev || prev.num !== bar.num || prev.den !== bar.den;
        const attrs = (bi ? '' : `<divisions>${DIV}</divisions><key><fifths>${fifths}</fifths><mode>${mode}</mode></key>`)
          + (newTime ? `<time><beats>${bar.num}</beats><beat-type>${bar.den}</beat-type></time>` : '')
          + (bi ? '' : clef === 'bass' ? '<clef><sign>F</sign><line>4</line></clef>' : clef === 'treble8' ? '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>' : '<clef><sign>G</sign><line>2</line></clef>');
        const dirs = pi ? '' : tempos.filter(x => x.t >= bar.t && x.t < stop).slice(-1).map(x => `<sound tempo="${x.bpm}"/>`).join('')
          + (bar.mark ? `<direction placement="above"><direction-type><rehearsal>${esc(bar.mark)}</rehearsal></direction-type></direction>` : '');
        const no = bars[0].pickup ? bi : bi + 1;
        return `<measure number="${no}"${bar.pickup ? ' implicit="yes"' : ''}>${attrs ? `<attributes>${attrs}</attributes>` : ''}${dirs}${notes}</measure>`;
      }).join('');
      return `<part id="P${pi + 1}">${xml}</part>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>${esc(title)}</work-title></work>${composer ? `<identification><creator type="composer">${esc(composer)}</creator></identification>` : ''}<part-list>${parts.map((p, k) => `<score-part id="P${k + 1}"><part-name>${esc(p.name)}</part-name></score-part>`).join('')}</part-list>${partXml}</score-partwise>`;
  }

  // --- MIDI -> MusicXML ---------------------------------------------------------------------
  function midiToXml(buf, title) {
    const v = new DataView(buf), u = new Uint8Array(buf);
    const str = (a, n) => String.fromCharCode(...u.subarray(a, a + n));
    if (str(0, 4) !== 'MThd') throw new Error('This is not a MIDI file.');
    const tpq = v.getUint16(12);
    if (tpq & 0x8000) throw new Error('This MIDI file uses film time code, which this page cannot read.');
    let p = 8 + v.getUint32(4), fifths = 0, mode = 'major', firstKey = true;
    const groups = new Map(), tempos = [], times = [], words = [], q = tick => tick * DIV / tpq;
    for (let tr = 0; p + 8 <= u.length; tr++) {
      const id = str(p, 4), end = p + 8 + v.getUint32(p + 4);
      p += 8;
      if (id !== 'MTrk') { p = end; continue; }
      let t = 0, run = 0, name = '';
      const open = {};
      const vlq = () => { let x = 0, b; do { b = u[p++]; x = x * 128 + (b & 127); } while (b & 128); return x; };
      while (p < end) {
        t += vlq();
        let s = u[p];
        if (s & 128) p++; else s = run;
        if (s === 0xff) {
          const k = u[p++], n = vlq(), a = p; p += n;
          const txt = () => new TextDecoder().decode(u.subarray(a, a + n));
          if (k === 3) name = txt().trim();
          else if (k === 5) words.push({ t: q(t), text: txt(), tr });
          else if (k === 0x51) tempos.push({ t: q(t), bpm: Math.round(6e8 / (u[a] << 16 | u[a + 1] << 8 | u[a + 2])) / 10 });
          else if (k === 0x58) times.push({ t: q(t), num: u[a], den: 2 ** u[a + 1] });
          else if (k === 0x59 && firstKey) { fifths = v.getInt8(a); mode = u[a + 1] ? 'minor' : 'major'; firstKey = false; }
          continue;
        }
        if (s === 0xf0 || s === 0xf7) { p += vlq(); continue; }
        run = s;
        const hi = s >> 4, ch = s & 15, a = u[p++], b = hi === 12 || hi === 13 ? 0 : u[p++];
        if (ch === 9 || (hi !== 8 && hi !== 9)) continue;
        const key = ch + ':' + a;
        if (open[key]) { const o = open[key]; o.d = q(t) - o.t; delete open[key]; }
        if (hi === 9 && b) {
          const g = tr + ':' + ch;
          if (!groups.has(g)) groups.set(g, { tr, notes: [], label: () => name });
          groups.get(g).notes.push(open[key] = { t: q(t), d: DIV, m: a });
        }
      }
      p = end;
    }
    let gs = [...groups.values()];
    if (!gs.length) throw new Error('This MIDI file has no notes.');
    if (gs.length === 1) { // one track: split into two hands at middle C
      const all = gs[0].notes, hi = all.filter(n => n.m >= 60), lo = all.filter(n => n.m < 60);
      if (hi.length && lo.length) gs = [{ ...gs[0], notes: hi, label: () => 'Right hand' }, { ...gs[0], notes: lo, label: () => 'Left hand' }];
    }
    // every beat goes to 16ths or to triplets, whichever its notes fit better
    const near = (x, g) => Math.abs(x - Math.round(x / g) * g), err = new Map();
    for (const n of gs.flatMap(g => g.notes)) {
      const b = Math.floor((n.t + 0.7) / DIV), e = err.get(b) || [0, 0];
      e[0] += near(n.t, 3); e[1] += near(n.t, 4); err.set(b, e);
    }
    const grid = x => { const e = err.get(Math.floor((x + 0.7) / DIV)); return e && e[1] < e[0] * 0.6 ? 4 : 3; };
    const snap = x => { const g = grid(x); return Math.round(x / g) * g; };
    const parts = gs.map((g, k) => {
      const by = new Map();
      for (const n of g.notes) { const t = snap(n.t); if (!by.has(t)) by.set(t, []); by.get(t).push(n); }
      const on = [...by.keys()].sort((a, b) => a - b);
      const notes = on.map((t, i) => {
        const ns = by.get(t), next = on[i + 1] ?? Infinity;
        let e = snap(t + Math.max(...ns.map(n => n.d)));
        if (e <= t) e = t + 3;
        if (e > next || next - e <= 3) e = Math.min(next, Math.max(e, next === Infinity ? e : next)); // no overlaps, no tiny rests
        return { t, d: e - t, pitches: [...new Set(ns.map(n => n.m))].sort((a, b) => b - a).map(m => spell(m, fifths)) };
      });
      return { name: g.label() || 'Voice ' + (k + 1), notes, tr: g.tr };
    });
    const target = tr => parts.find(x => x.tr === tr) || parts[0];
    let joined = false;
    for (const w of words) {
      const raw = w.text.replace(/[\r\n\/\\]/g, ' '), text = raw.trim().replace(/-$/, '');
      const n = target(w.tr).notes.find(x => Math.abs(x.t - w.t) <= 2);
      if (!text || !n) continue;
      const more = raw.trim().endsWith('-');
      n.lyric = { text, syl: joined ? (more ? 'middle' : 'end') : (more ? 'begin' : 'single') };
      joined = more;
    }
    if (!times.length || times[0].t > 0) times.unshift({ t: 0, num: 4, den: 4 });
    const end = Math.max(...parts.flatMap(x => x.notes.map(n => n.t + n.d))), bars = [];
    for (let t = 0; t < end;) {
      const ts = times.filter(x => x.t <= t + 1).pop(), len = Math.max(3, Math.round(ts.num * DIV * 4 / ts.den));
      bars.push({ t, len, num: ts.num, den: ts.den }); t += len;
    }
    return writeXml({ title, fifths, mode, bars, parts, tempos: tempos.length ? tempos : [{ t: 0, bpm: 120 }] });
  }

  // --- .mxl (zipped MusicXML) ---------------------------------------------------------------
  async function unzip(buf) {
    const v = new DataView(buf), u = new Uint8Array(buf), files = {};
    let e = u.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('This .mxl file is damaged.');
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i--;) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), lo = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
      const s = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = u.subarray(s, s + size);
      files[name] = async () => new TextDecoder().decode(method ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer() : raw);
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }

  async function fileToXml(name, buf) {
    const u = new Uint8Array(buf), title = name.replace(/\.[^.]+$/, '');
    if (u[0] === 0x4d && u[1] === 0x54) return midiToXml(buf, title);
    if (u[0] === 0x50 && u[1] === 0x4b) {
      const f = await unzip(buf), box = f['META-INF/container.xml'] && await f['META-INF/container.xml']();
      const path = box && box.match(/full-path="([^"]+)"/)?.[1] || Object.keys(f).find(n => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META'));
      if (!f[path]) throw new Error('No score found inside this .mxl file.');
      return f[path]();
    }
    const enc = (u[0] === 0xff && u[1] === 0xfe) ? 'utf-16le' : (u[0] === 0xfe && u[1] === 0xff) ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(enc).decode(buf);
    if (/<score-partwise/.test(text)) return text;
    if (/<score-timewise/.test(text)) throw new Error('This MusicXML is "timewise". Export it as partwise MusicXML.');
    throw new Error('This page reads MusicXML (.musicxml, .xml, .mxl) and MIDI (.mid). A PDF or a photo has to be written out as notes first.');
  }

  // --- MusicXML -> model --------------------------------------------------------------------
  function parseScore(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('score-partwise')) throw new Error('This score file cannot be read.');
    const kid = (el, n) => { for (const c of el.children) if (c.nodeName === n) return c; return null; };
    const val = (el, n) => kid(el, n)?.textContent.trim();
    const names = {};
    doc.querySelectorAll('part-list > score-part').forEach(s => names[s.id || s.getAttribute('id')] = val(s, 'part-name') || '');
    const parts = [...doc.querySelectorAll('score-partwise > part')], bars = [], notes = [], rests = [], voices = new Map(), tempos = [], chords = [];
    let fifths = null, mode = 'major', nid = 0;
    parts.forEach((part, pi) => {
      let div = 1, num = 4, den = 4, shift = 0;
      const ties = new Map();
      [...part.children].filter(m => m.nodeName === 'measure').forEach((m, mi) => {
        const bar = bars[mi] ||= { len: 0, no: m.getAttribute('number') || String(mi + 1), num, den };
        let t = 0, max = 0, last = 0;
        for (const el of m.children) {
          const k = el.nodeName;
          if (k === 'attributes') {
            div = +(val(el, 'divisions') || div);
            const key = kid(el, 'key'), time = kid(el, 'time'), tr = kid(el, 'transpose');
            if (key && fifths === null) { fifths = +(val(key, 'fifths') || 0); mode = val(key, 'mode') || 'major'; }
            if (time && val(time, 'beats')) { num = val(time, 'beats').split('+').reduce((a, b) => a + +b, 0); den = +val(time, 'beat-type'); }
            if (tr) shift = +(val(tr, 'chromatic') || 0) + 12 * +(val(tr, 'octave-change') || 0);
            if (!pi) { bar.num = num; bar.den = den; }
          } else if (k === 'backup') t -= +val(el, 'duration') / div;
          else if (k === 'forward') { t += +val(el, 'duration') / div; max = Math.max(max, t); }
          else if (k === 'sound' || k === 'direction') {
            const s = k === 'sound' ? el : el.querySelector('sound[tempo]'), per = el.querySelector('metronome > per-minute');
            const unit = { half: 2, quarter: 1, eighth: .5 }[el.querySelector('metronome > beat-unit')?.textContent] || 1;
            const bpm = +(s?.getAttribute('tempo') || 0) || (parseFloat(per?.textContent) || 0) * unit * (el.querySelector('metronome > beat-unit-dot') ? 1.5 : 1);
            if (bpm > 0) tempos.push({ bar: mi, q: t, bpm });
            const mark = el.querySelector('rehearsal')?.textContent.trim();
            if (mark) bar.mark ||= mark;
          } else if (k === 'harmony') {
            const root = kid(el, 'root'), kind = kid(el, 'kind');
            if (root && kind && kind.textContent.trim() !== 'none') chords.push({ bar: mi, q: t, pc: (STEPS[val(root, 'root-step')] + +(val(root, 'root-alter') || 0) + 12) % 12, kind: kind.getAttribute('text') ?? { major: '', minor: 'm', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7', diminished: 'dim', augmented: '+' }[kind.textContent.trim()] ?? '' });
          } else if (k === 'barline' && !pi) {
            const r = kid(el, 'repeat'), en = kid(el, 'ending');
            if (r?.getAttribute('direction') === 'forward') bar.fwd = true;
            if (r?.getAttribute('direction') === 'backward') bar.back = +(r.getAttribute('times') || 2);
            if (en?.getAttribute('type') === 'start') bar.endStart = (en.getAttribute('number') || '1').split(/[ ,]+/).map(Number);
            if (en && en.getAttribute('type') !== 'start') bar.endStop = true;
          } else if (k === 'note') {
            const chord = kid(el, 'chord'), grace = kid(el, 'grace'), d = grace ? 0 : +(val(el, 'duration') || 0) / div;
            const at = chord ? last : t;
            if (!chord) { last = t; t += d; max = Math.max(max, t); }
            const pitch = kid(el, 'pitch');
            const id = 'nt' + nid++;
            el.setAttribute('id', id);
            if (grace) continue;
            const staff = val(el, 'staff') || '1', vo = val(el, 'voice') || '1', key = pi + '/' + staff + '/' + vo;
            if (!pitch) { if (kid(el, 'rest')) rests.push({ rest: true, id, bar: mi, q: at, d, type: val(el, 'type'), dots: [...el.children].filter(c => c.nodeName === 'dot').length, voice: key }); continue; }
            if (!voices.has(key)) voices.set(key, { key, part: pi, staff: +staff, vo, partName: names[part.getAttribute('id')] });
            const midi = STEPS[val(pitch, 'step')] + Math.round(+(val(pitch, 'alter') || 0)) + 12 * (+val(pitch, 'octave') + 1) + shift;
            const tie = [...el.children].filter(c => c.nodeName === 'tie').map(c => c.getAttribute('type'));
            const lyrics = [...el.children].filter(c => c.nodeName === 'lyric').map(l => ({ no: parseInt(l.getAttribute('number')) || 1, text: [...l.children].filter(c => c.nodeName === 'text' || c.nodeName === 'elision').map(c => c.textContent).join('') || '', more: /begin|middle/.test(val(l, 'syllabic') || '') })).filter(l => l.text);
            const n = { id, bar: mi, q: at, d, midi, step: val(pitch, 'step'), alter: Math.round(+(val(pitch, 'alter') || 0)), shift, type: val(el, 'type'), dots: [...el.children].filter(c => c.nodeName === 'dot').length, voice: key, lyrics, tieOut: tie.includes('start') };
            const tk = key + ':' + midi, before = ties.get(tk);
            if (tie.includes('stop') && before) { n.cont = true; before.tieNext = n; }
            if (n.tieOut) ties.set(tk, n); else ties.delete(tk);
            notes.push(n);
          }
        }
        bar.len = Math.max(bar.len, max);
      });
    });
    bars.forEach(b => { if (!b.len) b.len = b.num * 4 / b.den; });
    bars.forEach(b => b.verses = 0);
    notes.forEach(n => n.lyrics.forEach(l => bars[n.bar].verses = Math.max(bars[n.bar].verses, l.no)));
    if (!notes.length) throw new Error('This score has no notes.');
    const used = new Set(notes.map(n => n.voice)), list = [...voices.values()].filter(v => used.has(v.key)).sort((a, b) => a.part - b.part || a.staff - b.staff || a.vo - b.vo);
    for (const v of list) {
      const mates = list.filter(x => x.part === v.part), staves = new Set(mates.map(x => x.staff)), same = mates.filter(x => x.staff === v.staff);
      let n = v.partName || 'Part ' + (v.part + 1);
      if (staves.size > 1) n = (parts.length > 1 ? n + ' ' : '') + (staves.size === 2 ? (v.staff === 1 ? 'right hand' : 'left hand') : 'staff ' + v.staff);
      if (same.length > 1) n += ' ' + (same.indexOf(v) + 1);
      v.name = n[0].toUpperCase() + n.slice(1);
    }
    const sections = [];
    bars.forEach((b, i) => { if (b.mark) { if (sections.length) sections.at(-1).to = i - 1; sections.push({ name: b.mark, from: i, to: bars.length - 1 }); } });
    const t = doc.querySelector('work > work-title')?.textContent.trim() || doc.querySelector('movement-title')?.textContent.trim();
    return {
      doc, title: t || 'Untitled', composer: doc.querySelector('creator[type=composer]')?.textContent.trim() || '',
      fifths: fifths || 0, mode, bars, notes, rests: rests.filter(r => used.has(r.voice)), voices: list, tempos, chords: chords.sort((a, b) => a.bar - b.bar || a.q - b.q), sections, partCount: parts.length,
      hasLyrics: notes.some(n => n.lyrics.length), order: playOrder(bars)
    };
  }

  // Bars in the order they are played: repeats and first/second endings (no da capo or coda).
  function playOrder(bars) {
    const out = [], ending = [];
    let cur = null;
    bars.forEach((b, i) => { if (b.endStart) cur = b.endStart; ending[i] = cur; if (b.endStop) cur = null; });
    let start = 0, pass = 1;
    for (let i = 0; i < bars.length && out.length < 5000;) {
      if (bars[i].fwd && i !== start) { start = i; pass = 1; }
      if (!ending[i] || ending[i].includes(pass)) {
        out.push({ bar: i, pass });
        const times = bars[i].back;
        if (times && pass < (ending[i] ? Math.max(times, Math.max(...ending[i]) + 1) : times)) { pass++; i = start; continue; }
        if (times && !ending[i]) { start = i + 1; pass = 1; }
      }
      if (ending[i] && !ending[i + 1]) { start = i + 1; pass = 1; }
      i++;
    }
    return out;
  }

  // Seconds at the written tempo for a list of bars.
  function timeline(score, order) {
    const byBar = score.bars.map(() => []), tByBar = score.bars.map(() => []);
    score.notes.forEach(n => byBar[n.bar].push(n));
    score.tempos.forEach(x => tByBar[x.bar].push(x));
    tByBar.forEach(a => a.sort((x, y) => x.q - y.q));
    // the tempo in force at the start of every written bar
    let run = score.tempos.length ? score.tempos[0].bpm : 100;
    const tempoAt = score.bars.map((_, i) => { const at = run; if (tByBar[i].length) run = tByBar[i].at(-1).bpm; return at; });
    const notes = [], rests = [], bars = [], clicks = [];
    let t0 = 0;
    order.forEach(({ bar, pass, part = 0 }, oi) => {
      const b = score.bars[bar], steps = [{ q: 0, bpm: tempoAt[bar] }, ...tByBar[bar]];
      const sec = q => { let s = 0; steps.forEach((x, i) => { const e = steps[i + 1]?.q ?? Infinity; if (q > x.q) s += (Math.min(q, e) - x.q) * 60 / x.bpm; }); return s; };
      const comp = b.den === 8 && b.num % 3 === 0 && b.num > 3, unit = comp ? 1.5 : 4 / b.den, full = b.num * 4 / b.den;
      const lead = bar === 0 && b.len < full ? full - b.len : 0; // a pickup bar counts from the end
      const info = { t: t0, d: sec(b.len), bar, pass, part, bpm: steps.filter(x => x.q <= 0).at(-1).bpm, unit, beats: Math.round(full / unit), lead: lead / unit };
      bars.push(info);
      for (let k = 0; k * unit < full - 1e-6; k++) { const q = k * unit - lead; if (q >= -1e-6 && q < b.len - 1e-6) clicks.push({ t: t0 + sec(q), beat: k }); }
      for (const r of score.rests) if (r.bar === bar) rests.push({ t: t0 + sec(r.q), id: r.id, oi, src: r });
      for (const n of byBar[bar]) {
        const s = t0 + sec(n.q), d = sec(n.q + n.d) - sec(n.q);
        const ly = n.lyrics.find(l => l.no === pass) || (score.bars[bar].verses === 1 ? n.lyrics[0] : undefined); // one line of words serves every time through
        notes.push({ t: s, d, src: n, id: n.id, midi: n.midi, voice: n.voice, bar, oi, lyric: ly, hold: d, cont: n.cont });
      }
      t0 += info.d;
    });
    notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
    // tied notes sound once, for the whole length
    const open = new Map();
    for (const n of notes) {
      const k = n.voice + ':' + n.midi, o = open.get(k);
      if (n.cont && o && Math.abs(o.t + o.hold - n.t) < 0.01) { o.hold += n.d; n.tied = true; if (!n.src.tieOut) open.delete(k); }
      else if (n.src.tieOut) open.set(k, n);
    }
    return { notes, rests, bars, clicks, length: t0 };
  }

  return { songToXml, midiToXml, fileToXml, parseScore, timeline, playOrder, spell, SHARP, FLAT };
})();
if (typeof module !== 'undefined') module.exports = Music;
