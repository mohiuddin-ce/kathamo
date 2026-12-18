/*!
 * SVG drawing helpers: loading diagram, SFD / BMD / deflection plots,
 * cross-sections and a schematic reinforcement elevation.
 */
(function (global) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  // Figures are drawn at the element's real pixel width so text stays readable at any size.
  let W = 1000, ML = 70, MR = 70;
  function setWidth(svg) {
    const w = svg.getBoundingClientRect ? svg.getBoundingClientRect().width : 0;
    W = Math.max(340, Math.round(w || 1000));
    ML = MR = Math.round(Math.max(36, Math.min(70, W * 0.065)));
  }

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function txt(parent, x, y, str, cls, anchor, extra) {
    const t = el('text', Object.assign({ x: x, y: y, class: cls || '', 'text-anchor': anchor || 'middle' }, extra || {}), parent);
    t.textContent = str;
    return t;
  }
  function scaleX(L) { const w = W, ml = ML, mr = MR; return function (x) { return ml + (w - ml - mr) * x / L; }; }
  function clear(svg) { while (svg.firstChild) svg.removeChild(svg.firstChild); }
  function fmt(v, n) {
    if (!isFinite(v)) return '—';
    if (Math.abs(v) < 1e-9) v = 0;
    let s = v.toFixed(n === undefined ? 2 : n);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    return s;
  }
  function trim(v, n) { return String(parseFloat(fmt(v, n === undefined ? 3 : n))); }

  function arrowHead(g, x, y, ang, size, cls) {
    // ang: direction the arrow points (radians, SVG coordinates)
    size = size || 9;
    const a1 = ang + Math.PI - 0.4, a2 = ang + Math.PI + 0.4;
    el('polygon', {
      points: [x, y, x + size * Math.cos(a1), y + size * Math.sin(a1), x + size * Math.cos(a2), y + size * Math.sin(a2)].join(','),
      class: cls || 'head'
    }, g);
  }

  function hatch(g, x1, y1, x2, y2, dx, dy, n) {
    // short hatch lines along segment (x1,y1)-(x2,y2) offset by (dx,dy)
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
      el('line', { x1: x, y1: y, x2: x + dx, y2: y + dy, class: 'hatch' }, g);
    }
  }

  // simple label collision avoidance
  function Placer() { this.boxes = []; }
  Placer.prototype.fits = function (x, y, w, h, anchor) {
    const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    const b = { x0: x0 - 2, x1: x0 + w + 2, y0: y - h, y1: y + 3 };
    for (let i = 0; i < this.boxes.length; i++) {
      const o = this.boxes[i];
      if (b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) return false;
    }
    this.boxes.push(b);
    return true;
  };

  // ---------------------------------------------------------------------------
  // Loading diagram
  // ---------------------------------------------------------------------------
  function beam(svg, d) {
    clear(svg);
    setWidth(svg);
    const L = d.L;
    const X = scaleX(L);
    const dist = d.loads.filter(function (l) { return l.type === 'udl' || l.type === 'uvl'; });
    const points = d.loads.filter(function (l) { return l.type === 'point'; });
    const moments = d.loads.filter(function (l) { return l.type === 'moment'; });

    // stack distributed loads in levels so overlapping ones don't hide each other
    const sorted = dist.slice().sort(function (a, b) { return a.x1 - b.x1; });
    const levels = [];
    sorted.forEach(function (ld) {
      let lv = 0;
      while (levels[lv] && levels[lv].some(function (o) { return ld.x1 < o.x2 - 1e-9 && ld.x2 > o.x1 + 1e-9; })) lv++;
      (levels[lv] = levels[lv] || []).push(ld);
      ld._lv = lv;
    });
    let wmax = 0;
    dist.forEach(function (ld) {
      wmax = Math.max(wmax, Math.abs(ld.type === 'udl' ? ld.w : Math.max(Math.abs(ld.w1), Math.abs(ld.w2))));
    });
    if (!wmax) wmax = 1;

    const band = 64;
    const distH = levels.length * band;
    const ptLen = Math.max(56, distH + 30);
    const yTop = 34 + Math.max(ptLen, moments.length ? 46 : 0, 40);
    const yBot = yTop + 10;
    const H = yBot + 132;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);

    const gLoads = el('g', {}, svg);
    const placer = new Placer();

    // distributed loads
    dist.forEach(function (ld) {
      const g = el('g', { class: 'case-' + ld.case + (ld._sw ? ' sw' : '') }, gLoads);
      const yb = yTop - 3 - ld._lv * band;
      const w1 = ld.type === 'udl' ? ld.w : ld.w1, w2 = ld.type === 'udl' ? ld.w : ld.w2;
      const hgt = function (w) { return Math.abs(w) < 1e-12 ? 0 : 7 + 31 * Math.abs(w) / wmax; };
      const xa = X(ld.x1), xb = X(ld.x2), ha = hgt(w1), hb = hgt(w2);
      el('polygon', { points: [xa, yb, xa, yb - ha, xb, yb - hb, xb, yb].join(','), class: 'dist-fill' }, g);
      el('line', { x1: xa, y1: yb - ha, x2: xb, y2: yb - hb, class: 'ld-line' }, g);
      const n = Math.max(2, Math.round((xb - xa) / 26) + 1);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), x = xa + (xb - xa) * t;
        const w = w1 + (w2 - w1) * t, h = ha + (hb - ha) * t;
        if (h < 6) continue;
        const down = w >= 0;
        el('line', { x1: x, y1: yb - h, x2: x, y2: yb, class: 'ld-line thin' }, g);
        arrowHead(g, x, down ? yb : yb - h, down ? Math.PI / 2 : -Math.PI / 2, 6);
      }
      const label = (ld.type === 'udl' ? trim(ld.w) : trim(w1) + ' → ' + trim(w2)) + ' kN/m' + (ld._sw ? ' (self-wt)' : ' (' + ld.case + ')');
      const ly = yb - Math.max(ha, hb) - 5;
      // put the label where it is furthest from point-load arrows
      let lx = (xa + xb) / 2, bestGap = -1;
      [0.5, 0.25, 0.75, 0.15, 0.85].forEach(function (t) {
        const cx = xa + (xb - xa) * t;
        let gap = Infinity;
        points.concat(moments).forEach(function (p) { gap = Math.min(gap, Math.abs(X(p.x) - cx)); });
        if (gap > bestGap + 30) { bestGap = gap; lx = cx; }
      });
      placer.fits(lx, ly, label.length * 6.6, 13, 'middle');
      txt(g, lx, ly, label, 'lbl case-txt');
    });

    // point loads
    points.forEach(function (ld) {
      const g = el('g', { class: 'case-' + ld.case }, gLoads);
      const x = X(ld.x), y1 = yTop - ptLen, y2 = yTop - 2;
      el('line', { x1: x, y1: y1, x2: x, y2: y2, class: 'ld-line thick' }, g);
      if (ld.P >= 0) arrowHead(g, x, y2, Math.PI / 2, 11);
      else arrowHead(g, x, y1, -Math.PI / 2, 11);
      const label = trim(Math.abs(ld.P)) + ' kN (' + ld.case + ')';
      let ly = y1 - 6;
      if (!placer.fits(x, ly, label.length * 6.8, 13, 'middle')) ly -= 14;
      txt(g, x, ly, label, 'lbl case-txt bold');
    });

    // applied moments
    moments.forEach(function (ld) {
      const g = el('g', { class: 'case-' + ld.case }, gLoads);
      const x = X(ld.x), cy = yTop + 5, r = 22;
      el('path', { d: 'M ' + (x - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + cy, class: 'ld-line thick', fill: 'none' }, g);
      const cw = (ld.dir || 'cw') === 'cw';
      if (cw) arrowHead(g, x + r, cy + 2, Math.PI / 2, 10);
      else arrowHead(g, x - r, cy + 2, Math.PI / 2, 10);
      const label = trim(Math.abs(ld.M)) + ' kN·m ' + (cw ? '↻' : '↺') + ' (' + ld.case + ')';
      txt(g, x, cy - r - 6, label, 'lbl case-txt bold');
    });

    // beam body
    el('rect', { x: X(0), y: yTop, width: X(L) - X(0), height: 10, class: 'beam-body', rx: 1 }, svg);

    // supports
    const gS = el('g', {}, svg);
    d.supports.forEach(function (s) {
      const x = X(s.x);
      if (s.type === 'pin') {
        el('polygon', { points: [x, yBot, x - 14, yBot + 24, x + 14, yBot + 24].join(','), class: 'support' }, gS);
        el('line', { x1: x - 22, y1: yBot + 24, x2: x + 22, y2: yBot + 24, class: 'ground' }, gS);
        hatch(gS, x - 20, yBot + 24, x + 20, yBot + 24, -6, 7, 6);
      } else if (s.type === 'roller') {
        el('polygon', { points: [x, yBot, x - 13, yBot + 18, x + 13, yBot + 18].join(','), class: 'support' }, gS);
        el('circle', { cx: x - 7, cy: yBot + 23, r: 4.5, class: 'support' }, gS);
        el('circle', { cx: x + 7, cy: yBot + 23, r: 4.5, class: 'support' }, gS);
        el('line', { x1: x - 22, y1: yBot + 28, x2: x + 22, y2: yBot + 28, class: 'ground' }, gS);
        hatch(gS, x - 20, yBot + 28, x + 20, yBot + 28, -6, 7, 6);
      } else if (s.type === 'fixed') {
        const atLeft = s.x <= 1e-9 * L, atRight = s.x >= L * (1 - 1e-9);
        if (atLeft || atRight) {
          el('line', { x1: x, y1: yTop - 26, x2: x, y2: yBot + 26, class: 'ground' }, gS);
          hatch(gS, x, yTop - 24, x, yBot + 24, atLeft ? -9 : 9, 8, 7);
        } else {
          el('rect', { x: x - 12, y: yBot, width: 24, height: 22, class: 'support fixed-block' }, gS);
          el('line', { x1: x - 22, y1: yBot + 22, x2: x + 22, y2: yBot + 22, class: 'ground' }, gS);
          hatch(gS, x - 20, yBot + 22, x + 20, yBot + 22, -6, 7, 6);
        }
      } else if (s.type === 'hinge') {
        el('circle', { cx: x, cy: yTop + 5, r: 6.5, class: 'hinge' }, gS);
      } else if (s.type === 'guided') {
        // sleeve that slides vertically between two guides: rotation fixed, vertical movement free
        const atRight = s.x >= L * (1 - 1e-9);
        const side = atRight ? 1 : -1;   // guides behind the beam end
        const gx = x + side * 14;
        el('rect', { x: x - 7, y: yTop - 9, width: 14, height: yBot - yTop + 18, class: 'support fixed-block', 'fill-opacity': 0.25 }, gS);
        el('circle', { cx: gx - side * 4, cy: yTop - 4, r: 3.5, class: 'support' }, gS);
        el('circle', { cx: gx - side * 4, cy: yBot + 4, r: 3.5, class: 'support' }, gS);
        el('line', { x1: gx, y1: yTop - 26, x2: gx, y2: yBot + 26, class: 'ground' }, gS);
        hatch(gS, gx, yTop - 24, gx, yBot + 24, side * 9, 8, 7);
      }
    });

    // reactions
    if (d.reactions) {
      const gR = el('g', { class: 'react' }, svg);
      d.reactions.forEach(function (r) {
        const x = X(r.x);
        const anchor = r.x <= 1e-9 ? 'start' : r.x >= L * (1 - 1e-9) ? 'end' : 'middle';
        const ax = anchor === 'start' ? x - 18 : anchor === 'end' ? x + 18 : x;
        if (r.type !== 'guided') txt(gR, ax, yBot + 50, 'R = ' + fmt(r.R) + ' kN ' + (r.R >= 0 ? '↑' : '↓'), 'lbl react-txt bold', anchor);
        if (r.type === 'fixed' || r.type === 'guided') txt(gR, ax, yBot + (r.type === 'guided' ? 50 : 66), 'M = ' + fmt(Math.abs(r.M)) + ' kN·m ' + (r.M >= 0 ? '↺' : '↻'), 'lbl react-txt', anchor);
      });
    }

    // dimensions
    const gD = el('g', { class: 'dims' }, svg);
    const yd = yBot + 92;
    const keys = (d.keyPoints || [0, L]);
    el('line', { x1: X(0), y1: yd, x2: X(L), y2: yd, class: 'dim' }, gD);
    keys.forEach(function (k) { el('line', { x1: X(k), y1: yd - 6, x2: X(k), y2: yd + 6, class: 'dim' }, gD); });
    for (let i = 1; i < keys.length; i++) {
      const a = X(keys[i - 1]), b = X(keys[i]);
      const s = trim(keys[i] - keys[i - 1]);
      if (b - a > s.length * 6.5 + 6) txt(gD, (a + b) / 2, yd - 5, s, 'dim-txt');
    }
    txt(gD, (X(0) + X(L)) / 2, yd + 22, 'L = ' + trim(L) + ' m', 'dim-txt bold');

    svg._map = { X: X, L: L, H: H, kind: 'beam', W: W, ML: ML, MR: MR };
    addCrosshair(svg, H);
  }

  // ---------------------------------------------------------------------------
  // Diagram plot (SFD / BMD / deflection)
  // ---------------------------------------------------------------------------
  function plot(svg, c) {
    clear(svg);
    setWidth(svg);
    const narrow = W < 640;
    const H = (c.height || 230) + (narrow ? 16 : 0), MT = narrow ? 48 : 30, MB = 22;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const L = c.L;
    const sgn = c.invert ? -1 : 1;
    const xs = c.xs, ys = c.ys;
    let pmax = 0, pmin = 0;
    for (let i = 0; i < ys.length; i++) { const p = sgn * ys[i]; if (p > pmax) pmax = p; if (p < pmin) pmin = p; }
    if (pmax - pmin < 1e-12) { pmax = 1; pmin = -1; }
    const pad = 0.16 * (pmax - pmin);
    const top = pmax + pad, bot = pmin - pad;
    const X = scaleX(L);
    const Y = function (v) { return MT + (top - sgn * v) / (top - bot) * (H - MT - MB); };
    const y0 = Y(0);
    const id = svg.id || ('p' + Math.random().toString(36).slice(2));

    // frame & grid
    const gG = el('g', { class: 'grid' }, svg);
    (c.keyXs || []).forEach(function (k) { el('line', { x1: X(k), y1: MT - 6, x2: X(k), y2: H - MB + 4, class: 'gridline' }, gG); });

    // clip paths for positive / negative fill
    const defs = el('defs', {}, svg);
    const cpTop = el('clipPath', { id: id + '-top' }, defs);
    el('rect', { x: 0, y: 0, width: W, height: y0 }, cpTop);
    const cpBot = el('clipPath', { id: id + '-bot' }, defs);
    el('rect', { x: 0, y: y0, width: W, height: H - y0 }, cpBot);

    let dPath = 'M ' + X(xs[0]) + ' ' + y0;
    let line = '';
    for (let i = 0; i < xs.length; i++) {
      const px = X(xs[i]).toFixed(2), py = Y(ys[i]).toFixed(2);
      dPath += ' L ' + px + ' ' + py;
      line += (i ? ' L ' : 'M ') + px + ' ' + py;
    }
    dPath += ' L ' + X(xs[xs.length - 1]) + ' ' + y0 + ' Z';
    el('path', { d: dPath, class: 'fill-a', 'clip-path': 'url(#' + id + '-top)' }, svg);
    el('path', { d: dPath, class: 'fill-b', 'clip-path': 'url(#' + id + '-bot)' }, svg);
    el('path', { d: line, class: 'curve' }, svg);
    el('line', { x1: X(0), y1: y0, x2: X(L), y2: y0, class: 'axis' }, svg);

    // title
    txt(svg, 10, 18, c.title, 'plot-title', 'start');
    if (c.note) {
      if (narrow) txt(svg, 10, 36, c.note, 'plot-note', 'start');
      else txt(svg, W - 12, 18, c.note, 'plot-note', 'end');
    }

    // value labels
    const placer = new Placer();
    const gL = el('g', { class: 'vals' }, svg);
    const decimals = c.decimals === undefined ? 2 : c.decimals;
    const scale = Math.max(Math.abs(pmax), Math.abs(pmin));
    const label = function (x, v, strong) {
      if (Math.abs(v) < 1e-6 * scale && !strong) return;
      const pv = sgn * v;
      const s = fmt(v, decimals);
      const px = X(x);
      const anchor = px < ML + 20 ? 'start' : px > W - MR - 20 ? 'end' : 'middle';
      const py = pv >= 0 ? Y(v) - 6 : Y(v) + 15;
      if (placer.fits(px, py, s.length * 7.2, 13, anchor)) {
        txt(gL, px, py, s, 'val' + (strong ? ' bold' : ''), anchor);
        el('circle', { cx: px, cy: Y(v), r: 2.6, class: 'dot' }, gL);
      }
    };
    // extremes first
    let imax = 0, imin = 0;
    for (let i = 1; i < ys.length; i++) { if (ys[i] > ys[imax]) imax = i; if (ys[i] < ys[imin]) imin = i; }
    if (Math.abs(ys[imax]) > 1e-9) label(xs[imax], ys[imax], true);
    if (Math.abs(ys[imin]) > 1e-9) label(xs[imin], ys[imin], true);
    (c.extraLabels || []).forEach(function (p) { label(p.x, p.v, false); });

    // zero markers (e.g. contraflexure)
    (c.zeros || []).forEach(function (x) {
      el('circle', { cx: X(x), cy: y0, r: 4, class: 'zero-mark' }, svg);
      txt(svg, X(x), y0 + (pmin < 0 ? -8 : 16), 'x=' + trim(x, 2), 'zero-txt');
    });

    svg._map = { X: X, Y: Y, L: L, H: H, kind: c.kind, W: W, ML: ML, MR: MR };
    addCrosshair(svg, H, MT, H - MB);
  }

  function addCrosshair(svg, H, y0, y1) {
    const g = el('g', { class: 'xhair', style: 'display:none' }, svg);
    el('line', { x1: 0, y1: y0 === undefined ? 6 : y0 - 6, x2: 0, y2: y1 === undefined ? H - 6 : y1 + 4, class: 'xhair-line' }, g);
    el('circle', { cx: 0, cy: 0, r: 4.5, class: 'xhair-dot' }, g);
    svg._xhair = g;
  }

  function showCrosshair(svg, x, v) {
    const m = svg._map, g = svg._xhair;
    if (!m || !g) return;
    g.style.display = '';
    const px = m.X(x);
    const line = g.firstChild, dot = line.nextSibling;
    line.setAttribute('x1', px); line.setAttribute('x2', px);
    if (m.Y && v !== undefined) { dot.style.display = ''; dot.setAttribute('cx', px); dot.setAttribute('cy', m.Y(v)); }
    else dot.style.display = 'none';
  }
  function hideCrosshair(svg) { if (svg._xhair) svg._xhair.style.display = 'none'; }

  function svgXtoBeamX(svg, clientX) {
    const m = svg._map; if (!m) return null;
    const ctm = svg.getScreenCTM(); if (!ctm) return null;
    const pt = svg.createSVGPoint(); pt.x = clientX; pt.y = 0;
    const p = pt.matrixTransform(ctm.inverse());
    const x = (p.x - m.ML) / (m.W - m.ML - m.MR) * m.L;
    return Math.max(0, Math.min(m.L, x));
  }

  // ---------------------------------------------------------------------------
  // Cross-section
  // ---------------------------------------------------------------------------
  function section(svg, c) {
    clear(svg);
    const SW = 340, SH = 400;
    svg.setAttribute('viewBox', '0 0 ' + SW + ' ' + SH);
    const s = Math.min(190 / c.b, 270 / c.h);
    const bw = c.b * s, hh = c.h * s;
    const ox = (SW - bw) / 2 + 12, oy = 52;
    txt(svg, SW / 2, 20, c.title, 'sec-title');
    if (c.subtitle) txt(svg, SW / 2, 37, c.subtitle, 'sec-sub');
    el('rect', { x: ox, y: oy, width: bw, height: hh, class: 'concrete' }, svg);
    const cv = c.cover * s, ds = Math.max(1.6, c.dstir * s);
    el('rect', {
      x: ox + cv + ds / 2, y: oy + cv + ds / 2, width: bw - 2 * cv - ds, height: hh - 2 * cv - ds,
      rx: Math.max(3, 2 * c.dstir * s), class: 'stirrup', 'stroke-width': ds
    }, svg);
    // hook of the stirrup (top-left)
    el('line', { x1: ox + cv + ds * 1.5, y1: oy + cv + ds * 1.5, x2: ox + cv + ds * 1.5 + 12, y2: oy + cv + ds * 1.5 + 12, class: 'stirrup', 'stroke-width': ds }, svg);

    function bars(layer, n, db, fromTop, perLayer, cls) {
      if (!n) return;
      const r = Math.max(2.5, db * s / 2);
      const inner0 = c.cover + c.dstir + db / 2, inner1 = c.b - inner0;
      let left = n;
      for (let L = 0; left > 0; L++) {
        const k = Math.min(left, perLayer || n);
        const yMm = fromTop ? inner0 + L * (db + 25) : c.h - inner0 - L * (db + 25);
        for (let i = 0; i < k; i++) {
          const xMm = k === 1 ? c.b / 2 : inner0 + (inner1 - inner0) * i / (k - 1);
          el('circle', { cx: ox + xMm * s, cy: oy + yMm * s, r: r, class: cls }, svg);
        }
        left -= k;
      }
    }
    bars(0, c.bot.n, c.bot.db, false, c.bot.perLayer, 'bar ' + (c.bot.main ? 'bar-main' : ''));
    bars(0, c.top.n, c.top.db, true, c.top.perLayer, 'bar ' + (c.top.main ? 'bar-main' : ''));

    // dimensions
    const yb = oy + hh + 22;
    el('line', { x1: ox, y1: yb, x2: ox + bw, y2: yb, class: 'dim' }, svg);
    el('line', { x1: ox, y1: yb - 6, x2: ox, y2: yb + 6, class: 'dim' }, svg);
    el('line', { x1: ox + bw, y1: yb - 6, x2: ox + bw, y2: yb + 6, class: 'dim' }, svg);
    txt(svg, ox + bw / 2, yb + 16, 'b = ' + c.b + ' mm', 'dim-txt');
    const xl = ox - 22;
    el('line', { x1: xl, y1: oy, x2: xl, y2: oy + hh, class: 'dim' }, svg);
    el('line', { x1: xl - 6, y1: oy, x2: xl + 6, y2: oy, class: 'dim' }, svg);
    el('line', { x1: xl - 6, y1: oy + hh, x2: xl + 6, y2: oy + hh, class: 'dim' }, svg);
    txt(svg, xl - 6, oy + hh / 2, 'h = ' + c.h, 'dim-txt', 'middle', { transform: 'rotate(-90 ' + (xl - 6) + ' ' + (oy + hh / 2) + ')' });

    // callouts
    const yTopBar = oy + (c.cover + c.dstir + c.top.db / 2) * s;
    const yBotBar = oy + (c.h - c.cover - c.dstir - c.bot.db / 2) * s;
    txt(svg, ox + bw / 2, yTopBar + Math.max(18, c.top.db * s / 2 + 14), c.top.text, 'callout' + (c.top.main ? ' bold' : ''));
    txt(svg, ox + bw / 2, yBotBar - Math.max(12, c.bot.db * s / 2 + 8), c.bot.text, 'callout' + (c.bot.main ? ' bold' : ''));
    txt(svg, SW / 2, oy + hh / 2 + 4, c.stirrupText, 'callout stir-txt');
    txt(svg, SW / 2, SH - 12, 'Clear cover ' + c.cover + ' mm', 'sec-sub');
  }

  // ---------------------------------------------------------------------------
  // Reinforcement elevation (schematic)
  // ---------------------------------------------------------------------------
  function elevation(svg, c) {
    clear(svg);
    setWidth(svg);
    const H = 250;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const L = c.L;
    const X = scaleX(L);
    const y0 = 70, bh = 70, yb = y0 + bh;
    txt(svg, 10, 20, 'Reinforcement layout (schematic, not to scale vertically)', 'plot-title', 'start');

    el('rect', { x: X(0), y: y0, width: X(L) - X(0), height: bh, class: 'concrete' }, svg);

    // stirrups
    const sM = c.s / 1000;
    let n = Math.floor(L / sM);
    const step = Math.max(1, Math.ceil(n / 110));
    const gS = el('g', {}, svg);
    for (let i = 0; i <= n; i += step) {
      const x = X(Math.min(L, 0.05 + i * sM));
      if (x > X(L) - 2) break;
      el('line', { x1: x, y1: y0 + 5, x2: x, y2: yb - 5, class: 'stirrup-line' }, gS);
    }
    // bottom bars (continuous with hooks)
    el('path', { d: 'M ' + (X(0) + 6) + ' ' + (yb - 22) + ' L ' + (X(0) + 6) + ' ' + (yb - 9) + ' L ' + (X(L) - 6) + ' ' + (yb - 9) + ' L ' + (X(L) - 6) + ' ' + (yb - 22), class: 'rebar bot' }, svg);
    // top hanger / continuous bars
    el('path', { d: 'M ' + (X(0) + 6) + ' ' + (y0 + 22) + ' L ' + (X(0) + 6) + ' ' + (y0 + 9) + ' L ' + (X(L) - 6) + ' ' + (y0 + 9) + ' L ' + (X(L) - 6) + ' ' + (y0 + 22), class: 'rebar top' }, svg);
    // extra top bars over negative-moment zones
    (c.negZones || []).forEach(function (z) {
      el('line', { x1: X(z[0]) + 6, y1: y0 + 15, x2: X(z[1]) - 6, y2: y0 + 15, class: 'rebar extra' }, svg);
      el('line', { x1: X(z[0]) + 6, y1: y0 + 26, x2: X(z[0]) + 6, y2: y0 + 4, class: 'dim' }, svg);
      el('line', { x1: X(z[1]) - 6, y1: y0 + 26, x2: X(z[1]) - 6, y2: y0 + 4, class: 'dim' }, svg);
      txt(svg, (X(z[0]) + X(z[1])) / 2, y0 - 8, trim(z[0], 2) + ' – ' + trim(z[1], 2) + ' m', 'dim-txt');
    });

    // supports
    c.supports.forEach(function (s) {
      const x = X(s.x);
      if (s.type === 'hinge') { el('circle', { cx: x, cy: y0 + bh / 2, r: 6, class: 'hinge' }, svg); return; }
      if (s.type === 'fixed') { el('rect', { x: x - 8, y: yb, width: 16, height: 16, class: 'support fixed-block' }, svg); return; }
      el('polygon', { points: [x, yb, x - 10, yb + 16, x + 10, yb + 16].join(','), class: 'support' }, svg);
    });

    // labels
    let ly = yb + 40;
    txt(svg, 10, ly, 'Bottom: ' + c.botText, 'callout bold', 'start'); ly += 18;
    txt(svg, 10, ly, 'Top: ' + c.topText, 'callout', 'start'); ly += 18;
    if (c.extraText) { txt(svg, 10, ly, c.extraText, 'callout extra-txt', 'start'); ly += 18; }
    txt(svg, 10, ly, 'Stirrups: ' + c.stirText, 'callout', 'start');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + (ly + 14));
  }

  global.Draw = {
    beam: beam, plot: plot, section: section, elevation: elevation,
    showCrosshair: showCrosshair, hideCrosshair: hideCrosshair, svgXtoBeamX: svgXtoBeamX, fmt: fmt, trim: trim
  };
})(window);
