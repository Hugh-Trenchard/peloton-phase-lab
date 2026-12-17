/* Peloton Phase Lab — braid words as English words.
 * Copyright (C) 2026 Hugh Trenchard. Licensed under the GNU GPL, version 3 or later; see LICENSE.
 *
 * Letter code (the usual convention in braid theory): σ1 = a, σ2 = b, … σ26 = z, and inverses in capitals,
 * σ1⁻¹ = A. Slots beyond 26 have no letter and break the stream. As each crossing arrives, the finder looks for
 * dictionary words (window.BRAID_WORDS) that end at the newest letter:
 *  - exact: the letters themselves spell the word;
 *  - same braid (≈): the letters are a reordering of the word that braid theory treats as identical, because
 *    passes at least two slots apart are independent (letters at least two apart in the alphabet commute, so
 *    "ac" = "ca"). Compared by Cartier–Foata normal form; Artin's relation (aba = bab) is not used here.
 * With "ignore left/right" on, capitals count as their lowercase letters; off, a capital breaks a word.
 */
(function () {
  'use strict';
  let DICT = null, FOATA = null;
  function dict() {
    if (DICT) return;
    const list = window.BRAID_WORDS || [];
    DICT = new Set(list); FOATA = new Map();
    for (const w of list) if (w.length >= 4 && w.length <= 9) {
      const k = foata(w); const a = FOATA.get(k); if (a) a.push(w); else FOATA.set(k, [w]);
    }
  }
  // Cartier–Foata normal form: letters within one slot of each other (or equal) do not commute
  function foata(w) {
    const layers = [];
    for (const ch of w) {
      const c = ch.charCodeAt(0); let at = 0;
      for (let i = layers.length - 1; i >= 0; i--) if (layers[i].some(x => Math.abs(x - c) < 2)) { at = i + 1; break; }
      if (at === layers.length) layers.push([c]); else layers[at].push(c);
    }
    return layers.map(L => String.fromCharCode(...L.sort((a, b) => a - b))).join('|');
  }
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function finder(ids) {
    const $ = id => document.getElementById(id);
    let raw = '', found = new Map(), order = [], dirty = false, total = 0;
    const ignoreSigns = () => !$(ids.signs) || $(ids.signs).checked;
    function reset() { raw = ''; found = new Map(); order = []; total = 0; dirty = true; schedule(); }
    function record(word, kind, label) {
      total++;
      const f = found.get(word);
      if (f) { f.n++; f.last = label; order = order.filter(w => w !== word); }
      else found.set(word, { n: 1, kind, first: label, last: label });
      order.push(word);
    }
    function push(slot, sign, label) {
      dict();
      const ch = slot >= 1 && slot <= 26 ? String.fromCharCode((sign < 0 ? 64 : 96) + slot) : '·';
      raw += ch; if (raw.length > 4000) raw = raw.slice(-2000);
      const m = (ignoreSigns() ? raw.toLowerCase() : raw.replace(/[A-Z]/g, '·')).slice(-12);
      const hits = new Set();
      for (let L = 3; L <= Math.min(12, m.length); L++) {
        const w = m.slice(-L); if (w.includes('·')) break;
        if (DICT.has(w)) { record(w, 'exact', label); hits.add(w); }
      }
      for (let L = 4; L <= Math.min(9, m.length); L++) {
        const w = m.slice(-L); if (w.includes('·')) break;
        const same = FOATA.get(foata(w));
        if (same) for (const v of same) if (v !== w && !hits.has(v)) { record(v, 'braid', label); hits.add(v); }
      }
      dirty = true; schedule();
    }
    let queued = false;
    function schedule() { if (!queued) { queued = true; requestAnimationFrame(render); } }
    function render() {
      queued = false; if (!dirty) return; dirty = false;
      const L = $(ids.letters); if (L) L.textContent = raw ? raw.slice(-110) : '—';
      const list = $(ids.list), cnt = $(ids.count);
      if (cnt) cnt.textContent = found.size ? `${found.size} different, ${total} in all` : '';
      if (list) {
        const recent = order.slice(-80).reverse();
        list.innerHTML = recent.length ? recent.map(w => {
          const f = found.get(w), tip = `${f.kind === 'exact' ? 'Spelled exactly' : 'Same braid after reordering independent passes'}; first at ${f.first}${f.n > 1 ? `, last at ${f.last}` : ''}`;
          return `<span class="${f.kind}" title="${esc(tip)}">${f.kind === 'braid' ? '≈' : ''}${esc(w)}${f.n > 1 ? ` <i>×${f.n}</i>` : ''}</span>`;
        }).join('') : '<em>No words yet.</em>';
      }
    }
    return { reset, push, render, stream: () => raw };
  }
  window.BraidWords = { finder, foata };
})();
