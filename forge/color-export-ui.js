'use strict';
/* Multi-colour 3MF export: one colour for the sleeve body and one for each design (front and back layers, and the
   bottom logo). Colours are remembered on this device. The template worker writes the file (color-3mf.js), so
   Bambu Studio, OrcaSlicer and PrusaSlicer open it with every colour already on its own filament. */
const Color3MFUI = (() => {
  const STORE = 'caviot.color3mf';
  const BODY_DEFAULT = '#F2F2F2';
  const PALETTE = ['#1A1A1A', '#D62828', '#1D4ED8', '#F4C430', '#2A9D8F', '#F77F00', '#7B2CBF', '#FF6FB5', '#8D99AE', '#8B5E3C', '#00B4D8', '#80B918'];
  const load = () => {
    try {
      const v = JSON.parse(localStorage.getItem(STORE) || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  };
  const save = (v) => {
    try {
      localStorage.setItem(STORE, JSON.stringify(v));
    } catch {}
  };
  const norm = (c, f) => (typeof Color3MF !== 'undefined' ? Color3MF.normalizeColor(c, f) : /^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toUpperCase() : f);
  // Designs in the same order the export sends them (design-sides.js, then the bottom logo from bottom-brand.js).
  function entries() {
    const list = [];
    if (typeof designLayers !== 'undefined') {
      if (typeof captureDesignSide === 'function')
        try {
          captureDesignSide();
        } catch {}
      designLayers.forEach((side, s) => {
        let n = 0;
        for (const slot of side) {
          if (!slot.image) continue;
          n++;
          const what =
            slot.kind === 'text'
              ? String(slot.text || '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 40) || 'Text'
              : String(slot.sourceLabel || '')
                  .trim()
                  .slice(0, 40) || 'Logo';
          list.push({ slot, name: (s ? 'Back' : 'Front') + (side.filter((x) => x.image).length > 1 ? ' ' + n : '') + ' · ' + what });
        }
      });
    } else if (typeof AppState !== 'undefined' && AppState.image) list.push({ slot: null, name: 'Design' });
    if (typeof bottomBuiltinActive === 'function' && bottomBuiltinActive()) list.push({ slot: null, bottom: true, name: 'Bottom logo' });
    return list;
  }
  function colors(list = entries()) {
    const saved = load(),
      byIndex = Array.isArray(saved.layers) ? saved.layers : [];
    return {
      body: norm(saved.body, BODY_DEFAULT),
      layers: list.map((e, i) => norm(e.slot?.printColor || (e.bottom ? saved.bottom : null) || byIndex[i], PALETTE[i % PALETTE.length])),
    };
  }
  function remember(body, list, layers) {
    const saved = load();
    saved.body = norm(body, BODY_DEFAULT);
    saved.layers = layers.slice(0, 32);
    list.forEach((e, i) => {
      if (e.slot) e.slot.printColor = layers[i];
      if (e.bottom) saved.bottom = layers[i];
    });
    save(saved);
  }
  // The colour job for the worker. options.designs is what is actually exported; names and colours follow it.
  function job(options, title) {
    const list = entries(),
      c = colors(list),
      n = options?.designs?.length ?? (options?.heightmap ? 1 : 0),
      cols = [c.body],
      names = ['Body'];
    for (let i = 0; i < n; i++) {
      cols.push(c.layers[i] || PALETTE[i % PALETTE.length]);
      names.push(list[i]?.name || 'Design ' + (i + 1));
    }
    return { colors: cols, names, title: String(title || 'Design') };
  }
  // Same colours share one filament; the order is the body first, then each new colour.
  function plan(body, layers) {
    const seen = new Map([[body, 1]]);
    for (const c of layers) if (!seen.has(c)) seen.set(c, seen.size + 1);
    return seen;
  }

  const button = document.getElementById('export3mfBtn');
  const dialog = document.createElement('dialog');
  dialog.className = 'product-dialog mobile-dialog color3mf-dialog';
  dialog.id = 'color3mfDialog';
  dialog.setAttribute('aria-labelledby', 'color3mfTitle');
  dialog.innerHTML =
    '<h2 id="color3mfTitle">Multi-colour 3MF</h2><p class="color3mf-lead">Pick a colour for the model and for each design. Bambu Studio, OrcaSlicer and PrusaSlicer open the file with every colour on its own filament.</p><div class="color3mf-list" id="color3mfList"></div><p class="color3mf-plan" id="color3mfPlan" aria-live="polite"></p><div class="layer-actions"><button class="btn btn-primary" type="button" data-act="export">Export 3MF</button><button class="btn btn-ghost" type="button" data-act="cancel">Cancel</button></div>';
  document.body.appendChild(dialog);
  const listEl = dialog.querySelector('#color3mfList'),
    planEl = dialog.querySelector('#color3mfPlan');
  let current = null;
  function row(label, value, onChange) {
    const r = document.createElement('label');
    r.className = 'color3mf-row';
    const input = document.createElement('input');
    input.type = 'color';
    input.value = value.toLowerCase();
    input.className = 'color3mf-swatch';
    const text = document.createElement('span');
    text.textContent = label;
    const code = document.createElement('small');
    code.textContent = value;
    input.addEventListener('input', () => {
      code.textContent = input.value.toUpperCase();
      onChange(input.value.toUpperCase());
    });
    r.append(input, text, code);
    return r;
  }
  function renderPlan() {
    const p = plan(current.body, current.layers),
      n = p.size;
    planEl.textContent =
      n === 1
        ? 'Prints with 1 filament (all designs share the body colour).'
        : 'Prints with ' + n + ' filaments: ' + [...p.keys()].map((c, i) => i + 1 + ' ' + c).join(', ') + '.';
  }
  function open() {
    const list = entries(),
      c = colors(list);
    current = { list, body: c.body, layers: c.layers.slice() };
    listEl.replaceChildren(
      row(typeof CaviotLabels !== 'undefined' ? CaviotLabels.template + ' body' : 'Model body', current.body, (v) => {
        current.body = v;
        renderPlan();
      })
    );
    list.forEach((e, i) =>
      listEl.append(
        row(e.name, current.layers[i], (v) => {
          current.layers[i] = v;
          renderPlan();
        })
      )
    );
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'muted-tip';
      p.textContent = 'No designs yet: the plain model is exported in the body colour.';
      listEl.append(p);
    }
    renderPlan();
    dialog.showModal();
    dialog.querySelector('[data-act="export"]').focus({ preventScroll: true });
  }
  dialog.querySelector('[data-act="cancel"]').onclick = () => dialog.close();
  dialog.querySelector('[data-act="export"]').onclick = () => {
    remember(current.body, current.list, current.layers);
    dialog.close();
    if (typeof exportCurrent === 'function') exportCurrent('3mf');
  };
  // The 3MF button follows the OBJ button (enabled/disabled) and is only shown while a sleeve template is active.
  // While a 3MF export runs it becomes Cancel.
  function sync() {
    if (!button) return;
    const active = typeof templateActive === 'function' && templateActive(),
      busy = typeof exportBusy !== 'undefined' && exportBusy;
    const running = busy && typeof templateExportFormat !== 'undefined' && templateExportFormat === '3mf';
    button.hidden = !active;
    button.disabled = running ? false : !!document.getElementById('downloadObjBtn')?.disabled;
    const label = running ? 'Cancel 3MF' : '3MF colour';
    if (button.textContent !== label) button.textContent = label;
    button.setAttribute('aria-label', running ? 'Cancel 3MF export' : '3MF colour export (multi-colour)'); // starts with the visible text, for voice control
    const item = document.querySelector('#mobileMenu [data-target="export3mfBtn"]');
    if (item) item.textContent = running ? 'Cancel 3MF export' : 'Export multi-colour 3MF';
  }
  if (button) {
    button.addEventListener('click', () => {
      if (typeof exportBusy !== 'undefined' && exportBusy) {
        if (typeof cancelTemplateExport === 'function') cancelTemplateExport();
        return;
      }
      open();
    });
    const obj = document.getElementById('downloadObjBtn');
    if (obj) new MutationObserver(sync).observe(obj, { attributes: true, attributeFilter: ['disabled'] });
    new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    if (typeof syncTemplateUI === 'function') {
      const prior = syncTemplateUI;
      syncTemplateUI = function (...args) {
        const r = prior.apply(this, args);
        sync();
        return r;
      };
    }
    sync();
  }
  return { entries, colors, job, plan, open, sync, PALETTE, BODY_DEFAULT };
})();
globalThis.Color3MFUI = Color3MFUI;
