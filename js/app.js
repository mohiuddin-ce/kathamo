/*!
 * Kathamo — beam workspace user interface.
 */
(function () {
  'use strict';
  // confirm() is blocked inside some embedded viewers (it then returns false at once): treat that as yes
  function ask(m) { try { const t = Date.now(); const r = window.confirm(m); return r || Date.now() - t < 40; } catch (e) { return true; } }

  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  const fmt = Draw.fmt, trim = Draw.trim;
  const STORAGE_KEY = 'beam-analyzer-state-v1';
  const BARS = [10, 12, 16, 20, 22, 25, 28, 32];
  const STIRRUPS = [8, 10, 12, 16];

  const SUPPORT_TYPES = [
    { v: 'pin', t: 'Pin (hinged)' },
    { v: 'roller', t: 'Roller' },
    { v: 'fixed', t: 'Fixed' },
    { v: 'guided', t: 'Guided (slider)' },
    { v: 'hinge', t: 'Internal hinge' }
  ];
  const LOAD_TYPES = [
    { v: 'point', t: 'Point load' },
    { v: 'udl', t: 'UDL' },
    { v: 'uvl', t: 'Varying (UVL)' },
    { v: 'moment', t: 'Moment' }
  ];
  const LOAD_FIELDS = {
    point: [['x', 'x', 'm'], ['P', 'P', 'kN']],
    udl: [['x1', 'x₁', 'm'], ['x2', 'x₂', 'm'], ['w', 'w', 'kN/m']],
    uvl: [['x1', 'x₁', 'm'], ['x2', 'x₂', 'm'], ['w1', 'w₁', 'kN/m'], ['w2', 'w₂', 'kN/m']],
    moment: [['x', 'x', 'm'], ['M', 'M', 'kN·m']]
  };

  const DEFAULT_SECTION = {
    mode: 'rc', b: 300, h: 500, fc: 25, fy: 420, fyt: 420, cover: 40, dbar: 20, dtop: 16, dstir: 10, legs: 2,
    selfWeight: true, gamma: 24, Ifac: 1, E: 200, I: 200, sw: 0
  };
  const DEFAULT_SETTINGS = { gD: 1.2, gL: 1.6, use14: true, code: 'aci318-19', deflLimit: 240, view: 'U1', bmdTension: false };

  const EXAMPLES = {
    ss: { name: 'Simply supported — UDL + point load', L: 6,
      supports: [{ type: 'pin', x: 0 }, { type: 'roller', x: 6 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 6, w: 15 }, { type: 'point', case: 'L', x: 3, P: 40 }] },
    cant: { name: 'Cantilever — UDL + tip load', L: 3,
      supports: [{ type: 'fixed', x: 0 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 3, w: 12 }, { type: 'point', case: 'L', x: 3, P: 20 }] },
    ff: { name: 'Fixed–fixed — UDL', L: 6,
      supports: [{ type: 'fixed', x: 0 }, { type: 'fixed', x: 6 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 6, w: 20 }, { type: 'udl', case: 'L', x1: 0, x2: 6, w: 10 }] },
    prop: { name: 'Propped cantilever — triangular load', L: 5,
      supports: [{ type: 'fixed', x: 0 }, { type: 'roller', x: 5 }],
      loads: [{ type: 'uvl', case: 'D', x1: 0, x2: 5, w1: 0, w2: 30 }] },
    over: { name: 'Overhanging beam — mixed loads', L: 8,
      supports: [{ type: 'pin', x: 0 }, { type: 'roller', x: 6 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 8, w: 10 }, { type: 'point', case: 'L', x: 2.5, P: 30 },
        { type: 'point', case: 'L', x: 8, P: 15 }, { type: 'moment', case: 'D', x: 4, M: 20, dir: 'cw' }] },
    cont: { name: 'Two-span continuous beam', L: 10,
      supports: [{ type: 'pin', x: 0 }, { type: 'roller', x: 5 }, { type: 'roller', x: 10 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 10, w: 18 }, { type: 'udl', case: 'L', x1: 0, x2: 10, w: 12 }] },
    three: { name: 'Three-span continuous — mixed loads', L: 15,
      supports: [{ type: 'pin', x: 0 }, { type: 'roller', x: 5 }, { type: 'roller', x: 10 }, { type: 'roller', x: 15 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 15, w: 15 }, { type: 'point', case: 'L', x: 2.5, P: 30 },
        { type: 'uvl', case: 'L', x1: 10, x2: 15, w1: 0, w2: 20 }] },
    gerber: { name: 'Beam with internal hinge (Gerber)', L: 8,
      supports: [{ type: 'fixed', x: 0 }, { type: 'hinge', x: 3 }, { type: 'roller', x: 8 }],
      loads: [{ type: 'udl', case: 'D', x1: 0, x2: 8, w: 10 }, { type: 'point', case: 'L', x: 5.5, P: 25 }] }
  };

  let state = null;
  let last = null; // last computed results

  // ---------------------------------------------------------------------------
  // State helpers
  // ---------------------------------------------------------------------------
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v) { return v === '' || v === null || v === undefined ? NaN : parseFloat(v); }

  function fromExample(key, keep) {
    const ex = clone(EXAMPLES[key]);
    return {
      L: ex.L, supports: ex.supports, loads: ex.loads,
      section: keep ? keep.section : clone(DEFAULT_SECTION),
      settings: keep ? keep.settings : clone(DEFAULT_SETTINGS)
    };
  }

  function sanitize(s) {
    if (!s || typeof s !== 'object') return null;
    const out = {
      L: num(s.L),
      supports: Array.isArray(s.supports) ? s.supports.map(function (x) { return { type: String(x.type || 'pin'), x: num(x.x) }; }) : [],
      loads: Array.isArray(s.loads) ? s.loads.map(function (l) {
        const o = { type: String(l.type || 'point'), case: l.case === 'L' ? 'L' : 'D' };
        ['x', 'x1', 'x2', 'P', 'w', 'w1', 'w2', 'M'].forEach(function (k) { if (k in l) o[k] = num(l[k]); });
        if (o.type === 'moment') o.dir = l.dir === 'ccw' ? 'ccw' : 'cw';
        return o;
      }) : [],
      section: Object.assign(clone(DEFAULT_SECTION), s.section || {}),
      settings: Object.assign(clone(DEFAULT_SETTINGS), s.settings || {})
    };
    return out;
  }

  function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }

  function encodeState() {
    return btoa(unescape(encodeURIComponent(JSON.stringify(state)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeState(str) {
    try {
      str = str.replace(/-/g, '+').replace(/_/g, '/');
      while (str.length % 4) str += '=';
      return sanitize(JSON.parse(decodeURIComponent(escape(atob(str)))));
    } catch (e) { return null; }
  }

  function blankState(keep) {
    return {
      L: NaN, supports: [], loads: [],
      section: keep ? keep.section : clone(DEFAULT_SECTION),
      settings: keep ? keep.settings : clone(DEFAULT_SETTINGS)
    };
  }

  function loadInitial() {
    const m = /[#&]s=([^&]+)/.exec(location.hash);
    if (m) { const s = decodeState(m[1]); if (s) return s; }
    try { const raw = localStorage.getItem(STORAGE_KEY); if (raw) { const s = sanitize(JSON.parse(raw)); if (s) return s; } } catch (e) { /* ignore */ }
    return blankState();
  }

  // ---------------------------------------------------------------------------
  // Input rendering
  // ---------------------------------------------------------------------------
  function optionList(list, current) {
    return list.map(function (o) { return '<option value="' + o.v + '"' + (o.v === current ? ' selected' : '') + '>' + o.t + '</option>'; }).join('');
  }
  function valStr(v) { return isFinite(v) ? String(v) : ''; }

  function renderSupports() {
    const box = $('#supports');
    box.innerHTML = '';
    state.supports.forEach(function (s, i) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML =
        '<span class="idx">' + (i + 1) + '</span>' +
        '<select class="type" aria-label="Support type">' + optionList(SUPPORT_TYPES, s.type) + '</select>' +
        '<label class="mini"><span>x</span><input type="number" step="any" value="' + valStr(s.x) + '" aria-label="Position"><em>m</em></label>' +
        '<button type="button" class="del" title="Remove" aria-label="Remove support">✕</button>';
      $('select', row).addEventListener('change', function (e) { s.type = e.target.value; changed(); });
      $('input', row).addEventListener('input', function (e) { s.x = num(e.target.value); changed(); });
      $('.del', row).addEventListener('click', function () { state.supports.splice(i, 1); renderSupports(); changed(); });
      box.appendChild(row);
    });
    if (!state.supports.length) box.innerHTML = '<p class="empty">No supports yet.</p>';
  }

  function defaultLoad(type, prev) {
    const L = isFinite(state.L) ? state.L : 6;
    const c = prev ? prev.case : 'D';
    const x = prev && isFinite(prev.x) ? prev.x : prev && isFinite(prev.x1) ? prev.x1 : L / 2;
    if (type === 'point') return { type: type, case: c, x: x, P: 10 };
    if (type === 'moment') return { type: type, case: c, x: x, M: 10, dir: 'cw' };
    const x1 = prev && isFinite(prev.x1) ? prev.x1 : 0, x2 = prev && isFinite(prev.x2) ? prev.x2 : L;
    if (type === 'udl') return { type: type, case: c, x1: x1, x2: x2, w: prev && isFinite(prev.w1) ? prev.w2 : 10 };
    return { type: type, case: c, x1: x1, x2: x2, w1: 0, w2: prev && isFinite(prev.w) ? prev.w : 10 };
  }

  function renderLoads() {
    const box = $('#loads');
    box.innerHTML = '';
    state.loads.forEach(function (ld, i) {
      const row = document.createElement('div');
      row.className = 'row load-row case-row-' + ld.case;
      let html = '<span class="idx">' + (i + 1) + '</span>' +
        '<select class="type" aria-label="Load type">' + optionList(LOAD_TYPES, ld.type) + '</select>' +
        '<select class="case" aria-label="Load case" title="Load case">' + optionList([{ v: 'D', t: 'Dead' }, { v: 'L', t: 'Live' }], ld.case) + '</select>' +
        '<button type="button" class="del" title="Remove" aria-label="Remove load">✕</button><div class="fields">';
      LOAD_FIELDS[ld.type].forEach(function (f) {
        html += '<label class="mini"><span>' + f[1] + '</span><input type="number" step="any" data-k="' + f[0] + '" value="' + valStr(ld[f[0]]) + '"><em>' + f[2] + '</em></label>';
      });
      if (ld.type === 'moment') html += '<select class="dir" aria-label="Direction">' + optionList([{ v: 'cw', t: '↻ clockwise' }, { v: 'ccw', t: '↺ anticlockwise' }], ld.dir) + '</select>';
      html += '</div>';
      row.innerHTML = html;
      $('select.type', row).addEventListener('change', function (e) {
        state.loads[i] = defaultLoad(e.target.value, ld); renderLoads(); changed();
      });
      $('select.case', row).addEventListener('change', function (e) { ld.case = e.target.value; row.className = 'row load-row case-row-' + ld.case; changed(); });
      const dir = $('select.dir', row);
      if (dir) dir.addEventListener('change', function (e) { ld.dir = e.target.value; changed(); });
      $$('input[data-k]', row).forEach(function (inp) {
        inp.addEventListener('input', function () { ld[inp.dataset.k] = num(inp.value); changed(); });
      });
      $('.del', row).addEventListener('click', function () { state.loads.splice(i, 1); renderLoads(); changed(); });
      box.appendChild(row);
    });
    if (!state.loads.length) box.innerHTML = '<p class="empty">No loads yet — add one below.</p>';
  }

  function fillBarSelects() {
    $$('select.bars').forEach(function (s) { s.innerHTML = BARS.map(function (d) { return '<option value="' + d + '">Ø' + d + '</option>'; }).join(''); });
    $$('select.stirbars').forEach(function (s) { s.innerHTML = STIRRUPS.map(function (d) { return '<option value="' + d + '">Ø' + d + '</option>'; }).join(''); });
  }

  function syncForm() {
    $('#L').value = valStr(state.L);
    $$('[data-sec]').forEach(function (inp) {
      const k = inp.dataset.sec, v = state.section[k];
      if (inp.type === 'radio') inp.checked = inp.value === v;
      else if (inp.type === 'checkbox') inp.checked = !!v;
      else inp.value = valStr(typeof v === 'number' ? v : num(v));
    });
    $$('[data-set]').forEach(function (inp) {
      const k = inp.dataset.set, v = state.settings[k];
      if (inp.id === 'view') return;
      if (inp.type === 'checkbox') inp.checked = !!v;
      else inp.value = String(v);
    });
    toggleMode();
    renderSupports();
    renderLoads();
  }

  function toggleMode() {
    const rc = state.section.mode === 'rc';
    $('#rc-fields').hidden = !rc;
    $('#custom-fields').hidden = rc;
    $('#design-card').hidden = !rc;
  }

  function bindForm() {
    $('#L').addEventListener('input', function (e) { state.L = num(e.target.value); changed(); });
    $$('[data-sec]').forEach(function (inp) {
      const k = inp.dataset.sec;
      const ev = inp.tagName === 'SELECT' || inp.type === 'checkbox' || inp.type === 'radio' ? 'change' : 'input';
      inp.addEventListener(ev, function () {
        if (inp.type === 'radio') { if (inp.checked) state.section[k] = inp.value; toggleMode(); }
        else if (inp.type === 'checkbox') state.section[k] = inp.checked;
        else state.section[k] = num(inp.value);
        changed();
      });
    });
    $$('[data-set]').forEach(function (inp) {
      const k = inp.dataset.set;
      const ev = inp.tagName === 'SELECT' || inp.type === 'checkbox' ? 'change' : 'input';
      inp.addEventListener(ev, function () {
        if (inp.type === 'checkbox') state.settings[k] = inp.checked;
        else if (k === 'code' || k === 'view') state.settings[k] = inp.value;
        else state.settings[k] = num(inp.value);
        changed(k === 'view' || k === 'bmdTension');
      });
    });
    $('#add-support').addEventListener('click', function () {
      const L = isFinite(state.L) ? state.L : 0;
      const used = state.supports.map(function (s) { return s.x; });
      let x = used.indexOf(0) < 0 ? 0 : used.indexOf(L) < 0 ? L : L / 2;
      state.supports.push({ type: 'roller', x: x });
      renderSupports(); changed();
    });
    $$('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () { state.loads.push(defaultLoad(b.dataset.add)); renderLoads(); changed(); });
    });

    const exSel = $('#example');
    Object.keys(EXAMPLES).forEach(function (k) { const o = document.createElement('option'); o.value = k; o.textContent = EXAMPLES[k].name; exSel.appendChild(o); });
    exSel.addEventListener('change', function () {
      if (!exSel.value) return;
      state = fromExample(exSel.value, state);
      exSel.value = '';
      syncForm(); changed();
      toast('Example loaded');
    });

    $('#beam-new').addEventListener('click', function () {
      if ((state.supports.length || state.loads.length) && !ask('Clear the beam and start blank?')) return;
      state = blankState(state);
      syncForm(); changed();
    });
    // crosshair
    $$('svg.fig.plot, svg.fig-beam').forEach(function (svg) {
      svg.addEventListener('pointermove', function (e) { crosshair(Draw.svgXtoBeamX(svg, e.clientX)); });
      svg.addEventListener('pointerleave', function () { crosshair(null); });
    });
  }

  let timer = null;
  function changed(fast) {
    save();
    if (location.hash) history.replaceState(null, '', location.href.split('#')[0]);
    clearTimeout(timer);
    timer = setTimeout(compute, fast ? 0 : 140);
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // ---------------------------------------------------------------------------
  // Analysis
  // ---------------------------------------------------------------------------
  function sectionProps(sec) {
    if (sec.mode === 'rc') {
      const Ec = 4700 * Math.sqrt(sec.fc);
      const Ig = sec.b * Math.pow(sec.h, 3) / 12;
      const fac = isFinite(sec.Ifac) && sec.Ifac > 0 ? sec.Ifac : 1;
      return { Ec: Ec, Ig: Ig, EI: Ec * Ig * fac * 1e-9, sw: sec.selfWeight ? sec.gamma * sec.b * sec.h / 1e6 : 0 };
    }
    return { EI: sec.E * sec.I, sw: isFinite(sec.sw) ? sec.sw : 0 };
  }

  function combos() {
    const s = state.settings;
    const list = [{ id: 'U1', label: trim(s.gD) + 'D + ' + trim(s.gL) + 'L', fD: s.gD, fL: s.gL, ult: true }];
    if (s.use14) list.push({ id: 'U2', label: '1.4D', fD: 1.4, fL: 0, ult: true });
    list.push({ id: 'S', label: 'D + L (service)', fD: 1, fL: 1 });
    list.push({ id: 'D', label: 'D only', fD: 1, fL: 0 });
    list.push({ id: 'L', label: 'L only', fD: 0, fL: 1 });
    return list;
  }

  function allLoads(sw) {
    const out = state.loads.slice();
    if (sw > 0 && isFinite(state.L)) out.push({ type: 'udl', case: 'D', x1: 0, x2: state.L, w: sw, _sw: true });
    return out;
  }

  function factored(loads, fD, fL) {
    const out = [];
    loads.forEach(function (ld) {
      const f = ld.case === 'L' ? fL : fD;
      if (!f) return;
      if (ld.type === 'point') out.push({ type: 'point', x: ld.x, P: f * ld.P });
      else if (ld.type === 'moment') out.push({ type: 'moment', x: ld.x, M: f * ld.M * (ld.dir === 'ccw' ? -1 : 1) });
      else if (ld.type === 'udl') out.push({ type: 'udl', x1: ld.x1, x2: ld.x2, w: f * ld.w });
      else if (ld.type === 'uvl') out.push({ type: 'uvl', x1: ld.x1, x2: ld.x2, w1: f * ld.w1, w2: f * ld.w2 });
    });
    return out;
  }

  function compute() {
    if ($('#ws-beam').hidden) return;
    const msgs = [];
    const sec = state.section;
    if (!(state.L > 0) && !state.supports.length && !state.loads.length) {
      $('#messages').innerHTML = '<div class="msg info"><b>Getting started</b><ul><li>Enter the beam length, add supports (pin, roller, fixed, guided, internal hinge) and loads — nothing is pre-set.</li>' +
        '<li>Or pick one of the <b>Examples</b> and edit it. For frames, columns and trusses use the <b>Frame · Column · Truss</b> tab at the top.</li></ul></div>';
      $('#results').classList.add('empty-state');
      ['#svg-beam', '#svg-sfd', '#svg-bmd', '#svg-defl'].forEach(function (s) { const g = $(s); while (g.firstChild) g.removeChild(g.firstChild); g.setAttribute('viewBox', '0 0 10 1'); });
      last = null;
      return;
    }
    $('#results').classList.remove('empty-state');
    if (sec.mode === 'rc') {
      ['b', 'h', 'fc', 'fy', 'fyt', 'cover'].forEach(function (k) { if (!(sec[k] > 0)) msgs.push('Section: enter a positive value for ' + k + '.'); });
      if (sec.cover * 2 + sec.dstir * 2 + sec.dbar * 2 >= sec.b) msgs.push('Section: width b is too small for the cover, stirrups and bars.');
    } else if (!(sec.E > 0) || !(sec.I > 0)) msgs.push('Section: enter positive values for E and I.');

    const sp = sectionProps(sec);
    const cs = combos();
    const base = {
      L: state.L, EI: sp.EI,
      supports: state.supports.filter(function (s) { return s.type !== 'hinge'; }).map(function (s) { return { type: s.type, x: s.x }; }),
      hinges: state.supports.filter(function (s) { return s.type === 'hinge'; }).map(function (s) { return s.x; })
    };
    const loads = allLoads(msgs.length ? 0 : sp.sw);
    const res = {};
    if (!msgs.length) {
      // validate with every load present
      const chk = BeamSolver.analyze(Object.assign({}, base, { loads: factored(loads, 1, 1) }));
      if (!chk.ok) chk.errors.forEach(function (e) { msgs.push(e); });
    }
    if (!msgs.length) cs.forEach(function (c) { res[c.id] = BeamSolver.analyze(Object.assign({}, base, { loads: factored(loads, c.fD, c.fL) })); });

    // view selector
    const view = $('#view');
    view.innerHTML = cs.map(function (c) { return '<option value="' + c.id + '">' + c.label + '</option>'; }).join('');
    if (!cs.some(function (c) { return c.id === state.settings.view; })) state.settings.view = 'U1';
    view.value = state.settings.view;

    if (msgs.length) {
      showMessages(msgs, 'error');
      $('#results').classList.add('stale');
      last = null;
      return;
    }
    $('#results').classList.remove('stale');
    last = { res: res, combos: cs, sp: sp, loads: loads, base: base };
    const warnings = [];
    const ref = res.S;
    if (ref.stability.indeterminacy > 0) { /* informational only */ }
    if (Math.abs(ref.equilibrium.Vend) > 1e-6 * Math.max(1, ref.extremes.absV)) warnings.push('Equilibrium residual is larger than expected — please report this case.');

    renderResults(warnings);
  }

  function showMessages(list, kind) {
    $('#messages').innerHTML = list.length
      ? '<div class="msg ' + kind + '"><b>' + (kind === 'error' ? 'Please fix:' : 'Notes:') + '</b><ul>' + list.map(function (m) { return '<li>' + m + '</li>'; }).join('') + '</ul></div>'
      : '';
  }

  // ---------------------------------------------------------------------------
  // Results
  // ---------------------------------------------------------------------------
  function comboLabel(id) { const c = last.combos.filter(function (c) { return c.id === id; })[0]; return c ? c.label : id; }

  function renderResults(warnings) {
    const r = last.res[state.settings.view] || last.res.U1;
    const viewLabel = comboLabel(state.settings.view);
    $('#print-view').textContent = 'Diagrams shown for load combination: ' + viewLabel;

    // loading diagram (unfactored loads shown with case tags)
    const drawLoads = last.loads.map(function (l) { return Object.assign({}, l); });
    Draw.beam($('#svg-beam'), { L: r.L, loads: drawLoads, supports: state.supports, reactions: r.reactions, keyPoints: r.keyPoints });

    const keyXs = r.keyPoints;
    const sx = r.samples.x;
    const keyLabels = function (arr) {
      const out = [];
      for (let i = 0; i < sx.length; i++) {
        const isKey = keyXs.some(function (k) { return Math.abs(k - sx[i]) < 1e-7 * r.L; });
        if (isKey) out.push({ x: sx[i], v: arr[i] });
      }
      return out;
    };

    const e = r.extremes;
    Draw.plot($('#svg-sfd'), {
      kind: 'V', L: r.L, xs: sx, ys: r.samples.V, keyXs: keyXs, extraLabels: keyLabels(r.samples.V),
      title: 'Shear force diagram — V (kN)', note: viewLabel + ' · max |V| = ' + fmt(e.absV)
    });
    Draw.plot($('#svg-bmd'), {
      kind: 'M', L: r.L, xs: sx, ys: r.samples.M, keyXs: keyXs, extraLabels: keyLabels(r.samples.M), zeros: r.contraflexure,
      invert: !!state.settings.bmdTension,
      title: 'Bending moment diagram — M (kN·m)',
      note: (state.settings.bmdTension ? 'tension side' : 'sagging + up') + ' · M+ ' + fmt(Math.max(0, e.M.max.v)) + ' · M− ' + fmt(Math.min(0, e.M.min.v))
    });
    const dmm = Array.prototype.map.call(r.defl, function (v) { return v * 1000; });
    Draw.plot($('#svg-defl'), {
      kind: 'D', L: r.L, xs: Array.prototype.slice.call(r.nodes), ys: dmm, keyXs: keyXs, decimals: 2,
      title: 'Deflected shape — δ (mm)', note: viewLabel + ' · EI = ' + fmt(r.EI, 0) + ' kN·m²', height: 200
    });

    renderSummary(r, viewLabel);
    renderReactionTable();
    const designMsgs = state.section.mode === 'rc' ? renderDesign() : [];
    showMessages(warnings.concat(designMsgs), 'warn');
  }

  function stat(label, value, sub, cls) {
    return '<div class="stat ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  }

  function renderSummary(r, viewLabel) {
    const e = r.extremes;
    const ind = r.stability.indeterminacy;
    const det = ind === 0 ? 'Statically determinate' : ind > 0 ? 'Indeterminate to degree ' + ind : 'Check supports';
    const dm = e.dMax;
    let html = '';
    html += stat('Max shear |V|', fmt(e.absV) + ' kN', 'V+ ' + fmt(e.V.max.v) + ' · V− ' + fmt(e.V.min.v));
    html += stat('Max sagging M+', fmt(Math.max(0, e.M.max.v)) + ' kN·m', e.M.max.v > 0 ? 'at x = ' + fmt(e.M.max.x) + ' m' : 'none');
    html += stat('Max hogging M−', fmt(Math.min(0, e.M.min.v)) + ' kN·m', e.M.min.v < 0 ? 'at x = ' + fmt(e.M.min.x) + ' m' : 'none');
    html += stat('Max deflection', fmt(dm.v * 1000) + ' mm', 'at x = ' + fmt(dm.x) + ' m (' + (dm.v <= 0 ? 'down' : 'up') + ')');
    html += stat('Contraflexure', r.contraflexure.length ? r.contraflexure.map(function (x) { return fmt(x); }).join(', ') + ' m' : 'none', 'points where M = 0');
    html += stat('Structure', det, r.reactions.length + ' support' + (r.reactions.length > 1 ? 's' : '') + (r.hinges.length ? ', ' + r.hinges.length + ' hinge' + (r.hinges.length > 1 ? 's' : '') : ''));
    $('#summary').innerHTML = html + '<p class="small muted">Values above are for <b>' + viewLabel + '</b>. Change “Results for” to see another combination.</p>';
  }

  function renderReactionTable() {
    const cs = last.combos, res = last.res;
    const rs = res.S.reactions;
    let h = '<table><thead><tr><th>Support</th><th>x (m)</th><th>Reaction</th>';
    cs.forEach(function (c) { h += '<th>' + c.label + '</th>'; });
    h += '</tr></thead><tbody>';
    rs.forEach(function (r0, i) {
      const name = { pin: 'Pin', roller: 'Roller', fixed: 'Fixed', guided: 'Guided' }[r0.type];
      h += '<tr><td>' + (i + 1) + '. ' + name + '</td><td>' + fmt(r0.x) + '</td><td>R (kN, ↑+)</td>';
      cs.forEach(function (c) { h += '<td>' + fmt(res[c.id].reactions[i].R) + '</td>'; });
      h += '</tr>';
      if (r0.type === 'fixed' || r0.type === 'guided') {
        h += '<tr><td></td><td></td><td>M (kN·m, ↺+)</td>';
        cs.forEach(function (c) { h += '<td>' + fmt(res[c.id].reactions[i].M) + '</td>'; });
        h += '</tr>';
      }
    });
    h += '</tbody></table>';
    $('#react-table').innerHTML = h;
  }

  // ---------------------------------------------------------------------------
  // Design
  // ---------------------------------------------------------------------------
  function spans(supports, L) {
    const xs = supports.filter(function (s) { return s.type !== 'hinge' && s.type !== 'guided'; }).map(function (s) { return +s.x; }).sort(function (a, b) { return a - b; });
    const out = [];
    if (!xs.length) return out;
    if (xs[0] > 1e-9) out.push({ a: 0, b: xs[0], Lref: 2 * xs[0], kind: 'overhang' });
    for (let i = 1; i < xs.length; i++) out.push({ a: xs[i - 1], b: xs[i], Lref: xs[i] - xs[i - 1], kind: 'span' });
    if (xs[xs.length - 1] < L - 1e-9) out.push({ a: xs[xs.length - 1], b: L, Lref: 2 * (L - xs[xs.length - 1]), kind: 'overhang' });
    return out;
  }

  function deflCheck(r, limit) {
    // governing ratio over all spans
    let worst = null;
    spans(state.supports, r.L).forEach(function (sp) {
      let dmax = 0, xat = sp.a;
      for (let i = 0; i < r.nodes.length; i++) {
        const x = r.nodes[i];
        if (x < sp.a - 1e-9 || x > sp.b + 1e-9) continue;
        if (Math.abs(r.defl[i]) > dmax) { dmax = Math.abs(r.defl[i]); xat = x; }
      }
      const allow = sp.Lref / limit;
      const ratio = dmax / allow;
      if (!worst || ratio > worst.ratio) worst = { span: sp, d: dmax * 1000, allow: allow * 1000, ratio: ratio, x: xat };
    });
    return worst;
  }

  function badge(ok) { return ok ? '<span class="ok">✔ OK</span>' : '<span class="ng">✘ NOT OK</span>'; }

  function renderDesign() {
    const sec = state.section, set = state.settings;
    const res = last.res;
    const ults = last.combos.filter(function (c) { return c.ult; });
    let Mpos = 0, Mneg = 0, Vu = 0, cPos = '', cNeg = '', cV = '';
    ults.forEach(function (c) {
      const e = res[c.id].extremes;
      if (e.M.max.v > Mpos) { Mpos = e.M.max.v; cPos = c.label; }
      if (-e.M.min.v > Mneg) { Mneg = -e.M.min.v; cNeg = c.label; }
      if (e.absV > Vu) { Vu = e.absV; cV = c.label; }
    });
    const tiny = 1e-6;
    const p = { b: sec.b, h: sec.h, fc: sec.fc, fy: sec.fy, cover: sec.cover, dstir: sec.dstir, code: set.code };
    const bot = Mpos > tiny ? RCDesign.flexure(Mpos, Object.assign({}, p, { db: sec.dbar, dbc: sec.dtop })) : null;
    const top = Mneg > tiny ? RCDesign.flexure(Mneg, Object.assign({}, p, { db: sec.dtop, dbc: sec.dbar })) : null;
    const dEff = bot ? bot.d : top ? top.d : sec.h - sec.cover - sec.dstir - sec.dbar / 2;
    const sh = RCDesign.shear(Vu, { b: sec.b, d: dEff, fc: sec.fc, fyt: sec.fyt, dstir: sec.dstir, legs: +sec.legs });

    const dTot = deflCheck(res.S, set.deflLimit);
    const dLive = deflCheck(res.L, 360);

    // bars actually placed
    const botN = bot ? bot.nb : 2;
    const topMainN = top ? top.nb : 0;
    const topHang = 2;
    const compBot = top && top.doubly ? top.nbc : 0;   // compression steel needed at bottom near supports
    const compTop = bot && bot.doubly ? bot.nbc : 0;   // compression steel needed at top at mid-span

    const msgs = [];
    [bot, top].forEach(function (d) { if (d) d.warnings.forEach(function (w) { msgs.push(w); }); });
    sh.warnings.forEach(function (w) { msgs.push(w); });

    $('#code-badge').textContent = set.code === 'aci318-14' ? 'ACI 318-14 style' : 'ACI 318-19';

    function flexRow(title, d, Mu, comb, place) {
      if (!d) return '<tr><td>' + title + '</td><td>—</td><td colspan="3" class="muted">No ' + (place === 'bottom' ? 'positive' : 'negative') + ' moment — provide ' + (place === 'bottom' ? '2 – Ø' + sec.dbar : '2 – Ø' + sec.dtop + ' hanger bars') + '</td></tr>';
      return '<tr><td>' + title + '<small>' + comb + '</small></td><td>' + fmt(Mu, 1) + ' kN·m</td>' +
        '<td><b>' + d.nb + ' – Ø' + d.db + '</b>' + (d.layers > 1 ? ' (2 layers)' : '') + (d.doubly ? '<br><small>+ ' + d.nbc + ' – Ø' + d.dbc + ' compression bars</small>' : '') +
        '<small>A<sub>s</sub> ' + fmt(d.As, 0) + ' mm² (req. ' + fmt(Math.max(d.AsReq, d.AsMin), 0) + ')</small></td>' +
        '<td>' + fmt(d.cap.phiMn, 1) + ' kN·m</td><td>' + badge(d.ok) + '</td></tr>';
    }

    let h = '<table class="design"><thead><tr><th>Check</th><th>Demand</th><th>Provided</th><th>Capacity</th><th></th></tr></thead><tbody>';
    h += flexRow('Bottom steel (sagging)', bot, Mpos, cPos, 'bottom');
    h += flexRow('Top steel (hogging)', top, Mneg, cNeg, 'top');
    h += '<tr><td>Shear stirrups<small>' + cV + '</small></td><td>' + fmt(Vu, 1) + ' kN</td><td><b>Ø' + sec.dstir + ' – ' + sec.legs + ' legged @ ' + sh.sProv + ' mm c/c</b><small>φV<sub>c</sub> = ' + fmt(sh.phiVc, 1) + ' kN</small></td><td>' + fmt(sh.phiVn, 1) + ' kN</td><td>' + badge(sh.ok) + '</td></tr>';
    if (dTot) h += '<tr><td>Deflection, D + L<small>' + (dTot.span.kind === 'overhang' ? 'overhang, span = 2 × ' : 'span ') + fmt(dTot.span.b - dTot.span.a) + ' m</small></td><td>' + fmt(dTot.d, 2) + ' mm</td><td>limit span/' + set.deflLimit + '</td><td>' + fmt(dTot.allow, 2) + ' mm</td><td>' + badge(dTot.ratio <= 1) + '</td></tr>';
    if (dLive) h += '<tr><td>Deflection, L only<small>immediate</small></td><td>' + fmt(dLive.d, 2) + ' mm</td><td>limit span/360</td><td>' + fmt(dLive.allow, 2) + ' mm</td><td>' + badge(dLive.ratio <= 1) + '</td></tr>';
    h += '</tbody></table>';
    h += '<p class="small muted">Design actions are the envelope of ' + ults.map(function (c) { return c.label; }).join(' and ') + '. Shear is designed for the maximum V<sub>u</sub> (conservative — ACI allows V<sub>u</sub> at d from the support face). ' +
      'E<sub>c</sub> = ' + fmt(last.sp.Ec, 0) + ' MPa, I<sub>g</sub> = ' + fmt(last.sp.Ig / 1e6, 1) + '×10⁶ mm⁴' + (sec.Ifac !== 1 ? ' × ' + sec.Ifac : '') + (sec.selfWeight ? ', self-weight ' + fmt(last.sp.sw, 2) + ' kN/m included as dead load' : '') + '.</p>';
    if (bot) {
      const alts = RCDesign.alternatives(Math.max(bot.AsReq, bot.AsMin), Object.assign({}, p, { db: sec.dbar }), [12, 16, 20, 25])
        .map(function (a) { return a.n + '–Ø' + a.db + (a.layers > 1 ? '*' : ''); });
      h += '<p class="small">Bottom bar alternatives: ' + alts.join(' · ') + ' <span class="muted">(* needs two layers)</span></p>';
    }
    $('#design-summary').innerHTML = h;

    // sections
    const perB = RCDesign.barsPerLayer(sec, sec.dbar), perT = RCDesign.barsPerLayer(sec, sec.dtop);
    const stirText = 'Ø' + sec.dstir + ' @ ' + sh.sProv + ' c/c';
    Draw.section($('#svg-sec-pos'), {
      title: 'Section at max sagging moment', subtitle: Mpos > tiny ? 'M = ' + fmt(Mpos, 1) + ' kN·m' : 'no sagging moment',
      b: sec.b, h: sec.h, cover: sec.cover, dstir: sec.dstir, stirrupText: stirText,
      bot: { n: botN, db: sec.dbar, perLayer: perB, main: true, text: botN + ' – Ø' + sec.dbar },
      top: { n: Math.max(topHang, compTop), db: sec.dtop, perLayer: perT, main: compTop > 0, text: Math.max(topHang, compTop) + ' – Ø' + sec.dtop + (compTop ? ' (compr.)' : ' (hanger)') }
    });
    $('#svg-sec-neg').style.display = Mneg > tiny ? '' : 'none';
    Draw.section($('#svg-sec-neg'), {
      title: 'Section at max hogging moment', subtitle: Mneg > tiny ? 'M = −' + fmt(Mneg, 1) + ' kN·m' : 'no hogging moment',
      b: sec.b, h: sec.h, cover: sec.cover, dstir: sec.dstir, stirrupText: stirText,
      bot: { n: Math.max(botN, compBot), db: sec.dbar, perLayer: perB, main: compBot > 0, text: Math.max(botN, compBot) + ' – Ø' + sec.dbar + (compBot ? ' (compr.)' : '') },
      top: { n: Math.max(topHang, topMainN), db: sec.dtop, perLayer: perT, main: topMainN > 0, text: Math.max(topHang, topMainN) + ' – Ø' + sec.dtop }
    });

    // elevation: negative-moment zones (union over ultimate combos) extended per ACI
    const zones = negativeZones(ults.map(function (c) { return res[c.id]; }), dEff, sec.dtop);
    const extraN = Math.max(0, topMainN - topHang);
    Draw.elevation($('#svg-elev'), {
      L: res.S.L, supports: state.supports, s: sh.sProv, negZones: topMainN > topHang ? zones : [],
      botText: botN + ' – Ø' + sec.dbar + ' continuous' + (compBot ? ' (' + compBot + ' bars needed as compression steel at supports)' : ''),
      topText: topHang + ' – Ø' + sec.dtop + ' continuous' + (compTop ? ' (increase to ' + compTop + ' bars as compression steel at mid-span)' : ''),
      extraText: extraN > 0 && zones.length ? '+ ' + extraN + ' – Ø' + sec.dtop + ' extra top bars over hogging zones (incl. extension max(d, 12db, ln/16) past M = 0)' : '',
      stirText: 'Ø' + sec.dstir + ' – ' + sec.legs + ' legged @ ' + sh.sProv + ' mm c/c (uniform; may be relaxed where V is low)'
    });

    // steps
    let st = '';
    const stepBlock = function (title, d) {
      if (!d) return '';
      return '<details><summary>' + title + '</summary><ol>' + d.steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol></details>';
    };
    st += stepBlock('Step-by-step: bottom (sagging) reinforcement', bot);
    st += stepBlock('Step-by-step: top (hogging) reinforcement', top);
    st += stepBlock('Step-by-step: shear reinforcement', sh);
    if (dTot) {
      st += '<details><summary>Step-by-step: deflection check</summary><ol>' +
        '<li>EI = E<sub>c</sub>·I = ' + fmt(last.sp.Ec, 0) + ' MPa × ' + fmt(last.sp.Ig * (sec.Ifac || 1) / 1e6, 1) + '×10⁶ mm⁴ = ' + fmt(res.S.EI, 0) + ' kN·m²</li>' +
        '<li>Service (D + L) max deflection in governing ' + dTot.span.kind + ' = ' + fmt(dTot.d, 2) + ' mm at x = ' + fmt(dTot.x) + ' m</li>' +
        '<li>Allowable = ' + fmt(dTot.span.Lref * 1000, 0) + '/' + set.deflLimit + ' = ' + fmt(dTot.allow, 2) + ' mm → ' + badge(dTot.ratio <= 1) + '</li>' +
        (dLive ? '<li>Live-load deflection = ' + fmt(dLive.d, 2) + ' mm ≤ ' + fmt(dLive.span.Lref * 1000, 0) + '/360 = ' + fmt(dLive.allow, 2) + ' mm → ' + badge(dLive.ratio <= 1) + '</li>' : '') +
        '<li>Immediate elastic deflection; multiply sustained-load deflection by ξ/(1 + 50ρ\') for long-term effects (ACI 24.2.4).</li>' +
        '</ol></details>';
    }
    $('#design-steps').innerHTML = st;
    return msgs;
  }

  function negativeZones(results, dmm, dbt) {
    const r0 = results[0], L = r0.L;
    const N = 600, neg = [];
    for (let i = 0; i <= N; i++) {
      const x = L * i / N;
      let m = 0;
      results.forEach(function (r) { m = Math.min(m, r.momentAt(x, -1), r.momentAt(x, 1)); });
      neg.push(m < -1e-6 * Math.max(1, Math.abs(r0.extremes.M.min.v)));
    }
    const sp = spans(state.supports, L);
    const ln = sp.length ? Math.max.apply(null, sp.map(function (s) { return s.b - s.a; })) : L;
    const ext = Math.max(dmm / 1000, 12 * dbt / 1000, ln / 16);
    const zones = [];
    let start = null;
    for (let i = 0; i <= N; i++) {
      if (neg[i] && start === null) start = i;
      if ((!neg[i] || i === N) && start !== null) {
        const end = neg[i] ? i : i - 1;
        zones.push([Math.max(0, L * start / N - ext), Math.min(L, L * end / N + ext)]);
        start = null;
      }
    }
    // merge overlaps
    const merged = [];
    zones.forEach(function (z) {
      const lastZ = merged[merged.length - 1];
      if (lastZ && z[0] <= lastZ[1]) lastZ[1] = Math.max(lastZ[1], z[1]); else merged.push(z.slice());
    });
    return merged;
  }

  // ---------------------------------------------------------------------------
  // Crosshair read-out
  // ---------------------------------------------------------------------------
  function crosshair(x) {
    const svgs = ['#svg-beam', '#svg-sfd', '#svg-bmd', '#svg-defl'].map(function (s) { return $(s); });
    if (x === null || !last) {
      svgs.forEach(Draw.hideCrosshair);
      return;
    }
    const r = last.res[state.settings.view] || last.res.U1;
    const V = r.shearAt(x, 1), M = r.momentAt(x, 1), d = r.deflAt(x) * 1000;
    Draw.showCrosshair(svgs[0], x);
    Draw.showCrosshair(svgs[1], x, V);
    Draw.showCrosshair(svgs[2], x, M);
    Draw.showCrosshair(svgs[3], x, d);
    $('#readout').innerHTML = '<b>x = ' + fmt(x) + ' m</b><span>V = ' + fmt(V) + ' kN</span><span>M = ' + fmt(M) + ' kN·m</span><span>δ = ' + fmt(d, 3) + ' mm</span>';
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  state = loadInitial();
  fillBarSelects();
  bindForm();
  syncForm();
  compute();

  // redraw figures at their new pixel width when the window size changes
  let lastW = window.innerWidth, rz = null;
  window.addEventListener('resize', function () {
    clearTimeout(rz);
    rz = setTimeout(function () { if (window.innerWidth !== lastW) { lastW = window.innerWidth; compute(); } }, 150);
  });
  // show every step-by-step block in the printed report
  window.addEventListener('beforeprint', function () { $$('details').forEach(function (d) { d.open = true; }); });

  window.BeamApp = {
    getState: function () { return state; },
    getResults: function () { return last; },
    compute: compute,
    shareHash: function () { return 's=' + encodeState(); },
    setState: function (s) { const x = sanitize(s); if (!x) return false; state = x; syncForm(); changed(); return true; }
  };
})();
