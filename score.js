/* Peloton Phase Lab — score mode. Reads a musical score as a peloton and plays it.
 * Copyright (C) 2026 Hugh Trenchard. Licensed under the GNU GPL, version 3 or later; see LICENSE.
 *
 * Each voice is a rider. The higher a voice, the further ahead its rider: the gap to the front rider is
 * MPS metres per semitone below the highest voice, so the chord's spacing is the peloton's shape (close
 * position = compact bunch, wide spacing = a stretched line). During a rest a rider keeps its place but does
 * not sound. A voice crossing is an overtake: an exchange of neighbouring places, braid generator σk with k the
 * slot counted from the front. Pitch has no left or right, so the sign is a convention: σk when the rider from
 * behind climbs past (an active overtake, drawn passing on the left), σk⁻¹ when the rider ahead falls back past
 * it (a drop-back, drawn on the right). Riders level in pitch (unison) ride side by side and do not cross.
 * Movement ('forward only', the default): the gaps come from the score, but no rider ever loses ground. When a voice
 * falls, its rider holds its speed and every other rider moves up by as much as the largest fall; when voices
 * rise, those riders move up. Formally A_i(t) = rel_i(t) + c(t), c(t) = c(t−1) + max(0, max_i [rel_i(t−1) − rel_i(t)]),
 * so A_i never decreases. 'Relative to the front' shows the gaps alone, front rider fixed.
 * Riders ride in staggered lanes by their place in the group (place modulo the number of lanes), as in a bunch.
 * Cx*-analogue per beat, as in the paper with a beat in place of a second: X = voices whose place changed during
 * the beat, X* = X·12/N, Cx* = 1 + ln(1 + X*). There is no PCR in a score.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const STEP = 0.25, MPS = 0.6, LANE = 0.75, SWING = 0.9, BIKE = 1.75;
  const BASE = ['#2a78d6', '#eb6834', '#1baf7a', '#a34fc4', '#d43d51', '#00a2b8', '#8a6d1f', '#e87ba4', '#5b6b2f', '#345da9', '#c06c00', '#6c757d'];
  const COLORS = BASE.concat(Array.from({ length: 28 }, (_, i) => `hsl(${(i * 137.5 + 20) % 360} ${55 + (i % 3) * 10}% ${36 + (i % 4) * 6}%)`));
  const CRUISE = 11, SURGE_VIEW = 6;     // m/s: the road streams past at a steady race speed
  const CX_LO = 1.6931, CX_HI = 2.0986;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let P = null;                          // the prepared piece
  let playing = false, startAt = 0, beatNow = 0, ptr = [], timer = null, uploaded = null, words = null, wordStep = 0;

  // ---------- preparing a piece ----------
  function prepare(piece) {
    const V = piece.voices.filter(v => v.notes.length), N = V.length;
    const total = Math.max(...V.map(v => v.notes.reduce((m, n) => Math.max(m, n[0] + n[1]), 0)));
    const T = Math.ceil(total / STEP) + 1;
    const sound = V.map(() => new Array(T).fill(null)), held = V.map(() => new Array(T).fill(0));
    V.forEach((v, i) => {
      v.notes.forEach(([o, d, m]) => {
        const a = Math.round(o / STEP), b = Math.max(a + 1, Math.round((o + d) / STEP));
        for (let t = a; t < Math.min(T, b); t++) sound[i][t] = sound[i][t] === null ? m : Math.max(sound[i][t], m);
      });
      let last = v.notes[0][2];
      for (let t = 0; t < T; t++) { if (sound[i][t] !== null) last = sound[i][t]; held[i][t] = last; }
    });
    // braid with ties held: a crossing needs a strict reversal of pitch order
    let order = [...Array(N).keys()].sort((a, b) => held[b][0] - held[a][0] || a - b);
    const orders = [order.slice()], gens = [[]];
    for (let t = 1; t < T; t++) {
      const g = []; let changed = true, guard = 0;
      while (changed && guard++ < N) {
        changed = false;
        for (let k = 0; k < N - 1; k++) {
          const a = order[k], b = order[k + 1];
          if (held[b][t] > held[a][t]) {
            const rise = held[b][t] - held[b][t - 1], fall = held[a][t - 1] - held[a][t];
            g.push({ k: k + 1, passer: b, passed: a, sign: rise >= fall ? 1 : -1, t });
            order[k] = b; order[k + 1] = a; changed = true;
          }
        }
      }
      orders.push(order.slice()); gens.push(g);
    }
    const rank = orders.map(o => { const r = new Array(N); o.forEach((v, j) => { r[v] = j; }); return r; });
    // per beat: Cx*-analogue
    const spb = Math.round(1 / STEP), beats = Math.floor((T - 1) / spb), cx = [];
    for (let b = 0; b < beats; b++) {
      const moved = new Set();
      for (let t = b * spb + 1; t <= (b + 1) * spb; t++) gens[t].forEach(e => { moved.add(e.passer); moved.add(e.passed); });
      cx.push(1 + Math.log1p(moved.size * 12 / N));
    }
    const spread = held[0].map((_, t) => Math.max(...held.map(h => h[t])) - Math.min(...held.map(h => h[t])));
    const sortedSpread = spread.slice().sort((a, b) => a - b), s95 = sortedSpread[Math.floor(0.95 * (T - 1))];
    const crossings = gens.reduce((s, g) => s + g.length, 0);
    const pitches = V.flatMap(v => v.notes.map(n => n[2]));
    // voices' lanes: ordered by average pitch, so neighbours in register ride side by side
    const avg = V.map(v => v.notes.reduce((s, n) => s + n[2] * n[1], 0) / v.notes.reduce((s, n) => s + n[1], 0));
    const laneOrder = [...Array(N).keys()].sort((a, b) => avg[b] - avg[a]);
    const lane = new Array(N); laneOrder.forEach((v, j) => { lane[v] = (j - (N - 1) / 2) * LANE; });
    const onsets = V.map(v => v.notes.slice().sort((a, b) => a[0] - b[0]));
    // longitudinal positions: relative gaps, and the forward-only road positions
    const rel = V.map(() => new Float64Array(T)), fwd = V.map(() => new Float64Array(T)), cam = new Float64Array(T);
    let c = 0;
    for (let t = 0; t < T; t++) {
      const front = Math.max(...held.map(h => h[t]));
      held.forEach((h, i) => { rel[i][t] = -(front - h[t]) * MPS; });
      if (t) { let drop = 0; for (let i = 0; i < N; i++) drop = Math.max(drop, rel[i][t - 1] - rel[i][t]); c += drop; }
      for (let i = 0; i < N; i++) fwd[i][t] = rel[i][t] + c;
      cam[t] = t ? cam[t - 1] + (c - cam[t - 1]) * Math.min(1, STEP / 1.5) : c;   // camera eases after surges (1.5-beat lag)
      cam[t] = Math.max(cam[t], c - SURGE_VIEW);                                     // but never lets the front leave the view
    }
    const lanes = N <= 3 ? N : clamp(Math.round(Math.sqrt(N) * 1.1), 3, 7);
    return { piece, V, N, T, total, sound, held, orders, rank, gens, cx, spread, s95, crossings, lane, onsets, rel, fwd, cam, lanes,
      lo: Math.min(...pitches), hi: Math.max(...pitches),
      word: gens.flatMap(g => g.map(e => ({ t: e.t * STEP, txt: `σ${e.k}${e.sign < 0 ? '⁻¹' : ''}` }))) };
  }
  function summary(p) {
    const share = th => Math.round(100 * p.cx.filter(c => c > th).length / Math.max(1, p.cx.length));
    const meanSpread = p.spread.reduce((s, x) => s + x, 0) / p.spread.length;
    return `${p.N} voices as riders · ${Math.round(p.total)} beats · ${p.crossings} crossings (${(p.crossings / p.total * 4).toFixed(2)} per 4 beats) · ` +
      `beats above the Scratch quantiles of Cx*: ${share(CX_LO)} % above 1.693, ${share(CX_HI)} % above 2.099 · mean spread ${meanSpread.toFixed(1)} semitones ` +
      `(${(meanSpread * MPS).toFixed(0)} m of road)`;
  }

  // ---------- state at a moment ----------
  const stepAt = b => clamp(Math.floor(b / STEP), 0, P.T - 1);
  function riderState(b) {
    const t = stepAt(b), t2 = Math.min(P.T - 1, t + 1), f = clamp(b / STEP - t, 0, 1), e = f * f * (3 - 2 * f);
    const forward = $('scMove').value === 'forward', src = forward ? P.fwd : P.rel;
    const x = src.map(a => a[t] + (a[t2] - a[t]) * e);
    const camX = forward ? P.cam[t] + (P.cam[t2] - P.cam[t]) * e : 0;
    const laneY = (i, s) => ((P.rank[s][i] % P.lanes) - (P.lanes - 1) / 2) * LANE;
    const y = P.V.map((_, i) => laneY(i, t) + (laneY(i, t2) - laneY(i, t)) * e);
    // swing out for passes within ±0.75 beat of the crossing
    const sw = new Array(P.N).fill(0);
    for (let s = Math.max(1, t - 4); s <= Math.min(P.T - 1, t + 4); s++) for (const ev of P.gens[s]) {
      const u = b - s * STEP; if (Math.abs(u) < 0.75) sw[ev.passer] += ev.sign * SWING * Math.cos(Math.PI * u / 1.5) ** 2;
    }
    sw.forEach((d, i) => { y[i] += clamp(d, -SWING, SWING); });   // several passes in a row: one swing, not a sum
    const R = P.V.map((v, i) => ({ i, x: x[i] - camX, y: y[i], on: P.sound[i][t] !== null,
      onset: P.onsets[i].some(n => b >= n[0] && b - n[0] < 0.2) }));
    R.camX = camX; R.front = Math.max(...x) - camX;
    return R;
  }
  function stateLabel(b) {
    const beat = Math.floor(b), w = P.cx.slice(Math.max(0, beat - 3), beat + 1);
    const cx = w.length ? w.reduce((s, x) => s + x, 0) / w.length : 1, sp = P.spread[stepAt(b)];
    const shape = sp < 20 ? 'Compact' : sp > 28 ? 'Stretched' : 'Open';
    const mix = cx >= CX_LO ? (shape === 'Stretched' ? ', mixing' : '-convective') : (shape === 'Stretched' ? '' : '-static');
    return { text: shape + mix, cx, sp };
  }

  // ---------- canvases ----------
  function canvas(id) {
    const c = $(id), dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.font = '12px system-ui';
    return [g, w, h];
  }
  function drawRoad(b) {
    const [g, w, h] = canvas('scRoad');
    const half = Math.max(2.6, (P.lanes * LANE) / 2 + 1.4), surge = $('scMove').value === 'forward' ? SURGE_VIEW : 0;
    const len = Math.max(12, P.s95 * MPS + BIKE + 4 + surge);
    const k = Math.min(40, (w - 150) / len, (h - 44) / (2 * half)), cx0 = w - 70 - surge * k, cy = (h - 22) / 2;
    const X = x => cx0 + x * k, Y = y => cy - y * k;
    g.fillStyle = '#dfe7e5'; g.fillRect(0, Y(half), w, (2 * half) * k);
    g.strokeStyle = '#ffffff'; g.lineWidth = 2;
    for (const yy of [half - 0.15, -half + 0.15]) { g.beginPath(); g.moveTo(0, Y(yy)); g.lineTo(w, Y(yy)); g.stroke(); }
    // centre dashes streaming past: the bunch rides forward at a steady speed
    const R = riderState(b);
    const ground = b * 60 / currentBpm() * CRUISE + R.camX, off = ((ground % 4) + 4) % 4 * k;
    g.strokeStyle = '#c2cfcc'; g.lineWidth = 2;
    for (let x = w + off; x > -4 * k; x -= 4 * k) { g.beginPath(); g.moveTo(x, cy); g.lineTo(x - 2 * k, cy); g.stroke(); }
    // metre marks behind the front rider
    g.fillStyle = '#7b908c'; g.font = '11px system-ui';
    for (let m = 0; m <= len - surge; m += 5) { const x = X(R.front - m); g.fillRect(x, Y(-half) - 6, 1, 6); g.fillText(m ? `${m} m` : 'front', x - 10, Y(-half) + 14); }
    R.sort((a, c) => a.x - c.x).forEach(r => {
      const col = COLORS[r.i % COLORS.length], x = X(r.x), y = Y(r.y);
      g.globalAlpha = r.on ? 1 : 0.38;
      if (r.onset) { g.fillStyle = col; g.globalAlpha = 0.25; g.beginPath(); g.ellipse(x - BIKE * k / 2, y, BIKE * k * 0.8, 0.75 * k, 0, 0, 7); g.fill(); g.globalAlpha = 1; }
      g.strokeStyle = '#12343d'; g.lineWidth = Math.max(1.5, 0.08 * k);
      g.beginPath(); g.moveTo(x - BIKE * k, y); g.lineTo(x, y); g.stroke();                 // bike
      g.fillStyle = col; g.beginPath(); g.ellipse(x - BIKE * k * 0.45, y, 0.48 * k, 0.26 * k, 0, 0, 7); g.fill(); // rider
      g.beginPath(); g.arc(x - BIKE * k * 0.2, y, 0.15 * k, 0, 7); g.fillStyle = '#12343d'; g.fill();           // head
      g.globalAlpha = 1; g.fillStyle = '#12343d'; g.font = '600 11px system-ui';
      const nm = P.N > 8 ? String(r.i + 1) : P.V[r.i].name; g.fillText(nm, x - BIKE * k - 4 - g.measureText(nm).width, y + 4);
    });
    const t = stepAt(b);
    if (P.N <= 12) for (let s = Math.max(1, t - 3); s <= t; s++) for (const ev of P.gens[s]) {
      const r = R.find(q => q.i === ev.passer); if (!r) continue;
      g.fillStyle = COLORS[ev.passer % COLORS.length]; g.font = '700 13px system-ui';
      g.fillText(`σ${ev.k}${ev.sign < 0 ? '⁻¹' : ''}`, X(r.x) + 4, Y(r.y) - 0.6 * k - 4);
    }
    const st = stateLabel(b);
    $('scState').textContent = st.text;
    $('scLen').textContent = `${(st.sp * MPS).toFixed(1)} m · ${st.sp} semitones`;
    $('scCx').textContent = st.cx.toFixed(2);
  }
  function drawRoll(b) {
    const [g, w, h] = canvas('scRoll');
    const before = 6, after = 10, t0 = b - before, t1 = b + after, left = 8, right = w - 8, top = 8, rollB = h - 92;
    const X = t => left + (t - t0) / (t1 - t0) * (right - left), lo = P.lo - 2, hi = P.hi + 2;
    const Y = m => rollB - (m - lo) / (hi - lo) * (rollB - top);
    const meter = P.piece.meter || 4;
    g.strokeStyle = '#e3eae8';
    for (let bt = Math.ceil(t0); bt <= t1; bt++) { g.lineWidth = bt % meter === 0 ? 1.4 : 0.5; g.beginPath(); g.moveTo(X(bt), top); g.lineTo(X(bt), h - 6); g.stroke(); }
    for (let m = Math.ceil(lo / 12) * 12; m <= hi; m += 12) { g.fillStyle = '#9aaaa7'; g.fillText('C' + (m / 12 - 1), right - 22, Y(m) - 2); g.fillStyle = '#eef2f1'; g.fillRect(left, Y(m), right - left, 1); }
    P.V.forEach((v, i) => {
      g.fillStyle = COLORS[i % COLORS.length];
      v.notes.forEach(([o, d, m]) => { if (o + d < t0 || o > t1) return; g.globalAlpha = o <= b && b < o + d ? 1 : 0.7; g.fillRect(X(o), Y(m) - 3.5, Math.max(2, X(o + d) - X(o) - 1.5), 7); });
    });
    g.globalAlpha = 1;
    // crossing markers on the roll
    for (let s = Math.max(1, Math.floor(t0 / STEP)); s <= Math.min(P.T - 1, Math.ceil(t1 / STEP)); s++) for (const ev of P.gens[s]) {
      const x = X(s * STEP), y = Y(P.held[ev.passer][s]);
      g.strokeStyle = '#12343d'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 6, 0, 7); g.stroke();
      g.fillStyle = '#12343d'; g.font = '11px system-ui'; g.fillText(`σ${ev.k}${ev.sign < 0 ? '⁻¹' : ''}`, x + 7, y - 6);
    }
    // braid strip
    const bt = rollB + 14, bb = h - 8, N = P.N, BY = j => bt + (N === 1 ? 0 : j / (N - 1) * (bb - bt));
    g.fillStyle = '#536d71'; g.font = '11px system-ui'; g.fillText('braid (front at top)', left, bt - 4);
    P.V.forEach((v, i) => {
      g.strokeStyle = COLORS[i % COLORS.length]; g.lineWidth = 2; g.beginPath();
      for (let s = Math.max(0, Math.floor(t0 / STEP)), first = true; s <= Math.min(P.T - 1, Math.ceil(t1 / STEP)); s++) {
        const x = X(s * STEP), y = BY(P.rank[s][i]); first ? g.moveTo(x, y) : g.lineTo(x, y); first = false;
      }
      g.stroke();
    });
    g.strokeStyle = '#c1121f'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(b), top); g.lineTo(X(b), h - 4); g.stroke();
  }
  function drawOverview(b) {
    const [g, w, h] = canvas('scOverview'), N = P.N, left = 6, right = w - 6, top = 6, bot = h - 16;
    const X = t => left + t / P.total * (right - left), BY = j => top + (N === 1 ? 0 : j / (N - 1) * (bot - top));
    const stride = Math.max(1, Math.floor(P.T / (right - left)));
    P.V.forEach((v, i) => {
      g.strokeStyle = COLORS[i % COLORS.length]; g.lineWidth = 1.3; g.beginPath();
      for (let s = 0; s < P.T; s += stride) { const x = X(s * STEP), y = BY(P.rank[s][i]); s ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    });
    P.cx.forEach((c, bt) => { if (c >= CX_LO) { g.fillStyle = c >= CX_HI ? '#c1121f' : '#eda100'; g.fillRect(X(bt), bot + 5, Math.max(1, X(bt + 1) - X(bt)), 6); } });
    g.fillStyle = 'rgba(193,18,31,0.9)'; g.fillRect(X(b) - 1, 0, 2, h);
  }
  function renderWord(b) {
    const past = P.word.filter(x => x.t <= b).slice(-24).map(x => x.txt);
    $('scWord').textContent = past.length ? past.join(' ') : '—';
    $('scClock').textContent = `beat ${Math.min(Math.round(P.total), Math.floor(b) + 1)} of ${Math.round(P.total)} · bar ${Math.floor(b / (P.piece.meter || 4)) + 1}`;
  }

  // ---------- playback ----------
  const currentBpm = () => P.piece.bpm * (+$('scTempo').value / 100);
  const spb = () => 60 / currentBpm();
  function seek(b) {
    beatNow = clamp(b, 0, P.total);
    ptr = P.onsets.map(ns => { let j = 0; while (j < ns.length && ns[j][0] < beatNow - 1e-6) j++; return j; });
    if (playing) startAt = window.PelotonSound.audio.time() + 0.05 - beatNow * spb();
  }
  function schedule() {
    const A = window.PelotonSound.audio, now = A.time(), horizon = (now + 0.25 - startAt) / spb();
    const inst = $('scInstr').value, N = P.N;
    P.onsets.forEach((ns, i) => {
      while (ptr[i] < ns.length && ns[ptr[i]][0] <= horizon) {
        const [o, d, m] = ns[ptr[i]++], at = startAt + o * spb();
        if (at < now - 0.05) continue;
        const pan = N > 1 ? -0.7 + 1.4 * (P.lane[i] - Math.min(...P.lane)) / (Math.max(...P.lane) - Math.min(...P.lane) || 1) : 0;
        if (inst === 'guitar') A.pluckAt(m, 0.42 / Math.sqrt(N / 2), pan, m < 52, at);
        else A.bellAt(m, 0.11 / Math.sqrt(N / 2), pan, i, at);
      }
    });
    if (beatNow >= P.total) { if ($('scLoop').checked) seek(0); else stop(); }
  }
  function play() {
    const A = window.PelotonSound.audio; A.ensure(); A.begin();
    if (beatNow >= P.total - 0.01) beatNow = 0;
    playing = true; seek(beatNow); timer = setInterval(schedule, 40); schedule();
    $('scPlay').textContent = 'Pause'; rideButtons();
  }
  function stop() {
    playing = false; clearInterval(timer); timer = null; $('scPlay').textContent = 'Play'; rideButtons();
    window.PelotonSound.audio.end();
  }
  let riding = false;   // the loaded piece is a ridden word
  function rideButtons() {
    const b = $('scRidePause'); if (!b) return;
    b.disabled = !riding;
    b.textContent = playing ? 'Pause' : !riding || beatNow <= 0 ? 'Pause' : beatNow >= P.total - 0.01 ? 'Replay' : 'Resume';
  }
  function frame() {
    if (P) {
      if (playing) beatNow = clamp((window.PelotonSound.audio.time() - startAt) / spb(), 0, P.total);
      drawRoad(beatNow); drawRoll(beatNow); drawOverview(beatNow); renderWord(beatNow); feedWords(beatNow);
    }
    requestAnimationFrame(frame);
  }

  // ---------- words: feed crossings to the word finder as the playhead passes them ----------
  function feedWords(b) {
    if (!words) return;
    const cur = stepAt(b);
    if (cur < wordStep) { words.reset(); wordStep = 0; }
    for (let s = wordStep + 1; s <= cur; s++) for (const ev of P.gens[s]) words.push(ev.k, ev.sign, `beat ${Math.floor(s * STEP) + 1}`);
    wordStep = Math.max(wordStep, cur);
  }
  // ---------- ride a word: text -> braid -> a piece the riders perform ----------
  // Letter a..z = σ1..σ26 (capital = inverse), one letter per beat; a space is a beat with no pass. Riders sit two
  // semitones apart, front highest. For σk the rider in slot k+1 climbs past the one ahead (an active overtake);
  // for σk⁻¹ the rider in slot k drops back past the one behind; half a beat later both settle into their new slots.
  function textPiece(text) {
    const chars = [...text.slice(0, 300)];
    const slots = chars.map(c => /[a-z]/i.test(c) ? c.toLowerCase().charCodeAt(0) - 96 : 0);
    const N = clamp(Math.max(2, ...slots) + 1, 3, 27), TOP = 86, Pp = r => TOP - 2 * r;
    const order = [...Array(N).keys()], notes = order.map(i => [[0, 1, Pp(i)]]);
    let b = 1;
    chars.forEach((c, j) => {
      const k = slots[j];
      if (!k) { if (c === ' ') b += 1; return; }
      const a = order[k - 1], z = order[k];          // a ahead (slot k), z behind (slot k+1)
      if (c === c.toLowerCase()) notes[z].push([b, 0.5, Pp(k - 1) + 1]);
      else notes[a].push([b, 0.5, Pp(k) - 1]);
      notes[z].push([b + 0.5, 0.5, Pp(k - 1)]); notes[a].push([b + 0.5, 0.5, Pp(k)]);
      order[k - 1] = z; order[k] = a; b += 1;
    });
    return { title: `“${text.slice(0, 60)}${text.length > 60 ? '…' : ''}” ridden as a braid`, style: 'Typed text', bpm: 100, meter: 4,
      voices: order.map((_, i) => ({ name: `Rider ${i + 1}`, notes: notes[i] })).sort((p, q) => +p.name.slice(6) - +q.name.slice(6)),
      note: `${N} riders. Each letter is one pass: a = σ1 (between the 1st and 2nd riders), b = σ2, …, capitals the inverse (the rider ahead drops back). A space is a beat with no pass.` };
  }

  // ---------- loading ----------
  function load(piece) {
    if (playing) stop();
    P = prepare(piece); beatNow = 0; seek(0); wordStep = 0; if (words) words.reset(); riding = piece.style === 'Typed text'; rideButtons();
    $('scTitle').textContent = piece.title; $('scStyle').textContent = piece.style;
    $('scNote').textContent = piece.note; $('scSummary').textContent = summary(P);
    $('scTempoOut').textContent = Math.round(currentBpm()) + ' bpm';
    $('scRoad').style.height = (240 + 24 * Math.max(0, P.lanes - 3)) + 'px';
    const key = $('scKey');
    key.hidden = P.N <= 8;
    key.innerHTML = P.N <= 8 ? '' : P.V.map((v, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${i + 1} ${esc(v.name)}</span>`).join('');
  }
  // Minimal standard MIDI file reader: one voice per (track, channel), drums skipped, top note of chords kept.
  function parseMidi(buf) {
    const d = new DataView(buf); let p = 0;
    const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p++)); return s; };
    const u32 = () => { const v = d.getUint32(p); p += 4; return v; }, u16 = () => { const v = d.getUint16(p); p += 2; return v; };
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    if (str(4) !== 'MThd') throw new Error('Not a MIDI file');
    const hl = u32(); u16(); const ntr = u16(), div = u16(); p = 8 + hl;
    if (div & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported');
    let bpm = 100, gotTempo = false; const voices = new Map();
    for (let tr = 0; tr < ntr && p < d.byteLength; tr++) {
      if (str(4) !== 'MTrk') break;
      const len = u32(), end = p + len; let tick = 0, status = 0, name = '';
      const open = new Map();
      while (p < end) {
        tick += vlq(); let b = d.getUint8(p);
        if (b === 0xff) { p++; const type = d.getUint8(p++), l = vlq();
          if (type === 0x51 && !gotTempo) { bpm = 6e7 / ((d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2)); gotTempo = true; }
          if (type === 0x03) { const q = p; name = ''; for (let i = 0; i < l; i++) name += String.fromCharCode(d.getUint8(q + i)); }
          p += l; continue; }
        if (b === 0xf0 || b === 0xf7) { p++; p += vlq(); continue; }
        if (b & 0x80) { status = b; p++; }
        const type = status & 0xf0, ch = status & 0x0f;
        const a1 = d.getUint8(p++), a2 = (type === 0xc0 || type === 0xd0) ? 0 : d.getUint8(p++);
        if (ch === 9) continue;
        const key = `${tr}:${ch}`;
        if (type === 0x90 && a2 > 0) open.set(key + ':' + a1, tick);
        else if (type === 0x80 || (type === 0x90 && a2 === 0)) {
          const k2 = key + ':' + a1; if (!open.has(k2)) continue;
          const t0 = open.get(k2); open.delete(k2);
          if (!voices.has(key)) voices.set(key, { name: name || `Track ${tr + 1}${ch ? ' ch ' + (ch + 1) : ''}`, notes: [] });
          voices.get(key).notes.push([t0 / div, Math.max(1 / 16, (tick - t0) / div), a1]);
        }
      }
      p = end;
    }
    let vs = [...voices.values()].filter(v => v.notes.length);
    vs.forEach(v => { v.notes.sort((a, b) => a[0] - b[0] || b[2] - a[2]); v.notes = v.notes.filter((n, i, arr) => !i || Math.abs(n[0] - arr[i - 1][0]) > 1e-6); });
    vs = vs.sort((a, b) => b.notes.length - a.notes.length).slice(0, 40);
    if (!vs.length) throw new Error('No notes found');
    const t0 = Math.min(...vs.map(v => v.notes[0][0])); vs.forEach(v => v.notes.forEach(n => { n[0] -= t0; }));
    return { title: 'Your MIDI file', style: 'Uploaded', bpm: Math.round(bpm), meter: 4, voices: vs,
      note: `${vs.length} voices read from the file (one per track and channel; chords reduced to their top note; drums ignored${voices.size > 40 ? '; the 40 busiest voices kept' : ''}).` };
  }

  function init() {
    const S = window.SCORE_SAMPLES || {}, O = window.SCORE_ORCH_INDEX || [], sel = $('scPiece'), cache = {};
    let pending = null;
    // orchestral pieces live in their own files and load on demand (a script tag also works from a local file)
    window.SCORE_LOADED = (key, piece) => { cache[key] = piece; if (pending === key) { pending = null; load(piece); } };
    const orchOpt = o => `<option value="orch:${esc(o.key)}">${esc(o.title)} — ${o.riders} riders</option>`;
    sel.innerHTML = '<optgroup label="Samples: chorale, chamber, choral, ragtime, jazz, folk, symphonic">' +
      Object.entries(S).map(([k, v]) => `<option value="${k}">${esc(v.style)} — ${esc(v.title.split(',')[0].replace(/“|”/g, ''))}</option>`).join('') + '</optgroup>' +
      (O.length ? `<optgroup label="Full orchestra: ${O.length} movements from OpenScore Orchestra (CC0)">` + O.map(orchOpt).join('') + '</optgroup>' : '') +
      '<option value="upload" disabled>Your MIDI file (load one below)</option>';
    sel.onchange = () => {
      const v = sel.value;
      if (v === 'upload' && uploaded) return load(uploaded);
      if (v.startsWith('orch:')) {
        const key = v.slice(5);
        if (cache[key]) return load(cache[key]);
        pending = key; $('scTitle').textContent = 'Loading…'; $('scNote').textContent = ''; $('scSummary').textContent = '';
        const tag = document.createElement('script'); tag.src = `scores/orchestra/${encodeURIComponent(key)}.js?v=20261218l`;
        tag.onerror = () => { $('scErr').textContent = 'Could not load that score file.'; pending = null; };
        document.body.appendChild(tag); return;
      }
      if (S[v]) load(S[v]);
    };
    $('scPlay').onclick = () => (playing ? stop() : play());
    $('scRestart').onclick = () => { seek(0); if (!playing) play(); };
    $('scTempo').oninput = () => { const b = beatNow; $('scTempoOut').textContent = Math.round(currentBpm()) + ' bpm'; seek(b); };
    $('scOverview').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left - 6) / (r.width - 12) * P.total); };
    $('scFile').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        uploaded = parseMidi(await f.arrayBuffer()); uploaded.title = f.name;
        const opt = sel.querySelector('option[value="upload"]'); opt.disabled = false; opt.textContent = 'Uploaded — ' + f.name;
        sel.value = 'upload'; load(uploaded); $('scErr').textContent = '';
      } catch (err) { $('scErr').textContent = 'Could not read that file: ' + err.message; }
    };
    if (window.BraidWords) words = window.BraidWords.finder({ letters: 'scLetters', list: 'scWordList', count: 'scWordCount', signs: 'scCase' });
    const ride = () => { const t = $('scText').value.trim(); if (!t) return; if (playing) stop(); load(textPiece(t)); sel.value = ''; play(); };
    $('scRidePause').onclick = () => { if (playing) stop(); else if (riding) play(); };
    $('scRide').onclick = ride; $('scText').onkeydown = e => { if (e.key === 'Enter') ride(); };
    document.querySelectorAll('[data-ride]').forEach(btn => { btn.onclick = () => { $('scText').value = btn.dataset.ride; ride(); }; });
    const first = Object.keys(S)[0]; if (first) load(S[first]);
    requestAnimationFrame(frame);
  }
  window.ScoreMode = { piece: () => P, textPiece: t => textPiece(t), words: () => words };   // read-only, for checks
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
