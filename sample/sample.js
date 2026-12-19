/* Sample page: Play also turns the sound on (once), and a clock shows the time out of 3:00.
 * Copyright (C) 2026 Hugh Trenchard. GPL-3.0-or-later (see LICENSE). */
(() => {
  const $ = id => document.getElementById(id);
  let started = false;
  $('play').addEventListener('click', () => {
    if (!started) { started = true; if ($('sndToggle').textContent.indexOf('on') >= 0) $('sndToggle').click(); }
  });
  const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  setInterval(() => {
    const sim = window.PelotonLab && window.PelotonLab.sim(); if (!sim) return;
    $('sampleClock').textContent = fmt(Math.min(window.SAMPLE.end, sim.t)) + ' / ' + fmt(window.SAMPLE.end) + (window.SAMPLE.done ? ' · finished (press Replay)' : '');
  }, 250);
})();
