/*!
 * Page shell: switches between the Beam and the Frame · Column · Truss workspaces
 * and routes the header buttons (share, export, import, print) to the active one.
 */
(function () {
  'use strict';
  const $ = function (s) { return document.querySelector(s); };
  const MODE_KEY = 'beam-analyzer-mode';

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  window.BeamUI = { toast: toast };

  function encode(obj) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    return JSON.parse(decodeURIComponent(escape(atob(str))));
  }

  let mode = 'beam';
  function setMode(m, silent) {
    mode = m === 'frame' ? 'frame' : 'beam';
    $('#ws-beam').hidden = mode !== 'beam';
    $('#ws-frame').hidden = mode !== 'frame';
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    try { localStorage.setItem(MODE_KEY, mode); } catch (e) { /* ignore */ }
    if (!silent) (mode === 'beam' ? BeamApp : FrameApp).compute();
  }

  // initial mode: shared link first, then last used tab
  let initial = 'beam';
  try { initial = localStorage.getItem(MODE_KEY) || 'beam'; } catch (e) { /* ignore */ }
  if (/[#&]s=/.test(location.hash)) initial = 'beam';
  const fm = /[#&]f=([^&]+)/.exec(location.hash);
  FrameApp.init();
  if (fm) {
    try { FrameApp.setState(decode(fm[1])); initial = 'frame'; } catch (e) { toast('The shared link could not be read'); }
  }
  setMode(initial, true);
  setTimeout(function () { (mode === 'beam' ? BeamApp : FrameApp).compute(); }, 0);

  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () { setMode(b.dataset.mode); });
  });

  $('#btn-print').addEventListener('click', function () { window.print(); });

  let lastW = window.innerWidth, rz = null;
  window.addEventListener('resize', function () {
    clearTimeout(rz);
    rz = setTimeout(function () { if (window.innerWidth !== lastW && mode === 'frame') { lastW = window.innerWidth; FrameApp.compute(); } }, 160);
  });

  $('#btn-share').addEventListener('click', function () {
    const hash = mode === 'beam' ? BeamApp.shareHash() : 'f=' + encode(FrameApp.getState());
    const url = location.href.split('#')[0] + '#' + hash;
    history.replaceState(null, '', url);
    const done = function () { toast('Link copied — anyone opening it sees this model'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { toast('Link is in the address bar — copy it from there'); });
    else toast('Link is in the address bar — copy it from there');
  });

  $('#btn-export').addEventListener('click', function () {
    const data = { app: 'kathamo', mode: mode, model: mode === 'beam' ? BeamApp.getState() : FrameApp.getState() };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = mode === 'beam' ? 'beam.json' : 'frame.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  $('#file-import').addEventListener('change', function (e) {
    const file = e.target.files[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = function () {
      try {
        const data = JSON.parse(r.result);
        // files from the first version held the beam state directly
        const m = data && data.mode ? data.mode : 'beam';
        const model = data && data.model ? data.model : data;
        const ok = m === 'frame' ? FrameApp.setState(model) : BeamApp.setState(model);
        if (!ok) throw new Error('bad');
        setMode(m);
        toast('Model imported');
      } catch (err) { toast('That file is not a valid model file'); }
    };
    r.readAsText(file);
    e.target.value = '';
  });
})();
