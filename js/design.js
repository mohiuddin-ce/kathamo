/*!
 * Reinforced-concrete rectangular beam design (Ultimate Strength Design, ACI 318).
 * Units: mm, N, MPa internally; moments in kN·m and shears in kN at the interface.
 */
(function (global) {
  'use strict';

  const Es = 200000;   // MPa
  const ecu = 0.003;   // concrete crushing strain

  const area = function (db) { return Math.PI * db * db / 4; };
  const f = function (v, n) {
    if (!isFinite(v)) return '—';
    const s = (Math.abs(v) < 1e-12 ? 0 : v).toFixed(n === undefined ? 1 : n);
    return s === '-0' || /^-0\.0*$/.test(s) ? s.slice(1) : s;
  };

  function beta1(fc) {
    if (fc <= 28) return 0.85;
    return Math.max(0.65, 0.85 - 0.05 * (fc - 28) / 7);
  }

  /** Net tensile strain at which a section becomes tension-controlled. */
  function etTC(code, fy) { return code === 'aci318-14' ? 0.005 : fy / Es + 0.003; }

  function phiFlex(et, fy, code) {
    const ety = fy / Es, tc = etTC(code, fy);
    if (et >= tc) return 0.90;
    if (et <= ety) return 0.65;
    return 0.65 + 0.25 * (et - ety) / (tc - ety);
  }

  function barsPerLayer(p, db) {
    const avail = p.b - 2 * (p.cover + p.dstir);
    const smin = Math.max(25, db);
    return Math.max(1, Math.floor((avail + smin) / (db + smin)));
  }

  /**
   * Nominal flexural strength by strain compatibility (bisection on neutral axis depth).
   * As = tension steel at depth d, Asc = compression steel at depth dc.
   */
  function capacity(p, d, dc, As, Asc, code) {
    const fc = p.fc, fy = p.fy, b = p.b, b1 = beta1(fc);
    const state = function (c) {
      const a = Math.min(b1 * c, p.h);
      const Cc = 0.85 * fc * a * b;
      let fsc = Es * ecu * (c - dc) / c;
      fsc = Math.max(-fy, Math.min(fy, fsc));
      const Cs = Asc > 0 ? Asc * (fsc - (a > dc ? 0.85 * fc : 0)) : 0;
      let fs = Es * ecu * (d - c) / c;
      fs = Math.max(-fy, Math.min(fy, fs));
      const T = As * fs;
      return { a: a, Cc: Cc, Cs: Cs, T: T, fs: fs, fsc: fsc, c: c };
    };
    let lo = 1e-3, hi = 2 * p.h;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2, s = state(mid);
      if (s.Cc + s.Cs - s.T > 0) hi = mid; else lo = mid;
    }
    const s = state((lo + hi) / 2);
    const Mn = s.Cc * (d - s.a / 2) + s.Cs * (d - dc);   // N·mm, about tension steel
    const et = ecu * (d - s.c) / s.c;
    const phi = phiFlex(et, fy, code);
    return { c: s.c, a: s.a, fs: s.fs, fsc: s.fsc, et: et, phi: phi, Mn: Mn / 1e6, phiMn: phi * Mn / 1e6 };
  }

  /**
   * Flexural design for a factored moment Mu (kN·m, magnitude).
   * p = { b, h, fc, fy, cover, dstir, db (tension bar Ø), dbc (compression bar Ø), code }
   */
  function flexure(MukNm, p) {
    const res = { Mu: MukNm, warnings: [], steps: [], ok: true };
    const fc = p.fc, fy = p.fy, b = p.b, code = p.code;
    const b1 = beta1(fc), tc = etTC(code, fy);
    const Ab = area(p.db), Abc = area(p.dbc);
    const perLayer = barsPerLayer(p, p.db);

    function core(layers) {
      const d = layers > 1 ? p.h - p.cover - p.dstir - p.db - 12.5 : p.h - p.cover - p.dstir - p.db / 2;
      const dc = p.cover + p.dstir + p.dbc / 2;
      const Mu = MukNm * 1e6;
      const AsMin = Math.max(0.25 * Math.sqrt(fc) / fy, 1.4 / fy) * b * d;
      const cTC = ecu / (ecu + tc) * d, aTC = b1 * cTC;
      const AsTC = 0.85 * fc * aTC * b / fy;
      const MnTC = AsTC * fy * (d - aTC / 2), phiMnTC = 0.9 * MnTC;
      const o = { layers: layers, d: d, dc: dc, AsMin: AsMin, cTC: cTC, aTC: aTC, AsTC: AsTC, phiMnTC: phiMnTC / 1e6, doubly: false, AscReq: 0 };
      if (Mu <= phiMnTC) {
        o.Rn = Mu / (0.9 * b * d * d);
        o.rho = 0.85 * fc / fy * (1 - Math.sqrt(Math.max(0, 1 - 2 * o.Rn / (0.85 * fc))));
        o.AsReq = o.rho * b * d;
      } else {
        o.doubly = true;
        o.Mn2 = (Mu / 0.9 - MnTC) / 1e6;
        o.fscDesign = Math.min(fy, Es * ecu * (cTC - dc) / cTC);
        if (o.fscDesign - 0.85 * fc <= 0) {
          o.fail = 'Compression steel is not effective at this depth — increase the beam depth h.';
          o.AsReq = NaN; o.AscReq = NaN;
          return o;
        }
        o.AscReq = o.Mn2 * 1e6 / ((o.fscDesign - 0.85 * fc) * (d - dc));
        o.AsReq = AsTC + o.Mn2 * 1e6 / (fy * (d - dc));
      }
      o.AsDes = Math.max(o.AsReq, AsMin);
      o.nb = Math.max(2, Math.ceil(o.AsDes / Ab - 1e-9));
      o.nbc = o.doubly ? Math.max(2, Math.ceil(o.AscReq / Abc - 1e-9)) : 0;
      // make sure the provided section really works (φ may drop if much more steel is provided)
      for (let it = 0; it < 30; it++) {
        o.cap = capacity(p, d, dc, o.nb * Ab, o.nbc * Abc, code);
        if (o.cap.phiMn >= MukNm * 0.9999 && o.cap.et >= 0.004) break;
        if (o.cap.et < 0.004 || o.doubly) { o.doubly = true; o.nbc = Math.max(2, o.nbc + 1); }
        else o.nb++;
      }
      return o;
    }

    let o = core(1);
    if (!o.fail && o.nb > perLayer) {
      o = core(2);
      if (!o.fail && o.nb > 2 * perLayer) res.warnings.push('More than two layers of bars are needed — increase the beam width or use larger bars.');
    }
    Object.assign(res, o);
    res.perLayer = perLayer;
    res.db = p.db; res.dbc = p.dbc; res.b1 = b1; res.tc = tc;
    if (o.fail) { res.ok = false; res.warnings.push(o.fail); return res; }

    res.As = o.nb * Ab; res.Asc = o.nbc * Abc;
    res.rhoProv = res.As / (b * o.d);
    if (res.rhoProv > 0.04) res.warnings.push('Tension steel ratio exceeds 4 % — the section is congested; consider a larger section.');
    if (o.doubly) res.warnings.push('Moment exceeds the singly-reinforced tension-controlled capacity, so compression steel is required (doubly reinforced). A deeper section is usually more economical.');
    res.ok = o.cap.phiMn >= MukNm * 0.9999 && o.cap.et >= 0.004;
    if (!res.ok) res.warnings.push('Could not find a satisfactory bar arrangement — increase the section size.');

    // ---- step-by-step text ----
    const S = res.steps;
    const dTxt = o.layers > 1
      ? 'd = h − cover − Ø<sub>s</sub> − Ø<sub>b</sub> − 25/2 = ' + p.h + ' − ' + p.cover + ' − ' + p.dstir + ' − ' + p.db + ' − 12.5 = <b>' + f(o.d) + ' mm</b> (two layers)'
      : 'd = h − cover − Ø<sub>s</sub> − Ø<sub>b</sub>/2 = ' + p.h + ' − ' + p.cover + ' − ' + p.dstir + ' − ' + p.db + '/2 = <b>' + f(o.d) + ' mm</b>';
    S.push('Factored moment M<sub>u</sub> = <b>' + f(MukNm, 2) + ' kN·m</b>');
    S.push('Effective depth ' + dTxt);
    S.push('β<sub>1</sub> = ' + f(b1, 3) + ' (f\'<sub>c</sub> = ' + fc + ' MPa)');
    S.push('Tension-controlled limit ε<sub>t</sub> ≥ ' + f(tc, 4) + ' → c ≤ ' + f(o.cTC / o.d, 3) + 'd = ' + f(o.cTC) + ' mm, ' +
      'φM<sub>n,max</sub> (singly) = 0.9·A<sub>s</sub>f<sub>y</sub>(d − a/2) = <b>' + f(o.phiMnTC, 1) + ' kN·m</b>');
    if (!o.doubly) {
      S.push('M<sub>u</sub> ≤ φM<sub>n,max</sub> → <b>singly reinforced</b>');
      S.push('R<sub>n</sub> = M<sub>u</sub> / (φbd²) = ' + f(MukNm, 2) + '×10⁶ / (0.9 × ' + b + ' × ' + f(o.d) + '²) = ' + f(o.Rn, 3) + ' MPa');
      S.push('ρ = (0.85f\'<sub>c</sub>/f<sub>y</sub>)·[1 − √(1 − 2R<sub>n</sub>/(0.85f\'<sub>c</sub>))] = ' + f(o.rho, 5));
      S.push('A<sub>s,req</sub> = ρbd = ' + f(o.AsReq, 0) + ' mm²');
    } else {
      S.push('M<sub>u</sub> > φM<sub>n,max</sub> → <b>doubly reinforced</b>');
      S.push('A<sub>s1</sub> (at the limit) = 0.85f\'<sub>c</sub>·β<sub>1</sub>c·b / f<sub>y</sub> = ' + f(o.AsTC, 0) + ' mm²');
      S.push('Extra nominal moment M<sub>n2</sub> = M<sub>u</sub>/0.9 − M<sub>n1</sub> = ' + f(o.Mn2, 2) + ' kN·m');
      S.push('Compression steel stress f\'<sub>s</sub> = E<sub>s</sub>·0.003·(c − d\')/c ≤ f<sub>y</sub> = ' + f(o.fscDesign, 0) + ' MPa (d\' = ' + f(o.dc) + ' mm)');
      S.push('A\'<sub>s,req</sub> = M<sub>n2</sub> / [(f\'<sub>s</sub> − 0.85f\'<sub>c</sub>)(d − d\')] = ' + f(o.AscReq, 0) + ' mm²');
      S.push('A<sub>s,req</sub> = A<sub>s1</sub> + M<sub>n2</sub>/[f<sub>y</sub>(d − d\')] = ' + f(o.AsReq, 0) + ' mm²');
    }
    S.push('A<sub>s,min</sub> = max(0.25√f\'<sub>c</sub>/f<sub>y</sub>, 1.4/f<sub>y</sub>)·b·d = ' + f(o.AsMin, 0) + ' mm²');
    S.push('Design A<sub>s</sub> = ' + f(o.AsDes, 0) + ' mm² → provide <b>' + o.nb + ' – Ø' + p.db + '</b> (A<sub>s</sub> = ' + f(res.As, 0) + ' mm², ρ = ' + f(res.rhoProv * 100, 2) + ' %)' +
      (o.layers > 1 ? ' in two layers' : ''));
    if (o.doubly) S.push('Compression bars: <b>' + o.nbc + ' – Ø' + p.dbc + '</b> (A\'<sub>s</sub> = ' + f(res.Asc, 0) + ' mm²)');
    S.push('Check (strain compatibility): c = ' + f(o.cap.c) + ' mm, a = ' + f(o.cap.a) + ' mm, ε<sub>t</sub> = ' + f(o.cap.et, 4) +
      ', φ = ' + f(o.cap.phi, 3) + ', φM<sub>n</sub> = <b>' + f(o.cap.phiMn, 1) + ' kN·m</b> ' + (res.ok ? '≥' : '<') + ' M<sub>u</sub> ' + (res.ok ? '✔' : '✘'));
    return res;
  }

  /** Alternative bar choices for a required area. */
  function alternatives(AsReq, p, list) {
    return list.map(function (db) {
      const n = Math.max(2, Math.ceil(AsReq / area(db) - 1e-9));
      const per = barsPerLayer(p, db);
      return { db: db, n: n, As: n * area(db), layers: Math.ceil(n / per) };
    });
  }

  /**
   * Shear design for a factored shear Vu (kN, magnitude).
   * p = { b, d, fc, fyt, dstir, legs }
   */
  function shear(VukN, p) {
    const res = { Vu: VukN, warnings: [], steps: [], ok: true };
    const fc = p.fc, b = p.b, d = p.d;
    const fyt = Math.min(p.fyt, 420);
    const sq = Math.sqrt(fc);
    const phi = 0.75;
    const Vc = 0.17 * sq * b * d / 1e3;                       // kN
    const Av = p.legs * area(p.dstir);                          // mm²
    const AvsMin = Math.max(0.062 * sq * b / fyt, 0.35 * b / fyt); // mm²/mm
    const Vu = VukN;
    const VsMax = 0.66 * sq * b * d / 1e3;
    const Vs = Math.max(0, Vu / phi - Vc);
    const Vlim = 0.33 * sq * b * d / 1e3;
    const smax = Vs <= Vlim ? Math.min(d / 2, 600) : Math.min(d / 4, 300);
    const sReq = Vs > 0 ? Av * fyt * d / (Vs * 1e3) : Infinity;
    const sMinSteel = Av / AvsMin;
    let s = Math.min(sReq, smax, sMinSteel);
    let sProv = Math.floor(s / 10) * 10;
    if (sProv < 50) { res.warnings.push('Stirrup spacing is very small — use a larger stirrup diameter or more legs.'); sProv = Math.max(sProv, 25); }
    const phiVn = phi * (Vc + Av * fyt * d / sProv / 1e3);
    Object.assign(res, { Vc: Vc, phiVc: phi * Vc, Av: Av, AvsMin: AvsMin, Vs: Vs, VsMax: VsMax, smax: smax, sReq: sReq, sMinSteel: sMinSteel, sProv: sProv, phiVn: phiVn, fyt: fyt });
    res.required = Vu > 0.5 * phi * Vc;
    if (Vs > VsMax) { res.ok = false; res.warnings.push('V<sub>s</sub> exceeds 0.66√f\'c·b·d — the section is too small for this shear. Increase b or h.'); }
    else res.ok = phiVn >= Vu * 0.9999;

    const S = res.steps;
    S.push('Factored shear V<sub>u</sub> = <b>' + f(Vu, 2) + ' kN</b> (maximum, taken conservatively)');
    S.push('V<sub>c</sub> = 0.17λ√f\'<sub>c</sub>·b·d = 0.17 × √' + fc + ' × ' + b + ' × ' + f(d) + ' = ' + f(Vc, 1) + ' kN, φV<sub>c</sub> = ' + f(phi * Vc, 1) + ' kN');
    if (!res.required) S.push('V<sub>u</sub> ≤ φV<sub>c</sub>/2 → stirrups not required by calculation; nominal stirrups provided.');
    else if (Vs <= 0) S.push('φV<sub>c</sub>/2 < V<sub>u</sub> ≤ φV<sub>c</sub> → minimum shear reinforcement required.');
    else S.push('V<sub>s</sub> = V<sub>u</sub>/φ − V<sub>c</sub> = ' + f(Vu, 1) + '/0.75 − ' + f(Vc, 1) + ' = ' + f(Vs, 1) + ' kN (≤ 0.66√f\'c·bd = ' + f(VsMax, 0) + ' kN ' + (Vs <= VsMax ? '✔' : '✘') + ')');
    S.push('A<sub>v</sub> = ' + p.legs + ' legs × Ø' + p.dstir + ' = ' + f(Av, 0) + ' mm², f<sub>yt</sub> = ' + fyt + ' MPa');
    if (Vs > 0) S.push('s<sub>req</sub> = A<sub>v</sub>f<sub>yt</sub>d / V<sub>s</sub> = ' + f(sReq, 0) + ' mm');
    S.push('s<sub>max</sub> = ' + (Vs <= Vlim ? 'min(d/2, 600)' : 'min(d/4, 300)') + ' = ' + f(smax, 0) + ' mm; from A<sub>v,min</sub>: s ≤ ' + f(sMinSteel, 0) + ' mm');
    S.push('Provide <b>Ø' + p.dstir + ' – ' + p.legs + ' legged stirrups @ ' + sProv + ' mm c/c</b> → φV<sub>n</sub> = ' + f(phiVn, 1) + ' kN ' + (res.ok ? '≥' : '<') + ' V<sub>u</sub> ' + (res.ok ? '✔' : '✘'));
    return res;
  }

  // ---------------------------------------------------------------------------
  // RC rectangular tied column: axial load + uniaxial bending (interaction diagram)
  // ---------------------------------------------------------------------------
  /** Bars around the perimeter: n = 4, 8, 12 … → layers measured from the compression face. */
  function columnLayers(p, n) {
    const Ab = area(p.db);
    const k = (n - 4) / 4;              // intermediate bars on each side face
    const nf = 2 + k;                   // bars on each of the two faces parallel to the bending axis
    const y0 = p.cover + p.dstir + p.db / 2, y1 = p.h - y0;
    const layers = [{ y: y0, n: nf, As: nf * Ab }];
    for (let i = 1; i <= k; i++) layers.push({ y: y0 + (y1 - y0) * i / (k + 1), n: 2, As: 2 * Ab });
    layers.push({ y: y1, n: nf, As: nf * Ab });
    return { layers: layers, perFace: nf, side: k };
  }

  function columnCurve(p, n) {
    const fc = p.fc, fy = p.fy, b = p.b, h = p.h, b1 = beta1(fc);
    const L = columnLayers(p, n);
    const Ast = n * area(p.db), Ag = b * h;
    const P0 = 0.85 * fc * (Ag - Ast) + fy * Ast;
    const phiPnMax = 0.65 * 0.80 * P0 / 1e3;  // kN, tied column
    const dt = L.layers[L.layers.length - 1].y;
    const pts = [{ P: -0.9 * fy * Ast / 1e3, M: 0 }];
    for (let i = 0; i <= 160; i++) {
      const c = h * (0.02 + 3 * Math.pow(i / 160, 2));
      const a = Math.min(b1 * c, h);
      let Pn = 0.85 * fc * a * b, Mn = Pn * (h / 2 - a / 2);
      L.layers.forEach(function (ly) {
        let fs = Es * ecu * (c - ly.y) / c;
        fs = Math.max(-fy, Math.min(fy, fs));
        if (ly.y < a) fs -= 0.85 * fc;
        Pn += ly.As * fs; Mn += ly.As * fs * (h / 2 - ly.y);
      });
      const et = ecu * (dt - c) / c;
      const phi = phiFlex(et, fy, p.code);
      pts.push({ P: phi * Pn / 1e3, M: phi * Mn / 1e6 });
    }
    pts.forEach(function (q) { if (q.P > phiPnMax) q.P = phiPnMax; });
    return { pts: pts, phiPnMax: phiPnMax, P0: P0 / 1e3, Ast: Ast, Ag: Ag, layout: L };
  }

  /** φMn available at a given factored axial load Pu (kN, compression +). */
  function phiMnAt(curve, Pu) {
    let best = -1;
    const pts = curve.pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if ((a.P - Pu) * (b.P - Pu) <= 0 && a.P !== b.P) {
        const t = (Pu - a.P) / (b.P - a.P);
        best = Math.max(best, a.M + (b.M - a.M) * t);
      }
    }
    return best;
  }

  /**
   * Design a column for a set of (Pu, Mu) pairs, kN and kN·m. Finds the smallest n = 4, 8, 12 …
   * with ρ ≥ 1 % that satisfies every pair.
   */
  function column(pairs, p) {
    const res = { warnings: [], steps: [], ok: false };
    const Ag = p.b * p.h, Ab = area(p.db);
    let nMin = Math.max(4, 4 * Math.ceil(0.01 * Ag / Ab / 4));
    let chosen = null;
    for (let n = nMin; n <= 4 * 40; n += 4) {
      if (n * Ab > 0.08 * Ag) break;
      const cv = columnCurve(p, n);
      let worst = 0, gov = null;
      pairs.forEach(function (q) {
        const m = phiMnAt(cv, q.Pu);
        // moment ratio at this axial load, but never less than the axial utilisation itself
        const ratio = q.Pu > cv.phiPnMax ? q.Pu / cv.phiPnMax
          : Math.max(m <= 0 ? (Math.abs(q.Mu) > 1e-9 ? 99 : 0) : Math.abs(q.Mu) / m, q.Pu > 0 ? q.Pu / cv.phiPnMax : 0);
        if (ratio > worst || !gov) { worst = ratio; gov = { Pu: q.Pu, Mu: q.Mu, phiMn: m, combo: q.combo }; }
      });
      if (worst <= 1) { chosen = { n: n, curve: cv, ratio: worst, gov: gov }; break; }
      chosen = { n: n, curve: cv, ratio: worst, gov: gov };
    }
    if (!chosen) { res.warnings.push('Column section is far too small — even 8 % steel does not fit. Increase b or h.'); return res; }
    Object.assign(res, chosen);
    res.ok = chosen.ratio <= 1;
    res.As = chosen.n * Ab; res.rho = res.As / Ag;
    const lay = chosen.curve.layout;
    const avail = p.b - 2 * (p.cover + p.dstir);
    const clear = (avail - lay.perFace * p.db) / Math.max(1, lay.perFace - 1);
    if (clear < Math.max(40, 1.5 * p.db)) res.warnings.push('Column bars are too close on the ' + p.b + ' mm face (clear spacing ' + clear.toFixed(0) + ' mm < max(40 mm, 1.5d<sub>b</sub>)) — use larger bars or a wider column.');
    if (!res.ok) res.warnings.push('Column needs more than 8 % steel — increase the section size.');
    const tieMax = Math.min(16 * p.db, 48 * p.dstir, Math.min(p.b, p.h));
    res.tieMax = Math.floor(tieMax / 10) * 10;
    const r = 0.3 * p.h, kl = (p.K || 1) * p.Lu * 1000 / r;
    res.slenderness = kl;
    if (kl > 22) res.warnings.push('Slenderness kL<sub>u</sub>/r = ' + kl.toFixed(0) + ' > 22 — second-order (moment magnification) effects per ACI 6.6.4 are not included.');

    const S = res.steps, g = chosen.gov;
    S.push('Section ' + p.b + ' × ' + p.h + ' mm (h in the bending plane), A<sub>g</sub> = ' + Ag.toFixed(0) + ' mm², f\'<sub>c</sub> = ' + p.fc + ' MPa, f<sub>y</sub> = ' + p.fy + ' MPa');
    S.push('Bars tried from ρ = 1 % upwards; bars arranged around the perimeter: ' + lay.perFace + ' on each face' + (lay.side ? ' + ' + lay.side + ' on each side face' : ''));
    S.push('Provide <b>' + chosen.n + ' – Ø' + p.db + '</b>: A<sub>st</sub> = ' + res.As.toFixed(0) + ' mm², ρ = ' + (res.rho * 100).toFixed(2) + ' % (1 % – 8 %)');
    S.push('P<sub>0</sub> = 0.85f\'<sub>c</sub>(A<sub>g</sub> − A<sub>st</sub>) + f<sub>y</sub>A<sub>st</sub> = ' + chosen.curve.P0.toFixed(0) + ' kN; φP<sub>n,max</sub> = 0.65 × 0.80 × P<sub>0</sub> = <b>' + chosen.curve.phiPnMax.toFixed(0) + ' kN</b>');
    S.push('Governing combination ' + (g.combo || '') + ': P<sub>u</sub> = ' + g.Pu.toFixed(1) + ' kN, M<sub>u</sub> = ' + Math.abs(g.Mu).toFixed(1) + ' kN·m');
    S.push('From the interaction diagram (strain compatibility, φ from ε<sub>t</sub>): φM<sub>n</sub> at P<sub>u</sub> = ' + (g.phiMn > 0 ? g.phiMn.toFixed(1) : '—') + ' kN·m → ratio = max(M<sub>u</sub>/φM<sub>n</sub>, P<sub>u</sub>/φP<sub>n,max</sub>) = <b>' + chosen.ratio.toFixed(2) + '</b> ' + (res.ok ? '✔' : '✘'));
    S.push('Ties Ø' + p.dstir + ': spacing ≤ min(16d<sub>b</sub>, 48d<sub>tie</sub>, least dimension) = ' + res.tieMax + ' mm');
    S.push('Slenderness kL<sub>u</sub>/r = ' + (p.K || 1) + ' × ' + (p.Lu * 1000).toFixed(0) + ' / (0.3 × ' + p.h + ') = ' + kl.toFixed(1));
    return res;
  }

  // ---------------------------------------------------------------------------
  // Steel / general member: axial + bending (AISC 360 style, LRFD)
  // ---------------------------------------------------------------------------
  /**
   * p = { E (MPa), A (mm²), I (mm⁴), S (mm³, optional), fy (MPa), L (m), K }
   * pairs = [{ Pu (kN, compression +, tension −), Mu (kN·m), combo }]
   */
  function steelMember(pairs, p) {
    const res = { warnings: [], steps: [], ok: true };
    if (!(p.fy > 0)) { res.ok = null; res.warnings.push('Enter f<sub>y</sub> for the section to check this member.'); return res; }
    const r = Math.sqrt(p.I / p.A), KL = (p.K || 1) * p.L * 1000, sl = KL / r;
    const Fe = Math.PI * Math.PI * p.E / (sl * sl);
    const Fcr = sl <= 4.71 * Math.sqrt(p.E / p.fy) ? Math.pow(0.658, p.fy / Fe) * p.fy : 0.877 * Fe;
    const phiPc = 0.9 * Fcr * p.A / 1e3, phiPt = 0.9 * p.fy * p.A / 1e3;
    const phiMn = p.S > 0 ? 0.9 * p.fy * p.S / 1e6 : null;
    let worst = 0, gov = null;
    pairs.forEach(function (q) {
      const Pc = q.Pu >= 0 ? phiPc : phiPt, pr = Math.abs(q.Pu) / Pc;
      let mr = 0;
      if (Math.abs(q.Mu) > 1e-9) mr = phiMn ? Math.abs(q.Mu) / phiMn : Infinity;
      // H1-1a / H1-1b, never less than the pure axial (D2 / E3) utilisation
      const ratio = Math.max(pr >= 0.2 ? pr + 8 / 9 * mr : pr / 2 + mr, pr);
      if (ratio >= worst) { worst = ratio; gov = { Pu: q.Pu, Mu: q.Mu, combo: q.combo, pr: pr, mr: mr }; }
    });
    Object.assign(res, { r: r, slenderness: sl, Fe: Fe, Fcr: Fcr, phiPc: phiPc, phiPt: phiPt, phiMn: phiMn, ratio: worst, gov: gov });
    res.ok = worst <= 1;
    if (!isFinite(worst)) res.warnings.push('This member carries bending — enter the section modulus S to check it.');
    if (gov && gov.Pu > 0 && sl > 200) res.warnings.push('KL/r = ' + sl.toFixed(0) + ' exceeds 200 for a compression member.');
    const S = res.steps;
    S.push('r = √(I/A) = ' + r.toFixed(1) + ' mm, KL/r = ' + (p.K || 1) + ' × ' + KL.toFixed(0) + ' / ' + r.toFixed(1) + ' = ' + sl.toFixed(1));
    S.push('F<sub>e</sub> = π²E/(KL/r)² = ' + Fe.toFixed(1) + ' MPa → F<sub>cr</sub> = ' + Fcr.toFixed(1) + ' MPa (AISC E3)');
    S.push('φP<sub>n</sub> (compression) = 0.9F<sub>cr</sub>A = ' + phiPc.toFixed(1) + ' kN; φP<sub>n</sub> (tension yield) = 0.9F<sub>y</sub>A = ' + phiPt.toFixed(1) + ' kN');
    if (phiMn) S.push('φM<sub>n</sub> ≈ 0.9F<sub>y</sub>S = ' + phiMn.toFixed(1) + ' kN·m (elastic, no lateral-torsional buckling check)');
    if (gov) S.push('Governing ' + (gov.combo || '') + ': P<sub>u</sub> = ' + gov.Pu.toFixed(1) + ' kN (' + (gov.Pu >= 0 ? 'compression' : 'tension') + '), M<sub>u</sub> = ' + Math.abs(gov.Mu).toFixed(1) + ' kN·m → interaction (AISC H1-1) = <b>' + (isFinite(worst) ? worst.toFixed(2) : '∞') + '</b> ' + (res.ok ? '✔' : '✘'));
    return res;
  }

  const api = {
    flexure: flexure, shear: shear, capacity: capacity, beta1: beta1, alternatives: alternatives, barsPerLayer: barsPerLayer, area: area,
    column: column, columnCurve: columnCurve, columnLayers: columnLayers, phiMnAt: phiMnAt, steelMember: steelMember
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.RCDesign = api;
})(typeof window !== 'undefined' ? window : this);
