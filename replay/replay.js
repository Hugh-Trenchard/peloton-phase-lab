/* Replay of a recorded race through the Peloton Phase Lab: each rider's place every second (from video
 * coding of the race) and the lap speed drive the riders; everything else (shelter, power, PCR, Cx*, phases,
 * the road view and the sound) is computed by the lab exactly as for a simulated race.
 * Copyright (C) 2026 Hugh Trenchard. GPL-3.0-or-later (see LICENSE). */
(function () {
  const ROW_GAP = 2.0;      // m between successive places (one bike length plus a small gap)
  const SLOT = 0.9;         // m between riders level with each other
  class ReplayPeloton extends Peloton {
    constructor(opts, race) {
      const o = Object.assign({}, opts, { n: race.n, speedKmh: race.speed[0] });
      if (race.msos) { o.msoMode = 'custom'; o.custom = race.msos.slice(); }
      else { o.msoMode = 'pool'; }
      super(o);
      this.race = race; this.T = race.places.length; this.dist = 0;
      // Relative positions each second: riders sharing a place ride side by side; places become rows ROW_GAP apart.
      const X = [], Y = [];
      let prevY = race.places[0].map((_, i) => i * 0.01);
      for (const pl of race.places) {
        const vals = [...new Set(pl)].sort((a, b) => a - b), row = new Map(vals.map((v, k) => [v, k]));
        const x = pl.map(p => -row.get(p) * ROW_GAP), y = new Array(pl.length);
        for (const v of vals) {
          const ids = pl.map((p, i) => p === v ? i : -1).filter(i => i >= 0).sort((a, b) => prevY[a] - prevY[b]);
          ids.forEach((i, k) => { y[i] = (k - (ids.length - 1) / 2) * SLOT; });
        }
        X.push(x); Y.push(y); prevY = y;
      }
      this.X = X; this.Y = Y;
      this.place(0, 0);
      this.prevCounts = this.counts(); this.prevPos = this.riders.map(r => ({ x: r.x, y: r.y }));
      this.findGroups();
    }
    place(i, f) {
      const j = Math.min(this.T - 1, i + 1), X = this.X, Y = this.Y, v0 = this.race.speed[i] / 3.6;
      this.riders.forEach((a, k) => {
        a.x = this.dist + X[i][k] + (X[j][k] - X[i][k]) * f;
        a.y = Y[i][k] + (Y[j][k] - Y[i][k]) * f;
        a.v = v0 + (X[j][k] - X[i][k]);        // lap speed plus its own motion through the bunch this second
        a.vy = Y[j][k] - Y[i][k];
      });
    }
    step(dt, cond) {
      const c = Object.assign({}, this.cond, cond);
      this.t += dt;
      const u = Math.min(this.T - 1, Math.max(0, this.t - 1)), i = Math.floor(u), f = u - i;
      c.speedKmh = this.race.speed[i]; this.cond = c;
      this.dist += c.speedKmh / 3.6 * dt;
      this.place(i, f);
      for (const a of this.riders) {
        a.d = this.draftCoefficient(a, c);
        a.P = a.d * Peloton.roadPower(a.v, 0); a.Plim = a.mso;
        a.mode = 'ride'; a.status = 'free';
      }
      this.findGroups(dt);
    }
  }
  window.ReplayPeloton = ReplayPeloton;
})();
