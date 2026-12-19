/* Peloton Phase Lab — sound. Translates the live peloton into music (Web Audio, no libraries).
 * Copyright (C) 2026 Hugh Trenchard. Licensed under the GNU GPL, version 3 or later; see LICENSE.
 *
 * Mapping (see the "Hear the braid" panel on the page):
 *  - Braid crossings. Riders are ordered by longitudinal position (front first). An overtake is counted when the
 *    rider behind gets more than HYST metres ahead of the rider in front of it, so riders level with each other do
 *    not flicker. Each overtake is an adjacent transposition at slot k: generator σk if the passer goes by on the
 *    passed rider's left (greater lateral y), σk⁻¹ on its right. Each crossing rings a bell: the passer at its own
 *    pitch, the passed rider a softer echo. σk sounds from the left, σk⁻¹ from the right.
 *  - Rhythm (each can be switched off): a note rings until the next overtake anywhere in the bunch and is then
 *    damped, so note lengths are the gaps between passes; loudness is the rider's effort (power ÷ MSO, from the
 *    model's current power); brightness is its exposure to the wind, from its drafting coefficient d (about 0.62
 *    when fully sheltered, 1 in the wind): a sheltered rider sounds soft and dark, an exposed one bright.
 *  - Cause of each pass: at the overtake, each rider's speed is compared with the mean speed of its group. If the
 *    passer is faster than the group by more than the passed rider is slower, the pass is acceleration-driven (an
 *    attack, a bridge, moving up); otherwise it is deceleration-driven (a leader swinging off, a rider fading). An
 *    accelerating pass rises into a firm pluck from the passer; a decelerating one falls into a soft pluck from the
 *    rider dropping back. The panel shows the share of each over the last 60 simulated seconds.
 *  - Upper voice (optional, piccolo or whistle): crossing notes in the top octave (D5 up to the front rider's D6,
 *    roughly passes among the first four places) are taken by a held wind voice instead of the plucked instrument.
 *    It sounds continuously, moving with a short glide to each new top-octave crossing and holding that note until
 *    the next, so it traces the head of the race; its volume follows the effort of the rider who set the note.
 *  - Lower voice (optional, piccolo or whistle): the same for crossing notes below D5, the rest of the bunch; the
 *    piccolo sounds an octave up, the whistle at written pitch moved up an octave below D4 (a low whistle's range).
 *  - Whistles (the default sound): ornaments follow the pass (a cut, a grace note above, for an accelerating pass;
 *    a tap, below, for a decelerating one; a roll for 3+ passes on one voice within 0.6 s; a tongued re-attack on
 *    every new note). Breath follows the rider who set the held note, live: effort brightens it and above 85 %
 *    overblows a whistle into its upper octave; exposure to the wind adds breath noise. A group that splits off
 *    gets its own whistle line, panned apart, which fades when the group rejoins the front group.
 *  - Whistle lines: 2 (front half / back half, the default), 3 or 4 (equal segments of places on the braid staff,
 *    each line holding the latest pass in its segment), one line per rider (every braid strand a whistle holding its
 *    rider's place, so each pass moves two lines: a voice exchange), 4 lines front/back × upper/lower side of the
 *    group as seen in the road view (the passer's lateral position against its group's mean), or the D5 split.
 *  - With 3 or 4 lines: line 1 the Upper voice (piccolo by default), line 2 the Lower voice (whistle), the third of
 *    four a clarinet (odd harmonics, dark and hollow, D3–B♭5) and the last line a bass recorder in the contrabass
 *    recorder's range (F2–A3, near-pure tone, a chiff of air at each tongued note, no vibrato): the bass line.
 *  - Smoothing (whistle and reed lines): a shortest note per line (Gentle 0.25 s, Strong 0.5 s); faster passes are
 *    merged into a slur to the latest note.
 *  - Whistle split (default: middle of the bunch): passes in the front half of the places go to the upper whistle,
 *    the back half to the lower, so both move about equally; or split at D5 (top octave / below). While a whistle
 *    holds, its note can step (up to two steps of the mode either way) with its rider's place-plus-gap position, each
 *    drift note sustained until the next crossing or step, so a long hold still follows the race. The panel names each whistle's current note and rider, and the score draws
 *    each whistle's line.
 *  - Drum beat (optional) from PCR, like a heart rate under effort: tempo = 60 + 120·PCR beats per minute (in real
 *    time, not scaled by playback speed); below 0.488 kick on 1 and 3 with quarter-note hi-hat; between the Scratch
 *    quantiles snare on 2 and 4 and eighth-note hats; above 0.738 kick on every beat and sixteenth hats; above PCR 1
 *    a crash cymbal on each bar.
 *  - Pitch = the rider's place in the line plus open road: a third per place (fields up to 14), one degree per 2.5 m
 *    of gap, in the current mode, front highest (D6). A tight line is a chord of stacked thirds; a gap breaks the
 *    stack; a dropped group sits an octave or more below.
 *  - Formation chord: the distinct pitches of all riders, held as a pad (up to 14 voices), refreshed every
 *    simulated second.
 *  - Cx* sets the beat: the formation chord is strummed (guitar) or the pad pulses (bells) every 4 simulated seconds
 *    with no mixing (Cx* = 1), faster as mixing rises, down to every 0.5 s at Cx* ≥ 3. Cx* also brightens the pad.
 *  - PCR sets effort and tension: how fast the strings are swept, the pad's pulse depth, and a low tritone (a bass
 *    note on the guitar above 0.9, a drone with the pad) that grows as PCR approaches and passes 1.
 *  - Phase sets the mode, brightest when compact and relaxed, darkest when stretched and fatigued; a phase change
 *    strikes a low gong.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const HYST = 0.3;            // m: an overtake counts once the passer is this far ahead
  const MAX_NOTES_PER_S = 16;  // real-time cap on crossing bells (playback at 4× or 8× can produce many more)
  const ROOT = 50;             // D3: mode root; the front rider sits two octaves above
  const MODES = {              // brightest to darkest; phase → mode
    Da: { name: 'Lydian', s: [0, 2, 4, 6, 7, 9, 11] },
    Cs: { name: 'Ionian (major)', s: [0, 2, 4, 5, 7, 9, 11] },
    Ccl: { name: 'Mixolydian', s: [0, 2, 4, 5, 7, 9, 10] },
    Cch: { name: 'Dorian', s: [0, 2, 3, 5, 7, 9, 10] },
    Dd: { name: 'Aeolian (minor)', s: [0, 2, 3, 5, 7, 8, 10] },
    S: { name: 'Phrygian', s: [0, 1, 3, 5, 7, 8, 10] },
    Sf: { name: 'Locrian', s: [0, 1, 3, 5, 6, 8, 10] },
    Dcp: { name: 'Whole tone', s: [0, 2, 4, 6, 8, 10] }
  };
  const PHASE_COLOR = { Cs: '#2a78d6', Dd: '#eb6834', Ccl: '#1baf7a', Da: '#eda100', Sf: '#e87ba4', Cch: '#008300', S: '#6250d6', Dcp: '#e34948', Transitional: '#a8b3b1' };
  const NETLOGO = ['#d73229', '#f16913', '#9d6e48', '#eded2f', '#59b03c', '#2cd13b', '#1d9f78', '#54c4c4', '#2d8dbe', '#345da9', '#7c50a4', '#a71b6a', '#e07f96'];
  const riderColor = i => NETLOGO[i % NETLOGO.length];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  let mode = MODES.Cs, phaseNow = null;
  let order = [];                       // rider ids, front first, with hysteresis
  let notes = [];                       // {t, m, id, g, k} for the score view (simulated time)
  let chords = [];                      // {t, ms[], phase}
  let word = [];                        // recent generators as text
  let tokens = MAX_NOTES_PER_S, lastTok = 0;
  let ctx = null, master, padBus, padFilter, trem, tremDepth, tensionGain, tensionOsc, reverb, wet, voices = [];
  let simNow = 0, driftTick = 0, causes = [], beatPhase = 0, liveWords = null, scoreActive = false, on = false, lastCx = 1, lastPcr = 0.4, inited = false, candidate = null, candRun = 0, phaseLog = [], total = 0;

  // ---------- pitch ----------
  function degreeToMidi(deg) {            // deg 0 = front, larger = further back (lower)
    const s = mode.s, n = s.length, top = 3 * n;    // front = root + 3 octaves (D6)
    const d = top - deg, oct = Math.floor(d / n), i = ((d % n) + n) % n;
    return ROOT + 12 * oct + s[i];
  }
  // Pitch from the braid itself: each place in the line (front first, in the overtake order) is one step down the
  // stack, a third (two scale degrees) per place in fields of up to 14, a single degree in bigger ones; each 2.5 m of
  // open road between a rider and the one ahead (beyond a bike length) adds one more degree, up to an octave per gap.
  // So a tight line sounds as a chord of stacked thirds, a gap breaks the stack, and a dropped group sits lower.
  const BIKE_LEN = 1.75, GAP_STEP = 2.5, EVEN_LEN = 0.3;   // s: length of every note in 'even' mode
  function degreeMap(byId) {
    const deg = new Map(), per = order.length <= 14 ? 2 : 1; let d = 0;
    order.forEach((id, j) => {
      if (j) {
        const a = byId.get(order[j - 1]), b = byId.get(id);
        const gap = a && b ? a.x - b.x - BIKE_LEN : 0;
        d += per + Math.min(7, Math.floor(Math.max(0, gap) / GAP_STEP));
      }
      deg.set(id, d);
    });
    return deg;
  }
  const degMidi = d => clamp(degreeToMidi(d), 33, 96);
  function degreeCont(byId, id) {          // as degreeMap, but with open road unrounded: a smooth position in degrees
    const per = order.length <= 14 ? 2 : 1; let d = 0;
    for (let j = 0; j < order.length; j++) {
      if (j) { const a = byId.get(order[j - 1]), b = byId.get(order[j]); d += per + Math.min(7, Math.max(0, a && b ? a.x - b.x - BIKE_LEN : 0) / GAP_STEP); }
      if (order[j] === id) return d;
    }
    return null;
  }
  let lastById = new Map(), windTrace = [];   // windTrace: {t, which, m} for the score (m includes drift, in semitones)

  // ---------- audio graph ----------
  function makeImpulse(sec) {
    const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    return buf;
  }
  function initAudio() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = +$('sndVol').value;
    master.connect(comp); comp.connect(ctx.destination);
    reverb = ctx.createConvolver(); reverb.buffer = makeImpulse(2.8);
    wet = ctx.createGain(); wet.gain.value = 0.35; reverb.connect(wet); wet.connect(master);
    // Pad: voices → filter → tremolo gain → bus.
    padFilter = ctx.createBiquadFilter(); padFilter.type = 'lowpass'; padFilter.frequency.value = 900; padFilter.Q.value = 0.7;
    trem = ctx.createGain(); trem.gain.value = 0.8;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.25; tremDepth = ctx.createGain(); tremDepth.gain.value = 0.15;
    lfo.connect(tremDepth); tremDepth.connect(trem.gain); lfo.start();
    lfo._self = lfo; trem._lfo = lfo;
    padBus = ctx.createGain(); padBus.gain.value = 0.5;
    padFilter.connect(trem); trem.connect(padBus); padBus.connect(master); padBus.connect(reverb);
    for (let i = 0; i < 14; i++) {
      const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle'; o2.type = 'sine'; o2.detune.value = 6; g.gain.value = 0;
      o.connect(g); o2.connect(g); g.connect(padFilter); o.start(); o2.start();
      voices.push({ o, o2, g });
    }
    // PCR tension: low tritone drone.
    tensionOsc = ctx.createOscillator(); tensionOsc.type = 'sawtooth'; tensionOsc.frequency.value = mtof(ROOT - 24 + 6);
    const tf = ctx.createBiquadFilter(); tf.type = 'lowpass'; tf.frequency.value = 320;
    tensionGain = ctx.createGain(); tensionGain.gain.value = 0;
    tensionOsc.connect(tf); tf.connect(tensionGain); tensionGain.connect(master); tensionOsc.start();
  }

  // ---------- classical guitar: Karplus–Strong plucked string with a nylon-string body ----------
  // Range E2–B5 (MIDI 40–83, to the 19th fret); notes outside it are moved by octaves into range.
  const GUITAR_LO = 36, GUITAR_HI = 88, gtrCache = new Map();   // C2–E6: a guitar's range (E2–B5) extended a little each way
  let body = null;
  const inGuitar = m => { while (m < GUITAR_LO) m += 12; while (m > GUITAR_HI) m -= 12; return m; };
  function pluckBuffer(m, soft) {
    const key = m + (soft ? 's' : 'n');
    if (gtrCache.has(key)) return gtrCache.get(key);
    const sr = ctx.sampleRate, f = mtof(m), p = sr / f;
    const t60 = clamp(4.2 * Math.sqrt(110 / f), 0.9, 5);        // low strings ring longer
    const dur = Math.min(4, t60 * 0.9), n = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, n, sr), y = buf.getChannelData(0);
    const D = p - 0.5, L = Math.floor(D), fr = D - L;            // averaging filter adds half a sample
    const loss = Math.pow(10, -3 / (f * t60));                    // per-period loss for the T60
    // excitation: noise, darkened (nylon, flesh of the finger; softer for the thumb-like echo), with the
    // pluck point 1/7 of the string from the bridge (comb notch)
    const exc = new Float32Array(L + 2); let lp = 0; const a = soft ? 0.25 : 0.55;
    for (let i = 0; i < exc.length; i++) { lp += a * ((Math.random() * 2 - 1) - lp); exc[i] = lp; }
    const b = Math.max(1, Math.round(exc.length / 7));
    for (let i = exc.length - 1; i >= b; i--) exc[i] -= 0.9 * exc[i - b];
    let zPrev = 0;
    for (let i = 0; i < n; i++) {
      if (i < exc.length) { y[i] = exc[i]; continue; }
      const z = (1 - fr) * y[i - L] + fr * y[i - L - 1];
      y[i] = loss * 0.5 * (z + zPrev); zPrev = z;
    }
    let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(y[i]));
    const fade = Math.floor(sr * 0.05);
    for (let i = 0; i < n; i++) { y[i] /= mx || 1; if (i > n - fade) y[i] *= (n - i) / fade; }
    gtrCache.set(key, buf); return buf;
  }
  function makeBody() {
    // sound-box resonances (air ~100 Hz, top plate ~220 Hz) and a gentle top-end roll-off
    const a = ctx.createBiquadFilter(); a.type = 'peaking'; a.frequency.value = 105; a.Q.value = 1.4; a.gain.value = 5;
    const t = ctx.createBiquadFilter(); t.type = 'peaking'; t.frequency.value = 225; t.Q.value = 1.6; t.gain.value = 3;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; lp.Q.value = 0.5;
    const g = ctx.createGain(); g.gain.value = 1;
    a.connect(t); t.connect(lp); lp.connect(g); g.connect(master); g.connect(reverb);
    return a;
  }
  const active = [];          // notes that may be damped by the next overtake: {g, at}
  function damp(now) {
    for (let i = active.length - 1; i >= 0; i--) {
      const n = active[i];
      if (n.at < now - 0.03) { n.g.gain.cancelScheduledValues(now); n.g.gain.setTargetAtTime(0, now, 0.035); active.splice(i, 1); }
    }
    while (active.length > 64) active.shift();
  }
  function pluck(m, amp, pan, soft, when, cutoff, track, len) {
    if (!body) body = makeBody();
    const at = ctx.currentTime + 0.01 + (when || 0);
    const src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = pluckBuffer(inGuitar(m), soft); g.gain.setValueAtTime(amp, at); p.pan.value = pan;
    if (cutoff) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.6; src.connect(lp); lp.connect(g); }
    else src.connect(g);
    g.connect(p); p.connect(body); src.start(at);
    if (track) active.push({ g, at });
    if (len) g.gain.setTargetAtTime(0, at + len, 0.025);          // even, short notes: stop after len seconds
  }
  function strumAt(ms, amp, gap, off) {    // ms: high to low; strummed from the bass string up, starting off s from now
    const notes = [...new Set(ms.map(inGuitar))].sort((x, y) => x - y).slice(0, 6);
    notes.forEach((m, i) => pluck(m, amp * (i === 0 ? 1.1 : 0.8), -0.3 + 0.6 * i / Math.max(1, notes.length - 1), true, (off || 0) + i * gap));
  }
  const strum = (ms, amp, gap) => strumAt(ms, amp, gap, 0);
  const beatInterval = cx => clamp(4 / Math.pow(2, (cx - 1) * 1.5), 0.5, 4);   // simulated seconds per beat
  const guitar = () => $('sndInstr').value === 'guitar';

  function bell(m, amp, pan, id, solo, cutoff, track, when, len) {
    const t = ctx.currentTime + 0.01 + (when || 0), f = mtof(m), dur = track ? 4 : solo ? 1.8 : 1.2;
    const g = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = pan;
    if (track) active.push({ g, at: t });
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.006);
    if (len) { g.gain.setTargetAtTime(0, t + len, 0.025); } else g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    // slight per-rider timbre: the upper partials shift with rider id
    [[1, 1], [2.0 + 0.004 * (id % 13), 0.38], [3.0 + 0.011 * (id % 13), 0.18], [solo ? 4.16 : 5.4, 0.08]].forEach(([q, a]) => {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = f * q; og.gain.value = a;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05);
    });
    if (cutoff) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; g.connect(lp); lp.connect(p); }
    else g.connect(p);
    p.connect(master); p.connect(reverb);
  }
  // ---------- held upper voice: piccolo or whistle ----------
  const UPPER = ROOT + 24;      // D5: the top octave of the crossing notes
  const LOW_WHISTLE = ROOT + 12;  // D4: lowest note of the lower whistle (a low whistle's range)
  const winds = {};               // 'hi' (top octave), 'lo' (below it), 'g<n>' (a group that has split off)
  let leadGroup = 0;              // the group of the front rider
  // With 3 or 4 lines: the first line takes the Upper voice (piccolo by default), the second the Lower voice (whistle),
  // a third of four is a clarinet (dark, hollow, middle register) and the last line, the back of the bunch, is a bass
  // recorder voiced in the contrabass recorder's range (F2-A4), so the back of the bunch carries a real bass line.
  function fixedInst(which) {
    const split = $('sndSplit').value;
    if (split === 'seg3') return which === 'p2' ? 'recorder' : null;
    if (split === 'seg4') return which === 'p2' ? 'clarinet' : which === 'p3' ? 'recorder' : null;
    if (split === 'quad') return which === 'q2' ? 'clarinet' : which === 'q3' ? 'recorder' : null;
    return null;
  }
  const innerReed = fixedInst;
  // lines that use the Upper voice's instrument; every other wind line uses the Lower voice's
  const usesUpper = which => which === 'hi' || which === 'p0' || which === 'q0';
  const kindOf = which => fixedInst(which) || (usesUpper(which) ? $('sndUpper').value : which === 'lo' || which[0] === 'p' || which[0] === 'q' ? $('sndLower').value
    : ($('sndLower').value !== 'off' ? $('sndLower').value : $('sndUpper').value !== 'off' ? $('sndUpper').value : 'whistle'));
  // a line sounds if it has a fixed instrument (and any wind voice is on) or its own voice is on
  const lineOn = which => fixedInst(which) ? (upperOn() || lowerOn()) : usesUpper(which) ? upperOn() : lowerOn();
  function panOf(which) {
    if (which === 'hi') return 0.35; if (which === 'lo') return -0.35;
    const n = +which.slice(1);
    if (which[0] === 'p') return 0.6 - 0.4 * n;                                  // front segment right, back left
    if (which[0] === 'q') return [-0.6, 0.6, -0.25, 0.25][n];                   // upper side (riders' left) left, lower side right
    if (which[0] === 'r') return -0.75 + 1.5 * ((n * 7) % 12) / 11;             // riders spread across the field
    return [-0.8, 0.8, -0.6, 0.6, -0.15][n % 5];
  }
  const waves = {};
  function wave(kind) {          // harmonic recipes: recorder almost pure; clarinet mostly odd harmonics; oboe nasal
    if (waves[kind]) return waves[kind];
    const amps = kind === 'recorder' ? [0, 1, 0.32, 0.12, 0.05, 0.025, 0.012]   // near-pure, a little 2nd/3rd so low notes carry
      : kind === 'clarinet' ? [0, 1, 0.02, 0.75, 0.03, 0.5, 0.02, 0.14, 0.02, 0.5, 0.01, 0.12, 0.01, 0.17, 0.01, 0.05]
      : [0, 0.55, 1, 0.85, 0.65, 0.45, 0.32, 0.22, 0.15, 0.1, 0.07, 0.05];
    const real = new Float32Array(amps.length), imag = new Float32Array(amps);
    return (waves[kind] = ctx.createPeriodicWave(real, imag));
  }
  function windVoice(which) {
    if (winds[which]) return winds[which];
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = ctx.createGain();
    const nz = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), gn = ctx.createGain();
    const vib = ctx.createOscillator(), vibG = ctx.createGain(), out = ctx.createGain(), p = ctx.createStereoPanner();
    o1.type = 'sine'; o2.type = 'triangle'; g2.gain.value = 0.04;
    nz.buffer = noise(); nz.loop = true; bp.type = 'bandpass'; bp.Q.value = 9; gn.gain.value = 0.08;
    vib.frequency.value = which === 'hi' ? 5.6 : which === 'lo' ? 5.1 : 4.7 + 0.3 * (+which.slice(1) % 4); vibG.gain.value = 0;
    vib.connect(vibG); vibG.connect(o1.detune); vibG.connect(o2.detune);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 12000; tone.Q.value = 0.7;
    o1.connect(tone); tone.connect(out); o2.connect(g2); g2.connect(out); nz.connect(bp); bp.connect(gn); gn.connect(out);
    out.gain.value = 0;
    p.pan.value = panOf(which);
    out.connect(p); p.connect(master); p.connect(reverb);
    [o1, o2, nz, vib].forEach(n => n.start());
    return (winds[which] = { o1, o2, g2, bp, gn, vibG, out, tone, inst: null, f: 440, m: null, rid: null, over: false, hits: [] });
  }
  // Breath: effort blows harder (brighter; above 85 % effort a whistle overblows into its upper octave), exposure to
  // the wind adds breath noise, and effort sets the volume. Applied at each note and again every simulated second
  // from the rider who set the note, so a held note changes as that rider's effort and shelter change.
  const OVERBLOW = 0.85;
  function soundingMidi(which, kind, m, over) {
    let sm = kind === 'piccolo' ? m + 12 : m;
    if (kind === 'oboe') { while (sm < 58) sm += 12; while (sm > 89) sm -= 12; return sm; }       // B♭3–F6
    if (kind === 'clarinet') { while (sm < 50) sm += 12; while (sm > 82) sm -= 12; return sm; }   // D3–B♭5, low chalumeau
    if (kind === 'recorder') { while (sm < 41) sm += 12; while (sm > 57) sm -= 12; return sm + (over ? 12 : 0); }   // F2–A3: the bass line (up to A4 overblown)
    if (!usesUpper(which) && kind === 'whistle') while (sm < LOW_WHISTLE) sm += 12;
    return Math.min(100, sm + (over ? 12 : 0));
  }
  function breathe(w, which, r, t) {
    const kind = kindOf(which), useB = $('sndBreath').checked, e = r ? effort(r) : 0.5, x = r ? exposure(r) : 0.5;
    const reed = kind === 'oboe' || kind === 'clarinet' || kind === 'recorder';
    const vol = (0.06 + 0.14 * ($('sndEffort').checked ? e : 0.5)) * (which === 'hi' ? 1 : which[0] === 'r' ? 0.42 : which[0] === 'p' || which[0] === 'q' ? 0.75 : 0.85) * (reed ? (kind === 'oboe' ? 0.5 : kind === 'recorder' ? 1.15 : 0.62) : 1);
    if (w.inst !== (reed ? kind : 'sine')) { if (reed) w.o1.setPeriodicWave(wave(kind)); else w.o1.type = 'sine'; w.inst = reed ? kind : 'sine'; }
    const bright = reed ? 0 : kind === 'piccolo' ? (useB ? 0.12 + 0.2 * e : 0.2) : (useB ? 0.015 + 0.17 * e : 0.04);
    const air = kind === 'recorder' ? (useB ? 0.01 + 0.03 * x : 0.02) : reed ? (useB ? 0.005 + 0.025 * x : 0.012) : kind === 'piccolo' ? (useB ? 0.02 + 0.08 * x : 0.04) : (useB ? 0.04 + 0.17 * x : 0.11);
    w.g2.gain.setTargetAtTime(bright, t, 0.12); w.gn.gain.setTargetAtTime(air, t, 0.12);
    // reeds: effort opens the tone (a brighter, more cutting sound), as blowing harder does
    w.tone.frequency.setTargetAtTime(kind === 'recorder' ? clamp(w.f * (5 + 3 * (useB ? e : 0.5)), 300, 2500) : reed ? clamp(w.f * (kind === 'oboe' ? 3 + 6 * (useB ? e : 0.5) : 2 + 5 * (useB ? e : 0.5)), 500, 9000) : 12000, t, 0.12);
    w.vibG.gain.setTargetAtTime(kind === 'clarinet' || kind === 'recorder' ? 0 : kind === 'oboe' ? 9 : kind === 'piccolo' ? 14 : 5 + (useB ? 6 * e : 0), t, 0.4);
    return vol;
  }
  // Ornaments (whistle and piccolo): a cut (grace note above) for an accelerating pass, a tap (grace note below)
  // for a decelerating one, and a roll (note, cut, note, tap, note) when a voice gets 3+ passes within 0.6 s.
  // Smoothing: each line has a shortest note (Gentle 0.25 s, Strong 0.5 s, real time). Passes that arrive sooner are
  // not chased one by one: the line waits out its current note, then slurs (a short glide, no tonguing, no ornament)
  // to the latest note it was given. The braid word, letters and score still record every pass.
  const wall = () => performance.now() / 1000;          // real seconds, as heard
  const minNote = () => ({ off: 0, gentle: 0.25, strong: 0.5 })[$('sndSmooth').value] || 0;
  function windNote(which, m, r, acc) {
    const w = windVoice(which), now = wall(), gap = minNote();
    if (!gap || w.m === null || w.lastChange === undefined || now - w.lastChange >= gap) {
      if (w.timer) { clearTimeout(w.timer); w.timer = null; }
      w.pend = null; w.lastChange = now; return windNoteNow(which, m, r, acc, false);   // in time: a normal, tongued note
    }
    w.pend = { m, rid: r ? r.id : null };                                  // keep only the latest
    const fire = () => {
      w.timer = null; const p = w.pend; if (!p || w.m === null || !on) { w.pend = null; return; }
      const wait = w.lastChange + minNote() - wall();               // something else changed the note meanwhile
      if (wait > 0.005) { w.timer = setTimeout(fire, wait * 1000); return; }
      w.pend = null; w.lastChange = wall(); windNoteNow(which, p.m, lastById.get(p.rid), undefined, true);
    };
    if (!w.timer) w.timer = setTimeout(fire, Math.max(10, (w.lastChange + gap - now) * 1000));
  }
  function windNoteNow(which, m, r, acc, slur) {
    const kind = kindOf(which), w = windVoice(which), t = ctx.currentTime + 0.005;
    const over = $('sndBreath').checked && (kind === 'whistle' || kind === 'recorder') && r && effort(r) > OVERBLOW;
    const f = mtof(soundingMidi(which, kind, m, over)), first = w.m === null;
    w.f = f; const vol = breathe(w, which, r, t);
    const spd = Math.max(0.25, +((document.getElementById('speed') || {}).value) || 1);   // window of 0.6 simulated s
    w.hits = w.hits.filter(h => h > t - 0.6 / spd); w.hits.push(t);
    const orn = $('sndOrn').checked && !first && !slur ? (w.hits.length >= 3 ? 'roll' : acc === undefined ? null : acc ? 'cut' : 'tap') : null;
    const set = (hz, at) => { w.o1.frequency.setValueAtTime(hz, at); w.o2.frequency.setValueAtTime(2 * hz, at); };
    [w.o1.frequency, w.o2.frequency].forEach(p => p.cancelScheduledValues(t));
    const up = f * Math.pow(2, 2 / 12), down = f * Math.pow(2, -2 / 12);
    if (orn === 'cut') { set(up, t); set(f, t + 0.035); }
    else if (orn === 'tap') { set(down, t); set(f, t + 0.035); }
    else if (orn === 'roll') { set(f, t); set(up, t + 0.06); set(f, t + 0.09); set(down, t + 0.15); set(f, t + 0.18); }
    else { const g = first ? 0.001 : slur ? 0.06 : 0.035; w.o1.frequency.setTargetAtTime(f, t, g); w.o2.frequency.setTargetAtTime(2 * f, t, g); }
    w.bp.frequency.setTargetAtTime(kind === 'recorder' ? 4 * f : f, t, 0.03);
    if (kind === 'recorder' && !slur) {   // the recorder's chiff: a puff of air at the start of a tongued note
      const a = w.gn.gain.value; w.gn.gain.cancelScheduledValues(t); w.gn.gain.setValueAtTime(a, t);
      w.gn.gain.linearRampToValueAtTime(0.09, t + 0.012); w.gn.gain.setTargetAtTime(a, t + 0.03, 0.04);
    }
    w.out.gain.cancelScheduledValues(t);
    if (first) w.out.gain.setTargetAtTime(vol, t, 0.08);
    else if (slur) w.out.gain.setTargetAtTime(vol, t, 0.08);                                                // slurred: no new attack
    else { w.out.gain.setTargetAtTime(vol * 0.35, t, 0.008); w.out.gain.setTargetAtTime(vol, t + 0.03, 0.02); }   // tongued re-attack
    w.m = m; w.rid = r ? r.id : null; w.over = over; w.lastOrn = orn;
    w.ref = r ? degreeCont(lastById, r.id) : null; w.drift = 0; w.q = 0;
    w.deg = r ? (degreeMap(lastById).get(r.id) ?? null) : null;
    windTrace.push({ t: simNow, which, m });
  }
  function windBreathLive(byId) {   // every simulated second: held notes follow their rider's effort and shelter
    const t = ctx.currentTime;
    for (const [which, w] of Object.entries(winds)) {
      if (w.m === null) continue;
      const r = byId.get(w.rid), kind = kindOf(which);
      const over = $('sndBreath').checked && (kind === 'whistle' || kind === 'recorder') && r && effort(r) > OVERBLOW;
      const vol = breathe(w, which, r, t);
      w.out.gain.setTargetAtTime(vol, t, 0.2);
      if (over !== w.over) {        // overblow into, or fall back from, the upper octave
        const f = mtof(soundingMidi(which, kind, w.m, over));
        w.o1.frequency.setTargetAtTime(f, t, 0.02); w.o2.frequency.setTargetAtTime(2 * f, t, 0.02); w.bp.frequency.setTargetAtTime(f, t, 0.02);
        w.over = over;
      }
    }
  }
  function driftStep(which, w, m) {      // a clean, lightly tongued change to a drift note, then held
    const kind = kindOf(which), t = ctx.currentTime + 0.005, f = mtof(soundingMidi(which, kind, m, w.over)); w.f = f;
    [w.o1.frequency, w.o2.frequency].forEach(p => p.cancelScheduledValues(t));
    w.o1.frequency.setTargetAtTime(f, t, 0.008); w.o2.frequency.setTargetAtTime(2 * f, t, 0.008); w.bp.frequency.setTargetAtTime(f, t, 0.01);
    const g = w.out.gain.value || 0.1;
    w.out.gain.cancelScheduledValues(t); w.out.gain.setTargetAtTime(g * 0.6, t, 0.006); w.out.gain.setTargetAtTime(g, t + 0.025, 0.02);
    w.m = m; windTrace.push({ t: simNow, which, m });
  }
  // Start every line of the current Whistle lines option that is silent, on the note of the rider who leads its part
  // of the bunch, so a line sounds as soon as it is chosen rather than waiting for its first pass.
  function seedLines(byId) {
    if (scoreActive || !(upperOn() || lowerOn()) || !order.length) return;
    const split = $('sndSplit').value, N = order.length, half = Math.floor(N / 2), dm = degreeMap(byId);
    const note = id => degMidi(dm.get(id) ?? 0);
    const seed = (key, id, isUpper) => {
      if (!(key[0] === 'p' || key[0] === 'q' ? lineOn(key) : isUpper ? upperOn() : lowerOn()) || id === undefined) return;
      const w = winds[key], r = byId.get(id); if (!r || (w && w.m !== null)) return;
      windNote(key, note(id), r);
    };
    if (split === 'strands') { for (const id of order) seed('r' + id, id, true); return; }
    if (split === 'middle') { seed('hi', order[0], true); seed('lo', order[half], false); return; }
    if (split === 'octave') { seed('hi', order.find(id => note(id) >= UPPER), true); seed('lo', order.find(id => note(id) < UPPER), false); return; }
    if (split === 'seg3' || split === 'seg4') {
      const S = split === 'seg3' ? 3 : 4;
      for (let i = 0; i < S; i++) { const j = order.findIndex((_, j) => Math.min(S - 1, Math.floor(Math.min(j, N - 2) * S / Math.max(1, N - 1))) === i); if (j >= 0) seed('p' + i, order[j], i === 0 || (!!innerReed('p' + i) && upperOn())); }
      return;
    }
    if (split === 'quad') {
      const lead = byId.get(order[0]), mates = order.map(id => byId.get(id)).filter(r => r && lead && r.group === lead.group);
      const midY = mates.reduce((t, r) => t + r.y, 0) / Math.max(1, mates.length);
      [[0, true, true], [1, true, false], [2, false, true], [3, false, false]].forEach(([q, front, upperSide]) => {
        const id = order.find((id, j) => (j < half) === front && byId.get(id) && (byId.get(id).y >= midY) === upperSide);
        seed('q' + q, id, innerReed('q' + q) ? upperOn() || lowerOn() : front);
      });
    }
  }
  function windOff(which) { const w = winds[which]; if (w && w.timer) { clearTimeout(w.timer); w.timer = null; w.pend = null; } if (w && w.m !== null) { windTrace.push({ t: simNow, which, m: null }); w.out.gain.cancelScheduledValues(ctx.currentTime); w.out.gain.setTargetAtTime(0, ctx.currentTime, 0.15); w.m = null; } }
  const lowerOn = () => $('sndLower').value !== 'off';
  const upperOn = () => $('sndUpper').value !== 'off';

  // ---------- drum kit (synthesised) and its PCR beat ----------
  let noiseBuf = null, drumNext = 0, drumStep = 0, drumTimer = null;
  function noise() {
    if (noiseBuf) return noiseBuf;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return noiseBuf;
  }
  function kick(at, amp) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, at); o.frequency.exponentialRampToValueAtTime(42, at + 0.12);
    g.gain.setValueAtTime(amp, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.32);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + 0.35);
  }
  function snare(at, amp) {
    const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = noise(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8;
    g.gain.setValueAtTime(amp, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
    n.connect(f); f.connect(g); g.connect(master); g.connect(reverb); n.start(at, Math.random() * 0.5); n.stop(at + 0.2);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = 190;
    og.gain.setValueAtTime(amp * 0.5, at); og.gain.exponentialRampToValueAtTime(0.001, at + 0.08);
    o.connect(og); og.connect(master); o.start(at); o.stop(at + 0.1);
  }
  function hat(at, amp, len) {
    const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = noise(); f.type = 'highpass'; f.frequency.value = 7000;
    g.gain.setValueAtTime(amp, at); g.gain.exponentialRampToValueAtTime(0.001, at + (len || 0.04));
    n.connect(f); f.connect(g); g.connect(master); n.start(at, Math.random() * 0.5); n.stop(at + (len || 0.04) + 0.02);
  }
  // patterns over one bar of 16 sixteenths: k kick, s snare, h hat
  const DRUM = {
    easy:  { k: [0, 8], s: [], h: [0, 4, 8, 12] },
    mid:   { k: [0, 8], s: [4, 12], h: [0, 2, 4, 6, 8, 10, 12, 14] },
    hard:  { k: [0, 4, 8, 12], s: [4, 12], h: [...Array(16).keys()] },
  };
  const drumBpm = pcr => clamp(60 + 120 * pcr, 60, 200);
  function drumTick() {
    if (!on || !ctx || scoreActive || !$('sndDrum').checked || ctx.state !== 'running') { if (ctx) drumNext = ctx.currentTime + 0.05; return; }
    const p = clamp(lastPcr, 0, 1.4), band = p < 0.488 ? DRUM.easy : p < 0.738 ? DRUM.mid : DRUM.hard;
    const sixteenth = 60 / drumBpm(p) / 4, vol = 0.5;
    if (drumNext < ctx.currentTime) drumNext = ctx.currentTime + 0.05;
    while (drumNext < ctx.currentTime + 0.12) {
      const i = drumStep % 16, at = drumNext;
      if (band.k.includes(i)) kick(at, vol * (i === 0 ? 1 : 0.8));
      if (band.s.includes(i)) snare(at, vol * 0.55);
      if (band.h.includes(i)) hat(at, vol * (i % 4 === 0 ? 0.22 : 0.13));
      if (p > 1 && i === 0) hat(at, vol * 0.35, 0.9);           // crash: beyond what riders can sustain
      drumNext += sixteenth; drumStep++;
    }
  }
  function gong() {
    const t = ctx.currentTime + 0.02, g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0008, t + 5);
    [[1, 1], [2.41, 0.35], [3.9, 0.2], [5.3, 0.1]].forEach(([q, a]) => {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = mtof(ROOT - 12) * q; og.gain.value = a;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + 5.1);
    });
    g.connect(master); g.connect(reverb);
  }

  // ---------- hooks called by app.js ----------
  function reset(sim) {
    order = [...sim.riders].sort((p, q) => q.x - p.x).map(r => r.id);
    notes = []; chords = []; word = []; causes = []; windTrace = []; phaseNow = null; candidate = null; candRun = 0; phaseLog = []; total = 0; mode = MODES.Cs; lastCx = 1; lastPcr = 0.4;
    fillSolo(sim); renderWord(); $('sndMode').textContent = mode.name;
    if (liveWords) liveWords.reset();
  }

  function step(sim) {
    const R = sim.riders, byId = new Map(R.map(r => [r.id, r]));
    if (order.length !== R.length || order.some(id => !byId.has(id))) { order = [...R].sort((p, q) => q.x - p.x).map(r => r.id); return; }
    const xFront = Math.max(...R.map(r => r.x));
    { const fr = byId.get(order[0]); if (fr) leadGroup = fr.group; }
    lastById = byId; simNow = sim.t;
    // drift: while a whistle holds, its note can move by whole steps of the current mode as its rider's
    // place-plus-gap position changes (dropping back from the riders ahead lowers it, closing up raises it), up to
    // two steps either way. A step is taken only once the position has moved 1.3 degrees past the current one, so it
    // cannot flicker, and each drift note is sustained until the next crossing or the next full step.
    if (ctx && on && !scoreActive && (++driftTick % 4 === 0) && $('sndDrift').checked) {
      for (const [which, w] of Object.entries(winds)) {
        if (w.m === null || w.ref == null || w.deg == null) continue;
        const now = degreeCont(byId, w.rid); if (now === null) continue;
        const dd = now - w.ref;                                        // + = further back (lower)
        let q = w.q;
        while (dd - q >= 1.3 && q < 2) q++;
        while (q - dd >= 1.3 && q > -2) q--;
        if (q === w.q) continue;
        if (w.pend) continue;                                                // a held-back pass will move this line anyway
        if (minNote() && w.lastChange !== undefined && wall() - w.lastChange < minNote()) continue;   // too soon: try again next tick
        w.q = q; w.drift = -q; w.lastChange = wall(); driftStep(which, w, degMidi(w.deg + q));
      }
    }
    let changed = true, guard = 0;
    while (changed && guard++ < R.length) {
      changed = false;
      for (let k = 0; k < order.length - 1; k++) {
        const a = byId.get(order[k]), b = byId.get(order[k + 1]);    // a ahead of b
        if (b.x > a.x + HYST) {
          order[k] = b.id; order[k + 1] = a.id; changed = true;
          const left = b.y > a.y, gen = 'σ' + (k + 1) + (left ? '' : '⁻¹');
          const dm = degreeMap(byId), mb = degMidi(dm.get(b.id)), ma = degMidi(dm.get(a.id));
          const cause = passCause(b, a, R);
          notes.push({ t: sim.t, m: mb, id: b.id, g: gen, left, e: effort(b), w: exposure(b), acc: cause.acc });
          causes.push({ t: sim.t, acc: cause.acc }); while (causes.length && causes[0].t < sim.t - 60) causes.shift();
          word.push(gen); if (word.length > 40) word.shift(); total++;
          if (liveWords) liveWords.push(k + 1, left ? 1 : -1, `${Math.floor(sim.t)} s`);
          crossingSound(mb, ma, left, b.id, a.id, k, b, a, cause.acc);
        }
      }
    }
  }

  // Acceleration- or deceleration-driven: compare each rider with the mean speed of the passer's group
  function passCause(b, a, R) {
    const mates = R.filter(r => r.group === b.group); const pool = mates.length > 1 ? mates : R;
    const vm = pool.reduce((s, r) => s + r.v, 0) / pool.length;
    const surge = b.v - vm, fade = vm - a.v;              // passer above the group's speed, passed rider below it
    return { acc: surge >= fade, surge, fade };
  }
  const effort = r => clamp((r.P || 0) / (r.mso || 1), 0, 1.3) / 1.3;               // 0..1
  const exposure = r => clamp(((r.d === undefined ? 1 : r.d) - 0.62) / 0.38, 0, 1); // 0 sheltered .. 1 in the wind
  function crossingSound(mb, ma, left, idB, idA, k, rb, ra, acc) {
    if (!on || !ctx || scoreActive) return;
    const now = ctx.currentTime;
    tokens = Math.min(MAX_NOTES_PER_S, tokens + (now - lastTok) * MAX_NOTES_PER_S); lastTok = now;
    if (tokens < 1 && $('sndCross').checked) return; if ($('sndCross').checked) tokens -= 1;
    const solo = +$('sndSolo').value, isSolo = solo >= 0 && (idB === solo || idA === solo);
    const dim = solo >= 0 && !isSolo ? 0.25 : 1;
    const pan = (left ? -0.65 : 0.65);
    const amp = dim * (isSolo ? 1.8 : 1);
    const useEffort = $('sndEffort').checked, useDraft = $('sndDraft').checked;
    const lenMode = $('sndLen').value, hold = lenMode === 'gap', L = lenMode === 'even' ? EVEN_LEN : 0;
    const loud = r => useEffort ? 0.25 + 1.15 * effort(r) : 1;                     // effort sets loudness
    const tone = r => useDraft ? 700 * Math.pow(10, 1.05 * exposure(r)) : 0;        // ~700 Hz sheltered .. ~7.8 kHz exposed
    if (hold) damp(ctx.currentTime + 0.005);                                         // the previous notes stop here
    // with an upper voice, notes in the top octave go to the held piccolo or whistle instead
    const up = upperOn() && !scoreActive, low = lowerOn() && !scoreActive;
    const split = $('sndSplit').value, byPlace = split !== 'octave';
    const S = split === 'seg3' ? 3 : split === 'seg4' ? 4 : 2;                             // lines over the braid staff
    const seg = Math.min(S - 1, Math.floor(k * S / Math.max(1, order.length - 1)));        // which segment of places this pass is in
    const front = split === 'quad' ? k + 1 <= Math.floor(order.length / 2) : seg === 0;
    const taken = m => split === 'strands' ? (up || low) : byPlace ? ((up && front) || (low && !front) || (split === 'quad' ? (front ? lineOn('q0') || lineOn('q1') : lineOn('q2') || lineOn('q3')) : lineOn('p' + seg))) : ((up && m >= UPPER) || (low && m < UPPER));
    const plucked = $('sndCross').checked;
    const P = (m, ...a) => taken(m) || !plucked ? null : pluck(m, ...a);
    const B = (m, ...a) => taken(m) || !plucked ? null : bell(m, ...a);
    // one line per rider: every strand of the braid is a whistle holding its rider's place; a pass moves two lines
    if ((up || low) && split === 'strands') { windNote('r' + rb.id, mb, rb, acc); windNote('r' + ra.id, ma, ra); return; }
    // a pass inside a group that has split off goes to that group's own whistle
    if ((up || low) && $('sndGroups').checked && rb.group !== leadGroup) { windNote('g' + rb.group, mb, rb, acc); return; }
    if (byPlace && S === 2 && split !== 'quad') {    // split at the middle of the bunch: front-half passes to the upper whistle, back half to the lower
      if (up && front) windNote('hi', mb, rb, acc);
      if (low && !front) windNote('lo', mb, rb, acc);
    } else if (split === 'quad') {   // front/back half × upper/lower side of the passer's group (as seen in the road view)
      const mates = order.map(id => lastById.get(id)).filter(r => r && r.group === rb.group);
      const midY = mates.reduce((t, r) => t + r.y, 0) / Math.max(1, mates.length), upperSide = rb.y >= midY;
      const key = 'q' + ((front ? 0 : 2) + (upperSide ? 0 : 1));
      if (lineOn(key)) windNote(key, mb, rb, acc);
    } else if (byPlace) {        // 3 or 4 lines, each taking the passes in its segment of places
      if (lineOn('p' + seg)) windNote('p' + seg, mb, rb, acc);
    } else {                     // split at D5: the top-octave note to the upper voice, the note below it to the lower
      if (up) { const top = Math.max(mb, ma); if (top >= UPPER) windNote('hi', top, mb >= ma ? rb : ra, acc); }
      if (low) { const m = mb < UPPER ? mb : ma < UPPER ? ma : null; if (m !== null) windNote('lo', m, m === mb ? rb : ra, acc); }
    }
    const cue = $('sndCause').checked;
    if (guitar()) {
      if (cue && acc) {            // acceleration: a rising grace note into a firm pluck from the passer, then the answer
        P(mb - 2, 0.2 * amp * loud(rb), pan * 0.8, false, 0, tone(rb), hold, L);
        P(mb, 0.55 * amp * loud(rb), pan * 0.8, false, 0.06, tone(rb), hold, L);
        P(ma, 0.18 * amp * loud(ra), -pan * 0.4, true, 0.15, tone(ra), hold, L);
      } else if (cue) {            // deceleration: the rider dropping back leads, falling softly into its new note
        P(ma + 2, 0.22 * amp * loud(ra), -pan * 0.4, true, 0, tone(ra), hold, L);
        P(ma, 0.38 * amp * loud(ra), -pan * 0.4, true, 0.09, tone(ra), hold, L);
        P(mb, 0.2 * amp * loud(rb), pan * 0.8, true, 0.17, tone(rb), hold, L);
      } else {                     // passer: a firm finger pluck; passed rider: a softer answer
        P(mb, 0.5 * amp * loud(rb), pan * 0.8, false, 0, tone(rb), hold, L);
        P(ma, 0.22 * amp * loud(ra), -pan * 0.4, true, 0.09, tone(ra), hold, L);
      }
      return;
    }
    if (cue && acc) {
      B(mb - 2, 0.06 * amp * loud(rb), pan, idB, false, tone(rb), hold, 0, L);
      B(mb, 0.17 * amp * loud(rb), pan, idB, isSolo && idB === solo, tone(rb), hold, 0.06, L);
      B(ma, 0.06 * amp * loud(ra), -pan * 0.5, idA, isSolo && idA === solo, tone(ra), hold, 0.15, L);
    } else if (cue) {
      B(ma + 2, 0.06 * amp * loud(ra), -pan * 0.5, idA, false, tone(ra), hold, 0, L);
      B(ma, 0.12 * amp * loud(ra), -pan * 0.5, idA, isSolo && idA === solo, tone(ra), hold, 0.09, L);
      B(mb, 0.07 * amp * loud(rb), pan, idB, isSolo && idB === solo, tone(rb), hold, 0.17, L);
    } else {
      B(mb, 0.16 * amp * loud(rb), pan, idB, isSolo && idB === solo, tone(rb), hold, 0, L);
      B(ma, 0.07 * amp * loud(ra), -pan * 0.5, idA, isSolo && idA === solo, tone(ra), hold, 0.07, L);
    }
  }

  function sample(sim, phaseRow) {
    const R = sim.riders, xFront = Math.max(...R.map(r => r.x));
    const ph = phaseRow ? phaseRow.phase : null;
    // a phase must hold for 3 s before the mode changes (labels can flicker between neighbouring phases)
    if (ph === candidate) candRun++; else { candidate = ph; candRun = 1; }
    if (ph && ph !== 'Transitional' && MODES[ph] && ph !== phaseNow && (candRun >= 3 || phaseNow === null)) {
      const first = phaseNow === null; phaseNow = ph; mode = MODES[ph]; phaseLog.push(ph);
      $('sndMode').textContent = `${mode.name} · ${ph}`;
      word.push('‖' + ph); if (word.length > 40) word.shift();
      if (on && ctx && !first && $('sndGong').checked) {
        if (guitar()) strum([0, 4, 7, 12, 16, 19].map(i => degreeToMidi(14 - i)), 0.55, 0.028); else gong();
      }
    }
    const dmap = degreeMap(new Map(R.map(r => [r.id, r]))), ms = [...new Set(R.map(r => degMidi(dmap.get(r.id) ?? 0)))].sort((a, b) => b - a);
    chords.push({ t: sim.t, ms, phase: ph }); if (chords.length > 400) chords.shift();
    notes = notes.filter(n => n.t > sim.t - 40);
    lastCx = sim.metric.cx || 1; lastPcr = sim.metric.pcr || 0;
    renderWord();
    windTrace = windTrace.filter(p => p.t > sim.t - 45);
    { const names = { hi: 'upper', lo: 'lower' }, nm = m => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
      const parts = Object.entries(winds).filter(([, w]) => w.m !== null).sort(([a], [b]) => a[0] === b[0] ? (+a.slice(1) || 0) - (+b.slice(1) || 0) : a.localeCompare(b)).map(([k, w]) =>
        `${names[k] || (k[0] === 'g' ? 'group ' + (+k.slice(1) + 1) : k[0] === 'p' ? 'line ' + (+k.slice(1) + 1) : k[0] === 'q' ? ['front-upper', 'front-lower', 'back-upper', 'back-lower'][+k.slice(1)] : 'strand ' + (+k.slice(1) + 1))}${innerReed(k) ? ' (' + innerReed(k) + ')' : ''} ${nm(w.m)}${Math.abs(w.drift || 0) >= 0.25 ? (w.drift > 0 ? ' ↗' : ' ↘') : ''}${w.over ? ' (overblown)' : ''}, rider ${w.rid + 1}`);
      $('sndWinds').textContent = parts.length ? 'Whistles now: ' + parts.slice(0, 6).join(' · ') + (parts.length > 6 ? ` · and ${parts.length - 6} more` : '') : ''; }
    if (!on || !ctx) return;
    if (!upperOn() || scoreActive) ['hi', 'p0', 'q0', 'q1'].forEach(windOff);
    if (!lowerOn() || scoreActive) ['lo', 'p1', 'p2', 'p3', 'q2', 'q3'].forEach(windOff);
    if ((!upperOn() && !lowerOn()) || scoreActive) Object.keys(winds).filter(k => k[0] === 'r').forEach(windOff);
    { const byId = new Map(R.map(r => [r.id, r])), present = new Set(R.map(r => r.group)), fr = byId.get(order[0]);
      if (fr) leadGroup = fr.group;
      const split = $('sndSplit').value, S = split === 'seg3' ? 3 : split === 'seg4' ? 4 : 0;
      for (const k of Object.keys(winds)) {
        const used = k === 'hi' || k === 'lo' ? (split === 'middle' || split === 'octave') : k[0] === 'p' ? +k.slice(1) < S : k[0] === 'q' ? split === 'quad'
          : k[0] === 'r' ? split === 'strands' && byId.has(+k.slice(1)) : true;
        if (!used) windOff(k);
      }
      if (on && ctx) seedLines(byId);
      for (const k of Object.keys(winds)) if (k[0] === 'g') {
        const gid = +k.slice(1);
        if (scoreActive || !(upperOn() || lowerOn()) || !$('sndGroups').checked || !present.has(gid) || gid === leadGroup) windOff(k);
      }
      if (!scoreActive) windBreathLive(byId); }
    const t = ctx.currentTime, pad = $('sndPad').checked && !guitar() && !scoreActive;
    if (guitar() && $('sndPad').checked && !scoreActive) {
      // The beat is Cx*: one strum of the formation chord every beatInterval() simulated seconds, from 4 s with no
      // mixing (Cx* = 1) down to 0.5 s at Cx* ≥ 3. PCR sets how fast the strings are swept and adds a tritone bass above 0.9.
      const pc = clamp(lastPcr, 0, 1.4), sweep = pc < 0.488 ? 0.18 : pc < 0.738 ? 0.11 : 0.06;
      const speed = Math.max(0.25, +((document.getElementById('speed') || {}).value) || 1);   // simulated s per real s
      beatPhase += 1 / beatInterval(lastCx);
      const n = Math.floor(beatPhase); beatPhase -= n;
      const pickG = ms.length <= 6 ? ms : [0, 1, 2, 3, 4, 5].map(i => ms[Math.round(i * (ms.length - 1) / 5)]);
      for (let j = 0; j < n; j++) {
        const off = (j / n) / speed;                     // spread this second's strums evenly over it
        strumAt(pickG, 0.16 + 0.12 * clamp((lastCx - 1) / 1.6, 0, 1), sweep, off);
        if (pc > 0.9) pluck(ROOT - 12 + 6, 0.25, 0, true, off + 0.02);   // tension: tritone bass note
      }
    }
    // choose up to 14 pitches spread through the chord
    const pick = ms.length <= voices.length ? ms : voices.map((_, i) => ms[Math.round(i * (ms.length - 1) / (voices.length - 1))]);
    const cxN = clamp((lastCx - 1) / 1.6, 0, 1);
    voices.forEach((v, i) => {
      const m = pick[i];
      if (m === undefined || !pad) { v.g.gain.setTargetAtTime(0, t, 0.3); return; }
      v.o.frequency.setTargetAtTime(mtof(m), t, 0.15); v.o2.frequency.setTargetAtTime(mtof(m), t, 0.15);
      v.g.gain.setTargetAtTime(0.11 / Math.sqrt(pick.length), t, 0.3);
    });
    padFilter.frequency.setTargetAtTime(350 + 3200 * cxN * cxN, t, 0.4);
    padBus.gain.setTargetAtTime(0.35 + 0.45 * cxN, t, 0.5);
    // PCR: breathing → throb
    const p = clamp(lastPcr, 0, 1.4);
    const spd = Math.max(0.25, +((document.getElementById('speed') || {}).value) || 1);
    trem._lfo.frequency.setTargetAtTime(spd / beatInterval(lastCx), t, 0.5);   // the pad pulses on the Cx* beat
    tremDepth.gain.setTargetAtTime(p < 0.488 ? 0.08 : p < 0.738 ? 0.15 : 0.32, t, 0.5);
    tensionGain.gain.setTargetAtTime(pad ? 0.07 * clamp((p - 0.738) / 0.3, 0, 1) : 0, t, 0.6);
  }

  // ---------- UI ----------
  function fillSolo(sim) {
    const sel = $('sndSolo'), keep = sel.value;
    sel.innerHTML = '<option value="-1">Everyone equally</option>' +
      sim.riders.map(r => `<option value="${r.id}">Rider ${r.id + 1} (${Math.round(r.mso)} W)</option>`).join('');
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }
  function renderWord() {
    const el = $('sndWord');
    el.textContent = word.length ? word.slice(-28).join(' ') : 'Waiting for the first overtake…';
    const nAcc = causes.filter(c => c.acc).length, nC = causes.length;
    $('sndCauseShare').textContent = nC ? `last 60 s: ${Math.round(100 * nAcc / nC)} % accelerating ▲, ${Math.round(100 * (nC - nAcc) / nC)} % decelerating ▼ (${nC} passes)` : 'no passes in the last 60 s';
    $('sndReadout').textContent = `${total} crossings so far · Cx* ${lastCx.toFixed(2)} → strum every ${beatInterval(lastCx).toFixed(1)} s · PCR ${lastPcr.toFixed(2)} → drums at ${Math.round(drumBpm(clamp(lastPcr, 0, 1.4)))} bpm (${lastPcr < 0.488 ? 'easy' : lastPcr < 0.738 ? 'steady' : lastPcr <= 1 ? 'driving' : 'driving, crash'})`;
  }

  function drawScore() {
    const cv = $('sndScore'), lab = window.PelotonLab;
    if (cv && lab && lab.sim()) {
      const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const sim = lab.sim(), t1 = sim.t, span = 30, t0 = t1 - span, left = 40, right = w - 10, top = 10, bottom = h - 26;
      const X = t => left + (t - t0) / span * (right - left), Y = m => bottom - (m - 34) / (98 - 34) * (bottom - top);
      g.font = '11px system-ui'; g.fillStyle = '#536d71';
      for (let m = 38; m <= 98; m += 12) { g.strokeStyle = '#e3eae8'; g.beginPath(); g.moveTo(left, Y(m)); g.lineTo(right, Y(m)); g.stroke(); }
      g.fillText('high', 6, top + 8); g.fillText('low', 10, bottom);
      // formation chord as faint bars
      chords.forEach((c, i) => {
        if (c.t < t0 - 1) return; const x0 = X(c.t - 1), x1 = X(c.t);
        g.fillStyle = 'rgba(20,125,128,0.16)'; c.ms.forEach(m => g.fillRect(x0, Y(m) - 1.5, x1 - x0, 3));
        g.fillStyle = c.phase ? PHASE_COLOR[c.phase] : '#eef2f1'; g.fillRect(x0, bottom + 6, x1 - x0 + 0.5, 8);
      });
      g.fillStyle = '#536d71'; g.fillText('phase', 2, bottom + 14);
      // whistle lines: each held note as a stepped line (with its drift), upper red, lower blue, groups grey
      const WC = { hi: '#c1121f', lo: '#0b4f8a' };
      const byVoice = {}; windTrace.forEach(p => (byVoice[p.which] = byVoice[p.which] || []).push(p));
      for (const [which, pts] of Object.entries(byVoice)) {
        g.strokeStyle = WC[which] || (which[0] === 'r' ? riderColor(+which.slice(1)) : which[0] === 'p' || which[0] === 'q' ? ['#c1121f', '#b8860b', '#1b7f5a', '#0b4f8a'][+which.slice(1)] : '#6c757d');
        g.lineWidth = which[0] === 'r' ? 1.6 : 2.2; g.globalAlpha = 0.55; g.beginPath(); let pen = false;
        pts.forEach((p, i) => {
          const tEnd = i + 1 < pts.length ? pts[i + 1].t : t1;
          if (p.m === null || tEnd < t0) { pen = false; return; }
          const xa = X(Math.max(p.t, t0)), xb = X(tEnd), y = Y(p.m);
          if (!pen) { g.moveTo(xa, y); pen = true; } else g.lineTo(xa, y);
          g.lineTo(xb, y);
        });
        g.stroke(); g.globalAlpha = 1;
      }
      const vis = notes.filter(n => n.t >= t0);
      vis.forEach(n => {
        const x = X(n.t), y = Y(n.m);
        const rad = 2.5 + 4 * (n.e === undefined ? 0.4 : n.e);
        g.fillStyle = riderColor(n.id); g.strokeStyle = '#12343d'; g.lineWidth = 0.6; g.globalAlpha = 0.35 + 0.65 * (n.w === undefined ? 1 : n.w);
        g.beginPath(); if (n.left) g.arc(x, y, rad, 0, 7); else g.rect(x - rad, y - rad, 2 * rad, 2 * rad); g.fill(); g.globalAlpha = 1; g.stroke();
        if (n.acc !== undefined) {   // ▲ acceleration-driven, ▼ deceleration-driven
          g.fillStyle = n.acc ? '#c1121f' : '#0b4f8a'; g.beginPath();
          const yy = n.acc ? y - rad - 3 : y + rad + 3, d = n.acc ? -4 : 4;
          g.moveTo(x - 3.5, yy); g.lineTo(x + 3.5, yy); g.lineTo(x, yy + d); g.closePath(); g.fill();
        }
        if (vis.length < 70) { g.fillStyle = '#12343d'; g.fillText(n.g, x + 6, y - 6); }
      });
      g.fillStyle = '#536d71'; g.fillText(`${Math.max(0, Math.floor(t0))} s`, left, h - 2); g.fillText(`${Math.floor(t1)} s`, right - 30, h - 2);
      if (ctx && on && !scoreActive) { const paused = lab.paused(); if (paused && ctx.state === 'running') ctx.suspend(); if (!paused && ctx.state === 'suspended') ctx.resume(); }
    }
    requestAnimationFrame(drawScore);
  }

  function toggle() {
    if (!ctx) initAudio();
    on = !on;
    if (on) { ctx.resume(); master.gain.setTargetAtTime(+$('sndVol').value, ctx.currentTime, 0.1); }
    else master.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
    if (on && !drumTimer) drumTimer = setInterval(drumTick, 25);
    $('sndToggle').textContent = on ? 'Mute' : 'Turn sound on';
    $('sndToggle').classList.toggle('secondary', on);
  }

  // Shared instrument for score mode (score.js).
  const audio = {
    ensure() { if (!ctx) initAudio(); if (ctx.state !== 'running') ctx.resume(); return ctx; },
    time: () => ctx ? ctx.currentTime : 0,
    begin() { audio.ensure(); scoreActive = true; master.gain.setTargetAtTime(+$('sndVol').value, ctx.currentTime, 0.05);
      voices.forEach(v => v.g.gain.setTargetAtTime(0, ctx.currentTime, 0.2)); tensionGain.gain.setTargetAtTime(0, ctx.currentTime, 0.2); },
    end() { scoreActive = false; if (ctx && !on) master.gain.setTargetAtTime(0, ctx.currentTime, 0.3); },
    // absolute-time versions of pluck and bell, for a look-ahead scheduler
    pluckAt(m, amp, pan, soft, at) { pluck(m, amp, pan, soft, Math.max(0, at - ctx.currentTime - 0.01)); },
    bellAt(m, amp, pan, id, at) { const d = Math.max(0, at - ctx.currentTime) * 1000; setTimeout(() => bell(m, amp, pan, id, false), d); }
  };
  window.PelotonSound = { audio, reset, step, sample, recent: () => notes.slice(-40), passCause, windState: () => Object.fromEntries(Object.entries(winds).map(([k, w]) => [k, { m: w.m, kind: kindOf(k), gain: +w.out.gain.value.toFixed(3), hz: Math.round(w.o1.frequency.value), over: w.over, orn: w.lastOrn, air: +w.gn.gain.value.toFixed(3), bright: +w.g2.gain.value.toFixed(3), q: w.q || 0, detune: Math.round(w.o1.detune.value) }])), stats: () => ({ total, phaseLog: phaseLog.slice() }) };
  document.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') init();
  function init() {
    if (inited) return; inited = true;
    if (window.BraidWords) { liveWords = window.BraidWords.finder({ letters: 'sndLetters', list: 'sndWordList', count: 'sndWordCount', signs: 'sndCase' }); liveWords.reset(); }
    $('sndToggle').onclick = toggle;
    $('sndSplit').addEventListener('change', () => {
      if (!ctx || !on || !window.PelotonLab || !window.PelotonLab.sim()) return;
      const R = window.PelotonLab.sim().riders, byId = new Map(R.map(r => [r.id, r])), split = $('sndSplit').value, S = split === 'seg3' ? 3 : split === 'seg4' ? 4 : 0;
      for (const k of Object.keys(winds)) {
        const used = k === 'hi' || k === 'lo' ? (split === 'middle' || split === 'octave') : k[0] === 'p' ? +k.slice(1) < S : k[0] === 'q' ? split === 'quad' : k[0] === 'r' ? split === 'strands' : true;
        if (!used) windOff(k);
      }
      for (const k of Object.keys(winds)) { const w = winds[k]; if (w.m !== null) windNote(k, w.m, byId.get(w.rid)); }   // new instrument per line
      seedLines(byId);
    });
    // changing a wind voice's instrument retunes the note it is holding at once
    [['sndUpper', true], ['sndLower', false]].forEach(([id, upper]) => { $(id).onchange = () => {
      if (!ctx) return;
      for (const [which, w] of Object.entries(winds)) {
        if (w.m === null || fixedInst(which) || usesUpper(which) !== upper) continue;
        if (!lineOn(which)) windOff(which); else windNoteNow(which, w.m, lastById.get(w.rid), undefined, true);
      }
      if (!(upperOn() || lowerOn())) Object.keys(winds).forEach(windOff);
      if (window.PelotonLab && window.PelotonLab.sim()) seedLines(lastById);
    }; });
    $('sndVol').oninput = () => { if (ctx && on) master.gain.setTargetAtTime(+$('sndVol').value, ctx.currentTime, 0.05); };
    $('sndPad').onchange = () => { if (!$('sndPad').checked && ctx) voices.forEach(v => v.g.gain.setTargetAtTime(0, ctx.currentTime, 0.2)); };
    if (window.PelotonLab && window.PelotonLab.sim()) reset(window.PelotonLab.sim());
    requestAnimationFrame(drawScore);
  }
})();
