'use strict';
/* Patch and tag backings for flat logos and text (geometry: patch-backing.js, design note: docs/PATCH-BACKING.md).
   Adds "Patch or tag" to the existing backing choices (#textBackingField, text-plate-ui.js) and, while it is picked,
   the patch controls right under it: what it is for (presets), the shape, margin, raised rim, soft edge, sewing
   holes, hang hole and cut-through. Everything is visible; nothing sits in a menu. The settings live in
   AppState.patch (saved with the project and in undo); null means the plain backings above, as before.
   A readout under the controls gives the patch size and where to change filament for a two-colour print.
   Remove specks (AppState.minFeature) works for every flat logo or text, patch or not. */
(function () {
  const field = typeof $ === 'function' && $('textBackingField');
  if (!field || typeof PatchBacking === 'undefined') return;
  const PB = PatchBacking;
  // Shape icons come from icons.js; the slot numbers stay so a custom set can replace them (docs/STUDIO-LAYOUT.md).
  const SHAPE_ICONS = { 44: 'patchOutline', 45: 'patchRect', 46: 'patchRounded', 47: 'patchCircle', 48: 'patchOval', 49: 'patchShield' };
  const slot = (n) =>
    '<span class="sh-slot" data-icon-slot="' + n + '" aria-hidden="true">' + ((globalThis.CaviotIcons || {})[SHAPE_ICONS[n]] || '') + '</span>';
  const mm = (v, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d) + ' mm';
  const store = {
    get(k) {
      try {
        return JSON.parse(localStorage.getItem('caviot.patch.' + k) || 'null');
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('caviot.patch.' + k, JSON.stringify(v));
      } catch {
        /* private mode: the last patch settings are just not remembered */
      }
    },
  };

  // ---------- Markup ----------
  const group = field.querySelector('[role=radiogroup]');
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'textBacking';
  radio.id = 'textBackingPatch';
  radio.value = 'patch';
  const radioLabel = document.createElement('label');
  radioLabel.htmlFor = radio.id;
  radioLabel.title = 'A shaped plate behind the design: patches for clothing, hang tags, badges';
  radioLabel.textContent = 'Patch or tag';
  group.append(radio, radioLabel);

  const SHAPES = [
    ['contour', 'Follow outline', 44, 'Follows the outline of the design with an even margin'],
    ['rect', 'Rectangle', 45, 'A rectangle around the design'],
    ['rounded', 'Rounded', 46, 'A rectangle with rounded corners'],
    ['circle', 'Circle', 47, 'A circle around the design'],
    ['oval', 'Oval', 48, 'An oval around the design'],
    ['shield', 'Shield', 49, 'A shield (badge) shape'],
  ];
  // Thicknesses from the research in docs/PATCH-BACKING.md: TPU sew-on patches 1.2 mm with 1.2 mm holes about every
  // 5 mm; thin TPU for iron-on or glue-on; PLA/PETG tags need about 2 mm so the hang hole does not crack.
  const PRESETS = [
    {
      id: 'sew',
      label: 'Sew-on · TPU',
      tip: '1.2 mm backing, 0.8 mm raised, 4 mm margin with sewing holes every 5 mm, soft edge',
      base: 1.2,
      depth: 0.8,
      patch: { margin: 4, rim: 0, chamfer: 0.4, cut: false, sew: { on: true, d: 1.2, spacing: 5, edge: 0 }, hang: { on: false, d: 4 } },
    },
    {
      id: 'iron',
      label: 'Iron-on / glue · TPU',
      tip: '0.8 mm backing, 0.6 mm raised, no holes, soft edge',
      base: 0.8,
      depth: 0.6,
      patch: { margin: 2, rim: 0, chamfer: 0.4, cut: false, sew: { on: false, d: 1.2, spacing: 5, edge: 0 }, hang: { on: false, d: 4 } },
    },
    {
      id: 'hat',
      label: 'Hat patch · TPU',
      tip: '1.0 mm backing, 0.6 mm raised, small sewing holes every 4 mm',
      base: 1.0,
      depth: 0.6,
      patch: { margin: 3.5, rim: 0, chamfer: 0.4, cut: false, sew: { on: true, d: 1.0, spacing: 4, edge: 0 }, hang: { on: false, d: 4 } },
    },
    {
      id: 'tag',
      label: 'Hang tag · PLA',
      tip: '2.0 mm backing, 1.0 mm raised, 1.5 mm rim, 4 mm hang hole',
      base: 2.0,
      depth: 1.0,
      patch: { margin: 3, rim: 1.5, chamfer: 0, cut: false, sew: { on: false, d: 1.2, spacing: 5, edge: 0 }, hang: { on: true, d: 4 } },
    },
  ];
  const DEFAULT = { shape: 'contour', corner: 3, ...PRESETS[0].patch };

  const panel = document.createElement('div');
  panel.id = 'patchPanel';
  panel.className = 'patch-panel';
  panel.hidden = true;
  const range = (id, label, min, max, step, extra = '') =>
    '<div class="field patch-field" id="' +
    id +
    'Field"' +
    extra +
    '><div class="field-label"><label for="' +
    id +
    '">' +
    label +
    '</label></div>' +
    '<input type="range" id="' +
    id +
    '" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '" /></div>';
  const check = (id, label, tip) =>
    '<label class="check patch-check"' + (tip ? ' title="' + tip + '"' : '') + '><input type="checkbox" id="' + id + '" /> <span>' + label + '</span></label>';
  panel.innerHTML =
    '<div class="field-label" id="patchUseLabel">Made for</div>' +
    '<div class="patch-presets" role="group" aria-labelledby="patchUseLabel">' +
    PRESETS.map(
      (p) =>
        '<button type="button" class="btn btn-ghost btn-sm patch-preset" data-preset="' +
        p.id +
        '" aria-pressed="false" title="' +
        p.tip +
        '">' +
        p.label +
        '</button>'
    ).join('') +
    '</div>' +
    '<div class="field-label" id="patchShapeLabel">Shape</div>' +
    '<div class="patch-shapes" role="radiogroup" aria-labelledby="patchShapeLabel">' +
    SHAPES.map(
      ([v, l, n, t]) =>
        '<input type="radio" name="patchShape" id="patchShape_' +
        v +
        '" value="' +
        v +
        '" /><label for="patchShape_' +
        v +
        '" title="' +
        t +
        '">' +
        slot(n) +
        '<span>' +
        l +
        '</span></label>'
    ).join('') +
    '</div>' +
    range('patchMargin', 'Margin around the design (mm)', 0.5, 15, 0.5) +
    range('patchCorner', 'Corner radius (mm)', 0, 20, 0.5, ' hidden') +
    '<div class="patch-rows">' +
    range('patchRim', 'Raised rim (mm, 0 = none)', 0, 4, 0.1) +
    check('patchSoft', 'Soft edge', 'A 0.4 mm bevel round the top edge, kinder to fabric and skin') +
    check('patchCut', 'Cut the design out (stencil)', 'The design becomes a hole in the plate') +
    check('patchSew', 'Sewing holes', 'Holes round the edge to stitch the patch on') +
    '<div class="patch-sub" id="patchSewFields">' +
    range('patchSewD', 'Hole size (mm)', 0.6, 3, 0.1) +
    range('patchSewSpacing', 'Spacing (mm)', 2.5, 15, 0.5) +
    '</div>' +
    check('patchHang', 'Hang hole', 'A reinforced hole at the top for a ring, cord or safety pin') +
    '<div class="patch-sub" id="patchHangFields">' +
    range('patchHangD', 'Hole size (mm)', 2, 10, 0.5) +
    '</div>' +
    '</div>' +
    '<p class="patch-readout" id="patchReadout" role="status" aria-live="polite"></p>' +
    '<div class="patch-colour" id="patchColour"><div class="field-label"><span>Two colours</span> <span class="v"><label for="patchLayer">Layer height</label> ' +
    '<input type="number" id="patchLayer" min="0.04" max="0.6" step="0.02" value="0.2" inputmode="decimal" /> mm</span></div><p id="patchColourText"></p></div>';
  const tip = $('textBackingTip');
  field.insertBefore(panel, tip);

  // Remove specks: every flat logo or text, so it sits with the outline smoothing in the image settings.
  const speck = document.createElement('div');
  speck.className = 'field';
  speck.id = 'minFeatureField';
  speck.innerHTML =
    '<div class="field-label"><label for="minFeatureIn">Remove specks smaller than (mm, 0 = keep all)</label></div>' +
    '<input type="range" id="minFeatureIn" min="0" max="3" step="0.1" value="0" aria-describedby="minFeatureTip" />' +
    '<p class="muted-tip" id="minFeatureTip">Drops dots and pinholes too small to print (0.4 mm is one nozzle line).</p>';
  const edgeField = $('edgeSmoothIn')?.closest('.field');
  if (edgeField) edgeField.after(speck);
  else field.after(speck);

  const q = (id) => $(id);
  const inputs = {
    margin: q('patchMargin'),
    corner: q('patchCorner'),
    rim: q('patchRim'),
    soft: q('patchSoft'),
    cut: q('patchCut'),
    sew: q('patchSew'),
    sewD: q('patchSewD'),
    sewSpacing: q('patchSewSpacing'),
    hang: q('patchHang'),
    hangD: q('patchHangD'),
    layer: q('patchLayer'),
  };
  const shapeRadios = Object.fromEntries(SHAPES.map(([v]) => [v, q('patchShape_' + v)]));
  const presetButtons = [...panel.querySelectorAll('.patch-preset')];
  const readout = q('patchReadout'),
    colourBox = q('patchColour'),
    colourText = q('patchColourText');

  // ---------- State ----------
  const flatDesign = () => {
    if (AppState.mode !== 'flat' || !AppState.image) return false;
    if (typeof isTextDesign === 'function' && isTextDesign()) return true;
    const style = AppState.photo && AppState.photo.style;
    return !style || style === 'off';
  };
  const current = () => (AppState.patch && PB.normalize(AppState.patch) ? AppState.patch : null);
  const commit = (next, opts = {}) => {
    AppState.patch = next;
    if (next) store.set('last', next);
    if (opts.base != null) AppState.baseThickness = opts.base;
    if (opts.depth != null) {
      AppState.depthMm = opts.depth;
      AppState.relief = 'raised';
    }
    if (opts.base != null || opts.depth != null) projectStateToUI();
    else sync();
    scheduleRebuild();
    saveSettings();
    if (typeof dirty === 'function') dirty();
  };
  const edit = (fn) => {
    const p = current();
    if (!p) return;
    const next = JSON.parse(JSON.stringify(p));
    fn(next);
    commit(next);
  };
  const presetMatch = (p) => {
    const s = current();
    if (!s) return false;
    const n = PB.normalize(s),
      w = PB.normalize({ shape: s.shape, ...p.patch });
    const near = (a, b) => Math.abs(a - b) < 1e-6;
    return (
      near(AppState.baseThickness, p.base) &&
      near(AppState.depthMm, p.depth) &&
      near(n.margin, w.margin) &&
      near(n.rim, w.rim) &&
      near(n.chamfer, w.chamfer) &&
      n.cut === w.cut &&
      !!n.sew === !!w.sew &&
      (!n.sew || (near(n.sew.d, w.sew.d) && near(n.sew.spacing, w.sew.spacing))) &&
      !!n.hang === !!w.hang &&
      (!n.hang || near(n.hang.d, w.hang.d))
    );
  };

  function turnOn() {
    if (current()) return;
    const last = store.get('last');
    const saved = last && PB.normalize(last) ? last : null;
    // The first patch starts as a sew-on TPU patch that follows the outline: what clothing tags usually are.
    commit(saved || { ...DEFAULT }, saved ? {} : { base: PRESETS[0].base, depth: PRESETS[0].depth });
  }
  function turnOff() {
    if (!current()) return;
    commit(null);
  }

  // ---------- Sync UI from state ----------
  // slider-ui.js adds the number box next to each slider; while you type in it, it is left alone.
  const setRange = (input, v) => {
    if (document.activeElement !== input || input.value === '') input.value = String(v);
  };
  let lastReadout = '';
  function sync() {
    const show = flatDesign() && !field.hidden;
    radio.hidden = radioLabel.hidden = !flatDesign();
    const p = show ? current() : null;
    if (p) {
      radio.checked = true;
      for (const r of group.querySelectorAll('input[name=textBacking]')) if (r !== radio) r.checked = false;
    } else if (radio.checked) radio.checked = false;
    panel.hidden = !p;
    field.classList.toggle('patch-on', !!p);
    // The plain backing margin belongs to Outline / Rounded / Bar; the patch has its own.
    const marginField = $('outlineMarginField');
    if (marginField && p) marginField.hidden = true;
    const f = Number(AppState.minFeature) || 0;
    setRange(q('minFeatureIn'), f);
    speck.hidden = !flatDesign();
    if (!p) return;
    const n = PB.normalize(p);
    for (const [v, r] of Object.entries(shapeRadios)) r.checked = v === n.shape;
    setRange(inputs.margin, n.margin);
    inputs.corner.closest('.field').hidden = n.shape !== 'rounded';
    setRange(inputs.corner, n.corner);
    setRange(inputs.rim, n.rim);
    inputs.soft.checked = n.chamfer > 0;
    inputs.cut.checked = n.cut;
    inputs.sew.checked = !!n.sew;
    q('patchSewFields').hidden = !n.sew;
    setRange(inputs.sewD, p.sew ? +p.sew.d || 1.2 : 1.2);
    setRange(inputs.sewSpacing, p.sew ? +p.sew.spacing || 5 : 5);
    inputs.hang.checked = !!n.hang;
    q('patchHangFields').hidden = !n.hang;
    setRange(inputs.hangD, p.hang ? +p.hang.d || 4 : 4);
    for (const b of presetButtons) b.setAttribute('aria-pressed', String(presetMatch(PRESETS.find((x) => x.id === b.dataset.preset))));
    const text = describe(n);
    if (text !== lastReadout) {
      readout.textContent = text;
      lastReadout = text;
    }
    syncColour(n);
  }

  function describe(n) {
    if (!AppState.crisp) return 'Turn on Sharp edges (Artwork, Clean up) to build a patch.';
    if (AppState.smoothPasses > 0) return 'Set Smooth the surface to 0 (Artwork, Clean up) to build a patch.';
    const info = AppState.lastTextRelief && AppState.lastTextRelief.patch;
    const err = AppState.lastTextReliefError;
    if (!info) return err ? 'Patch could not be built: ' + String(err.message || err) : 'Building the patch…';
    const parts = [mm(info.width, 1).replace(' mm', '') + ' × ' + mm(info.height, 1) + ', ' + mm(info.thickness) + ' thick'];
    if (info.sewHoles) parts.push(info.sewHoles + ' sewing holes');
    if (info.hang) parts.push('hang hole');
    if (n.cut) parts.push('design cut through');
    const notes = (info.notes || []).filter(Boolean);
    return 'Patch ' + parts.join(' · ') + '.' + (notes.length ? ' ' + notes.join(' ') : '');
  }

  function syncColour(n) {
    const info = AppState.lastTextRelief && AppState.lastTextRelief.patch;
    colourBox.hidden = !info || n.cut;
    if (colourBox.hidden) return;
    const lh = Math.max(0.04, Math.min(0.6, parseFloat(inputs.layer.value) || 0.2));
    const c = PB.colourChange(info.colourZ, lh);
    let text =
      'Print the backing in one colour and the design in another: change filament after layer ' +
      c.lastLayer +
      ' (the backing, ' +
      mm(c.z, 2) +
      '). ' +
      'Cura: Extensions › Post Processing › Modify G-Code › Pause at height, Pause at "Layer No." ' +
      c.lastLayer +
      '. ' +
      'Bambu Studio, OrcaSlicer, PrusaSlicer: on the layer slider add a filament change at ' +
      mm(c.nextZ, 2) +
      '.';
    if (!c.exact) text += ' The backing is not a whole number of ' + mm(lh, 2) + ' layers; make Backing a multiple of the layer height for a clean line.';
    if (colourText.textContent !== text) colourText.textContent = text;
  }

  // ---------- Events ----------
  radio.addEventListener('change', () => {
    if (radio.checked) turnOn();
  });
  // Any other backing choice ends the patch (text-plate-ui.js handles the choice itself).
  for (const r of group.querySelectorAll('input[name=textBacking]'))
    if (r !== radio)
      r.addEventListener('change', () => {
        if (r.checked) turnOff();
      });
  for (const [v, r] of Object.entries(shapeRadios))
    r.addEventListener('change', () => {
      if (r.checked) edit((p) => (p.shape = v));
    });
  for (const b of presetButtons)
    b.addEventListener('click', () => {
      const pre = PRESETS.find((x) => x.id === b.dataset.preset);
      const p = current();
      if (!pre || !p) return;
      commit({ ...JSON.parse(JSON.stringify(pre.patch)), shape: p.shape, corner: p.corner }, { base: pre.base, depth: pre.depth });
    });
  const num = (input, fallback) => {
    const v = parseFloat(input.value);
    return Number.isFinite(v) ? v : fallback;
  };
  // Sliders update the view while dragging (the plan cache keeps depth-only changes fast) and save on release.
  const live = (input, apply) => {
    input.addEventListener('input', () => edit(apply));
  };
  live(inputs.margin, (p) => (p.margin = num(inputs.margin, 3)));
  live(inputs.corner, (p) => (p.corner = num(inputs.corner, 3)));
  live(inputs.rim, (p) => (p.rim = num(inputs.rim, 0)));
  live(inputs.sewD, (p) => (p.sew = { ...(p.sew || {}), on: true, d: num(inputs.sewD, 1.2) }));
  live(inputs.sewSpacing, (p) => (p.sew = { ...(p.sew || {}), on: true, spacing: num(inputs.sewSpacing, 5) }));
  live(inputs.hangD, (p) => (p.hang = { ...(p.hang || {}), on: true, d: num(inputs.hangD, 4) }));
  inputs.soft.addEventListener('change', () => edit((p) => (p.chamfer = inputs.soft.checked ? 0.4 : 0)));
  inputs.cut.addEventListener('change', () => edit((p) => (p.cut = inputs.cut.checked)));
  inputs.sew.addEventListener('change', () => edit((p) => (p.sew = { d: 1.2, spacing: 5, edge: 0, ...(p.sew || {}), on: inputs.sew.checked })));
  inputs.hang.addEventListener('change', () => edit((p) => (p.hang = { d: 4, ...(p.hang || {}), on: inputs.hang.checked })));
  const savedLayer = store.get('layer');
  if (savedLayer >= 0.04 && savedLayer <= 0.6) inputs.layer.value = String(savedLayer);
  inputs.layer.addEventListener('input', () => {
    const v = parseFloat(inputs.layer.value);
    if (v >= 0.04 && v <= 0.6) store.set('layer', v);
    const p = current();
    if (p) syncColour(PB.normalize(p));
  });
  const speckIn = q('minFeatureIn');
  speckIn.addEventListener('input', () => {
    AppState.minFeature = Math.max(0, Math.min(3, num(speckIn, 0)));
    sync();
    scheduleRebuild();
  });
  speckIn.addEventListener('change', saveSettings);

  const originalProjectStateToUI = projectStateToUI;
  projectStateToUI = function () {
    originalProjectStateToUI.apply(this, arguments);
    sync();
  };
  const originalUpdateStats = updateStats;
  updateStats = function () {
    originalUpdateStats.apply(this, arguments);
    sync();
  };
  sync();
  window.CaviotPatchUI = { sync, PRESETS, SHAPES: SHAPES.map((s) => s[0]) };
})();
