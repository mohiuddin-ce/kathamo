/*!
 * Beam analysis engine
 * Direct stiffness method with Euler–Bernoulli beam elements.
 *
 * Units: length m · force kN · moment kN·m · distributed load kN/m · EI kN·m²
 *
 * Input sign conventions
 *   point & distributed loads : positive = DOWNWARD
 *   applied moments           : positive = CLOCKWISE
 * Output sign conventions
 *   reactions                 : positive = UPWARD
 *   reaction moments          : positive = COUNTER-CLOCKWISE
 *   shear V(x)                : sum of upward forces on the part left of x
 *   bending moment M(x)       : positive = SAGGING
 *   deflection v(x)           : positive = UPWARD
 */
(function (global) {
  'use strict';

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function uniqSorted(arr, tol) {
    const s = arr.slice().sort(function (a, b) { return a - b; });
    const out = [];
    for (let i = 0; i < s.length; i++) {
      if (!out.length || Math.abs(s[i] - out[out.length - 1]) > tol) out.push(s[i]);
    }
    return out;
  }

  /** Index of the value in a sorted array nearest to x. */
  function nearestIndex(arr, x) {
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= x) lo = mid; else hi = mid;
    }
    return Math.abs(arr[lo] - x) <= Math.abs(arr[hi] - x) ? lo : hi;
  }

  function intensityAt(ld, x) {
    if (ld.type === 'udl') return ld.w;
    if (ld.type === 'uvl') {
      const span = ld.x2 - ld.x1;
      return span > 0 ? ld.w1 + (ld.w2 - ld.w1) * (x - ld.x1) / span : 0;
    }
    return 0;
  }

  function validate(model, tol) {
    const e = [];
    const L = model.L;
    if (!isNum(L) || L <= 0) { e.push('Beam length L must be a positive number.'); return e; }
    if (!isNum(model.EI) || model.EI <= 0) e.push('Flexural rigidity EI must be positive — check the section and material inputs.');
    const inBeam = function (x) { return isNum(x) && x >= -tol && x <= L + tol; };
    const sup = model.supports || [];
    if (!sup.length) e.push('Add at least one support.');
    sup.forEach(function (s, i) {
      if (!inBeam(s.x)) e.push('Support ' + (i + 1) + ': position must be between 0 and ' + L + ' m.');
      if (['pin', 'roller', 'fixed', 'guided'].indexOf(s.type) < 0) e.push('Support ' + (i + 1) + ': unknown support type.');
    });
    const sx = sup.map(function (s) { return s.x; }).sort(function (a, b) { return a - b; });
    for (let i = 1; i < sx.length; i++) {
      if (Math.abs(sx[i] - sx[i - 1]) <= tol) e.push('Two supports are at the same position (x = ' + sx[i] + ' m).');
    }
    (model.hinges || []).forEach(function (x, i) {
      if (!isNum(x) || x <= tol || x >= L - tol) e.push('Internal hinge ' + (i + 1) + ' must be strictly inside the beam (0 < x < ' + L + ' m).');
    });
    (model.loads || []).forEach(function (ld, i) {
      const n = 'Load ' + (i + 1);
      if (ld.type === 'point') {
        if (!inBeam(ld.x)) e.push(n + ': position must be between 0 and ' + L + ' m.');
        if (!isNum(ld.P)) e.push(n + ': enter a load value.');
      } else if (ld.type === 'moment') {
        if (!inBeam(ld.x)) e.push(n + ': position must be between 0 and ' + L + ' m.');
        if (!isNum(ld.M)) e.push(n + ': enter a moment value.');
      } else if (ld.type === 'udl' || ld.type === 'uvl') {
        if (!inBeam(ld.x1) || !inBeam(ld.x2)) e.push(n + ': start and end must be between 0 and ' + L + ' m.');
        else if (ld.x2 - ld.x1 <= tol) e.push(n + ': end position must be greater than start position.');
        if (ld.type === 'udl' && !isNum(ld.w)) e.push(n + ': enter the load intensity w.');
        if (ld.type === 'uvl' && (!isNum(ld.w1) || !isNum(ld.w2))) e.push(n + ': enter both intensities w₁ and w₂.');
      } else {
        e.push(n + ': unknown load type.');
      }
    });
    return e;
  }

  /** Numerical rank of a small dense matrix (array of rows). */
  function matrixRank(rows, ncol) {
    const A = rows.map(function (r) { return r.slice(); });
    let rank = 0;
    for (let c = 0; c < ncol && rank < A.length; c++) {
      let p = rank, best = Math.abs(A[rank][c]);
      for (let r = rank + 1; r < A.length; r++) if (Math.abs(A[r][c]) > best) { best = Math.abs(A[r][c]); p = r; }
      if (best < 1e-9) continue;
      const tmp = A[p]; A[p] = A[rank]; A[rank] = tmp;
      for (let r = rank + 1; r < A.length; r++) {
        const f = A[r][c] / A[rank][c];
        if (f) for (let k = c; k < ncol; k++) A[r][k] -= f * A[rank][k];
      }
      rank++;
    }
    return rank;
  }

  /**
   * Kinematic stability check. Segments between internal hinges are treated as rigid
   * bodies with two transverse DOFs each (translation + rotation); the beam is stable
   * when hinge-continuity and support constraints remove all of them.
   */
  function stability(L, supports, hinges, tol) {
    const cuts = [0].concat(hinges, [L]);
    const nseg = cuts.length - 1;
    const ncol = 2 * nseg;
    const segOf = function (x) {
      for (let k = 0; k < nseg; k++) if (x <= cuts[k + 1] + tol) return k;
      return nseg - 1;
    };
    const blank = function () { const r = []; for (let i = 0; i < ncol; i++) r.push(0); return r; };
    const rows = [];
    hinges.forEach(function (xh, i) {
      const r = blank(), xi = xh / L;
      r[2 * i] = 1; r[2 * i + 1] = xi; r[2 * i + 2] = -1; r[2 * i + 3] = -xi;
      rows.push(r);
    });
    let nr = 0;
    supports.forEach(function (s) {
      const k = segOf(s.x), xi = s.x / L;
      if (s.type !== 'guided') { const r = blank(); r[2 * k] = 1; r[2 * k + 1] = xi; rows.push(r); nr++; }
      if (s.type === 'fixed' || s.type === 'guided') {
        const r2 = blank(); r2[2 * k + 1] = 1; rows.push(r2); nr++;
        if (k + 1 < nseg && Math.abs(s.x - cuts[k + 1]) <= tol) {
          const r3 = blank(); r3[2 * (k + 1) + 1] = 1; rows.push(r3); nr++;
        }
      }
    });
    const rank = rows.length ? matrixRank(rows, ncol) : 0;
    return { stable: rank === ncol, reactions: nr, indeterminacy: nr - (2 + hinges.length) };
  }

  /**
   * Solve a banded symmetric positive-definite system in place (dense storage).
   * Uses symmetric diagonal scaling; returns null if the matrix is singular.
   */
  function solveBanded(A, b, n, bw) {
    const sc = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const dii = A[i * n + i];
      if (!(dii > 0)) return null;
      sc[i] = 1 / Math.sqrt(dii);
    }
    for (let i = 0; i < n; i++) {
      const j0 = Math.max(0, i - bw), j1 = Math.min(n - 1, i + bw);
      for (let j = j0; j <= j1; j++) A[i * n + j] *= sc[i] * sc[j];
      b[i] *= sc[i];
    }
    for (let k = 0; k < n; k++) {
      const p = A[k * n + k];
      if (!(p > 1e-14)) return null;
      const iMax = Math.min(n - 1, k + bw);
      for (let i = k + 1; i <= iMax; i++) {
        const f = A[i * n + k] / p;
        if (f === 0) continue;
        for (let j = k; j <= iMax; j++) A[i * n + j] -= f * A[k * n + j];
        b[i] -= f * b[k];
      }
    }
    const x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      const jMax = Math.min(n - 1, i + bw);
      for (let j = i + 1; j <= jMax; j++) s -= A[i * n + j] * x[j];
      x[i] = s / A[i * n + i];
    }
    for (let i = 0; i < n; i++) x[i] *= sc[i];
    return x;
  }

  /**
   * Analyse a beam.
   * model = { L, EI, supports:[{type:'pin'|'roller'|'fixed', x}], hinges:[x],
   *           loads:[ {type:'point',x,P} | {type:'moment',x,M} |
   *                   {type:'udl',x1,x2,w} | {type:'uvl',x1,x2,w1,w2} ] }
   */
  function analyze(model, opts) {
    opts = opts || {};
    const L = +model.L;
    const tol = 1e-7 * Math.max(1, Math.abs(L) || 1);
    const errors = validate(model, tol);
    if (errors.length) return { ok: false, errors: errors };

    const EI = +model.EI;
    const supports = model.supports.map(function (s) { return { type: s.type, x: clamp(+s.x, 0, L) }; })
      .sort(function (a, b) { return a.x - b.x; });
    const hinges = uniqSorted((model.hinges || []).map(Number), tol);
    const loads = (model.loads || []).map(function (ld) {
      const c = Object.assign({}, ld);
      ['x', 'x1', 'x2'].forEach(function (k) { if (k in c) c[k] = clamp(+c[k], 0, L); });
      return c;
    });

    const stab = stability(L, supports, hinges, tol);
    if (!stab.stable) {
      return {
        ok: false,
        errors: ['The beam is unstable (it forms a mechanism). Add or change supports, or remove internal hinges. ' +
          'A beam needs at least ' + (2 + hinges.length) + ' independent support reactions with the hinges shown.']
      };
    }

    // ---- key points & mesh --------------------------------------------------
    const keys = [0, L];
    supports.forEach(function (s) { keys.push(s.x); });
    hinges.forEach(function (x) { keys.push(x); });
    loads.forEach(function (ld) {
      if (ld.type === 'point' || ld.type === 'moment') keys.push(ld.x);
      else keys.push(ld.x1, ld.x2);
    });
    const kp = uniqSorted(keys, tol);

    const nTarget = opts.elements || 240;
    const hEl = L / nTarget;
    const xs = [];
    for (let i = 0; i < kp.length - 1; i++) {
      const a = kp[i], b = kp[i + 1];
      const n = Math.max(1, Math.ceil((b - a) / hEl - 1e-9));
      for (let j = 0; j < n; j++) xs.push(a + (b - a) * j / n);
    }
    xs.push(L);
    const nn = xs.length;
    const nodeAt = function (x) { return nearestIndex(xs, x); };

    // ---- degrees of freedom -------------------------------------------------
    const hingeNode = new Uint8Array(nn);
    hinges.forEach(function (x) { hingeNode[nodeAt(x)] = 1; });
    const vD = new Int32Array(nn), tL = new Int32Array(nn), tR = new Int32Array(nn);
    let nd = 0;
    for (let i = 0; i < nn; i++) {
      vD[i] = nd++;
      tL[i] = nd++;
      tR[i] = hingeNode[i] ? nd++ : tL[i];
    }

    // ---- assembly -----------------------------------------------------------
    const K = new Float64Array(nd * nd);
    const F = new Float64Array(nd);
    const dist = loads.filter(function (ld) { return ld.type === 'udl' || ld.type === 'uvl'; });

    for (let e = 0; e < nn - 1; e++) {
      const xa = xs[e], xb = xs[e + 1], l = xb - xa;
      const k = EI / (l * l * l);
      const dofs = [vD[e], tR[e], vD[e + 1], tL[e + 1]];
      const ke = [
        12, 6 * l, -12, 6 * l,
        6 * l, 4 * l * l, -6 * l, 2 * l * l,
        -12, -6 * l, 12, -6 * l,
        6 * l, 2 * l * l, -6 * l, 4 * l * l
      ];
      for (let a = 0; a < 4; a++) for (let c = 0; c < 4; c++) K[dofs[a] * nd + dofs[c]] += k * ke[a * 4 + c];

      // consistent nodal loads for a linearly varying (upward) intensity qa→qb
      let qa = 0, qb = 0;
      for (let j = 0; j < dist.length; j++) {
        const ld = dist[j];
        if (ld.x1 <= xa + tol && ld.x2 >= xb - tol) { qa -= intensityAt(ld, xa); qb -= intensityAt(ld, xb); }
      }
      if (qa || qb) {
        F[dofs[0]] += l * (7 * qa + 3 * qb) / 20;
        F[dofs[1]] += l * l * (3 * qa + 2 * qb) / 60;
        F[dofs[2]] += l * (3 * qa + 7 * qb) / 20;
        F[dofs[3]] -= l * l * (2 * qa + 3 * qb) / 60;
      }
    }
    loads.forEach(function (ld) {
      if (ld.type === 'point') F[vD[nodeAt(ld.x)]] -= ld.P;
      else if (ld.type === 'moment') F[tL[nodeAt(ld.x)]] -= ld.M; // clockwise positive
    });

    // ---- boundary conditions ------------------------------------------------
    const fixedDof = new Uint8Array(nd);
    const supNodes = supports.map(function (s) {
      const i = nodeAt(s.x);
      if (s.type !== 'guided') fixedDof[vD[i]] = 1;
      if (s.type === 'fixed' || s.type === 'guided') { fixedDof[tL[i]] = 1; fixedDof[tR[i]] = 1; }
      return i;
    });

    const free = [];
    const map = new Int32Array(nd).fill(-1);
    for (let i = 0; i < nd; i++) if (!fixedDof[i]) { map[i] = free.length; free.push(i); }
    const nf = free.length;

    const d = new Float64Array(nd);
    if (nf > 0) {
      const A = new Float64Array(nf * nf), bvec = new Float64Array(nf);
      let bw = 0;
      for (let r = 0; r < nf; r++) {
        const gi = free[r];
        bvec[r] = F[gi];
        const j0 = Math.max(0, gi - 8), j1 = Math.min(nd - 1, gi + 8);
        for (let gj = j0; gj <= j1; gj++) {
          const c = map[gj];
          const v = K[gi * nd + gj];
          if (c >= 0 && v !== 0) { A[r * nf + c] = v; if (Math.abs(r - c) > bw) bw = Math.abs(r - c); }
        }
      }
      const sol = solveBanded(A, bvec, nf, bw);
      if (!sol) return { ok: false, errors: ['The stiffness matrix is singular — the beam is unstable. Check supports and hinges.'] };
      for (let r = 0; r < nf; r++) d[free[r]] = sol[r];
    }

    // ---- reactions ----------------------------------------------------------
    const reactAt = function (g) {
      let s = -F[g];
      const j0 = Math.max(0, g - 8), j1 = Math.min(nd - 1, g + 8);
      for (let j = j0; j <= j1; j++) s += K[g * nd + j] * d[j];
      return s;
    };
    const reactions = supports.map(function (s, i) {
      const n = supNodes[i];
      const out = { type: s.type, x: s.x, R: s.type === 'guided' ? 0 : reactAt(vD[n]), M: 0 };
      if (s.type === 'fixed' || s.type === 'guided') out.M = reactAt(tL[n]) + (tR[n] !== tL[n] ? reactAt(tR[n]) : 0);
      return out;
    });

    // ---- statics: exact shear & moment from all forces ---------------------
    const pf = [], cp = [], dl = [];
    reactions.forEach(function (r) { pf.push({ x: r.x, F: r.R }); if (r.M) cp.push({ x: r.x, C: r.M }); });
    loads.forEach(function (ld) {
      if (ld.type === 'point') pf.push({ x: ld.x, F: -ld.P });
      else if (ld.type === 'moment') cp.push({ x: ld.x, C: -ld.M });
      else dl.push({ x1: ld.x1, x2: ld.x2, q1: -intensityAt(ld, ld.x1), q2: -intensityAt(ld, ld.x2) });
    });

    function shearAt(x, side) {
      const lim = side < 0 ? x - tol : x + tol;
      let V = 0;
      for (let i = 0; i < pf.length; i++) if (pf[i].x <= lim) V += pf[i].F;
      for (let i = 0; i < dl.length; i++) {
        const q = dl[i];
        if (x <= q.x1) continue;
        const t = Math.min(x, q.x2) - q.x1, k = (q.q2 - q.q1) / (q.x2 - q.x1);
        V += q.q1 * t + k * t * t / 2;
      }
      return V;
    }
    function momentAt(x, side) {
      const lim = side < 0 ? x - tol : x + tol;
      let M = 0;
      for (let i = 0; i < pf.length; i++) if (pf[i].x <= lim) M += pf[i].F * (x - pf[i].x);
      for (let i = 0; i < cp.length; i++) if (cp[i].x <= lim) M -= cp[i].C;
      for (let i = 0; i < dl.length; i++) {
        const q = dl[i];
        if (x <= q.x1) continue;
        const t = Math.min(x, q.x2) - q.x1, k = (q.q2 - q.q1) / (q.x2 - q.x1), xa = x - q.x1;
        M += xa * (q.q1 * t + k * t * t / 2) - (q.q1 * t * t / 2 + k * t * t * t / 3);
      }
      return M;
    }

    // ---- deflection ---------------------------------------------------------
    const defl = new Float64Array(nn), slope = new Float64Array(nn);
    for (let i = 0; i < nn; i++) { defl[i] = d[vD[i]]; slope[i] = d[tL[i]]; }
    function deflAt(x) {
      x = clamp(x, 0, L);
      let e = nearestIndex(xs, x);
      if (xs[e] > x && e > 0) e--;
      if (e >= nn - 1) e = nn - 2;
      const xa = xs[e], l = xs[e + 1] - xa, s = (x - xa) / l;
      const v1 = d[vD[e]], t1 = d[tR[e]], v2 = d[vD[e + 1]], t2 = d[tL[e + 1]];
      return (1 - 3 * s * s + 2 * s * s * s) * v1 + l * (s - 2 * s * s + s * s * s) * t1 +
        (3 * s * s - 2 * s * s * s) * v2 + l * (-s * s + s * s * s) * t2;
    }

    // ---- samples for plotting ----------------------------------------------
    const isKey = function (x) { return Math.abs(kp[nearestIndex(kp, x)] - x) <= tol; };
    const sx = [], sV = [], sM = [];
    for (let i = 0; i < nn; i++) {
      const x = xs[i];
      if (isKey(x)) {
        sx.push(x, x);
        sV.push(shearAt(x, -1), shearAt(x, 1));
        sM.push(momentAt(x, -1), momentAt(x, 1));
      } else {
        sx.push(x); sV.push(shearAt(x, 1)); sM.push(momentAt(x, 1));
      }
    }

    // ---- extremes -----------------------------------------------------------
    function extremes(xv, yv) {
      let imax = 0, imin = 0;
      for (let i = 1; i < yv.length; i++) { if (yv[i] > yv[imax]) imax = i; if (yv[i] < yv[imin]) imin = i; }
      return { max: { v: yv[imax], x: xv[imax] }, min: { v: yv[imin], x: xv[imin] } };
    }
    const eV = extremes(sx, sV), eM = extremes(sx, sM), eD = extremes(xs, defl);
    // refine moment extremes at points of zero shear (dM/dx = V = 0)
    for (let i = 1; i < sx.length; i++) {
      if (sx[i] - sx[i - 1] <= tol || sV[i - 1] * sV[i] >= 0) continue;
      let a = sx[i - 1], b = sx[i], va = sV[i - 1];
      for (let it = 0; it < 50; it++) {
        const m = (a + b) / 2, vm = shearAt(m, 1);
        if (va * vm <= 0) b = m; else { a = m; va = vm; }
      }
      const xz = (a + b) / 2, mz = momentAt(xz, 1);
      if (mz > eM.max.v) eM.max = { v: mz, x: xz };
      if (mz < eM.min.v) eM.min = { v: mz, x: xz };
    }
    const absV = Math.max(Math.abs(eV.max.v), Math.abs(eV.min.v));
    const dMax = Math.abs(eD.min.v) >= Math.abs(eD.max.v) ? eD.min : eD.max;

    // points of contraflexure (continuous sign change of M)
    const Mscale = Math.max(Math.abs(eM.max.v), Math.abs(eM.min.v), 1e-12);
    const contra = [];
    const epsM = 1e-6 * Mscale;
    let prevI = -1;   // last sample with a clearly non-zero moment
    for (let i = 0; i < sx.length; i++) {
      if (Math.abs(sM[i]) <= epsM) continue;
      if (prevI >= 0 && sM[prevI] * sM[i] < 0) {
        if (i === prevI + 1) {
          // continuous crossing between two samples (a jump at one x is a couple, not contraflexure)
          if (sx[i] - sx[prevI] > tol) contra.push(sx[prevI] + (sx[i] - sx[prevI]) * (sM[prevI] / (sM[prevI] - sM[i])));
        } else {
          const xz = sx[prevI + 1];   // M passes through zero exactly at a node (e.g. a hinge)
          if (xz > tol && xz < L - tol) contra.push(xz);
        }
      }
      prevI = i;
    }

    // equilibrium check
    let sumF = 0;
    pf.forEach(function (f) { sumF += f.F; });
    dl.forEach(function (q) { sumF += (q.q1 + q.q2) / 2 * (q.x2 - q.x1); });
    const Vend = shearAt(L, 1), Mend = momentAt(L, 1);

    return {
      ok: true,
      L: L, EI: EI,
      supports: supports, hinges: hinges, loads: loads, keyPoints: kp,
      reactions: reactions,
      stability: stab,
      nodes: xs, defl: defl, slope: slope,
      samples: { x: sx, V: sV, M: sM },
      shearAt: shearAt, momentAt: momentAt, deflAt: deflAt,
      extremes: { V: eV, M: eM, D: eD, absV: absV, dMax: dMax },
      contraflexure: uniqSorted(contra, 1e-4 * L),
      equilibrium: { sumF: sumF, Vend: Vend, Mend: Mend }
    };
  }

  const api = { analyze: analyze, intensityAt: intensityAt, version: '1.0.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.BeamSolver = api;
})(typeof window !== 'undefined' ? window : this);
