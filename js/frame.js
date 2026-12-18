/*!
 * 2D frame / truss / column analysis engine
 * Direct stiffness method, 3 DOF per node (ux, uy, rz), Euler–Bernoulli members
 * with optional end releases (hinges). A truss member is a member released at both ends.
 *
 * Internal units & conventions (the UI converts to/from user conventions):
 *   length m · force kN · moment kN·m · E kN/m² · A m² · I m⁴
 *   global X to the right, Y upward, moments & rotations counter-clockwise positive
 *   member local x from node i to node j, local y = local x rotated 90° counter-clockwise
 *   internal forces: N tension +, V = sum of local-y forces on the part from i to x,
 *   M positive when it causes tension on the local −y face ("sagging" for a member drawn left→right)
 */
(function (global) {
  'use strict';

  const GAUSS = [[-Math.sqrt(3 / 5), 5 / 9], [0, 8 / 9], [Math.sqrt(3 / 5), 5 / 9]];

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function shape(x, L) {
    const s = x / L;
    return {
      a1: 1 - s, a2: s,
      h1: 1 - 3 * s * s + 2 * s * s * s, h2: L * (s - 2 * s * s + s * s * s),
      h3: 3 * s * s - 2 * s * s * s, h4: L * (-s * s + s * s * s)
    };
  }

  /** Equivalent (consistent) nodal loads in local coordinates for local load components. */
  function addPointFE(fe, L, a, px, py) {
    const N = shape(a, L);
    fe[0] += N.a1 * px; fe[3] += N.a2 * px;
    fe[1] += N.h1 * py; fe[2] += N.h2 * py; fe[4] += N.h3 * py; fe[5] += N.h4 * py;
  }
  function addDistFE(fe, L, a, b, qx1, qy1, qx2, qy2) {
    const half = (b - a) / 2, mid = (a + b) / 2;
    for (let g = 0; g < GAUSS.length; g++) {
      const x = mid + half * GAUSS[g][0], wgt = half * GAUSS[g][1];
      const t = (x - a) / (b - a);
      addPointFE(fe, L, x, wgt * (qx1 + (qx2 - qx1) * t), wgt * (qy1 + (qy2 - qy1) * t));
    }
  }

  function localK(E, A, I, L) {
    const ea = E * A / L, k = E * I / (L * L * L);
    const K = [];
    for (let i = 0; i < 6; i++) K.push([0, 0, 0, 0, 0, 0]);
    K[0][0] = ea; K[0][3] = -ea; K[3][0] = -ea; K[3][3] = ea;
    const idx = [1, 2, 4, 5];
    const kb = [
      [12, 6 * L, -12, 6 * L],
      [6 * L, 4 * L * L, -6 * L, 2 * L * L],
      [-12, -6 * L, 12, -6 * L],
      [6 * L, 2 * L * L, -6 * L, 4 * L * L]
    ];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) K[idx[r]][idx[c]] = k * kb[r][c];
    return K;
  }

  function inv(M) {
    if (M.length === 1) return [[1 / M[0][0]]];
    const det = M[0][0] * M[1][1] - M[0][1] * M[1][0];
    return [[M[1][1] / det, -M[0][1] / det], [-M[1][0] / det, M[0][0] / det]];
  }

  /** Static condensation of released DOFs (rel = list of local indices). */
  function condense(K, fe, rel) {
    if (!rel.length) return { K: K, fe: fe, rel: rel };
    const keep = [0, 1, 2, 3, 4, 5].filter(function (i) { return rel.indexOf(i) < 0; });
    const Krr = rel.map(function (r) { return rel.map(function (c) { return K[r][c]; }); });
    const Ri = inv(Krr);
    const Kc = K.map(function (row) { return row.slice(); });
    const fc = fe.slice();
    keep.forEach(function (i) {
      // X = K_ir · Krr⁻¹
      const X = rel.map(function (_, a) { let s = 0; rel.forEach(function (r, b) { s += K[i][r] * Ri[b][a]; }); return s; });
      keep.forEach(function (j) {
        let s = 0; rel.forEach(function (r, a) { s += X[a] * K[r][j]; });
        Kc[i][j] = K[i][j] - s;
      });
      let sf = 0; rel.forEach(function (r, a) { sf += X[a] * fe[r]; });
      fc[i] = fe[i] - sf;
    });
    rel.forEach(function (r) { for (let j = 0; j < 6; j++) { Kc[r][j] = 0; Kc[j][r] = 0; } fc[r] = 0; });
    return { K: Kc, fe: fc, rel: rel, Ri: Ri, Kfull: K, feFull: fe };
  }

  function validate(model) {
    const e = [];
    const nodes = model.nodes || [], members = model.members || [];
    if (nodes.length < 2) e.push('Add at least two nodes.');
    if (!members.length) e.push('Add at least one member.');
    nodes.forEach(function (n, i) { if (!isNum(n.x) || !isNum(n.y)) e.push('Node ' + (i + 1) + ': enter both coordinates.'); });
    const used = new Uint8Array(nodes.length);
    members.forEach(function (m, k) {
      const t = 'Member ' + (k + 1) + ': ';
      if (!(m.i >= 0 && m.i < nodes.length) || !(m.j >= 0 && m.j < nodes.length)) { e.push(t + 'node numbers must refer to existing nodes.'); return; }
      if (m.i === m.j) { e.push(t + 'start and end node must be different.'); return; }
      used[m.i] = used[m.j] = 1;
      const a = nodes[m.i], b = nodes[m.j];
      if (isNum(a.x) && isNum(b.x) && Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) e.push(t + 'has zero length (its nodes are at the same point).');
      if (!(m.E > 0) || !(m.A > 0) || !(m.I > 0)) e.push(t + 'its section needs positive E, A and I.');
    });
    nodes.forEach(function (n, i) { if (!used[i] && members.length) e.push('Node ' + (i + 1) + ' is not connected to any member.'); });
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      if (Math.abs(nodes[i].x - nodes[j].x) < 1e-9 && Math.abs(nodes[i].y - nodes[j].y) < 1e-9) e.push('Nodes ' + (i + 1) + ' and ' + (j + 1) + ' are at the same position.');
    }
    if (!nodes.some(function (n) { return n.rx || n.ry || n.rz; })) e.push('Add at least one support (a node with a restraint).');
    (model.memberLoads || []).forEach(function (ld) {
      const m = members[ld.m];
      if (!m) { e.push('A member load refers to a member that does not exist.'); return; }
      const L = Math.hypot(nodes[m.j].x - nodes[m.i].x, nodes[m.j].y - nodes[m.i].y);
      const bad = function (x) { return !isNum(x) || x < -1e-9 || x > L + 1e-9; };
      if (ld.kind === 'point' && bad(ld.a)) e.push('Load on member ' + (ld.m + 1) + ': position must be between 0 and ' + L.toFixed(3) + ' m.');
      if (ld.kind === 'dist' && (bad(ld.a) || bad(ld.b) || ld.b - ld.a <= 1e-9)) e.push('Distributed load on member ' + (ld.m + 1) + ': need 0 ≤ start < end ≤ ' + L.toFixed(3) + ' m.');
    });
    (model.nodeLoads || []).forEach(function (ld) { if (!(ld.n >= 0 && ld.n < nodes.length)) e.push('A node load refers to a node that does not exist.'); });
    return e;
  }

  function analyze(model, opts) {
    opts = opts || {};
    const errors = validate(model);
    if (errors.length) return { ok: false, errors: errors };
    const nodes = model.nodes, members = model.members;
    const nn = nodes.length, nd = 3 * nn;
    const K = new Float64Array(nd * nd), F = new Float64Array(nd);
    const nodeLoads = model.nodeLoads || [], memberLoads = model.memberLoads || [];

    // ---- members ------------------------------------------------------------
    const mem = members.map(function (m, k) {
      const a = nodes[m.i], b = nodes[m.j];
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy), c = dx / L, s = dy / L;
      const loads = { pts: [], dists: [] };
      memberLoads.forEach(function (ld) {
        if (ld.m !== k) return;
        const toLocal = function (gx, gy) { return ld.frame === 'local' ? [gx, gy] : [gx * c + gy * s, -gx * s + gy * c]; };
        if (ld.kind === 'point') {
          const p = toLocal(ld.Px || 0, ld.Py || 0);
          loads.pts.push({ a: Math.min(L, Math.max(0, ld.a)), px: p[0], py: p[1] });
        } else {
          const q1 = toLocal(ld.qx1 || 0, ld.qy1 || 0), q2 = toLocal(ld.qx2 || 0, ld.qy2 || 0);
          loads.dists.push({ a: Math.max(0, ld.a), b: Math.min(L, ld.b), qx1: q1[0], qy1: q1[1], qx2: q2[0], qy2: q2[1] });
        }
      });
      const fe = [0, 0, 0, 0, 0, 0];
      loads.pts.forEach(function (p) { addPointFE(fe, L, p.a, p.px, p.py); });
      loads.dists.forEach(function (q) { addDistFE(fe, L, q.a, q.b, q.qx1, q.qy1, q.qx2, q.qy2); });
      const rel = [];
      if (m.relI) rel.push(2);
      if (m.relJ) rel.push(5);
      const cd = condense(localK(m.E, m.A, m.I, L), fe, rel);
      const T = [
        [c, s, 0, 0, 0, 0], [-s, c, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0],
        [0, 0, 0, c, s, 0], [0, 0, 0, -s, c, 0], [0, 0, 0, 0, 0, 1]
      ];
      const dofs = [3 * m.i, 3 * m.i + 1, 3 * m.i + 2, 3 * m.j, 3 * m.j + 1, 3 * m.j + 2];
      // global stiffness kg = Tᵀ k T, global loads Tᵀ fe
      const kT = cd.K.map(function (row) { return [0, 1, 2, 3, 4, 5].map(function (j) { let s2 = 0; for (let r = 0; r < 6; r++) s2 += row[r] * T[r][j]; return s2; }); });
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) {
          let v = 0;
          for (let r = 0; r < 6; r++) v += T[r][i] * kT[r][j];
          K[dofs[i] * nd + dofs[j]] += v;
        }
        let f = 0;
        for (let r = 0; r < 6; r++) f += T[r][i] * cd.fe[r];
        F[dofs[i]] += f;
      }
      return { k: k, i: m.i, j: m.j, L: L, c: c, s: s, E: m.E, A: m.A, I: m.I, T: T, dofs: dofs, cd: cd, fe: fe, loads: loads, relI: !!m.relI, relJ: !!m.relJ };
    });

    nodeLoads.forEach(function (ld) {
      F[3 * ld.n] += ld.Fx || 0; F[3 * ld.n + 1] += ld.Fy || 0; F[3 * ld.n + 2] += ld.Mz || 0;
    });

    // ---- restraints ----------------------------------------------------------
    let maxDiag = 0;
    for (let i = 0; i < nd; i++) maxDiag = Math.max(maxDiag, Math.abs(K[i * nd + i]));
    const fixed = new Uint8Array(nd), auto = new Uint8Array(nd);
    nodes.forEach(function (n, i) { if (n.rx) fixed[3 * i] = 1; if (n.ry) fixed[3 * i + 1] = 1; if (n.rz) fixed[3 * i + 2] = 1; });
    for (let i = 0; i < nn; i++) {
      const g = 3 * i + 2;
      if (!fixed[g] && Math.abs(K[g * nd + g]) <= 1e-12 * maxDiag) {
        if (Math.abs(F[g]) > 1e-9) return { ok: false, errors: ['A moment is applied at node ' + (i + 1) + ', but every member end there is pinned, so nothing can resist it.'] };
        fixed[g] = 1; auto[g] = 1;   // joint rotation not defined (pinned joint) — not a real support
      }
    }

    // ---- solve ------------------------------------------------------------------
    const free = [];
    for (let i = 0; i < nd; i++) if (!fixed[i]) free.push(i);
    const nf = free.length;
    const d = new Float64Array(nd);
    if (nf) {
      const A = new Float64Array(nf * nf), b = new Float64Array(nf), sc = new Float64Array(nf);
      for (let r = 0; r < nf; r++) {
        const dii = K[free[r] * nd + free[r]];
        if (!(dii > 0)) return { ok: false, errors: [unstableMsg(free[r])] };
        sc[r] = 1 / Math.sqrt(dii);
      }
      for (let r = 0; r < nf; r++) {
        for (let c2 = 0; c2 < nf; c2++) A[r * nf + c2] = K[free[r] * nd + free[c2]] * sc[r] * sc[c2];
        b[r] = F[free[r]] * sc[r];
      }
      const perm = [];
      for (let r = 0; r < nf; r++) perm.push(r);
      for (let k = 0; k < nf; k++) {
        let p = k, best = Math.abs(A[k * nf + k]);
        for (let r = k + 1; r < nf; r++) { const v = Math.abs(A[r * nf + k]); if (v > best) { best = v; p = r; } }
        if (best < 1e-10) return { ok: false, errors: [unstableMsg(free[perm[k]])] };
        if (p !== k) {
          for (let c2 = 0; c2 < nf; c2++) { const t = A[k * nf + c2]; A[k * nf + c2] = A[p * nf + c2]; A[p * nf + c2] = t; }
          const tb = b[k]; b[k] = b[p]; b[p] = tb;
          const tp = perm[k]; perm[k] = perm[p]; perm[p] = tp;
        }
        const piv = A[k * nf + k];
        for (let r = k + 1; r < nf; r++) {
          const f = A[r * nf + k] / piv;
          if (!f) continue;
          for (let c2 = k; c2 < nf; c2++) A[r * nf + c2] -= f * A[k * nf + c2];
          b[r] -= f * b[k];
        }
      }
      const x = new Float64Array(nf);
      for (let r = nf - 1; r >= 0; r--) {
        let s2 = b[r];
        for (let c2 = r + 1; c2 < nf; c2++) s2 -= A[r * nf + c2] * x[c2];
        x[r] = s2 / A[r * nf + r];
      }
      for (let r = 0; r < nf; r++) d[free[r]] = x[r] * sc[r];
      let big = 0, span = 1;
      nodes.forEach(function (n) { span = Math.max(span, Math.abs(n.x), Math.abs(n.y)); });
      for (let i = 0; i < nd; i++) big = Math.max(big, Math.abs(d[i]));
      if (big > 1e4 * span) return { ok: false, errors: ['The structure is unstable or nearly so (displacements are unrealistically large). Check supports, hinges and truss bracing.'] };
    }
    function unstableMsg(g) {
      const n = Math.floor(g / 3) + 1, dir = ['horizontal movement', 'vertical movement', 'rotation'][g % 3];
      return 'The structure is unstable (a mechanism): nothing resists ' + dir + ' at or near node ' + n + '. Add supports, members or bracing, or remove hinges.';
    }

    // ---- reactions ---------------------------------------------------------------
    const reactions = [];
    nodes.forEach(function (n, i) {
      if (!(n.rx || n.ry || n.rz)) return;
      const r = { node: i, Rx: 0, Ry: 0, Mz: 0, rx: !!n.rx, ry: !!n.ry, rz: !!n.rz };
      ['Rx', 'Ry', 'Mz'].forEach(function (key, q) {
        const g = 3 * i + q;
        if (!fixed[g] || auto[g]) return;
        let v = -F[g];
        for (let j = 0; j < nd; j++) v += K[g * nd + j] * d[j];
        r[key] = v;
      });
      reactions.push(r);
    });

    // ---- member results ------------------------------------------------------------
    const memberResults = mem.map(function (m) { return memberResult(m, d, opts.samples || 48); });

    // equilibrium check
    let sx = 0, sy = 0;
    reactions.forEach(function (r) { sx += r.Rx; sy += r.Ry; });
    nodeLoads.forEach(function (ld) { sx += ld.Fx || 0; sy += ld.Fy || 0; });
    mem.forEach(function (m) {
      const add = function (px, py) { sx += px * m.c - py * m.s; sy += px * m.s + py * m.c; };
      m.loads.pts.forEach(function (p) { add(p.px, p.py); });
      m.loads.dists.forEach(function (q) { const l = q.b - q.a; add((q.qx1 + q.qx2) / 2 * l, (q.qy1 + q.qy2) / 2 * l); });
    });

    // static indeterminacy (for information)
    let unknowns = 0, eqs = 0;
    mem.forEach(function (m) { unknowns += Math.max(1, 3 - (m.relI ? 1 : 0) - (m.relJ ? 1 : 0)); });
    for (let g = 0; g < nd; g++) { if (fixed[g] && !auto[g]) unknowns++; if (!auto[g]) eqs++; }

    const disp = nodes.map(function (n, i) { return { ux: d[3 * i], uy: d[3 * i + 1], rz: auto[3 * i + 2] ? null : d[3 * i + 2] }; });
    return {
      ok: true, nodes: nodes, members: memberResults, reactions: reactions, disp: disp,
      equilibrium: { Fx: sx, Fy: sy }, indeterminacy: unknowns - eqs
    };
  }

  function memberResult(m, d, nSamp) {
    // local end displacements
    const dg = m.dofs.map(function (g) { return d[g]; });
    const dl = m.T.map(function (row) { let s = 0; for (let k = 0; k < 6; k++) s += row[k] * dg[k]; return s; });
    // recover released rotations
    if (m.cd.rel.length) {
      const rel = m.cd.rel, Kf = m.cd.Kfull, fe = m.cd.feFull;
      const keep = [0, 1, 2, 3, 4, 5].filter(function (i) { return rel.indexOf(i) < 0; });
      const rhs = rel.map(function (r) { let s = fe[r]; keep.forEach(function (c) { s -= Kf[r][c] * dl[c]; }); return s; });
      rel.forEach(function (r, a) { let s = 0; rel.forEach(function (_, b) { s += m.cd.Ri[a][b] * rhs[b]; }); dl[r] = s; });
    }
    const Kl = localK(m.E, m.A, m.I, m.L);
    const p = [0, 1, 2, 3, 4, 5].map(function (i) { let s = -m.fe[i]; for (let k = 0; k < 6; k++) s += Kl[i][k] * dl[k]; return s; });

    const L = m.L, pts = m.loads.pts, dists = m.loads.dists;
    const tol = 1e-9 * Math.max(1, L);
    function forces(x, side) {
      const lim = side < 0 ? x - tol : x + tol;
      let N = -p[0], V = p[1], M = p[1] * x - p[2];
      pts.forEach(function (q) { if (q.a <= lim) { N -= q.px; V += q.py; M += q.py * (x - q.a); } });
      dists.forEach(function (q) {
        if (x <= q.a) return;
        const t = Math.min(x, q.b) - q.a, ly = q.b - q.a;
        const ky = (q.qy2 - q.qy1) / ly, kx = (q.qx2 - q.qx1) / ly, xa = x - q.a;
        N -= q.qx1 * t + kx * t * t / 2;
        V += q.qy1 * t + ky * t * t / 2;
        M += xa * (q.qy1 * t + ky * t * t / 2) - (q.qy1 * t * t / 2 + ky * t * t * t / 3);
      });
      return { N: N, V: V, M: M };
    }

    // sample stations (with both sides of every point load)
    const keys = [0, L];
    pts.forEach(function (q) { keys.push(q.a); });
    dists.forEach(function (q) { keys.push(q.a, q.b); });
    let xsU = [];
    for (let i = 0; i <= nSamp; i++) xsU.push(L * i / nSamp);
    xsU = xsU.concat(keys).sort(function (a, b) { return a - b; });
    const xs = [], N = [], V = [], M = [];
    let prev = -1;
    xsU.forEach(function (x) {
      if (Math.abs(x - prev) <= tol) return;
      prev = x;
      const isKey = keys.some(function (k) { return Math.abs(k - x) <= tol; }) && x > tol && x < L - tol;
      if (isKey) {
        const a = forces(x, -1), b = forces(x, 1);
        xs.push(x, x); N.push(a.N, b.N); V.push(a.V, b.V); M.push(a.M, b.M);
      } else {
        const f = forces(x, x >= L - tol ? -1 : 1);
        xs.push(x); N.push(f.N); V.push(f.V); M.push(f.M);
      }
    });

    // deflection: chord + double integration of M/EI (exact for Euler–Bernoulli)
    const EI = m.E * m.I;
    const n = xs.length;
    const w0 = new Float64Array(n);
    let slope = 0;
    for (let i = 1; i < n; i++) {
      const h = xs[i] - xs[i - 1];
      if (h <= 0) { w0[i] = w0[i - 1]; continue; }
      const k0 = M[i - 1] / EI, k1 = M[i] / EI;
      w0[i] = w0[i - 1] + slope * h + h * h * (2 * k0 + k1) / 6;
      slope += h * (k0 + k1) / 2;
    }
    const wL = w0[n - 1];
    const u = [], v = [], gx = [], gy = [], rel = [];
    for (let i = 0; i < n; i++) {
      const t = xs[i] / L;
      const ul = dl[0] + (dl[3] - dl[0]) * t;
      const wrel = w0[i] - wL * t;           // deflection relative to the chord
      const vl = dl[1] + (dl[4] - dl[1]) * t + wrel;
      u.push(ul); v.push(vl); rel.push(wrel);
      gx.push(ul * m.c - vl * m.s); gy.push(ul * m.s + vl * m.c);
    }

    const ext = function (arr) {
      let iMax = 0, iMin = 0;
      for (let i = 1; i < arr.length; i++) { if (arr[i] > arr[iMax]) iMax = i; if (arr[i] < arr[iMin]) iMin = i; }
      return { max: arr[iMax], xMax: xs[iMax], min: arr[iMin], xMin: xs[iMin] };
    };
    let relMax = 0, relX = 0, dispMax = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(rel[i]) > Math.abs(relMax)) { relMax = rel[i]; relX = xs[i]; }
      dispMax = Math.max(dispMax, Math.hypot(gx[i], gy[i]));
    }
    return {
      index: m.k, i: m.i, j: m.j, L: L, c: m.c, s: m.s, relI: m.relI, relJ: m.relJ,
      endForces: p, localDisp: dl,
      x: xs, N: N, V: V, M: M, ux: gx, uy: gy, vLocal: v, vRel: rel,
      eN: ext(N), eV: ext(V), eM: ext(M),
      relDefl: { v: relMax, x: relX }, dispMax: dispMax,
      forcesAt: forces
    };
  }

  const api = { analyze: analyze };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FrameSolver = api;
})(typeof window !== 'undefined' ? window : this);
