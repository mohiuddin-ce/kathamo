/*!
 * SVG drawing for 2D frames, trusses and columns: model with loads & reactions,
 * N / V / M diagrams drawn along each member, deflected shape, column cross-section.
 */
(function (global) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const fmt = function (v, n) { return Draw.fmt(v, n); };
  const trim = function (v, n) { return Draw.trim(v, n); };

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function txt(parent, x, y, s, cls, anchor, extra) {
    const t = el('text', Object.assign({ x: x, y: y, class: cls || '', 'text-anchor': anchor || 'middle' }, extra || {}), parent);
    t.textContent = s;
    return t;
  }
  function clear(svg) { while (svg.firstChild) svg.removeChild(svg.firstChild); }
  function Placer() { this.b = []; }
  Placer.prototype.fits = function (x, y, w, h, anchor) {
    const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    const b = { x0: x0 - 2, x1: x0 + w + 2, y0: y - h, y1: y + 3 };
    for (let i = 0; i < this.b.length; i++) { const o = this.b[i]; if (b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) return false; }
    this.b.push(b); return true;
  };
  function arrow(g, x1, y1, x2, y2, cls, head) {
    el('line', { x1: x1, y1: y1, x2: x2, y2: y2, class: cls || 'ld-line' }, g);
    const ang = Math.atan2(y2 - y1, x2 - x1), s = head || 9;
    el('polygon', { points: [x2, y2, x2 - s * Math.cos(ang - 0.4), y2 - s * Math.sin(ang - 0.4), x2 - s * Math.cos(ang + 0.4), y2 - s * Math.sin(ang + 0.4)].join(','), class: 'head' }, g);
  }

  /** Fit the model into the SVG; returns world→screen mapping. */
  function fit(svg, nodes, pad, minH, maxH, top) {
    top = top || 0;
    const W = Math.max(340, Math.round(svg.getBoundingClientRect().width || 900));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    nodes.forEach(function (n) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); });
    if (!isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
    let bw = x1 - x0, bh = y1 - y0;
    const span = Math.max(bw, bh, 1e-6);
    if (bw < span * 0.05) bw = span * 0.05;
    if (bh < span * 0.05) bh = span * 0.05;
    const availW = W - 2 * pad;
    let scale = availW / bw;
    let H = bh * scale + 2 * pad + top;
    const cap = maxH || Math.max(420, W * 0.75);
    if (H > cap) { scale = (cap - 2 * pad - top) / bh; H = cap; }
    H = Math.max(minH || 260, H);
    const ox = (W - (x1 - x0) * scale) / 2, oy = top + (H - top + (y1 - y0) * scale) / 2;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    return {
      W: W, H: H, scale: scale,
      P: function (x, y) { return [ox + (x - x0) * scale, oy - (y - y0) * scale]; }
    };
  }

  function memberGeom(nodes, m) {
    const a = nodes[m.i], b = nodes[m.j];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    return { a: a, b: b, L: L, c: (b.x - a.x) / L, s: (b.y - a.y) / L };
  }

  // direction (screen) of a user load: gy = down, gx = right, perp = local −y
  function loadDir(dir, g) {
    if (dir === 'gx') return [1, 0];
    if (dir === 'perp') return [g.s, g.c];
    return [0, 1];
  }

  function awayVector(nodes, members, i) {
    let ax = 0, ay = 0;
    members.forEach(function (m) {
      let o = -1;
      if (m.i === i) o = m.j; else if (m.j === i) o = m.i;
      if (o < 0 || !nodes[o]) return;
      const dx = nodes[o].x - nodes[i].x, dy = nodes[o].y - nodes[i].y, l = Math.hypot(dx, dy) || 1;
      ax += dx / l; ay += dy / l;
    });
    // screen coordinates (y down); away = opposite of members
    const l = Math.hypot(ax, ay);
    if (l < 1e-6) return [0, 1];
    return [-ax / l, ay / l];
  }

  function supportGlyph(g, px, py, flags, away) {
    const rx = flags[0], ry = flags[1], rz = flags[2];
    let ang; // angle of "down" glyph rotation in degrees
    const snap = function () {
      const a = Math.atan2(away[1], away[0]) * 180 / Math.PI; // 90 = down
      return Math.round((a - 90) / 90) * 90;
    };
    const grp = el('g', { class: 'sup-glyph' }, g);
    let kind;
    if (rx && ry && rz) { kind = 'fixed'; ang = snap(); }
    else if (rx && ry) { kind = 'pin'; ang = snap(); }
    else if (ry && !rx && !rz) { kind = 'roller'; ang = away[1] < -0.7 ? 180 : 0; }
    else if (rx && !ry && !rz) { kind = 'roller'; ang = away[0] >= 0 ? -90 : 90; }
    else { kind = 'custom'; ang = 0; }
    grp.setAttribute('transform', 'translate(' + px + ' ' + py + ') rotate(' + ang + ')');
    const hatch = function (y, w) {
      el('line', { x1: -w, y1: y, x2: w, y2: y, class: 'ground' }, grp);
      for (let x = -w + 4; x <= w; x += 7) el('line', { x1: x, y1: y, x2: x - 6, y2: y + 7, class: 'hatch' }, grp);
    };
    if (kind === 'fixed') { hatch(0, 20); }
    else if (kind === 'pin') { el('polygon', { points: '0,0 -12,20 12,20', class: 'support' }, grp); hatch(20, 18); }
    else if (kind === 'roller') {
      el('polygon', { points: '0,0 -11,15 11,15', class: 'support' }, grp);
      el('circle', { cx: -6, cy: 19, r: 4, class: 'support' }, grp);
      el('circle', { cx: 6, cy: 19, r: 4, class: 'support' }, grp);
      hatch(23, 18);
    } else {
      el('rect', { x: -9, y: 0, width: 18, height: 14, class: 'support fixed-block' }, grp);
      const s = (rx ? 'x' : '') + (ry ? 'y' : '') + (rz ? 'θ' : '');
      txt(g, px, py + 28, 'restr. ' + s, 'dim-txt');
    }
  }

  // ---------------------------------------------------------------------------
  // Model with loads and reactions
  // ---------------------------------------------------------------------------
  function structure(svg, d) {
    clear(svg);
    const nodes = d.nodes, members = d.members;
    if (!nodes.length) { svg.setAttribute('viewBox', '0 0 600 120'); txt(svg, 300, 64, 'Add nodes and members to see the structure here.', 'plot-note'); return; }
    const F = fit(svg, nodes, 90, 280);
    const P = F.P;
    const gM = el('g', {}, svg), gL = el('g', {}, svg), gS = el('g', {}, svg), gT = el('g', {}, svg);
    const placer = new Placer();

    members.forEach(function (m, k) {
      if (!nodes[m.i] || !nodes[m.j]) return;
      const a = P(nodes[m.i].x, nodes[m.i].y), b = P(nodes[m.j].x, nodes[m.j].y);
      el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: m.type === 'truss' ? 'mem truss' : 'mem' }, gM);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      if (m.type !== 'truss') {
        if (m.relI) el('circle', { cx: a[0] + ux * 11, cy: a[1] + uy * 11, r: 4.5, class: 'hinge' }, gM);
        if (m.relJ) el('circle', { cx: b[0] - ux * 11, cy: b[1] - uy * 11, r: 4.5, class: 'hinge' }, gM);
      }
      if (d.labels !== false) {
        const mx = (a[0] + b[0]) / 2 - uy * 13, my = (a[1] + b[1]) / 2 + ux * 13 + 4;
        txt(gT, mx, my, 'M' + (k + 1), 'mem-label');
      }
    });

    // loads
    const ptLen = 46;
    let wmax = 0;
    d.loads.forEach(function (l) { if (l.type === 'mdist') wmax = Math.max(wmax, Math.abs(l.w1), Math.abs(l.w2)); });
    if (!wmax) wmax = 1;
    d.loads.forEach(function (l) {
      const g = el('g', { class: 'case-' + l.case + (l._sw ? ' sw' : '') }, gL);
      if (l.type === 'node') {
        const n = nodes[l.node]; if (!n) return;
        const p = P(n.x, n.y);
        if (l.Fx) { const s = l.Fx > 0 ? 1 : -1; arrow(g, p[0] - s * (ptLen + 8), p[1], p[0] - s * 8, p[1], 'ld-line thick', 10); txt(g, p[0] - s * (ptLen + 12), p[1] - 6, trim(Math.abs(l.Fx)) + ' kN', 'lbl case-txt bold', s > 0 ? 'end' : 'start'); }
        if (l.Fy) { const s = l.Fy > 0 ? 1 : -1; arrow(g, p[0], p[1] - s * (ptLen + 8), p[0], p[1] - s * 8, 'ld-line thick', 10); txt(g, p[0] + 6, p[1] - s * (ptLen + 10), trim(Math.abs(l.Fy)) + ' kN', 'lbl case-txt bold', 'start'); }
        if (l.M) {
          const r = 20, cw = l.M > 0;
          el('path', { d: 'M ' + (p[0] - r) + ' ' + p[1] + ' A ' + r + ' ' + r + ' 0 0 1 ' + (p[0] + r) + ' ' + p[1], class: 'ld-line thick', fill: 'none' }, g);
          const hx = cw ? p[0] + r : p[0] - r;
          el('polygon', { points: [hx, p[1] + 3, hx - 5, p[1] - 6, hx + 5, p[1] - 6].join(','), class: 'head' }, g);
          txt(g, p[0], p[1] - r - 6, trim(Math.abs(l.M)) + ' kN·m ' + (cw ? '↻' : '↺'), 'lbl case-txt bold');
        }
        return;
      }
      const m = members[l.member]; if (!m || !nodes[m.i] || !nodes[m.j]) return;
      const gm = memberGeom(nodes, m);
      const at = function (x) { const t = gm.L ? x / gm.L : 0; return P(gm.a.x + (gm.b.x - gm.a.x) * t, gm.a.y + (gm.b.y - gm.a.y) * t); };
      const u = loadDir(l.dir, gm);
      if (l.type === 'mpoint') {
        const p = at(l.a), s = l.P >= 0 ? 1 : -1;
        arrow(g, p[0] - u[0] * s * ptLen, p[1] - u[1] * s * ptLen, p[0] - u[0] * s * 3, p[1] - u[1] * s * 3, 'ld-line thick', 10);
        const lx = p[0] - u[0] * s * (ptLen + 10), ly = p[1] - u[1] * s * (ptLen + 10) + 4;
        const label = trim(Math.abs(l.P)) + ' kN';
        placer.fits(lx, ly, label.length * 7, 13, 'middle');
        txt(g, lx, ly, label, 'lbl case-txt bold');
      } else {
        const n = Math.max(3, Math.round(((l.b - l.a) * F.scale) / 26) + 1);
        const tails = [];
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1), x = l.a + (l.b - l.a) * t, w = l.w1 + (l.w2 - l.w1) * t;
          const h = Math.abs(w) < 1e-12 ? 0 : 8 + 26 * Math.abs(w) / wmax;
          const p = at(x), s = w >= 0 ? 1 : -1;
          // tails always on the side the load comes from (for positive w)
          const tx = p[0] - u[0] * h * (w >= 0 ? 1 : -1) * s, ty = p[1] - u[1] * h * (w >= 0 ? 1 : -1) * s;
          tails.push([p[0] - u[0] * h, p[1] - u[1] * h]);
          if (h > 7) {
            if (w >= 0) arrow(g, tx, ty, p[0] - u[0] * 2, p[1] - u[1] * 2, 'ld-line thin', 6);
            else arrow(g, p[0] - u[0] * 2, p[1] - u[1] * 2, p[0] - u[0] * h, p[1] - u[1] * h, 'ld-line thin', 6);
          }
        }
        const pa = at(l.a), pb = at(l.b);
        el('polygon', { points: [pa[0], pa[1]].concat([].concat.apply([], tails), [pb[0], pb[1]]).join(','), class: 'dist-fill' }, g);
        el('polyline', { points: [].concat.apply([], tails).join(','), class: 'ld-line', fill: 'none' }, g);
        const mid = tails[Math.floor(tails.length / 2)];
        const label = (Math.abs(l.w1 - l.w2) < 1e-12 ? trim(l.w1) : trim(l.w1) + '→' + trim(l.w2)) + ' kN/m';
        const lx = mid[0] - u[0] * 10, ly = mid[1] - u[1] * 10 - (Math.abs(u[1]) > 0.5 ? 2 : 0);
        if (placer.fits(lx, ly, label.length * 6.6, 13, 'middle')) txt(g, lx, ly, label, 'lbl case-txt');
      }
    });

    // nodes & supports
    nodes.forEach(function (n, i) {
      const p = P(n.x, n.y);
      const flags = [n.rx ? 1 : 0, n.ry ? 1 : 0, n.rz ? 1 : 0];
      if (flags[0] || flags[1] || flags[2]) supportGlyph(gS, p[0], p[1], flags, awayVector(nodes, members, i));
      el('circle', { cx: p[0], cy: p[1], r: 3.4, class: 'node-dot' }, gS);
      if (d.labels !== false) txt(gT, p[0] - 9, p[1] - 8, String(i + 1), 'node-label', 'end');
    });

    // reactions
    (d.reactions || []).forEach(function (r) {
      const n = nodes[r.node]; if (!n) return;
      const p = P(n.x, n.y), away = awayVector(nodes, members, r.node);
      const lines = [];
      if (r.rx) lines.push('Rx = ' + fmt(Math.abs(r.Rx)) + ' kN ' + (r.Rx >= 0 ? '→' : '←'));
      if (r.ry) lines.push('Ry = ' + fmt(Math.abs(r.Ry)) + ' kN ' + (r.Ry >= 0 ? '↑' : '↓'));
      if (r.rz) lines.push('M = ' + fmt(Math.abs(r.Mz)) + ' kN·m ' + (r.Mz >= 0 ? '↺' : '↻'));
      const vert = Math.abs(away[1]) >= 0.3;
      let bx = vert ? p[0] : p[0] + away[0] * 44, by = vert ? (away[1] > 0 ? p[1] + 54 : p[1] - 40 - 14 * (lines.length - 1)) : p[1] + away[1] * 44;
      const anchor = vert ? 'middle' : away[0] > 0 ? 'start' : 'end';
      if (by > F.H - 10 - 14 * (lines.length - 1)) by = F.H - 10 - 14 * (lines.length - 1);
      const tw = Math.max.apply(null, lines.map(function (s) { return s.length * 6.9; }));
      if (anchor === 'end' && bx - tw < 6) bx = 6 + tw;
      if (anchor === 'start' && bx + tw > F.W - 6) bx = F.W - 6 - tw;
      if (anchor === 'middle') bx = Math.min(Math.max(bx, 6 + tw / 2), F.W - 6 - tw / 2);
      if (by < 16) by = 16;
      lines.forEach(function (s, k) { txt(gT, bx, by + k * 14, s, 'lbl react-txt' + (k === 0 ? ' bold' : ''), anchor); });
    });
  }

  // ---------------------------------------------------------------------------
  // N / V / M diagrams and deflected shape
  // ---------------------------------------------------------------------------
  function diagram(svg, d) {
    clear(svg);
    const nodes = d.nodes, res = d.res, kind = d.kind;
    const F = fit(svg, nodes, 80, 280, 0, 34);
    const P = F.P;
    const gBase = el('g', {}, svg), gD = el('g', {}, svg), gT = el('g', {}, svg);
    const placer = new Placer();
    const key = kind === 'N' ? 'N' : kind === 'V' ? 'V' : 'M';

    res.members.forEach(function (m) {
      const a = P(nodes[m.i].x, nodes[m.i].y), b = P(nodes[m.j].x, nodes[m.j].y);
      el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: kind === 'D' ? 'mem ghost' : 'mem base' }, gBase);
    });
    nodes.forEach(function (n) {
      if (n.rx || n.ry || n.rz) { const p = P(n.x, n.y); el('rect', { x: p[0] - 4, y: p[1] - 4, width: 8, height: 8, class: 'node-sup' }, gBase); }
    });

    if (kind === 'D') {
      let maxD = 0;
      res.members.forEach(function (m) { for (let i = 0; i < m.x.length; i++) maxD = Math.max(maxD, Math.hypot(m.ux[i], m.uy[i])); });
      const k = maxD > 0 ? Math.min(46, F.H * 0.12) / maxD : 0;
      res.members.forEach(function (m) {
        const pts = [];
        for (let i = 0; i < m.x.length; i++) {
          const t = m.x[i] / m.L;
          const wx = nodes[m.i].x + (nodes[m.j].x - nodes[m.i].x) * t, wy = nodes[m.i].y + (nodes[m.j].y - nodes[m.i].y) * t;
          const p = P(wx, wy);
          pts.push((p[0] + m.ux[i] * k).toFixed(2) + ',' + (p[1] - m.uy[i] * k).toFixed(2));
        }
        el('polyline', { points: pts.join(' '), class: 'defl-line' }, gD);
      });
      // label node displacements (largest first)
      const order = res.disp.map(function (u, i) { return { i: i, v: Math.hypot(u.ux, u.uy) }; }).sort(function (a, b) { return b.v - a.v; });
      order.forEach(function (o, r) {
        if (o.v < 1e-9 || r > 8) return;
        const n = nodes[o.i], u = res.disp[o.i], p = P(n.x, n.y);
        const px = p[0] + u.ux * k, py = p[1] - u.uy * k;
        const s = fmt(o.v * 1000, 2) + ' mm';
        if (placer.fits(px + 6, py - 6, s.length * 7, 13, 'start')) {
          el('circle', { cx: px, cy: py, r: 3, class: 'dot' }, gT);
          txt(gT, px + 6, py - 6, s, 'val' + (r === 0 ? ' bold' : ''), 'start');
        }
      });
      txt(svg, 10, 18, d.title, 'plot-title', 'start');
      txt(svg, 10, 36, (d.note ? d.note + ' · ' : '') + 'exaggerated ×' + (k > 0 ? trim(k / F.scale, 0) : '0') + ', node values = total displacement', 'plot-note', 'start');
      return;
    }

    let maxV = 0;
    res.members.forEach(function (m) { m[key].forEach(function (v) { maxV = Math.max(maxV, Math.abs(v)); }); });
    if (maxV < 1e-6) {
      txt(svg, 10, 18, d.title, 'plot-title', 'start');
      txt(svg, 10, 36, key === 'N' ? 'No axial force in any member.' : key === 'V' ? 'No shear in any member (pin-jointed truss with joint loads only).' : 'No bending moment in any member (pin-jointed truss with joint loads only).', 'plot-note', 'start');
      return;
    }
    const k = Math.min(48, F.H * 0.13) / maxV;
    const sgn = key === 'M' ? -1 : 1;   // M drawn on the tension side

    res.members.forEach(function (m) {
      const A = nodes[m.i], B = nodes[m.j];
      const nx = -m.s, ny = -m.c;   // local +y in screen coordinates
      if (key === 'N') {
        // axial force: colour the member (blue tension / red compression) and label it once
        let lo = Infinity, hi = -Infinity;
        m.N.forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); });
        const pa = P(A.x, A.y), pb = P(B.x, B.y);
        const big = Math.abs(hi) >= Math.abs(lo) ? hi : lo;
        if (Math.abs(big) < 1e-6 * Math.max(1, maxV)) return;
        el('line', { x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], class: 'nline ' + (big >= 0 ? 'ten' : 'comp'), 'stroke-width': (2.5 + 7 * Math.abs(big) / maxV).toFixed(1) }, gD);
        const s = (hi - lo) <= 0.005 * Math.max(Math.abs(hi), Math.abs(lo)) ? fmt(big, 2) : fmt(m.N[0], 1) + ' … ' + fmt(m.N[m.N.length - 1], 1);
        const tries = [];
        [0.5, 0.32, 0.68].forEach(function (f) { tries.push([nx, ny, f], [-nx, -ny, f]); });
        for (let t = 0; t < tries.length; t++) {
          const dx = tries[t][0], dy = tries[t][1], f = tries[t][2];
          const mx = pa[0] + (pb[0] - pa[0]) * f, my = pa[1] + (pb[1] - pa[1]) * f;
          const anchor = Math.abs(dx) > 0.6 ? (dx > 0 ? 'start' : 'end') : 'middle';
          const lx = mx + dx * 9, ly = my + dy * 9 + 4 + (dy > 0.6 ? 6 : 0);
          if (placer.fits(lx, ly, s.length * 7, 13, anchor) || t === tries.length - 1) {
            txt(gT, lx, ly, s, 'val' + (Math.abs(big) >= 0.999 * maxV ? ' bold' : ''), anchor);
            break;
          }
        }
        return;
      }
      const base = function (x) { const t = x / m.L; return P(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t); };
      const ord = function (x, v) { const p = base(x); return [p[0] + nx * sgn * v * k, p[1] + ny * sgn * v * k]; };
      const xs = m.x, vs = m[key];
      const line = [];
      for (let i = 0; i < xs.length; i++) line.push(ord(xs[i], vs[i]));
      for (let i = 1; i < xs.length; i++) {
        if (xs[i] - xs[i - 1] <= 1e-12) continue;
        const v0 = vs[i - 1], v1 = vs[i];
        const segs = [];
        if (v0 * v1 < 0) {
          const xz = xs[i - 1] + (xs[i] - xs[i - 1]) * v0 / (v0 - v1);
          segs.push([xs[i - 1], v0, xz, 0], [xz, 0, xs[i], v1]);
        } else segs.push([xs[i - 1], v0, xs[i], v1]);
        segs.forEach(function (s) {
          const p0 = base(s[0]), p1 = base(s[2]), q1 = ord(s[2], s[3]), q0 = ord(s[0], s[1]);
          const pos = (s[1] + s[3]) >= 0;
          el('polygon', { points: [p0, p1, q1, q0].map(function (q) { return q[0].toFixed(2) + ',' + q[1].toFixed(2); }).join(' '), class: pos ? 'fill-a' : 'fill-b' }, gD);
        });
      }
      el('polyline', { points: line.map(function (q) { return q[0].toFixed(2) + ',' + q[1].toFixed(2); }).join(' '), class: 'curve' }, gD);
      // closing lines at the ends
      const e0 = base(xs[0]), e1 = base(xs[xs.length - 1]);
      el('line', { x1: e0[0], y1: e0[1], x2: line[0][0], y2: line[0][1], class: 'curve thin' }, gD);
      el('line', { x1: e1[0], y1: e1[1], x2: line[line.length - 1][0], y2: line[line.length - 1][1], class: 'curve thin' }, gD);

      // labels: extremes then end values
      const cand = [];
      let iMax = 0, iMin = 0;
      for (let i = 1; i < vs.length; i++) { if (vs[i] > vs[iMax]) iMax = i; if (vs[i] < vs[iMin]) iMin = i; }
      cand.push(iMax, iMin, 0, vs.length - 1);
      const seen = {};
      cand.forEach(function (i, r) {
        const v = vs[i];
        if (Math.abs(v) < 0.01 * maxV) return;
        const s = fmt(v, 2);
        if (seen[s + '@' + xs[i].toFixed(3)]) return;
        seen[s + '@' + xs[i].toFixed(3)] = 1;
        const q = ord(xs[i], v);
        const dir = Math.sign(sgn * v) || 1;
        const lx = q[0] + nx * dir * 10, ly = q[1] + ny * dir * 10 + 4;
        const anchor = Math.abs(nx) > 0.6 ? (nx * dir > 0 ? 'start' : 'end') : 'middle';
        if (placer.fits(lx, ly, s.length * 7, 13, anchor)) {
          txt(gT, lx, ly, s, 'val' + (r < 2 ? ' bold' : ''), anchor);
          el('circle', { cx: q[0], cy: q[1], r: 2.4, class: 'dot' }, gT);
        }
      });
    });
    txt(svg, 10, 18, d.title, 'plot-title', 'start');
    if (d.note) txt(svg, 10, 36, d.note, 'plot-note', 'start');
  }

  // ---------------------------------------------------------------------------
  // Column cross-section
  // ---------------------------------------------------------------------------
  function colSection(svg, c) {
    clear(svg);
    const SW = 340, SH = 380;
    svg.setAttribute('viewBox', '0 0 ' + SW + ' ' + SH);
    const s = Math.min(220 / c.b, 240 / c.h);
    const bw = c.b * s, hh = c.h * s, ox = (SW - bw) / 2 + 10, oy = 54;
    txt(svg, SW / 2, 20, c.title, 'sec-title');
    if (c.subtitle) txt(svg, SW / 2, 38, c.subtitle, 'sec-sub');
    el('rect', { x: ox, y: oy, width: bw, height: hh, class: 'concrete' }, svg);
    const cv = c.cover * s, ds = Math.max(1.6, c.dstir * s);
    el('rect', { x: ox + cv + ds / 2, y: oy + cv + ds / 2, width: bw - 2 * cv - ds, height: hh - 2 * cv - ds, rx: Math.max(3, 2 * c.dstir * s), class: 'stirrup', 'stroke-width': ds }, svg);
    const r = Math.max(2.5, c.db * s / 2);
    const in0 = c.cover + c.dstir + c.db / 2;
    c.layers.forEach(function (ly, li) {
      const k = ly.n;
      for (let i = 0; i < k; i++) {
        let xm;
        if (li === 0 || li === c.layers.length - 1) xm = k === 1 ? c.b / 2 : in0 + (c.b - 2 * in0) * i / (k - 1);
        else xm = i === 0 ? in0 : c.b - in0;
        el('circle', { cx: ox + xm * s, cy: oy + ly.y * s, r: r, class: 'bar bar-main' }, svg);
      }
    });
    const yb = oy + hh + 20;
    el('line', { x1: ox, y1: yb, x2: ox + bw, y2: yb, class: 'dim' }, svg);
    txt(svg, ox + bw / 2, yb + 15, 'b = ' + c.b + ' mm', 'dim-txt');
    const xl = ox - 20;
    el('line', { x1: xl, y1: oy, x2: xl, y2: oy + hh, class: 'dim' }, svg);
    txt(svg, xl - 6, oy + hh / 2, 'h = ' + c.h + ' (bending)', 'dim-txt', 'middle', { transform: 'rotate(-90 ' + (xl - 6) + ' ' + (oy + hh / 2) + ')' });
    txt(svg, SW / 2, yb + 36, c.barText, 'callout bold');
    txt(svg, SW / 2, yb + 54, c.tieText, 'callout stir-txt');
  }

  global.FrameDraw = { structure: structure, diagram: diagram, colSection: colSection };
})(window);
