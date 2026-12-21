'use strict';
// Studio shell, "Canvas + dock" layout (November 2026). Design note: docs/STUDIO-LAYOUT.md.
// The 3D view comes first. One dock holds the model tools (Import STL, Combine STLs, Cut, Make watertight) and the
// one orange action, Export STL. A single 56 px top bar carries the project, File, Undo/Redo and Help. The panel is
// grouped in job order: Artwork, Shape, Depth, Export. Phones keep the full-screen view and the tools sheet, with
// Export at the top right and bottom tabs that open the matching sheet section.
// It only moves and restyles existing controls: every id, handler, export path and saved project stays the same.
// Icons come from icons.js (CaviotIcons) through numbered slots (.sh-slot, data-icon-slot) listed in
// docs/STUDIO-LAYOUT.md, so one icon can be replaced from CSS without touching this file.
// Personal mode (serve.mjs --personal) keeps the classic layout, so this file does nothing there.
(() => {
  if (typeof document === 'undefined') return;
  if (typeof CaviotLabels !== 'undefined' && CaviotLabels.builtinSleeve === true) return;
  const body = document.body;
  const $id = (id) => document.getElementById(id);
  const phone = () => typeof CaviotDevice !== 'undefined' && CaviotDevice.phoneLayout();
  body.classList.add('sh');
  const el = (tag, props = {}, html = '') => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) k in n && k !== 'role' ? (n[k] = v) : n.setAttribute(k, v);
    if (html) n.innerHTML = html;
    return n;
  };
  // Slot number -> icon name in icons.js. The numbers are the slot ids in docs/STUDIO-LAYOUT.md.
  const SLOT_ICONS = {
    2: 'undo',
    3: 'redo',
    6: 'help',
    10: 'panel',
    11: 'reset',
    12: 'import',
    13: 'combine',
    14: 'cut',
    16: 'watertight',
    18: 'image',
    19: 'text',
    32: 'export',
    33: 'chevron',
    34: 'progress',
    35: 'check',
    36: 'warning',
    39: 'compare',
    40: 'shape',
    42: 'size',
    43: 'depth',
    50: 'backing',
  };
  const icons = typeof CaviotIcons !== 'undefined' ? CaviotIcons : {};
  const slot = (n) => '<span class="sh-slot" data-icon-slot="' + n + '" aria-hidden="true">' + (icons[SLOT_ICONS[n]] || '') + '</span>';
  const I = {
    panel: slot(10),
    undo: slot(2),
    redo: slot(3),
    help: slot(6),
    caret: slot(33),
    import: slot(12),
    combine: slot(13),
    cut: slot(14),
    water: slot(16),
    image: slot(18),
    text: slot(19),
    relief: slot(43),
    size: slot(42),
    reset: slot(11),
    compare: slot(39),
    check: slot(35),
    warn: slot(36),
    progress: slot(34),
    shape: slot(40),
  };
  const store = {
    get: (k) => {
      try {
        return localStorage.getItem('caviot.ui.' + k);
      } catch {
        return null;
      }
    },
    set: (k) => {
      try {
        localStorage.setItem('caviot.ui.' + k, '1');
      } catch {
        /* private mode: hints just show again */
      }
    },
  };
  const click = (id) => {
    const b = $id(id);
    if (b && !b.disabled) b.click();
  };
  const openCut = () => {
    if (typeof PiecesEditor !== 'undefined' && PiecesEditor.open) PiecesEditor.open({ pick: true, mode: 'cut' });
  };
  // Single-key shortcuts. I, C, V, R and the digits were already taken (Invert, Carved, Raised, Reset, views).
  const TOOLS = [
    { id: 'import', label: 'Import STL', key: 'O', run: () => click('uploadTemplateBtn') },
    { id: 'combine', label: 'Combine STLs', key: 'M', run: () => click('combineStlBtn') },
    { id: 'cut', label: 'Cut', key: 'X', run: openCut },
    { id: 'water', label: 'Watertight', key: 'W', run: () => click('makeWatertight') },
  ];

  // ---------- Menus: Escape, outside click and arrow keys ----------
  const menus = [];
  function menu(trigger, panel) {
    const wrap = el('div', { className: 'sh-menu' });
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    panel.classList.add('sh-pop');
    panel.hidden = true;
    wrap.append(trigger, panel);
    const items = () => [...panel.querySelectorAll('button:not([hidden]):not(:disabled)')];
    const api = { panel, set: null };
    api.set = (open) => {
      if (open) for (const m of menus) if (m !== api) m.set(false);
      if (panel.hidden === !open) return;
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) items()[0]?.focus();
    };
    menus.push(api);
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      api.set(panel.hidden);
    });
    panel.addEventListener('click', (e) => {
      if (e.target.closest('button')) api.set(false);
    });
    panel.addEventListener('keydown', (e) => {
      const list = items(),
        i = list.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        list[(i + 1) % list.length]?.focus();
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        list[(i - 1 + list.length) % list.length]?.focus();
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        api.set(false);
        trigger.focus();
      }
    });
    return wrap;
  }
  document.addEventListener('click', (e) => {
    for (const m of menus) if (!m.panel.contains(e.target)) m.set(false);
  });

  // ---------- One top bar ----------
  const bar = document.querySelector('.projectbar');
  const identity = bar.querySelector('.project-identity');
  const actions = bar.querySelector('.project-actions');
  const history = bar.querySelector('.history-actions');
  // The page's one (visually hidden) h1 lives in the classic top bar, which this layout hides; keep it in the bar
  // that is shown so the page still has a level-one heading.
  const pageTitle = document.querySelector('.topbar h1');
  if (pageTitle) bar.prepend(pageTitle);
  const gen = $id('generateBtn'),
    obj = $id('downloadObjBtn'),
    m3f = $id('export3mfBtn');
  for (const [id, icon, label, keys] of [
    ['undoEdit', I.undo, 'Undo', 'Ctrl+Z'],
    ['redoEdit', I.redo, 'Redo', 'Ctrl+Shift+Z'],
  ]) {
    const b = $id(id);
    if (b) {
      b.innerHTML = icon;
      b.setAttribute('aria-label', label);
      b.title = label + ' (' + keys + ')';
      b.classList.add('sh-icon');
    }
  }
  gen.title = 'Export STL (Ctrl/⌘E)';
  const exportGroup = el('div', { className: 'sh-split', role: 'group', 'aria-label': 'Export' });
  const caret = el('button', { type: 'button', className: 'btn sh-split-caret', 'aria-label': 'More export formats' }, I.caret);
  const fmtPanel = el('div', { role: 'menu', 'aria-label': 'Export formats' });
  obj.textContent = 'Export OBJ';
  obj.setAttribute('aria-label', 'Export Wavefront OBJ');
  m3f.textContent = 'Export 3MF (colour)';
  for (const b of [obj, m3f]) {
    b.className = 'sh-item';
    b.setAttribute('role', 'menuitem');
  }
  fmtPanel.append(obj, m3f);
  const exportReason = el('span', { className: 'sh-reason', id: 'shExportReason' }, 'Add an image or text first');
  gen.setAttribute('aria-describedby', 'shExportReason');
  exportGroup.append(exportReason, gen, menu(caret, fmtPanel));
  new MutationObserver(() => (caret.disabled = gen.disabled)).observe(gen, { attributes: true, attributeFilter: ['disabled'] });
  caret.disabled = gen.disabled;
  // Ctrl/⌘E with nothing to export says why instead of doing nothing.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || (e.key !== 'e' && e.key !== 'E') || !gen.disabled) return;
      if (typeof exportBusy !== 'undefined' && exportBusy) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (typeof toast === 'function') toast('Nothing to export yet. Add an image or text first.');
    },
    true
  );

  const collapse = el(
    'button',
    { type: 'button', className: 'btn sh-icon sh-collapse', 'aria-label': 'Hide panel', title: 'Hide panel', 'aria-pressed': 'false' },
    I.panel
  );
  // The panel can open and close from several places (this button, the dock, the guide), so follow the body class.
  const syncCollapse = () => {
    const closed = body.classList.contains('settings-closed');
    collapse.setAttribute('aria-label', closed ? 'Show panel' : 'Hide panel');
    collapse.title = collapse.getAttribute('aria-label');
    collapse.setAttribute('aria-pressed', String(closed));
  };
  collapse.onclick = () => click('mobileSettingsBtn');
  new MutationObserver(syncCollapse).observe(body, { attributes: true, attributeFilter: ['class'] });
  syncCollapse();
  identity.prepend(collapse);
  const filePanel = el('div', { role: 'menu', 'aria-label': 'File' });
  for (const id of ['saveProject', 'openProject']) {
    const b = $id(id);
    if (b) {
      b.className = 'sh-item';
      b.setAttribute('role', 'menuitem');
      filePanel.append(b);
    }
  }
  identity.append(menu(el('button', { type: 'button', className: 'btn sh-ghost sh-file' }, 'File' + I.caret), filePanel));
  // Save state. On a computer only settings are kept in the browser; the design itself is kept only by Save project
  // (phones have their own autosave and hide this chip). product.js marks unsaved changes with "• " in the page title
  // (dirty / clean), so the chip follows the title: hidden on an empty plate, "Not saved" (click to save) after a
  // change, "Saved" after Save project.
  const saved = el('button', { type: 'button', className: 'sh-chip sh-saved', hidden: true }, '<i></i><span></span>');
  saved.onclick = () => click('saveProject');
  const syncSaved = () => {
    const unsaved = document.title.startsWith('• ');
    saved.hidden = body.classList.contains('sh-empty');
    saved.classList.toggle('sh-unsaved', unsaved);
    saved.lastChild.textContent = unsaved ? 'Not saved' : 'Saved';
    saved.title = unsaved
      ? 'Your design is only in this tab. Save project downloads a file you can open again.'
      : 'Project file saved. Settings are kept in this browser.';
  };
  const titleEl = document.querySelector('title');
  if (titleEl) new MutationObserver(syncSaved).observe(titleEl, { childList: true, characterData: true, subtree: true });
  new MutationObserver(syncSaved).observe(body, { attributes: true, attributeFilter: ['class'] });
  identity.append(saved);
  syncSaved();
  const center = el('div', { className: 'sh-bar-center' });
  const right = el('div', { className: 'sh-bar-right' });
  if (history) center.append(history);
  const helpPanel = el('div', { role: 'menu', 'aria-label': 'Help' });
  const guideBtn = $id('guideBtn');
  if (guideBtn) {
    guideBtn.className = 'sh-item';
    guideBtn.setAttribute('role', 'menuitem');
    guideBtn.textContent = 'Guide';
    helpPanel.append(guideBtn);
  }
  const tipsBtn = el('button', { type: 'button', className: 'sh-item', role: 'menuitem' }, 'Print tips');
  const keysBtn = el('button', { type: 'button', className: 'sh-item', role: 'menuitem' }, 'Keyboard shortcuts');
  helpPanel.append(tipsBtn, keysBtn);
  right.append(menu(el('button', { type: 'button', className: 'btn sh-icon sh-help', 'aria-label': 'Help', title: 'Help' }, I.help), helpPanel));
  bar.append(center, right);
  if (actions) actions.classList.add('sh-leftovers');

  // Print tips and shortcuts open in a native <dialog> (focus stays inside, Escape closes, focus returns).
  const dlg = el('dialog', { className: 'sh-dialog', 'aria-labelledby': 'shDlgTitle' });
  dlg.innerHTML =
    '<div class="sh-dlg-head"><h2 id="shDlgTitle"></h2><button type="button" class="btn sh-ghost">Close</button></div><div class="sh-dlg-body"></div>';
  dlg.querySelector('button').onclick = () => dlg.close();
  body.append(dlg);
  const showDlg = (title, node) => {
    dlg.querySelector('h2').textContent = title;
    dlg.querySelector('.sh-dlg-body').replaceChildren(node);
    dlg.showModal();
  };
  // The opener was a menu item that is hidden by now, so send focus back to Help once the dialog has restored its own.
  // The browser puts focus back on the opener after the dialog closes, and on a busy machine that can come after a
  // timer of 0 ms and win. Run after the next frame instead, so Help keeps focus every time.
  dlg.addEventListener('close', () => {
    const back = () => {
      if (!dlg.open) document.querySelector('.sh-help')?.focus();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(back, 0));
    else setTimeout(back, 0);
  });
  const TIPS = [
    'Depth: 0.4 mm keeps fine lines crisp, 0.8 to 1.2 mm suits most logos, 2.0 mm is for bold text you can feel.',
    'The readout at the top left of the view gives the size and the grid scale. Check the design fits your build plate.',
    'The readout also checks the mesh. If it shows a warning instead of closed edges, press Watertight (W).',
    'Print flat designs face up with the backing on the plate. A 0.2 mm layer height or finer shows the depth steps cleanly.',
    'Open the STL in your slicer before printing and choose settings for your printer and material.',
  ];
  tipsBtn.onclick = () => {
    const ul = el('ul', { className: 'sh-tips' });
    for (const t of TIPS) ul.append(el('li', { textContent: t }));
    showDlg('Print tips', ul);
  };
  const KEYS = [
    ['Export STL', 'Ctrl/⌘ E'],
    ['Undo / Redo', 'Ctrl Z / Ctrl Shift Z'],
    ...TOOLS.map((t) => [t.label, t.key]),
    ['Raised / Carved', 'V / C'],
    ['Swap high and low', 'I'],
    ['Reset view', 'R'],
    ['Fit / camera views', 'F, 1 – 6'],
    ['Spin · pan · zoom', 'Drag · right-drag · scroll'],
  ];
  keysBtn.onclick = () => {
    const dl = el('dl', { className: 'sh-keys' });
    for (const [a, k] of KEYS) dl.append(el('dt', { textContent: a }), el('dd', {}, '<kbd>' + k + '</kbd>'));
    showDlg('Keyboard shortcuts', dl);
  };

  // ---------- Viewport: dock, view buttons, info chip, progress, start screen ----------
  const canvas = document.querySelector('.canvas');
  const dock = el('div', { className: 'sh-dock', role: 'toolbar', 'aria-label': 'Model tools' });
  for (const t of TOOLS) {
    const b = el(
      'button',
      { type: 'button', className: 'sh-tool', 'data-tool': t.id, 'aria-keyshortcuts': t.key, title: t.label + ' (' + t.key + ')' },
      I[t.id] + '<span class="sh-label">' + t.label + '</span>'
    );
    b.onclick = t.run;
    dock.append(b);
  }
  const dockSep = el('span', { className: 'sh-sep', 'aria-hidden': 'true' });
  dock.append(dockSep);
  dock.addEventListener('keydown', (e) => {
    const list = [...dock.querySelectorAll('.sh-tool, #generateBtn')],
      i = list.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step && i >= 0) {
      e.preventDefault();
      list[(i + step + list.length) % list.length].focus();
    }
  });
  canvas.append(dock);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.querySelector('dialog[open]')) return; // includes the Combine / Cut editor
    const tool = TOOLS.find((x) => x.key === e.key.toUpperCase());
    if (tool) {
      e.preventDefault();
      tool.run();
    }
  });

  const views = el('div', { className: 'sh-views', role: 'group', 'aria-label': 'View' });
  const reset = $id('resetViewBtn');
  if (reset) {
    reset.innerHTML = I.reset;
    reset.setAttribute('aria-label', 'Reset view');
    reset.title = 'Reset view (R)';
    reset.className = 'btn sh-icon';
    views.append(reset);
  }
  if (document.querySelector('.hm-mini')) {
    const cmp = el(
      'button',
      { type: 'button', className: 'btn sh-icon', 'aria-pressed': 'false', 'aria-label': 'Compare with the flat image', title: 'Compare 2D' },
      I.compare
    );
    cmp.onclick = () => {
      const on = cmp.getAttribute('aria-pressed') !== 'true';
      cmp.setAttribute('aria-pressed', String(on));
      body.classList.toggle('sh-compare', on);
    };
    views.append(cmp);
  }
  canvas.append(views);

  const chip = el('div', { className: 'sh-vchip', role: 'status', 'aria-live': 'polite' });
  canvas.append(chip);
  const strip = document.querySelector('.status-strip');
  const stat = (name) => {
    for (const c of strip?.querySelectorAll('.stat-cell') || []) {
      const k = c.querySelector('.k'),
        v = c.querySelector('.v');
      if (k && v && k.textContent.trim().toUpperCase() === name) return v.textContent.trim();
    }
    return '';
  };
  const blank = (v) => !v || /^[–—-]+$/.test(v);
  // Build plate scale: the grid is 40 squares wide and resizes with the model (three-preview.js).
  let lastPlate = '';
  function plate() {
    try {
      if (typeof gridHelper === 'undefined' || !gridHelper) return lastPlate;
      const g = gridHelper.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const size = Math.round(g.boundingBox.max.x - g.boundingBox.min.x);
      if (size > 0) lastPlate = 'Grid ' + +(size / 40).toFixed(1) + ' mm squares';
    } catch {
      /* the label is optional */
    }
    return lastPlate;
  }
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function syncChip() {
    // The model is on screen, so its "Custom STL" label is left out of the readout.
    const size = stat('DIM').replace(/^Custom STL\s*·\s*/, ''),
      tris = stat('TRIS'),
      mesh = stat('MESH').replace(/^[✓✔]\s*/, '');
    const grid = plate();
    if (empty() || blank(size)) {
      chip.classList.remove('sh-warn');
      chip.innerHTML = grid ? '<span>' + esc(grid) + '</span>' : '';
      chip.hidden = !grid;
      return;
    }
    const bad = !blank(mesh) && /open|hole|not|error|fail|broken/i.test(mesh);
    chip.hidden = false;
    chip.classList.toggle('sh-warn', bad);
    // Phones show size, mesh check and grid; the triangle count is desktop-only to keep the chip on one line.
    chip.innerHTML =
      '<span class="sh-num">' +
      esc(size) +
      '</span>' +
      (blank(tris) ? '' : '<span class="sh-more"><span class="sh-dot">·</span><span class="sh-num">' + esc(tris) + '</span> triangles</span>') +
      (blank(mesh) ? '' : '<span class="sh-dot">·</span>' + (bad ? I.warn : I.check) + '<span class="sh-mesh">' + esc(mesh) + '</span>') +
      (grid ? '<span class="sh-grid"><span class="sh-dot">·</span><span>' + esc(grid) + '</span></span>' : '');
    fitChip();
  }
  // When the readout does not fit beside the view buttons it drops the grid scale, then the triangle count, then
  // the words of a passing mesh check, so it never ends in the middle of a word.
  // The full text stays in the tooltip.
  function fitChip() {
    chip.classList.remove('sh-tight', 'sh-tighter', 'sh-tightest');
    chip.title = '';
    const over = () => {
      const mesh = chip.querySelector('.sh-mesh');
      return chip.scrollWidth > chip.clientWidth || (!!mesh && mesh.scrollWidth > mesh.clientWidth);
    };
    if (chip.hidden || !over()) return;
    chip.title = chip.innerText.replace(/\s+/g, ' ').trim();
    chip.classList.add('sh-tight');
    if (over()) chip.classList.add('sh-tighter');
    // Last step: a passing mesh check keeps its tick and drops the words. A warning always keeps its words.
    if (over() && !chip.classList.contains('sh-warn')) chip.classList.add('sh-tightest');
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fitChip).observe(canvas);
  const busy = el('div', { className: 'sh-busy', role: 'status', 'aria-live': 'polite' }, I.progress + '<span>Building preview…</span>');
  canvas.append(busy);
  // Messages show inside the view, above the dock, so they never cover its buttons.
  const toastEl = $id('toast');
  if (toastEl) canvas.append(toastEl);
  new MutationObserver(() => busy.classList.toggle('on', body.classList.contains('is-rebuilding'))).observe(body, {
    attributes: true,
    attributeFilter: ['class'],
  });

  // The gesture hint shows until the first drag, then lives in Help > Keyboard shortcuts.
  const hint = $id('threeInfo');
  if (hint && store.get('gestures')) hint.hidden = true;
  $id('threeContainer')?.addEventListener(
    'pointerdown',
    () => {
      if (hint && !hint.hidden) {
        setTimeout(() => (hint.hidden = true), 1500);
        store.set('gestures');
      }
    },
    { once: true }
  );

  // Start screen: centered on the empty view with every way in. It closes only on Close, Escape or a real start.
  const card = $id('studioEmpty');
  if (card) {
    const h = card.querySelector('h2'),
      p = card.querySelector('p:not(.se-note)');
    if (h) h.textContent = 'Turn any image into a 3D relief';
    if (p) p.textContent = 'Start with a picture or a few words, or bring in an STL to put the design on.';
    const imp = $id('studioEmptyImport');
    if (imp && imp.lastChild) imp.lastChild.textContent = 'Import STL';
    const closeBtn = $id('studioEmptyClose');
    if (closeBtn) closeBtn.setAttribute('aria-label', 'Close');
    const acts = card.querySelector('.se-actions');
    if (acts) {
      // The card's buttons use the same icon slots as the dock, so the start card and the dock always match.
      for (const btn of acts.querySelectorAll('button')) {
        const svg = btn.querySelector('svg');
        if (!svg) continue;
        const kind = /import/i.test(btn.id) ? I.import : /text/i.test(btn.id) ? I.text : I.image;
        svg.insertAdjacentHTML('beforebegin', kind);
        svg.remove();
      }
      const comb = el('button', { type: 'button', id: 'shStartCombine' }, I.combine + 'Combine STLs');
      comb.onclick = () => click('combineStlBtn');
      acts.append(comb);
    }
    const note = $id('emptyStartNotes');
    if (note)
      note.innerHTML = '<span class="sh-drop-hint">or drop a file anywhere</span> · PNG, JPG, HEIC or STL. Images are cleaned up and STLs repaired for you.';
  }
  const empty = () => (!!card && !card.hidden) || (blank(stat('TRIS')) && blank(stat('DIM')));
  let wasEmpty = null;
  function syncEmpty() {
    const now = empty();
    if (now !== wasEmpty) {
      body.classList.toggle('sh-empty', now);
      if (wasEmpty === true && !now && !store.get('nextDepth')) coach();
      wasEmpty = now;
      for (const g of Object.values(groups))
        if (g.needsDesign) {
          g.g.classList.toggle('sh-dim', now);
          g.head.setAttribute('aria-disabled', String(now));
          // While dimmed the subtitle says why, in full (an appended reason was cut off by the ellipsis).
          const small = g.head.querySelector('small');
          if (small) small.textContent = now ? 'Add a design first' : g.sub;
        }
    }
    syncChip();
  }
  if (card) new MutationObserver(syncEmpty).observe(card, { attributes: true, attributeFilter: ['hidden'] });
  if (strip) new MutationObserver(syncEmpty).observe(strip, { childList: true, characterData: true, subtree: true });
  canvas.addEventListener('dragenter', () => body.classList.add('sh-dragging'));
  canvas.addEventListener('dragleave', (e) => {
    if (!canvas.contains(e.relatedTarget)) body.classList.remove('sh-dragging');
  });
  // A file dropped on the view is opened by app.js (the window drop handler): models load as the 3D shape,
  // pictures become artwork. It used to go to the Trace model into artwork input, which turned models into dots.
  canvas.addEventListener('drop', () => body.classList.remove('sh-dragging'));

  function coach() {
    store.set('nextDepth');
    const target = groups.relief?.head || $id('phoneSecFinish');
    const tip = el(
      'div',
      { className: 'sh-coach', role: 'status' },
      '<strong>Next: set depth</strong><span>Pick how far the design stands out, then export.</span>'
    );
    body.append(tip);
    if (!phone() && target) {
      const r = target.getBoundingClientRect();
      tip.style.top = Math.max(64, r.top) + 'px';
      tip.style.left = r.right + 12 + 'px';
    }
    setTimeout(() => tip.remove(), 6000);
  }

  // ---------- Controls: depth, direction, source picker ----------
  const presets = [...document.querySelectorAll('.depth-preset')];
  ['0.4', '0.8', '1.2', '2.0'].forEach((v, i) => {
    const b = presets[i];
    if (b) {
      b.dataset.depth = v;
      b.textContent = v;
      b.setAttribute('aria-label', v + ' mm');
    }
  });
  const mag = $id('depthIn')?.closest('.big-field')?.querySelector('.big-field-context span:nth-child(2)');
  if (mag) mag.textContent = '';
  const inv = $id('invertRelief');
  if (inv) {
    inv.textContent = 'Swap high and low';
    inv.title = 'Swap which parts of the image stick out (I)';
  }
  const glyph = document.querySelector('#uploadBtn .glyph');
  if (glyph) glyph.innerHTML = I.image;
  const dropTitle = document.querySelector('#uploadBtn strong');
  if (dropTitle) dropTitle.textContent = 'Upload an image';

  // ---------- Desktop panel: Artwork, Backing, Model, Size & depth, Export ----------
  // One job per group, in the order you do them (docs/STUDIO-LAYOUT.md). Model tools (Import STL, Combine, Cut,
  // Watertight) live only in the dock; the Model group appears once an STL is in and holds what belongs to it.
  // Backing shows for a flat logo or text. Every control is visible: no dropdowns or "more" sections.
  const sidebar = $id('appSidebar');
  const STEPS = [
    ['source', 'Artwork', I.image, 'Image or text, then clean up', false],
    ['backing', 'Backing', slot(50), 'Plate, patch or tag', true],
    ['mesh', 'Model', I.shape, 'The STL your design goes on', false],
    ['relief', 'Size & depth', I.relief, 'Depth, direction and size', true],
    ['output', 'Export', slot(32), 'Other formats, preview picture', true],
  ];
  const groups = {};
  for (const [id, title, icon, sub, needsDesign] of STEPS) {
    const g = el('section', { className: 'sh-group', 'data-step': id });
    const bodyEl = el('div', { className: 'sh-group-body', id: 'shBody_' + id });
    const head = el(
      'button',
      { type: 'button', className: 'sh-group-head', 'aria-expanded': 'true', 'aria-controls': bodyEl.id },
      icon + '<span class="sh-group-title">' + title + '</span><small>' + sub + '</small>' + I.caret
    );
    head.onclick = () => {
      const open = head.getAttribute('aria-expanded') !== 'true';
      head.setAttribute('aria-expanded', String(open));
      g.classList.toggle('sh-closed', !open);
    };
    g.append(head, bodyEl);
    groups[id] = { g, head, body: bodyEl, needsDesign, sub };
  }
  // Export OBJ and 3MF sit as plain buttons in the Export group on desktop (the phone keeps them in the menu by Export STL).
  const formats = el('div', { className: 'sh-formats', role: 'group', 'aria-label': 'Other formats' });
  // "Detail and smoothing" used to be a closed <details>; on desktop its controls are shown under this heading.
  const adv = el('div', { className: 'sh-adv' }, '<div class="panel-label">Detail and smoothing</div>');
  // Moves leave a comment marker behind so the phone layout can put every control back where it came from.
  const moved = [];
  const relabels = [];
  const putInto = (target, node) => {
    if (!node || !node.parentNode) return;
    const mark = document.createComment('studio-shell');
    node.parentNode.insertBefore(mark, node);
    moved.push([node, mark]);
    target.append(node);
  };
  const put = (group, node) => putInto(groups[group].body, node);
  const relabel = (node, text) => {
    if (!node) return;
    relabels.push([node, node.textContent]);
    node.textContent = text;
  };
  let grouped = false;
  function group() {
    if (grouped || !sidebar) return;
    grouped = true;
    const first = sidebar.querySelector(':scope > section.panel, :scope > .sh-anchor');
    for (const g of Object.values(groups)) sidebar.insertBefore(g.g, first);
    put('source', sidebar.querySelector('section.panel[aria-label="Your design"]'));
    // Trace model into artwork makes a picture from a model, so it is a way to start artwork rather than a model tool.
    const flatten = $id('flattenStlBtn')?.closest('.custom-template-choice');
    const yours = groups.source.body.querySelector('section.panel');
    if (flatten && yours) putInto(yours, flatten);
    const clean = $id('photoPanel')?.closest('section.panel');
    put('source', clean);
    relabel(clean?.querySelector(':scope > .panel-label'), 'Clean up');
    const details = clean?.querySelector('details.adv');
    if (details) {
      details.after(adv);
      for (const n of [...details.children]) if (n.tagName !== 'SUMMARY') putInto(adv, n);
      details.hidden = true;
    }
    put('backing', $id('textBackingField'));
    put('mesh', sidebar.querySelector('.template-select-panel'));
    put('mesh', document.querySelector('.mesh-repair-panel'));
    put('relief', $id('selectedFinish'));
    put('relief', $id('designSizing'));
    put('relief', $id('imageScale')?.closest('section.panel'));
    put('relief', $id('templatePlacement'));
    put('relief', $id('flatPanel'));
    relabel($id('flatPanel')?.querySelector('.panel-label'), 'Plate size');
    groups.output.body.append(formats);
    for (const b of [obj, m3f]) {
      b.className = 'btn btn-ghost btn-sm';
      b.removeAttribute('role');
      formats.append(b);
    }
    caret.hidden = true;
    put('output', $id('previewPicturePanel'));
    // Panels other modules add later (layer list, sides) stay with the artwork.
    for (const left of sidebar.querySelectorAll(':scope > section.panel')) put(left.id === 'flatPanel' ? 'relief' : 'source', left);
    syncGroups();
  }
  // Backing only for a flat logo or text; Model only once an STL is in (its tools are in the dock either way).
  function syncGroups() {
    if (!grouped) return;
    const backing = $id('textBackingField');
    groups.backing.g.hidden = !backing || backing.hidden;
    groups.mesh.g.hidden = !(typeof templateActive === 'function' && templateActive());
  }
  const backingField = $id('textBackingField');
  if (backingField) new MutationObserver(syncGroups).observe(backingField, { attributes: true, attributeFilter: ['hidden'] });
  if (typeof updateStats === 'function') {
    const originalUpdateStats = updateStats;
    updateStats = function () {
      originalUpdateStats.apply(this, arguments);
      syncGroups();
    };
  }
  function ungroup() {
    if (!grouped) return;
    grouped = false;
    for (let i = moved.length - 1; i >= 0; i--) {
      const [node, mark] = moved[i];
      mark.parentNode?.insertBefore(node, mark);
      mark.remove();
    }
    moved.length = 0;
    for (const [node, text] of relabels) node.textContent = text;
    relabels.length = 0;
    const details = adv.previousElementSibling;
    if (details && details.matches('details.adv')) details.hidden = false;
    adv.remove();
    for (const b of [obj, m3f]) {
      b.className = 'sh-item';
      b.setAttribute('role', 'menuitem');
      fmtPanel.append(b);
    }
    formats.remove();
    caret.hidden = false;
    for (const g of Object.values(groups)) g.g.remove();
  }

  // ---------- Phone: bottom tabs open the matching section of the tools sheet ----------
  const tabs = el('nav', { className: 'sh-tabs', 'aria-label': 'Tools' });
  const TABS = [
    ['source', 'Artwork', I.image, 'phoneSecAdd'],
    ['mesh', 'Shape', I.shape, 'phoneSecModel'],
    ['relief', 'Depth', I.relief, 'phoneSecFinish'],
    ['output', 'Size', I.size, 'phoneSecSize'],
  ];
  for (const [id, label, icon, sec] of TABS) {
    const b = el('button', { type: 'button', 'data-tab': id, 'aria-pressed': 'false', 'aria-controls': 'appSidebar' }, icon + '<span>' + label + '</span>');
    b.onclick = () => {
      const wasOpen = body.classList.contains('mobile-settings-open') && b.getAttribute('aria-pressed') === 'true';
      for (const x of tabs.querySelectorAll('button')) x.setAttribute('aria-pressed', 'false');
      if (wasOpen) {
        setSettingsOpen(false);
        return;
      }
      b.setAttribute('aria-pressed', 'true');
      if (!body.classList.contains('mobile-settings-open')) setSettingsOpen(true);
      requestAnimationFrame(() => {
        const s = $id(sec);
        if (s && sidebar) sidebar.scrollTo({ top: s.offsetTop - 64, behavior: 'smooth' });
      });
    };
    tabs.append(b);
  }
  body.append(tabs);
  new MutationObserver(() => {
    if (!body.classList.contains('mobile-settings-open'))
      for (const x of tabs.querySelectorAll('button[aria-pressed="true"]')) x.setAttribute('aria-pressed', 'false');
  }).observe(body, { attributes: true, attributeFilter: ['class'] });

  // ---------- Layout switch without a reload ----------
  // The resize event runs before media-query change events in the same frame, so going to the phone layout
  // ungroups the panel before phone-ui.js builds its sheet. Going back to desktop waits for phone-ui.js to put
  // its controls back (its query listener was registered first), then groups again.
  let phoneNow = null;
  function applyLayout(p) {
    phoneNow = p;
    body.classList.toggle('sh-phone', p);
    body.classList.toggle('sh-desk', !p);
    if (p) {
      ungroup();
      right.append(exportGroup);
    } else {
      group();
      dock.append(exportGroup);
    }
    syncChip();
  }
  applyLayout(phone());
  window.addEventListener('resize', () => {
    if (phone() && !phoneNow) applyLayout(true);
  });
  if (typeof CaviotDevice !== 'undefined' && CaviotDevice.PHONE_QUERY) {
    const q = matchMedia(CaviotDevice.PHONE_QUERY);
    const onChange = () => {
      if (phone() !== phoneNow) applyLayout(phone());
    };
    q.addEventListener ? q.addEventListener('change', onChange) : q.addListener(onChange);
  }

  // ---------- Guide copy that names controls by their new place ----------
  const guide = document.querySelector('.product-dialog');
  if (guide) {
    const swaps = [
      ['The same views are on the buttons at the right of the view.', 'The same views are on the buttons at the top right of the view, next to Reset view.'],
      ['Use Import STL and pick', 'Use Import STL in the dock at the bottom of the view and pick'],
      [
        'Hide tools slides the panel into shortcut icons; click an icon to reopen its controls.',
        'The panel button at the far left of the top bar hides the panel for a bigger view.',
      ],
      ['Use Make watertight below the model', 'Use Watertight in the dock'],
    ];
    for (const p of guide.querySelectorAll('p')) for (const [a, b] of swaps) if (p.textContent.includes(a)) p.innerHTML = p.innerHTML.replace(a, b);
    const first = [...guide.querySelectorAll('h3')].find((h) => /Start on the empty build plate/.test(h.textContent));
    if (first) {
      const p = el('p', { className: 'sh-guide-layout' });
      p.textContent =
        'The studio has four parts. The top bar holds your project name, File (Save and Open), Undo and Redo, Help, and the panel button. The panel on the left follows the job: Artwork (image or text, then clean up), Backing (a plate, patch or tag for a flat print), Model (only once you import an STL), Size & depth, and Export (OBJ, 3MF and the preview picture). The dock at the bottom of the view has Import STL, Combine STLs, Cut, Watertight and Export STL. The line at the top left of the view shows the size, triangle count, mesh check and grid scale. On a phone, Export STL is at the top right (the arrow next to it has OBJ and 3MF) and the tabs at the bottom open Artwork, Shape, Depth and Size; Size also holds the backing.';
      first.nextElementSibling?.after(p);
    }
  }
  syncEmpty();
  window.CaviotStudioShell = { applyLayout, phoneLayout: () => phoneNow };
})();
