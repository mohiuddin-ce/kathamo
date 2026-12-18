/*!
 * Frame · Column · Truss workspace — user interface.
 * User conventions: x → right, y ↑ up (m); forces Fx → +, Fy ↓ + (downward positive), moments ↻ clockwise +.
 */
(function () {
  'use strict';
  // confirm() is blocked inside some embedded viewers (it then returns false at once): treat that as yes
  function ask(m) { try { const t = Date.now(); const r = window.confirm(m); return r || Date.now() - t < 40; } catch (e) { return true; } }

  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  const fmt = Draw.fmt, trim = Draw.trim;
  const KEY = 'beam-analyzer-frame-v1';
  const CASES = ['D', 'L', 'W', 'E'];
  const CASE_NAMES = { D: 'Dead', L: 'Live', W: 'Wind', E: 'Earthquake' };
  const BARS = [10, 12, 16, 20, 22, 25, 28, 32];
  const STIRRUPS = [8, 10, 12, 16];

  const SUPPORTS = [
    { v: 'free', t: 'No support', f: [0, 0, 0] },
    { v: 'pin', t: 'Pin', f: [1, 1, 0] },
    { v: 'fixed', t: 'Fixed', f: [1, 1, 1] },
    { v: 'rollerX', t: 'Roller (slides →)', f: [0, 1, 0] },
    { v: 'rollerY', t: 'Roller (slides ↕)', f: [1, 0, 0] },
    { v: 'custom', t: 'Custom…', f: null }
  ];
  const DIRS = [{ v: 'gy', t: '↓ gravity' }, { v: 'gx', t: '→ horizontal' }, { v: 'perp', t: '⊥ to member' }];

  function newSection(kind, name, o) {
    return Object.assign({
      name: name || 'S1', kind: kind || 'rc',
      b: 300, h: 450, fc: 25, fy: 420, fyt: 420, cover: 40, dbar: 20, dstir: 10, legs: 2, Ifac: 1, gamma: kind === 'general' ? 78.5 : 24,
      E: 200, A: 5000, I: 50, S: 400, fys: 250
    }, o || {});
  }
  function defaultCombos() {
    return [
      { name: '1.4D', D: 1.4, L: 0, W: 0, E: 0, type: 'ult' },
      { name: '1.2D + 1.6L', D: 1.2, L: 1.6, W: 0, E: 0, type: 'ult' },
      { name: '1.2D + 1.0L + 1.0W', D: 1.2, L: 1, W: 1, E: 0, type: 'ult' },
      { name: '0.9D + 1.0W', D: 0.9, L: 0, W: 1, E: 0, type: 'ult' },
      { name: '1.2D + 1.0L + 1.0E', D: 1.2, L: 1, W: 0, E: 1, type: 'ult' },
      { name: '0.9D + 1.0E', D: 0.9, L: 0, W: 0, E: 1, type: 'ult' },
      { name: 'D + L (service)', D: 1, L: 1, W: 0, E: 0, type: 'svc' },
      { name: 'D + L + 0.6W (service)', D: 1, L: 1, W: 0.6, E: 0, type: 'svc' }
    ];
  }
  function blank() {
    return {
      nodes: [], members: [], sections: [newSection('rc', 'S1')], loads: [], combos: defaultCombos(),
      settings: { selfWeight: true, K: 1, code: 'aci318-19', deflLimit: 240, view: 0, diag: 'M' }
    };
  }

  // ---------------------------------------------------------------------------
  // Generators (parametric — every number is editable)
  // ---------------------------------------------------------------------------
  const GEN = {
    frame: {
      name: 'Building frame (bays × storeys)',
      fields: [['bays', 'Bays', 1, ''], ['bayW', 'Bay width', 6, 'm'], ['storeys', 'Storeys', 1, ''], ['storeyH', 'Storey height', 3.5, 'm'],
        ['base', 'Base', 'fixed', 'sel:fixed,pin'], ['wD', 'Beam dead UDL', 20, 'kN/m'], ['wL', 'Beam live UDL', 10, 'kN/m'], ['H', 'Wind per floor', 15, 'kN']],
      build: function (p) {
        const s = blank();
        s.sections = [newSection('rc', 'Column', { b: 400, h: 400, dbar: 20 }), newSection('rc', 'Beam', { b: 300, h: 500, dbar: 20, dtop: 16 })];
        const nb = Math.max(1, Math.round(p.bays)), ns = Math.max(1, Math.round(p.storeys));
        const id = function (c, r) { return r * (nb + 1) + c; };
        for (let r = 0; r <= ns; r++) for (let c = 0; c <= nb; c++) s.nodes.push({ x: c * p.bayW, y: r * p.storeyH, sup: r === 0 ? p.base : 'free' });
        for (let r = 0; r < ns; r++) for (let c = 0; c <= nb; c++) s.members.push(mem(id(c, r), id(c, r + 1), 0, 'column'));
        for (let r = 1; r <= ns; r++) for (let c = 0; c < nb; c++) {
          s.members.push(mem(id(c, r), id(c + 1, r), 1, 'beam'));
          const k = s.members.length - 1;
          if (p.wD) s.loads.push({ type: 'mdist', case: 'D', member: k + 1, a: '', b: '', w1: p.wD, w2: p.wD, dir: 'gy' });
          if (p.wL) s.loads.push({ type: 'mdist', case: 'L', member: k + 1, a: '', b: '', w1: p.wL, w2: p.wL, dir: 'gy' });
        }
        if (p.H) for (let r = 1; r <= ns; r++) s.loads.push({ type: 'node', case: 'W', node: id(0, r) + 1, Fx: p.H, Fy: 0, M: 0 });
        return s;
      }
    },
    truss: {
      name: 'Truss (Pratt / Howe / Warren / pitched roof)',
      fields: [['kind', 'Pattern', 'pratt', 'sel:pratt,howe,warren,roof'], ['span', 'Span', 18, 'm'], ['height', 'Height', 3, 'm'], ['panels', 'Panels (even)', 6, ''],
        ['PD', 'Dead load / joint', 10, 'kN'], ['PL', 'Live load / joint', 8, 'kN']],
      build: function (p) {
        const s = blank();
        s.sections = [newSection('general', 'Steel SHS 150×150×5', { E: 200, A: 2840, I: 9.9, S: 132, fys: 250 })];
        s.settings.selfWeight = false;
        const n = Math.max(2, 2 * Math.round(p.panels / 2)), w = p.span / n, H = p.height;
        const B = [], T = [];
        for (let i = 0; i <= n; i++) { B.push(s.nodes.length); s.nodes.push({ x: i * w, y: 0, sup: i === 0 ? 'pin' : i === n ? 'rollerX' : 'free' }); }
        const add = function (a, b) { s.members.push(mem(a, b, 0, 'auto', 'truss')); };
        for (let i = 0; i < n; i++) add(B[i], B[i + 1]);
        if (p.kind === 'warren') {
          for (let i = 0; i < n; i++) { T.push(s.nodes.length); s.nodes.push({ x: (i + 0.5) * w, y: H, sup: 'free' }); }
          for (let i = 0; i < n; i++) { add(B[i], T[i]); add(T[i], B[i + 1]); if (i < n - 1) add(T[i], T[i + 1]); }
        } else {
          for (let i = 1; i < n; i++) {
            const y = p.kind === 'roof' ? H * (1 - Math.abs(i * w - p.span / 2) / (p.span / 2)) : H;
            T[i] = s.nodes.length; s.nodes.push({ x: i * w, y: y, sup: 'free' });
          }
          add(B[0], T[1]); add(T[n - 1], B[n]);
          for (let i = 1; i < n - 1; i++) add(T[i], T[i + 1]);
          for (let i = 1; i < n; i++) add(B[i], T[i]);
          const half = n / 2;
          for (let i = 1; i < n - 1; i++) {
            const left = i < half;
            const howe = p.kind === 'howe';
            if (left !== howe) add(T[i], B[i + 1]); else add(B[i], T[i + 1]);
          }
        }
        const tops = T.filter(function (t) { return t !== undefined; });
        tops.forEach(function (t) {
          if (p.PD) s.loads.push({ type: 'node', case: 'D', node: t + 1, Fx: 0, Fy: p.PD, M: 0 });
          if (p.PL) s.loads.push({ type: 'node', case: 'L', node: t + 1, Fx: 0, Fy: p.PL, M: 0 });
        });
        return s;
      }
    },
    column: {
      name: 'Single column',
      fields: [['H', 'Height', 3.5, 'm'], ['base', 'Base', 'fixed', 'sel:fixed,pin'], ['top', 'Top', 'free', 'sel:free,braced'],
        ['PD', 'Axial dead load', 600, 'kN'], ['PL', 'Axial live load', 300, 'kN'], ['HW', 'Lateral (wind) at top', 20, 'kN'], ['e', 'Load eccentricity', 0, 'mm']],
      build: function (p) {
        const s = blank();
        s.sections = [newSection('rc', 'Column', { b: 400, h: 400, dbar: 20 })];
        s.nodes.push({ x: 0, y: 0, sup: p.base }, { x: 0, y: p.H, sup: p.top === 'braced' ? 'rollerY' : 'free' });
        s.members.push(mem(0, 1, 0, 'column'));
        const Me = function (P) { return P * (p.e || 0) / 1000; };
        if (p.PD) s.loads.push({ type: 'node', case: 'D', node: 2, Fx: 0, Fy: p.PD, M: Me(p.PD) });
        if (p.PL) s.loads.push({ type: 'node', case: 'L', node: 2, Fx: 0, Fy: p.PL, M: Me(p.PL) });
        if (p.HW) s.loads.push({ type: 'node', case: 'W', node: 2, Fx: p.HW, Fy: 0, M: 0 });
        return s;
      }
    },
    gable: {
      name: 'Gable (pitched-roof) frame',
      fields: [['span', 'Span', 16, 'm'], ['eave', 'Eave height', 5, 'm'], ['ridge', 'Ridge height', 7, 'm'], ['base', 'Base', 'pin', 'sel:fixed,pin'],
        ['wD', 'Roof dead UDL', 4, 'kN/m'], ['wL', 'Roof live UDL', 3, 'kN/m'], ['wW', 'Wind on left column', 3, 'kN/m']],
      build: function (p) {
        const s = blank();
        s.sections = [newSection('general', 'Steel I-section', { E: 200, A: 7000, I: 160, S: 900, fys: 250 })];
        s.nodes.push({ x: 0, y: 0, sup: p.base }, { x: 0, y: p.eave, sup: 'free' }, { x: p.span / 2, y: p.ridge, sup: 'free' }, { x: p.span, y: p.eave, sup: 'free' }, { x: p.span, y: 0, sup: p.base });
        s.members.push(mem(0, 1, 0, 'column'), mem(1, 2, 0, 'beam'), mem(2, 3, 0, 'beam'), mem(3, 4, 0, 'column'));
        [2, 3].forEach(function (k) {
          if (p.wD) s.loads.push({ type: 'mdist', case: 'D', member: k, a: '', b: '', w1: p.wD, w2: p.wD, dir: 'gy' });
          if (p.wL) s.loads.push({ type: 'mdist', case: 'L', member: k, a: '', b: '', w1: p.wL, w2: p.wL, dir: 'gy' });
        });
        if (p.wW) s.loads.push({ type: 'mdist', case: 'W', member: 1, a: '', b: '', w1: p.wW, w2: p.wW, dir: 'gx' });
        return s;
      }
    }
  };
  function mem(i, j, sec, design, type) { return { i: i + 1, j: j + 1, sec: sec, type: type || 'frame', relI: false, relJ: false, design: design || 'auto' }; }

  const EXAMPLES = [
    { name: 'Portal frame — gravity + wind', gen: 'frame', p: { bays: 1, bayW: 6, storeys: 1, storeyH: 4, base: 'fixed', wD: 20, wL: 10, H: 15 } },
    { name: '2-storey, 2-bay RC building frame', gen: 'frame', p: { bays: 2, bayW: 5, storeys: 2, storeyH: 3.2, base: 'fixed', wD: 25, wL: 12, H: 12 } },
    { name: 'Pratt bridge truss', gen: 'truss', p: { kind: 'pratt', span: 24, height: 4, panels: 8, PD: 20, PL: 30 } },
    { name: 'Warren truss', gen: 'truss', p: { kind: 'warren', span: 15, height: 2.5, panels: 6, PD: 12, PL: 10 } },
    { name: 'Pitched roof truss', gen: 'truss', p: { kind: 'roof', span: 12, height: 3, panels: 6, PD: 6, PL: 4 } },
    { name: 'Cantilever RC column — axial + lateral', gen: 'column', p: { H: 4, base: 'fixed', top: 'free', PD: 800, PL: 400, HW: 25, e: 0 } },
    { name: 'Gable steel frame', gen: 'gable', p: { span: 16, eave: 5, ridge: 7, base: 'pin', wD: 4, wL: 3, wW: 3 } }
  ];

  let st = null, last = null;

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v) { return v === '' || v === null || v === undefined ? NaN : parseFloat(v); }
  function optNum(v) { return v === '' || v === null || v === undefined || (typeof v === 'number' && !isFinite(v)) ? '' : parseFloat(v); }
  function sanitize(s) {
    if (!s || typeof s !== 'object') return null;
    const b = blank();
    const out = {
      nodes: (s.nodes || []).map(function (n) { return { x: num(n.x), y: num(n.y), sup: n.sup || 'free', rx: !!n.rx, ry: !!n.ry, rz: !!n.rz }; }),
      members: (s.members || []).map(function (m) { return { i: num(m.i), j: num(m.j), sec: +m.sec || 0, type: m.type === 'truss' ? 'truss' : 'frame', relI: !!m.relI, relJ: !!m.relJ, design: m.design || 'auto' }; }),
      sections: (s.sections && s.sections.length ? s.sections : b.sections).map(function (x) { return newSection(x.kind, x.name, x); }),
      loads: (s.loads || []).map(function (l) { return Object.assign({ case: 'D' }, l); }),
      combos: s.combos && s.combos.length ? s.combos : b.combos,
      settings: Object.assign(b.settings, s.settings || {})
    };
    return out;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* ignore */ } }
  function load() {
    try { const r = localStorage.getItem(KEY); if (r) { const s = sanitize(JSON.parse(r)); if (s) return s; } } catch (e) { /* ignore */ }
    return blank();
  }

  // ---------------------------------------------------------------------------
  // Rendering of inputs
  // ---------------------------------------------------------------------------
  function opts(list, cur) { return list.map(function (o) { const v = o.v !== undefined ? o.v : o; const t = o.t !== undefined ? o.t : o; return '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + t + '</option>'; }).join(''); }
  function vs(v) { return v === '' || v === undefined || v === null || (typeof v === 'number' && !isFinite(v)) ? '' : String(v); }
  function field(label, key, val, unit, extra) {
    return '<label class="mini"' + (extra || '') + '><span>' + label + '</span><input type="number" step="any" data-k="' + key + '" value="' + vs(val) + '"><em>' + (unit || '') + '</em></label>';
  }
  function bindInputs(row, obj, after) {
    $$('input[data-k]', row).forEach(function (inp) {
      inp.addEventListener('input', function () { obj[inp.dataset.k] = inp.dataset.opt ? optNum(inp.value) : num(inp.value); changed(); });
    });
    $$('select[data-k]', row).forEach(function (sel) {
      sel.addEventListener('change', function () {
        const v = sel.value;
        obj[sel.dataset.k] = sel.dataset.num ? +v : v;
        changed();
        if (after && sel.dataset.rerender) after();
      });
    });
    $$('input[type=checkbox][data-c]', row).forEach(function (cb) {
      cb.addEventListener('change', function () { obj[cb.dataset.c] = cb.checked; changed(); });
    });
  }

  function renderNodes() {
    const box = $('#f-nodes'); box.innerHTML = '';
    st.nodes.forEach(function (n, i) {
      const row = document.createElement('div');
      row.className = 'row';
      let h = '<span class="idx">' + (i + 1) + '</span>' + field('x', 'x', n.x, 'm') + field('y', 'y', n.y, 'm') +
        '<select data-k="sup" data-rerender="1" aria-label="Support">' + opts(SUPPORTS, n.sup) + '</select>' +
        '<button type="button" class="del" title="Remove node (and its members)">✕</button>';
      if (n.sup === 'custom') {
        h += '<div class="fields restr">Restrain: ' +
          '<label class="check inline"><input type="checkbox" data-c="rx"' + (n.rx ? ' checked' : '') + '> x</label>' +
          '<label class="check inline"><input type="checkbox" data-c="ry"' + (n.ry ? ' checked' : '') + '> y</label>' +
          '<label class="check inline"><input type="checkbox" data-c="rz"' + (n.rz ? ' checked' : '') + '> rotation</label></div>';
      }
      row.innerHTML = h;
      bindInputs(row, n, renderNodes);
      $('.del', row).addEventListener('click', function () { removeNode(i); });
      box.appendChild(row);
    });
    if (!st.nodes.length) box.innerHTML = '<p class="empty">No nodes yet. A node is a joint or support point (x, y in metres).</p>';
  }

  function removeNode(i) {
    const no = i + 1;
    // drop members touching this node, renumber others
    const removedMembers = [];
    st.members = st.members.filter(function (m, k) { const hit = m.i === no || m.j === no; if (hit) removedMembers.push(k + 1); return !hit; });
    st.members.forEach(function (m) { if (m.i > no) m.i--; if (m.j > no) m.j--; });
    st.loads = st.loads.filter(function (l) {
      if (l.type === 'node') return l.node !== no;
      return removedMembers.indexOf(l.member) < 0;
    });
    st.loads.forEach(function (l) {
      if (l.type === 'node' && l.node > no) l.node--;
      if (l.type !== 'node') l.member -= removedMembers.filter(function (k) { return k < l.member; }).length;
    });
    st.nodes.splice(i, 1);
    renderAll(); changed();
  }
  function removeMember(k) {
    const no = k + 1;
    st.members.splice(k, 1);
    st.loads = st.loads.filter(function (l) { return l.type === 'node' || l.member !== no; });
    st.loads.forEach(function (l) { if (l.type !== 'node' && l.member > no) l.member--; });
    renderAll(); changed();
  }

  function memberLength(m) {
    const a = st.nodes[m.i - 1], b = st.nodes[m.j - 1];
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : NaN;
  }

  function renderMembers() {
    const box = $('#f-members'); box.innerHTML = '';
    st.members.forEach(function (m, k) {
      const row = document.createElement('div');
      row.className = 'row';
      const L = memberLength(m);
      row.innerHTML = '<span class="idx">' + (k + 1) + '</span>' +
        '<label class="mini"><span>from</span><input type="number" step="1" min="1" data-k="i" value="' + vs(m.i) + '"><em>node</em></label>' +
        '<label class="mini"><span>to</span><input type="number" step="1" min="1" data-k="j" value="' + vs(m.j) + '"><em>node</em></label>' +
        '<button type="button" class="del" title="Remove member">✕</button>' +
        '<div class="fields">' +
        '<select data-k="sec" data-num="1" aria-label="Section">' + opts(st.sections.map(function (s, i) { return { v: i, t: s.name }; }), m.sec) + '</select>' +
        '<select data-k="type" data-rerender="1" aria-label="Member type">' + opts([{ v: 'frame', t: 'Rigid (frame)' }, { v: 'truss', t: 'Truss (pin-ended)' }], m.type) + '</select>' +
        (m.type === 'frame' ? '<label class="check inline"><input type="checkbox" data-c="relI"' + (m.relI ? ' checked' : '') + '> hinge at start</label>' +
          '<label class="check inline"><input type="checkbox" data-c="relJ"' + (m.relJ ? ' checked' : '') + '> hinge at end</label>' : '') +
        '<select data-k="design" aria-label="Design as" title="Design this member as">' + opts([{ v: 'auto', t: 'Design: auto' }, { v: 'beam', t: 'Design as beam' }, { v: 'column', t: 'Design as column' }, { v: 'none', t: 'No design' }], m.design) + '</select>' +
        '<span class="muted small">L = ' + (isFinite(L) ? fmt(L, 3) + ' m' : '—') + '</span>' +
        '</div>';
      bindInputs(row, m, renderMembers);
      $('.del', row).addEventListener('click', function () { removeMember(k); });
      box.appendChild(row);
    });
    if (!st.members.length) box.innerHTML = '<p class="empty">No members yet. A member joins two nodes (beam, column, brace or truss bar).</p>';
  }

  function renderSections() {
    const box = $('#f-sections'); box.innerHTML = '';
    st.sections.forEach(function (s, k) {
      const row = document.createElement('div');
      row.className = 'row';
      let h = '<span class="idx">' + (k + 1) + '</span><input type="text" class="name" value="' + String(s.name).replace(/"/g, '&quot;') + '" aria-label="Section name">' +
        '<select data-k="kind" data-rerender="1">' + opts([{ v: 'rc', t: 'RC rectangle' }, { v: 'general', t: 'General / steel' }], s.kind) + '</select>' +
        '<button type="button" class="del" title="Remove section">✕</button><div class="fields">';
      if (s.kind === 'rc') {
        h += field('b', 'b', s.b, 'mm') + field('h', 'h', s.h, 'mm') + field("f'c", 'fc', s.fc, 'MPa') + field('fy', 'fy', s.fy, 'MPa') + field('fyt', 'fyt', s.fyt, 'MPa') + field('cover', 'cover', s.cover, 'mm') +
          '<label class="mini"><span>bar</span><select data-k="dbar" data-num="1">' + opts(BARS.map(function (d) { return { v: d, t: 'Ø' + d }; }), s.dbar) + '</select></label>' +
          '<label class="mini"><span>top</span><select data-k="dtop" data-num="1">' + opts(BARS.map(function (d) { return { v: d, t: 'Ø' + d }; }), s.dtop || 16) + '</select></label>' +
          '<label class="mini"><span>tie</span><select data-k="dstir" data-num="1">' + opts(STIRRUPS.map(function (d) { return { v: d, t: 'Ø' + d }; }), s.dstir) + '</select></label>' +
          '<label class="mini"><span>legs</span><select data-k="legs" data-num="1">' + opts([2, 3, 4], s.legs) + '</select></label>' +
          field('I×', 'Ifac', s.Ifac, '') + field('γ', 'gamma', s.gamma, 'kN/m³');
      } else {
        h += field('E', 'E', s.E, 'GPa') + field('A', 'A', s.A, 'mm²') + field('I', 'I', s.I, '×10⁶mm⁴') + field('S', 'S', s.S, '×10³mm³') + field('fy', 'fys', s.fys, 'MPa') + field('γ', 'gamma', s.gamma, 'kN/m³');
      }
      h += '</div>';
      row.innerHTML = h;
      bindInputs(row, s, renderSections);
      $('input.name', row).addEventListener('input', function (e) { s.name = e.target.value; changed(); clearTimeout(row._t); row._t = setTimeout(renderMembers, 400); });
      $('.del', row).addEventListener('click', function () {
        if (st.sections.length === 1) { toast('Keep at least one section'); return; }
        st.sections.splice(k, 1);
        st.members.forEach(function (m) { if (m.sec === k) m.sec = 0; else if (m.sec > k) m.sec--; });
        renderAll(); changed();
      });
      box.appendChild(row);
    });
  }

  function renderLoads() {
    const box = $('#f-loads'); box.innerHTML = '';
    st.loads.forEach(function (l, k) {
      const row = document.createElement('div');
      row.className = 'row load-row case-row-' + l.case;
      let h = '<span class="idx">' + (k + 1) + '</span>' +
        '<select data-k="type" class="type">' + opts([{ v: 'node', t: 'Load at node' }, { v: 'mpoint', t: 'Point load on member' }, { v: 'mdist', t: 'Distributed on member' }], l.type) + '</select>' +
        '<select data-k="case" class="case" title="Load case">' + opts(CASES.map(function (c) { return { v: c, t: CASE_NAMES[c] }; }), l.case) + '</select>' +
        '<button type="button" class="del" title="Remove load">✕</button><div class="fields">';
      if (l.type === 'node') {
        h += '<label class="mini"><span>node</span><input type="number" step="1" min="1" data-k="node" value="' + vs(l.node) + '"><em></em></label>' +
          field('Fx', 'Fx', l.Fx, 'kN →') + field('Fy', 'Fy', l.Fy, 'kN ↓') + field('M', 'M', l.M, 'kN·m ↻');
      } else {
        h += '<label class="mini"><span>member</span><input type="number" step="1" min="1" data-k="member" value="' + vs(l.member) + '"><em></em></label>';
        if (l.type === 'mpoint') h += field('a', 'a', l.a, 'm') + field('P', 'P', l.P, 'kN');
        else {
          h += '<label class="mini"><span>from</span><input type="number" step="any" data-opt="1" data-k="a" value="' + vs(l.a) + '" placeholder="start"><em>m</em></label>' +
            '<label class="mini"><span>to</span><input type="number" step="any" data-opt="1" data-k="b" value="' + vs(l.b) + '" placeholder="end"><em>m</em></label>' +
            field('w₁', 'w1', l.w1, 'kN/m') + field('w₂', 'w2', l.w2, 'kN/m');
        }
        h += '<select data-k="dir" aria-label="Direction">' + opts(DIRS, l.dir) + '</select>';
      }
      h += '</div>';
      row.innerHTML = h;
      bindInputs(row, l);
      $('select.type', row).addEventListener('change', function () { st.loads[k] = defaultLoad(l.type, l); renderLoads(); changed(); });
      $('select.case', row).addEventListener('change', function () { row.className = 'row load-row case-row-' + l.case; });
      $('.del', row).addEventListener('click', function () { st.loads.splice(k, 1); renderLoads(); changed(); });
      box.appendChild(row);
    });
    if (!st.loads.length) box.innerHTML = '<p class="empty">No loads yet. Distances a, from, to are measured along the member from its start node; leave from/to empty for the full length.</p>';
  }

  function defaultLoad(type, prev) {
    const c = prev ? prev.case : 'D';
    const memberNo = prev && prev.member ? prev.member : 1;
    if (type === 'node') return { type: type, case: c, node: prev && prev.node ? prev.node : (st.nodes.length || 1), Fx: 0, Fy: 10, M: 0 };
    if (type === 'mpoint') { const L = memberLength(st.members[memberNo - 1] || {}); return { type: type, case: c, member: memberNo, a: isFinite(L) ? +(L / 2).toFixed(3) : 0, P: 10, dir: 'gy' }; }
    return { type: 'mdist', case: c, member: memberNo, a: '', b: '', w1: 10, w2: 10, dir: 'gy' };
  }

  function renderCombos() {
    const box = $('#f-combos'); box.innerHTML = '';
    const active = activeCases();
    st.combos.forEach(function (c, k) {
      const row = document.createElement('div');
      const on = comboActive(c, active);
      row.className = 'row combo-row' + (on ? '' : ' inactive');
      row.innerHTML = '<span class="idx">' + (k + 1) + '</span><input type="text" class="name" value="' + String(c.name).replace(/"/g, '&quot;') + '" aria-label="Combination name">' +
        '<select data-k="type">' + opts([{ v: 'ult', t: 'Strength (design)' }, { v: 'svc', t: 'Service (deflection)' }], c.type) + '</select>' +
        '<button type="button" class="del" title="Remove combination">✕</button><div class="fields">' +
        CASES.map(function (cs) { return field(cs, cs, c[cs], '×'); }).join('') +
        (on ? '' : '<span class="muted small">not used — no ' + CASES.filter(function (cs) { return c[cs] && !active[cs]; }).map(function (cs) { return CASE_NAMES[cs]; }).join('/') + ' loads</span>') +
        '</div>';
      bindInputs(row, c);
      $('input.name', row).addEventListener('input', function (e) { c.name = e.target.value; changed(); });
      $('.del', row).addEventListener('click', function () { st.combos.splice(k, 1); renderCombos(); changed(); });
      box.appendChild(row);
    });
  }

  function syncSettings() {
    $$('[data-fset]').forEach(function (inp) {
      const v = st.settings[inp.dataset.fset];
      if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = String(v);
    });
  }

  function renderAll() { renderNodes(); renderMembers(); renderSections(); renderLoads(); renderCombos(); syncSettings(); }

  // ---------------------------------------------------------------------------
  // Model building
  // ---------------------------------------------------------------------------
  function supFlags(n) {
    if (n.sup === 'custom') return [!!n.rx, !!n.ry, !!n.rz];
    const s = SUPPORTS.filter(function (x) { return x.v === n.sup; })[0] || SUPPORTS[0];
    return s.f.map(Boolean);
  }
  function secProps(s) {
    if (!s) return null;
    if (s.kind === 'rc') {
      const E = 4700 * Math.sqrt(s.fc) * 1000, A = s.b * s.h * 1e-6, I = s.b * Math.pow(s.h, 3) / 12 * (s.Ifac > 0 ? s.Ifac : 1) * 1e-12;
      return { E: E, A: A, I: I, w: (s.gamma || 0) * A };
    }
    const A = s.A * 1e-6;
    return { E: s.E * 1e6, A: A, I: s.I * 1e-6, w: (s.gamma || 0) * A };
  }
  function activeCases() {
    const a = { D: st.settings.selfWeight && st.members.length > 0 };
    st.loads.forEach(function (l) { a[l.case] = true; });
    return a;
  }
  function comboActive(c, active) {
    let any = false;
    for (let i = 0; i < CASES.length; i++) {
      const cs = CASES[i];
      if (c[cs] && !active[cs] && cs !== 'D') return false;
      if (c[cs] && active[cs]) any = true;
    }
    return any;
  }

  function geometry() {
    return {
      nodes: st.nodes.map(function (n) { const f = supFlags(n); return { x: n.x, y: n.y, rx: f[0], ry: f[1], rz: f[2] }; }),
      members: st.members.map(function (m) { return { i: m.i - 1, j: m.j - 1, type: m.type, relI: m.type === 'truss' || m.relI, relJ: m.type === 'truss' || m.relJ }; })
    };
  }

  /** Loads in drawing (user) convention, with member distances resolved. */
  function drawLoads() {
    const out = [];
    st.loads.forEach(function (l) {
      if (l.type === 'node') { out.push({ type: 'node', case: l.case, node: l.node - 1, Fx: l.Fx || 0, Fy: l.Fy || 0, M: l.M || 0 }); return; }
      const m = st.members[l.member - 1]; if (!m) return;
      const L = memberLength(m);
      if (l.type === 'mpoint') out.push({ type: 'mpoint', case: l.case, member: l.member - 1, a: l.a, P: l.P, dir: l.dir });
      else out.push({ type: 'mdist', case: l.case, member: l.member - 1, a: l.a === '' ? 0 : l.a, b: l.b === '' ? L : l.b, w1: l.w1, w2: l.w2, dir: l.dir });
    });
    return out;
  }

  function buildModel(c) {
    const g = geometry();
    const errs = [];
    g.members.forEach(function (m, k) {
      const s = st.sections[st.members[k].sec];
      const p = secProps(s);
      if (!p) { errs.push('Member ' + (k + 1) + ': choose a section.'); return; }
      m.E = p.E; m.A = p.A; m.I = p.I; m.w = p.w;
    });
    const nodeLoads = [], memberLoads = [];
    drawLoads().forEach(function (l) {
      const f = c[l.case] || 0;
      if (!f) return;
      if (l.type === 'node') { nodeLoads.push({ n: l.node, Fx: f * l.Fx, Fy: -f * l.Fy, Mz: -f * l.M }); return; }
      const vec = function (v) { return l.dir === 'gx' ? [v, 0] : l.dir === 'perp' ? [0, -v] : [0, -v]; };
      const frame = l.dir === 'perp' ? 'local' : 'global';
      if (l.type === 'mpoint') { const v = vec(f * l.P); memberLoads.push({ m: l.member, kind: 'point', a: l.a, Px: v[0], Py: v[1], frame: frame }); }
      else { const v1 = vec(f * l.w1), v2 = vec(f * l.w2); memberLoads.push({ m: l.member, kind: 'dist', a: l.a, b: l.b, qx1: v1[0], qy1: v1[1], qx2: v2[0], qy2: v2[1], frame: frame }); }
    });
    if (st.settings.selfWeight && c.D) {
      g.members.forEach(function (m, k) {
        const L = memberLength(st.members[k]);
        if (m.w > 0 && isFinite(L) && L > 0) memberLoads.push({ m: k, kind: 'dist', a: 0, b: L, qx1: 0, qy1: -c.D * m.w, qx2: 0, qy2: -c.D * m.w, frame: 'global' });
      });
    }
    return { model: { nodes: g.nodes, members: g.members, nodeLoads: nodeLoads, memberLoads: memberLoads }, errs: errs };
  }

  // ---------------------------------------------------------------------------
  // Compute & results
  // ---------------------------------------------------------------------------
  let timer = null;
  function changed() {
    save();
    clearTimeout(timer);
    timer = setTimeout(compute, 160);
  }

  function msg(list, kind) {
    $('#f-messages').innerHTML = list.length ? '<div class="msg ' + kind + '"><b>' + (kind === 'error' ? 'Please fix:' : kind === 'info' ? 'Getting started' : 'Notes:') + '</b><ul>' + list.map(function (m) { return '<li>' + m + '</li>'; }).join('') + '</ul></div>' : '';
  }

  function compute() {
    if (!isVisible()) return;
    renderCombosActiveState();
    const g = geometry();
    const view = $('#f-view');
    const results = $('#f-results');
    if (!st.nodes.length && !st.members.length) {
      msg(['Add nodes (joints & supports), then members between them, then loads — or use <b>Quick generator</b> / <b>Examples</b> on the left.',
        'Works for any 2D structure: continuous beams, portal and multi-storey frames, columns, trusses, braced frames, gable frames.'], 'info');
      FrameDraw.structure($('#f-svg-model'), { nodes: [], members: [], loads: [] });
      results.classList.add('empty-state');
      view.innerHTML = '';
      last = null;
      return;
    }
    results.classList.remove('empty-state');
    const dLoads = drawLoads();
    const validGeom = g.nodes.every(function (n) { return isFinite(n.x) && isFinite(n.y); });
    const drawGeom = { nodes: validGeom ? g.nodes : g.nodes.filter(function (n) { return isFinite(n.x) && isFinite(n.y); }), members: validGeom ? g.members : [], loads: validGeom ? dLoads : [] };

    const active = activeCases();
    const combos = st.combos.map(function (c, k) { return Object.assign({ k: k }, c); }).filter(function (c) { return comboActive(c, active); });
    const errs = [];
    if (!combos.length) errs.push('No load combination uses the loads you entered — add loads or edit the combinations.');
    const res = {};
    if (!errs.length) {
      for (let q = 0; q < combos.length; q++) {
        const b = buildModel(combos[q]);
        if (b.errs.length) { b.errs.forEach(function (e) { errs.push(e); }); break; }
        const r = FrameSolver.analyze(b.model);
        if (!r.ok) { r.errors.forEach(function (e) { errs.push(e); }); break; }
        res[combos[q].k] = r;
      }
    }

    view.innerHTML = combos.map(function (c) { return '<option value="' + c.k + '">' + c.name + '</option>'; }).join('');
    if (!combos.some(function (c) { return c.k === +st.settings.view; })) st.settings.view = combos.length ? (combos.filter(function (c) { return c.type === 'ult'; })[0] || combos[0]).k : 0;
    view.value = String(st.settings.view);

    if (errs.length) {
      msg(errs, 'error');
      FrameDraw.structure($('#f-svg-model'), drawGeom);
      results.classList.add('stale');
      last = null;
      return;
    }
    results.classList.remove('stale');
    last = { res: res, combos: combos };
    const r = res[st.settings.view];
    const comboName = combos.filter(function (c) { return c.k === +st.settings.view; })[0].name;
    FrameDraw.structure($('#f-svg-model'), Object.assign({}, drawGeom, { reactions: r.reactions }));
    $('#f-print-view').textContent = 'Results shown for load combination: ' + comboName;
    renderDiagrams(r, comboName, g);
    renderSummary(r, comboName);
    renderTables(r);
    const notes = renderDesign(g);
    const eq = Math.max(Math.abs(r.equilibrium.Fx), Math.abs(r.equilibrium.Fy));
    if (eq > 1e-6 * Math.max(1, sumLoads(r))) notes.unshift('Equilibrium residual ' + fmt(eq, 6) + ' kN — please report this model.');
    if (st.settings.selfWeight) notes.push('Member self-weight (γ × A) is included in the dead load case but not drawn on the model.');
    msg(notes, 'warn');
  }
  function sumLoads(r) { let s = 0; r.reactions.forEach(function (x) { s += Math.abs(x.Rx) + Math.abs(x.Ry); }); return s; }

  function renderCombosActiveState() {
    const active = activeCases();
    $$('#f-combos .combo-row').forEach(function (row, k) { const c = st.combos[k]; if (c) row.classList.toggle('inactive', !comboActive(c, active)); });
  }

  function renderDiagrams(r, comboName, g) {
    const titles = { N: 'Axial force N (kN)', V: 'Shear force V (kN)', M: 'Bending moment M (kN·m)', D: 'Deflected shape' };
    const notes = { N: 'tension + (blue), compression − (red)', V: '+ drawn on the member’s left, looking start → end', M: 'drawn on the tension side', D: '' };
    ['N', 'V', 'M', 'D'].forEach(function (k) {
      const svg = $('#f-svg-' + k);
      svg.classList.toggle('active', st.settings.diag === k);
      if (st.settings.diag !== k && !printing) { svg.style.display = 'none'; return; }
      svg.style.display = '';
      FrameDraw.diagram(svg, { nodes: g.nodes, res: r, kind: k, title: titles[k], note: comboName + (notes[k] ? ' · ' + notes[k] : '') });
    });
    $$('#f-tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.d === st.settings.diag); });
  }

  function stat(label, value, sub) { return '<div class="stat"><span>' + label + '</span><b>' + value + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>'; }

  function renderSummary(r, comboName) {
    let tN = { v: 0 }, cN = { v: 0 }, V = { v: 0 }, M = { v: 0 }, D = { v: 0 };
    r.members.forEach(function (m, k) {
      if (m.eN.max > tN.v) tN = { v: m.eN.max, m: k };
      if (m.eN.min < cN.v) cN = { v: m.eN.min, m: k };
      const vmax = Math.max(Math.abs(m.eV.max), Math.abs(m.eV.min)); if (vmax > V.v) V = { v: vmax, m: k };
      const mmax = Math.max(Math.abs(m.eM.max), Math.abs(m.eM.min)); if (mmax > M.v) M = { v: mmax, m: k };
    });
    r.disp.forEach(function (u, i) { const d = Math.hypot(u.ux, u.uy); if (d > D.v) D = { v: d, n: i, u: u }; });
    const ind = r.indeterminacy;
    const where = function (o) { return o.m !== undefined ? 'member M' + (o.m + 1) : '—'; };
    let h = '';
    h += stat('Max tension', fmt(tN.v) + ' kN', where(tN));
    h += stat('Max compression', fmt(-cN.v) + ' kN', where(cN));
    h += stat('Max shear |V|', fmt(V.v) + ' kN', where(V));
    h += stat('Max moment |M|', fmt(M.v) + ' kN·m', where(M));
    h += stat('Max displacement', fmt(D.v * 1000) + ' mm', D.n !== undefined ? 'node ' + (D.n + 1) + ' (ux ' + fmt(D.u.ux * 1000) + ', uy ' + fmt(D.u.uy * 1000) + ')' : '');
    h += stat('Structure', ind === 0 ? 'Statically determinate' : ind > 0 ? 'Indeterminate, degree ' + ind : 'Check stability', st.nodes.length + ' nodes, ' + st.members.length + ' members');
    $('#f-summary').innerHTML = h + '<p class="small muted">Values above are for <b>' + comboName + '</b>.</p>';
  }

  function renderTables(r) {
    let h = '<table><thead><tr><th>Member</th><th>Nodes</th><th>L (m)</th><th>N min / max (kN)</th><th>|V| max (kN)</th><th>M+ / M− (kN·m)</th><th>M at start / end</th><th>Defl. (mm)</th></tr></thead><tbody>';
    r.members.forEach(function (m, k) {
      const Ms = m.M[0], Me = m.M[m.M.length - 1];
      h += '<tr><td>M' + (k + 1) + (st.members[k].type === 'truss' ? ' <small>truss</small>' : '') + '</td><td>' + (m.i + 1) + ' → ' + (m.j + 1) + '</td><td>' + fmt(m.L, 3) + '</td>' +
        '<td>' + fmt(m.eN.min) + ' / ' + fmt(m.eN.max) + '</td><td>' + fmt(Math.max(Math.abs(m.eV.max), Math.abs(m.eV.min))) + '</td>' +
        '<td>' + fmt(Math.max(0, m.eM.max)) + ' / ' + fmt(Math.min(0, m.eM.min)) + '</td><td>' + fmt(Ms) + ' / ' + fmt(Me) + '</td>' +
        '<td>' + fmt(m.relDefl.v * 1000) + '</td></tr>';
    });
    h += '</tbody></table><p class="small muted">N: tension +. M: positive = tension on the right-hand side of the member when walking from its start node to its end node (bottom face for a beam drawn left → right). Defl. = deflection relative to the member chord.</p>';
    $('#f-member-table').innerHTML = h;

    let n = '<table><thead><tr><th>Node</th><th>ux (mm)</th><th>uy (mm)</th><th>rotation (rad)</th><th>Rx (kN →)</th><th>Ry (kN ↑)</th><th>M (kN·m ↺)</th></tr></thead><tbody>';
    r.disp.forEach(function (u, i) {
      const re = r.reactions.filter(function (x) { return x.node === i; })[0];
      n += '<tr><td>' + (i + 1) + '</td><td>' + fmt(u.ux * 1000, 3) + '</td><td>' + fmt(u.uy * 1000, 3) + '</td><td>' + (u.rz === null ? 'pinned' : fmt(u.rz, 5)) + '</td>' +
        '<td>' + (re && re.rx ? fmt(re.Rx) : '') + '</td><td>' + (re && re.ry ? fmt(re.Ry) : '') + '</td><td>' + (re && re.rz ? fmt(re.Mz) : '') + '</td></tr>';
    });
    n += '</tbody></table>';
    $('#f-node-table').innerHTML = n;
  }

  // ---------------------------------------------------------------------------
  // Member design
  // ---------------------------------------------------------------------------
  function isFreeEnd(nodeIdx, memberIdx) {
    const n = st.nodes[nodeIdx];
    if (!n || supFlags(n).some(Boolean)) return false;
    return !st.members.some(function (m, k) { return k !== memberIdx && (m.i - 1 === nodeIdx || m.j - 1 === nodeIdx); });
  }

  function renderDesign(g) {
    const notes = [], noteMap = {};
    const ult = last.combos.filter(function (c) { return c.type === 'ult'; });
    const svc = last.combos.filter(function (c) { return c.type === 'svc'; });
    if (!ult.length) { $('#f-design').innerHTML = '<p class="muted">Add a strength (design) combination to design members.</p>'; return notes; }
    const set = st.settings;
    let rows = '', details = '';
    const badge = function (ok) { return ok === null ? '<span class="muted">—</span>' : ok ? '<span class="ok">✔ OK</span>' : '<span class="ng">✘ NG</span>'; };

    st.members.forEach(function (mm, k) {
      const sec = st.sections[mm.sec];
      const geo = g.members[k];
      const res0 = last.res[ult[0].k].members[k];
      let role = mm.design;
      if (role === 'none') return;
      if (role === 'auto') role = mm.type === 'truss' ? 'axial' : Math.abs(res0.s) > Math.SQRT1_2 ? 'column' : 'beam';
      const L = res0.L;
      // envelopes
      let Mpos = 0, Mneg = 0, Vu = 0, cPos = '', cNeg = '', cV = '';
      const pairs = [];
      ult.forEach(function (c) {
        const m = last.res[c.k].members[k];
        if (m.eM.max > Mpos) { Mpos = m.eM.max; cPos = c.name; }
        if (-m.eM.min > Mneg) { Mneg = -m.eM.min; cNeg = c.name; }
        const v = Math.max(Math.abs(m.eV.max), Math.abs(m.eV.min)); if (v > Vu) { Vu = v; cV = c.name; }
        const Mabs = Math.max(Math.abs(m.eM.max), Math.abs(m.eM.min));
        pairs.push({ Pu: -m.eN.min, Mu: Mabs, combo: c.name });
        if (m.eN.max > 0) pairs.push({ Pu: -m.eN.max, Mu: Mabs, combo: c.name });
      });
      const title = 'M' + (k + 1) + ' — ' + ({ beam: 'beam', column: 'column', axial: 'axial member' })[role] + ' · ' + sec.name;
      let demand = '', provided = '', ratio = null, ok = null, steps = [], extra = '', warn = [];

      if (sec.kind === 'rc') {
        const p = { b: sec.b, h: sec.h, fc: sec.fc, fy: sec.fy, cover: sec.cover, dstir: sec.dstir, code: set.code };
        if (role === 'beam') {
          const bot = Mpos > 1e-6 ? RCDesign.flexure(Mpos, Object.assign({}, p, { db: sec.dbar, dbc: sec.dtop || 16 })) : null;
          const top = Mneg > 1e-6 ? RCDesign.flexure(Mneg, Object.assign({}, p, { db: sec.dtop || 16, dbc: sec.dbar })) : null;
          const d = bot ? bot.d : top ? top.d : sec.h - sec.cover - sec.dstir - sec.dbar / 2;
          const sh = RCDesign.shear(Vu, { b: sec.b, d: d, fc: sec.fc, fyt: sec.fyt, dstir: sec.dstir, legs: sec.legs });
          demand = 'M+ ' + fmt(Mpos, 1) + ', M− ' + fmt(Mneg, 1) + ' kN·m; V ' + fmt(Vu, 1) + ' kN';
          provided = 'Bottom ' + (bot ? bot.nb : 2) + '–Ø' + sec.dbar + ', top ' + (top ? Math.max(2, top.nb) : 2) + '–Ø' + (sec.dtop || 16) + ', Ø' + sec.dstir + ' @ ' + sh.sProv;
          const rs = [bot ? Mpos / bot.cap.phiMn : 0, top ? Mneg / top.cap.phiMn : 0, Vu / sh.phiVn];
          ratio = Math.max.apply(null, rs);
          ok = (!bot || bot.ok) && (!top || top.ok) && sh.ok;
          [bot, top, sh].forEach(function (x) { if (x) warn = warn.concat(x.warnings); });
          if (bot) steps.push('<b>Bottom steel (' + cPos + ')</b>'), steps = steps.concat(bot.steps);
          if (top) steps.push('<b>Top steel (' + cNeg + ')</b>'), steps = steps.concat(top.steps);
          steps.push('<b>Shear (' + cV + ')</b>'); steps = steps.concat(sh.steps);
          const Nmax = Math.max.apply(null, pairs.map(function (q) { return Math.abs(q.Pu); }));
          if (Nmax > 0.1 * sec.fc * sec.b * sec.h / 1e3) warn.push('M' + (k + 1) + ' carries a large axial force (' + fmt(Nmax, 1) + ' kN) — consider “Design as column”.');
          extra = '<svg class="fig sec" data-sec="' + k + '"></svg>';
          details += detailsBlock(title, steps, extra, ok);
          queueSection(k, { b: sec.b, h: sec.h, cover: sec.cover, dstir: sec.dstir, title: 'M' + (k + 1) + ' beam section', subtitle: 'at max sagging moment', stirrupText: 'Ø' + sec.dstir + ' @ ' + sh.sProv + ' c/c',
            bot: { n: bot ? bot.nb : 2, db: sec.dbar, perLayer: RCDesign.barsPerLayer(sec, sec.dbar), main: true, text: (bot ? bot.nb : 2) + ' – Ø' + sec.dbar },
            top: { n: top ? Math.max(2, top.nb) : 2, db: sec.dtop || 16, perLayer: RCDesign.barsPerLayer(sec, sec.dtop || 16), main: !!top, text: (top ? Math.max(2, top.nb) : 2) + ' – Ø' + (sec.dtop || 16) + (top ? ' (over supports)' : ' (hanger)') } }, 'beam');
        } else {
          const col = RCDesign.column(pairs, Object.assign({}, p, { db: sec.dbar, Lu: L, K: set.K }));
          const d = sec.h - sec.cover - sec.dstir - sec.dbar / 2;
          const sh = RCDesign.shear(Vu, { b: sec.b, d: d, fc: sec.fc, fyt: sec.fyt, dstir: sec.dstir, legs: sec.legs });
          const tie = Math.min(col.tieMax || 300, sh.sProv);
          const g0 = col.gov || { Pu: 0, Mu: 0 };
          demand = 'P<sub>u</sub> ' + fmt(g0.Pu, 1) + ' kN, M<sub>u</sub> ' + fmt(Math.abs(g0.Mu), 1) + ' kN·m; V ' + fmt(Vu, 1) + ' kN';
          provided = col.n ? col.n + '–Ø' + sec.dbar + ' (ρ ' + fmt(col.rho * 100, 2) + '%), ties Ø' + sec.dstir + ' @ ' + tie : '—';
          ratio = Math.max(col.ratio || 0, Vu / sh.phiVn);
          ok = col.ok && sh.ok;
          warn = warn.concat(col.warnings, sh.warnings);
          steps = col.steps.concat(['<b>Shear / ties</b>'], sh.steps, ['Tie spacing used = min(column limit, shear) = <b>' + tie + ' mm</b>']);
          details += detailsBlock(title, steps, '<svg class="fig sec" data-sec="' + k + '"></svg>', ok);
          if (col.n) queueSection(k, { b: sec.b, h: sec.h, cover: sec.cover, dstir: sec.dstir, db: sec.dbar, layers: col.curve.layout.layers, title: 'M' + (k + 1) + ' column section', subtitle: 'P_u = ' + fmt(g0.Pu, 0) + ' kN, M_u = ' + fmt(Math.abs(g0.Mu), 1) + ' kN·m', barText: col.n + ' – Ø' + sec.dbar + ' (ρ = ' + fmt(col.rho * 100, 2) + ' %)', tieText: 'Ties Ø' + sec.dstir + ' @ ' + tie + ' mm c/c' }, 'column');
        }
      } else {
        const sm = RCDesign.steelMember(pairs, { E: sec.E * 1000, A: sec.A, I: sec.I * 1e6, S: sec.S * 1e3, fy: sec.fys, L: L, K: set.K });
        const g0 = sm.gov || { Pu: 0, Mu: 0 };
        demand = 'P<sub>u</sub> ' + fmt(Math.abs(g0.Pu), 1) + ' kN ' + (g0.Pu >= 0 ? 'C' : 'T') + (Math.abs(g0.Mu) > 1e-6 ? ', M<sub>u</sub> ' + fmt(Math.abs(g0.Mu), 1) + ' kN·m' : '');
        provided = sm.phiPc ? 'φP<sub>c</sub> ' + fmt(sm.phiPc, 0) + ', φP<sub>t</sub> ' + fmt(sm.phiPt, 0) + (sm.phiMn ? ', φM ' + fmt(sm.phiMn, 1) : '') : '—';
        ratio = sm.ratio; ok = sm.ok; warn = sm.warnings; steps = sm.steps;
        details += detailsBlock(title, steps, '', ok);
      }

      // deflection (beams)
      if (role === 'beam' && svc.length) {
        let worst = 0, dv = 0;
        const cant = isFreeEnd(geo.i, k) || isFreeEnd(geo.j, k);
        svc.forEach(function (c) {
          const m = last.res[c.k].members[k];
          let v;
          if (cant) {
            const root = isFreeEnd(geo.j, k) ? 0 : m.vLocal.length - 1;
            v = 0; m.vLocal.forEach(function (x) { v = Math.max(v, Math.abs(x - m.vLocal[root])); });
          } else v = Math.abs(m.relDefl.v);
          if (v > dv) dv = v;
        });
        const allow = (cant ? 2 * L : L) / set.deflLimit;
        worst = dv / allow;
        demand += '; δ ' + fmt(dv * 1000, 1) + ' mm';
        provided += '; δ<sub>allow</sub> ' + fmt(allow * 1000, 1) + ' mm';
        ratio = Math.max(ratio || 0, worst);
        if (worst > 1) ok = false;
      }
      warn.forEach(function (w) { const key = w.replace(/\d+(\.\d+)?/g, '#'); (noteMap[key] = noteMap[key] || { text: w, members: [] }).members.push('M' + (k + 1)); });
      rows += '<tr><td><b>M' + (k + 1) + '</b><small>' + sec.name + '</small></td><td>' + ({ beam: 'Beam', column: 'Column', axial: 'Axial (truss)' })[role] + '</td><td>' + demand + '</td><td>' + provided + '</td><td>' + (ratio === null || !isFinite(ratio) ? '—' : fmt(ratio, 2)) + '</td><td>' + badge(ok) + '</td></tr>';
    });

    Object.keys(noteMap).forEach(function (k) { const n = noteMap[k]; notes.push(n.members.join(', ') + ': ' + (n.members.length > 1 ? n.text.replace(/= [\d.]+/, '≈ ' + (n.text.match(/= ([\d.]+)/) || [0, ''])[1]) : n.text)); });
    const code = set.code === 'aci318-14' ? 'ACI 318-14 style' : 'ACI 318-19';
    $('#f-design').innerHTML = rows
      ? '<div class="table-wrap"><table class="design"><thead><tr><th>Member</th><th>Designed as</th><th>Demand (envelope)</th><th>Provided / capacity</th><th>Ratio</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="small muted">Envelope of strength combinations: ' + ult.map(function (c) { return c.name; }).join(', ') + '. RC members: ' + code + '; steel / general members: AISC 360 LRFD (flexural buckling, tension yield, H1-1 interaction), effective length factor K = ' + set.K + '. Deflection uses service combinations' + (svc.length ? '' : ' (none defined)') + '.</p>' + details
      : '<p class="muted">No members to design (all set to “No design”).</p>';
    flushSections();
    return notes;
  }

  let secQueue = [];
  function queueSection(k, cfg, kind) { secQueue.push({ k: k, cfg: cfg, kind: kind }); }
  function flushSections() {
    secQueue.forEach(function (q) {
      const svg = $('#f-design svg[data-sec="' + q.k + '"]');
      if (!svg) return;
      if (q.kind === 'column') FrameDraw.colSection(svg, q.cfg); else Draw.section(svg, q.cfg);
    });
    secQueue = [];
  }
  function detailsBlock(title, steps, extra, ok) {
    return '<details><summary>' + title + ' ' + (ok === null ? '' : ok ? '<span class="ok">✔</span>' : '<span class="ng">✘</span>') + '</summary><div class="det-body"><ol>' +
      steps.map(function (s) { return /^<b>/.test(s) ? '<li class="sub">' + s + '</li>' : '<li>' + s + '</li>'; }).join('') + '</ol>' + extra + '</div></details>';
  }

  // ---------------------------------------------------------------------------
  // Generator UI
  // ---------------------------------------------------------------------------
  function renderGenFields() {
    const g = GEN[$('#g-type').value];
    $('#g-fields').innerHTML = g.fields.map(function (f) {
      if (String(f[3]).indexOf('sel:') === 0) {
        const o = f[3].slice(4).split(',');
        return '<label class="field"><span>' + f[1] + '</span><select data-g="' + f[0] + '">' + opts(o, f[2]) + '</select><em></em></label>';
      }
      return '<label class="field"><span>' + f[1] + '</span><input type="number" step="any" data-g="' + f[0] + '" value="' + f[2] + '"><em>' + f[3] + '</em></label>';
    }).join('');
  }
  function runGenerator(type, params) {
    const s = GEN[type].build(params);
    s.combos = st && st.combos && st.combos.length ? st.combos : s.combos;
    st = s;
    renderAll(); changed();
  }

  // ---------------------------------------------------------------------------
  // Boot / API
  // ---------------------------------------------------------------------------
  let printing = false;
  function isVisible() { return !$('#ws-frame').hidden; }
  function toast(m) { if (window.BeamUI) window.BeamUI.toast(m); }

  function init() {
    st = load();
    const ex = $('#f-example');
    EXAMPLES.forEach(function (e, i) { const o = document.createElement('option'); o.value = i; o.textContent = e.name; ex.appendChild(o); });
    ex.addEventListener('change', function () {
      if (ex.value === '') return;
      const e = EXAMPLES[+ex.value];
      if ((st.nodes.length || st.loads.length) && !ask('Replace the current model with the example?')) { ex.value = ''; return; }
      runGenerator(e.gen, clone(e.p));
      ex.value = '';
      toast('Example loaded — every value is editable');
    });
    $('#f-new').addEventListener('click', function () {
      if ((st.nodes.length || st.loads.length) && !ask('Clear the whole model and start blank?')) return;
      const keep = st.combos;
      st = blank(); st.combos = keep;
      renderAll(); changed();
    });
    const gt = $('#g-type');
    Object.keys(GEN).forEach(function (k) { const o = document.createElement('option'); o.value = k; o.textContent = GEN[k].name; gt.appendChild(o); });
    gt.addEventListener('change', renderGenFields);
    renderGenFields();
    $('#g-run').addEventListener('click', function () {
      if ((st.nodes.length || st.loads.length) && !ask('Replace the current model with the generated one?')) return;
      const p = {};
      $$('[data-g]').forEach(function (i) { p[i.dataset.g] = i.tagName === 'SELECT' ? i.value : num(i.value); });
      runGenerator(gt.value, p);
      toast('Generated — edit nodes, members and loads freely');
    });

    $('#f-add-node').addEventListener('click', function () {
      const lastN = st.nodes[st.nodes.length - 1];
      st.nodes.push({ x: lastN ? (lastN.x || 0) + 3 : 0, y: lastN ? lastN.y || 0 : 0, sup: 'free' });
      renderNodes(); changed();
    });
    $('#f-add-member').addEventListener('click', function () {
      const n = st.nodes.length;
      st.members.push({ i: Math.max(1, n - 1), j: Math.max(1, n), sec: 0, type: 'frame', relI: false, relJ: false, design: 'auto' });
      renderMembers(); changed();
    });
    $$('[data-fadd-sec]').forEach(function (b) {
      b.addEventListener('click', function () { st.sections.push(newSection(b.dataset.faddSec, 'S' + (st.sections.length + 1))); renderSections(); renderMembers(); changed(); });
    });
    $$('[data-fadd-load]').forEach(function (b) {
      b.addEventListener('click', function () { st.loads.push(defaultLoad(b.dataset.faddLoad)); renderLoads(); renderCombos(); changed(); });
    });
    $('#f-add-combo').addEventListener('click', function () { st.combos.push({ name: 'New combination', D: 1, L: 0, W: 0, E: 0, type: 'ult' }); renderCombos(); changed(); });
    $('#f-reset-combos').addEventListener('click', function () { st.combos = defaultCombos(); renderCombos(); changed(); });
    $$('[data-fset]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const k = inp.dataset.fset;
        st.settings[k] = inp.type === 'checkbox' ? inp.checked : k === 'code' ? inp.value : num(inp.value);
        changed();
      });
    });
    $('#f-view').addEventListener('change', function (e) { st.settings.view = +e.target.value; save(); compute(); });
    $$('#f-tabs button').forEach(function (b) { b.addEventListener('click', function () { st.settings.diag = b.dataset.d; save(); compute(); }); });
    window.addEventListener('beforeprint', function () { if (isVisible()) { printing = true; compute(); printing = false; $$('#ws-frame details').forEach(function (d) { d.open = true; }); } });
    renderAll();
  }

  window.FrameApp = {
    init: init,
    compute: compute,
    getState: function () { return st; },
    setState: function (s) { const x = sanitize(s); if (!x) return false; st = x; renderAll(); changed(); return true; },
    getResults: function () { return last; },
    generate: runGenerator,
    renderLoads: function () { renderLoads(); renderCombos(); }
  };
})();
