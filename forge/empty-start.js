'use strict';
// The editor opens on a blank build plate. There is no default shape and nothing is chosen for you.
// Uploads are prepared and imported STLs are repaired without an extra prompt.
// There is no shape to choose: the app decides. With an imported STL, the design goes onto the model. Without one,
// a logo or typed text exports as a printable piece on its own (the flat relief, with an optional backing).
// The start card also offers a head start: finished example designs (dist/examples, made by scripts/make-examples.mjs
// and opened like any project file) and the sample models in dist/samples.
// Personal mode (serve.mjs --personal, used only by the CI browser tests now) keeps the old built-in sleeve and controls.
const CaviotEmptyStart = (() => {
  const labels = typeof CaviotLabels !== 'undefined' ? CaviotLabels : { native: false, builtinSleeve: true, template: 'Built-in model' };
  const builtin = labels.builtinSleeve !== false;
  const api = { native: !!labels.native, active: false, choose: null, open: null, close: null };
  if (typeof document === 'undefined') return api;
  const SAMPLES = [
    ['tumbler', 'Tumbler', 'Tapered cup'],
    ['bottle', 'Bottle', 'Round bottle with a neck'],
    ['coaster', 'Coaster', 'Round, 100 mm'],
    ['keychain', 'Keychain', 'Tag with a ring hole'],
    ['lamp-shade', 'Lamp shade', 'Open cone'],
  ];
  const EXAMPLES = [
    ['name-plate', 'Name plate'],
    ['patch', 'Patch'],
    ['keychain-tag', 'Keychain tag'],
    ['tumbler-logo', 'Tumbler logo'],
  ];
  const svg = (d) => '<svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">' + d + '</svg>';
  const ICONS = {
    import: svg('<path d="M16 5v14M10 13l6 6 6-6"/><path d="M6 21v5h20v-5"/>'),
    classic: svg('<rect x="9" y="4" width="14" height="24" rx="3"/><path d="M13 9h6"/>'),
    tumbler: svg('<path d="M7 5h18l-3 22H10z"/><path d="M8 10h16"/>'),
    bottle: svg('<path d="M13 3h6v6l4 5v14H9V14l4-5z"/>'),
    coaster: svg('<ellipse cx="16" cy="14" rx="12" ry="6"/><path d="M4 14v4c0 3.3 5.4 6 12 6s12-2.7 12-6v-4"/>'),
    keychain: svg('<rect x="8" y="9" width="16" height="20" rx="5"/><circle cx="16" cy="14" r="2"/><path d="M16 9V3"/>'),
    'lamp-shade': svg('<path d="M11 5h10l6 16H5z"/><path d="M16 21v7M11 28h10"/>'),
    flat: svg('<path d="M4 18l12-6 12 6-12 6z"/><path d="M4 18v3l12 6 12-6v-3"/>'),
    curved: svg('<path d="M4 20c4-8 20-8 24 0"/><path d="M4 24c4-8 20-8 24 0"/><path d="M4 20v4M28 20v4"/>'),
    relief: svg('<path d="M16 5l3.2 6.6 7.3 1-5.3 5.1 1.3 7.2L16 21.5 9.5 24.9l1.3-7.2-5.3-5.1 7.3-1z"/>'),
    lithophane: svg('<rect x="5" y="6" width="22" height="16" rx="2"/><path d="M9 18l5-5 4 4 2-2 3 3"/><path d="M12 27h8"/>'),
    combine: svg('<rect x="4" y="6" width="10" height="10" rx="1.5"/><rect x="14" y="14" width="14" height="12" rx="1.5"/><path d="M14 11h4M16 9v4"/>'),
    cut: svg('<path d="M10 6l12 12M22 6L10 18"/><circle cx="8" cy="8" r="3"/><circle cx="8" cy="24" r="3"/>'),
    image: svg('<rect x="5" y="7" width="22" height="18" rx="2"/><path d="M5 20l6-6 5 5 3-3 8 8"/><circle cx="12" cy="13" r="1.6"/>'),
    text: svg('<path d="M8 8h16M16 8v16M11 24h10"/>'),
  };
  const style = document.createElement('style');
  style.textContent =
    '#studioEmpty{position:absolute;left:50%;bottom:max(18px,env(safe-area-inset-bottom));transform:translateX(-50%);width:min(560px,calc(100% - 28px));z-index:8;padding:16px 16px 14px;border-radius:16px;background:rgba(16,17,20,.92);border:1px solid rgba(255,255,255,.16);box-shadow:0 16px 40px #0008;color:var(--text,#e8eaf0)}' +
    '#studioEmpty[hidden]{display:none}#studioEmpty h2{margin:0 0 6px;padding-right:40px;font-size:1.25rem}' +
    '#studioEmpty button.se-close{position:absolute;top:8px;right:8px;width:40px;min-height:40px;padding:0;border:0;background:transparent;font-size:24px;line-height:1;opacity:.75}#studioEmpty button.se-close:hover{opacity:1}#studioEmpty p{margin:0 0 12px;line-height:1.4;color:var(--t2,#c8c9d1)}' +
    '#studioEmpty .se-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}' +
    '#studioEmpty button{min-height:48px;padding:10px 8px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font:inherit;font-weight:650;cursor:pointer}' +
    '#studioEmpty button svg{width:22px;height:22px;display:block;margin:0 auto 4px}#studioEmpty button.es-primary{background:var(--accent,#ff6a1a);border-color:transparent;color:#111214}' +
    '#studioEmpty .se-note{margin:10px 0 0;font-size:.92rem}' +
    '#studioEmpty .se-more h3{margin:14px 0 6px;font-size:12px;font-weight:600;color:var(--t2,#c8c9d1)}' +
    '#studioEmpty .se-examples{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}' +
    '#studioEmpty .se-more button{display:flex;flex-direction:column;align-items:center;justify-content:flex-start}' +
    '#studioEmpty .se-examples button{min-height:0;padding:4px 4px 6px;font-size:12px;font-weight:600;line-height:1.2}' +
    '#studioEmpty .se-examples img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;margin:0 0 6px;border-radius:8px;background:#101114}' +
    '#studioEmpty .se-samples{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}' +
    '#studioEmpty .se-samples button{min-height:52px;padding:8px 2px 6px;font-size:11px;font-weight:600;line-height:1.2}' +
    '#studioEmpty .se-samples button svg{flex:none;width:20px;height:20px;margin:0 auto 3px}' +
    '#studioEmpty .se-more button:hover{background:rgba(255,255,255,.1)}#studioEmpty .se-more button:disabled{opacity:.55;cursor:default}' +
    '#studioEmpty .se-status{min-height:1.4em;margin:8px 0 0;font-size:12px}#studioEmpty .se-status:empty{display:none}' +
    '#quickTools{display:none}#quickTools button{min-height:44px}' +
    '@media (max-width:760px),(max-height:520px) and (pointer:coarse){' +
    '#quickTools{display:flex;position:absolute;top:8px;left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));z-index:8;gap:6px}' +
    '#quickTools button{flex:1 1 0;min-width:0;padding:6px 4px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(16,17,20,.9);color:inherit;font:600 12px/1.15 inherit;cursor:pointer}' +
    // A loaded model keeps Front/Back at the top. The quick tools move under the canvas so they do not cover those buttons.
    // While the phone start card is in that lower spot, the tools stay at the top instead.
    'body.using-template #quickTools{top:auto;bottom:max(10px,env(safe-area-inset-bottom))}' +
    'body.using-template:has(#phoneStart:not([hidden])) #quickTools{top:8px;bottom:auto}' +
    '#studioEmpty{padding:12px}#studioEmpty h2{font-size:1.05rem}#studioEmpty p{font-size:.92rem}#studioEmpty button{min-height:56px;font-size:13px;padding:8px 4px}}' +
    '#emptyStart{position:fixed;inset:0;z-index:900;overflow:auto;display:flex;justify-content:center;padding:max(24px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom));background:rgba(8,9,12,.72);color:var(--text,#e8eaf0)}' +
    '#emptyStart[hidden]{display:none}#emptyStart .es-card{width:100%;max-width:760px;margin:auto 0;position:relative;padding:22px 18px;border-radius:18px;background:var(--bg,#0f1115);border:1px solid rgba(255,255,255,.14)}' +
    '#emptyStart h2{margin:0 0 6px;font-size:1.45rem}#emptyStart p{margin:0 0 14px;opacity:.75;line-height:1.4}#emptyStart h3{margin:18px 0 10px;font-size:1rem}' +
    '#emptyStart .es-choices{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(160px,1fr))}' +
    '#emptyStart .es-choices button,#emptyStart .es-tools button{display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%;min-height:64px;padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font:inherit;text-align:left;cursor:pointer}' +
    '#emptyStart button svg{width:28px;height:28px;margin-bottom:4px}#emptyStart button:hover{background:rgba(255,255,255,.1)}' +
    '#emptyStart button.es-primary{background:var(--accent,#ff6a1a);border-color:transparent;color:#111214}#emptyStart button strong{font-size:1.02rem}#emptyStart button small{opacity:.8}' +
    '#emptyStart .es-close{position:absolute;top:12px;right:12px;width:auto;min-height:44px;padding:6px 12px}' +
    '#emptyStart button:disabled{opacity:.6}#emptyStart button:focus-visible,#studioEmpty button:focus-visible,#quickTools button:focus-visible{outline:3px solid #fff;outline-offset:2px}' +
    '#emptyStart .es-tools{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}' +
    '#emptyStart .es-tools button{flex-direction:row;align-items:center;gap:12px;min-height:72px}#emptyStart .es-tools button svg{margin:0}' +
    '@media (max-width:520px){#emptyStart .es-choices,#emptyStart .es-tools{grid-template-columns:1fr}#emptyStart h2{padding-right:72px}}';
  document.head.appendChild(style);
  const card = (id, icon, title, note, attrs = '') =>
    '<button type="button" id="' + id + '" ' + attrs + '>' + ICONS[icon] + '<strong>' + title + '</strong><small id="' + id + 'Note">' + note + '</small></button>';
  const toolCard = (id, icon, title, note) =>
    '<button type="button" id="' + id + '">' + ICONS[icon] + '<span><strong>' + title + '</strong><small>' + note + '</small></span></button>';

  const canvas = document.querySelector('.canvas') || document.body;
  const invite = document.createElement('div');
  invite.id = 'studioEmpty';
  invite.hidden = true;
  invite.setAttribute('role', 'region');
  invite.setAttribute('aria-labelledby', 'studioEmptyTitle');
  invite.innerHTML =
    '<button type="button" class="se-close" id="studioEmptyClose" aria-label="Close" title="Close">\u00d7</button>' +
    '<h2 id="studioEmptyTitle">Turn any image into 3D</h2>' +
    '<p>There is no default shape. Add a logo or type text and export a relief on its own, or import an STL.</p>' +
    '<div class="se-actions">' +
    '<button type="button" class="es-primary" id="studioEmptyImage">' + ICONS.image + 'Upload an image</button>' +
    '<button type="button" id="studioEmptyText">' + ICONS.text + 'Add text</button>' +
    '<button type="button" id="studioEmptyImport">' + ICONS.import + 'Import an STL</button>' +
    '</div>' +
    // Straight under the three actions it describes. An inline error note (app-state.js) is placed after this line, so it
    // has to be on screen without scrolling, also on the smallest phone.
    '<p class="se-note" id="emptyStartNotes">Images are cleaned up for you. An imported STL is repaired automatically.</p>' +
    (builtin
      ? ''
      : '<div class="se-more">' +
        '<h3 id="studioEmptyExamplesTitle">Or open an example</h3>' +
        '<div class="se-examples" role="group" aria-labelledby="studioEmptyExamplesTitle">' +
        EXAMPLES.map(
          ([id, name]) =>
            '<button type="button" data-example="' + id + '"><img src="examples/' + id + '.webp" alt="" width="320" height="240" decoding="async" />' + name + '</button>'
        ).join('') +
        '</div>' +
        '<h3 id="studioEmptySamplesTitle">Or try a sample model</h3>' +
        '<div class="se-samples" role="group" aria-labelledby="studioEmptySamplesTitle">' +
        SAMPLES.map(([id, name, note]) => '<button type="button" data-sample="' + id + '" title="' + note + '">' + ICONS[id] + name + '</button>').join('') +
        '</div>' +
        '<p class="se-status" id="studioEmptyStatus" role="status" aria-live="polite"></p>' +
        '</div>');
  canvas.appendChild(invite);

  const quick = document.createElement('div');
  quick.id = 'quickTools';
  quick.setAttribute('role', 'toolbar');
  quick.setAttribute('aria-label', 'Editor tools');
  quick.innerHTML =
    '<button type="button" id="quickImport">Import STL</button>' +
    '<button type="button" id="quickCombine">Combine STLs</button>' +
    '<button type="button" id="quickCut">Cut</button>';
  canvas.appendChild(quick);

  const root = document.createElement('div');
  root.id = 'emptyStart';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'emptyStartTitle');
  root.innerHTML =
    '<div class="es-card"><button type="button" class="es-close" id="emptyStartClose">Close</button>' +
    '<h2 id="emptyStartTitle">Put it on a shape</h2>' +
    '<p>The relief you already have can wrap one of these. There is no default shape.</p>' +
    '<h3>Shapes</h3><div class="es-choices">' +
    card('emptyStartImport', 'import', 'Your own STL', 'Import any STL, OBJ or 3MF', 'class="es-primary" data-shape="import"') +
    (builtin ? card('emptyStartClassic', 'classic', labels.template, 'Built-in model', 'data-shape="classic" data-template="etsyfolger-v1"') : '') +
    SAMPLES.map(([id, name, note]) => card('emptyStartSample-' + id, id, name, note + ' · sample', 'data-shape="' + id + '"')).join('') +
    card('emptyStartFlat', 'flat', 'Flat plate', 'A tile, sign or badge', 'data-shape="flat"') +
    card('emptyStartCurved', 'curved', 'Curved plate', 'Bends to fit a round surface', 'data-shape="curved"') +
    card('emptyStartRelief', 'relief', 'Relief only', 'Just the image in 3D, no plate', 'data-shape="relief"') +
    card('emptyStartLithophane', 'lithophane', 'Lithophane', 'A photo that shows when held to a light', 'data-shape="lithophane"') +
    '</div>' +
    '<h3>Tools</h3><div class="es-tools" role="group" aria-label="Studio tools">' +
    toolCard('emptyStartCombine', 'combine', 'Combine STLs', 'Import several, move them, and join into one watertight model') +
    toolCard('emptyStartCut', 'cut', 'Cut', 'Knife plane: slice a model, keep one side or both') +
    '</div></div>';
  document.body.appendChild(root);

  const $q = (id) => root.querySelector('#' + id);
  const classic = $q('emptyStartClassic');
  const note = $q('emptyStartClassicNote');
  let want = '';
  let baseAtOpen = null;
  let importing = false;
  let pendingLitho = false;
  let lithoTimer = null;
  let framed = false;
  let plateNoted = false;
  // Closed with ×, Escape or a click outside the card: stays closed, also after a reload.
  const DISMISS_KEY = 'caviot.studioEmptyDismissed';
  let dismissed = false;
  try { dismissed = localStorage.getItem(DISMISS_KEY) === '1'; } catch {}
  let plateCamera = false;
  // A fresh shipped session has nothing saved. Personal mode and a saved session keep their own view.
  let fresh = false;
  try { fresh = !localStorage.getItem('icaviot.settings.v1'); } catch { fresh = true; }
  function framePlateOnce() {
    if (builtin || !fresh || plateCamera || onModel() || typeof camera === 'undefined' || !camera || typeof frameBuildPlate !== 'function') return;
    frameBuildPlate();
    plateCamera = true;
  }
  const currentBase = () => (typeof templateBase !== 'undefined' ? templateBase : null);
  const artwork = () =>
    !!(typeof AppState !== 'undefined' && (AppState.image || (typeof designLayers !== 'undefined' && designLayers.flat().some((s) => s && s.image))));
  const onModel = () => typeof templateActive === 'function' && templateActive();

  function resetCards() {
    for (const b of root.querySelectorAll('.es-choices button')) b.disabled = false;
    for (const [id, , text] of SAMPLES) {
      const el = $q('emptyStartSample-' + id + 'Note');
      if (el) el.textContent = text + ' · sample';
    }
    if (note) note.textContent = 'Built-in model';
  }
  function finish() {
    if (!api.active) return;
    api.active = false;
    want = '';
    root.hidden = true;
    resetCards();
    refresh();
    if (typeof syncAll === 'function') {
      try { syncAll(); } catch { /* phone layout sync is optional */ }
    }
    if (pendingLitho) watchLithophane();
  }
  function open() {
    if (api.active) return;
    baseAtOpen = currentBase();
    want = '';
    importing = false;
    resetCards();
    api.active = true;
    root.hidden = false;
    $q('emptyStartClose').focus();
    refresh();
  }
  function builtinReady() {
    return !!currentBase() && typeof builtinTemplateBase !== 'undefined' && currentBase() === builtinTemplateBase;
  }
  const customReady = () =>
    typeof AppState !== 'undefined' && AppState.templateId === 'custom-stl' && AppState.mode === 'sleeve' && !!currentBase() && currentBase() !== baseAtOpen;
  function tick() {
    if (!api.active) return;
    if (customReady() && want !== 'classic') return finish();
    if (want === 'classic') {
      if (typeof AppState !== 'undefined' && (AppState.templateId !== 'etsyfolger-v1' || AppState.mode !== 'sleeve')) {
        const sel = document.getElementById('templateChoice');
        if (sel) {
          sel.value = 'etsyfolger-v1';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      if (builtinReady()) finish();
    } else if (note) note.textContent = builtinReady() || typeof builtinTemplateBase === 'undefined' || builtinTemplateBase ? 'Built-in model' : 'Built-in model · loading…';
  }
  function ensureFlat() {
    if (onModel() || typeof AppState === 'undefined' || AppState.mode === 'flat') return;
    AppState.mode = 'flat';
    if (typeof projectStateToUI === 'function') projectStateToUI();
    if (typeof saveSettings === 'function') saveSettings();
  }
  function addImage() {
    ensureFlat();
    document.getElementById('fileInput')?.click();
  }
  function addText() {
    ensureFlat();
    const phone = typeof CaviotDevice !== 'undefined' && CaviotDevice.phoneLayout && CaviotDevice.phoneLayout();
    if (phone && typeof setSettingsOpen === 'function') setSettingsOpen(true);
    document.getElementById('addTextLayer')?.click();
    const input = document.getElementById('textInput');
    if (input) {
      input.focus();
      input.scrollIntoView({ block: 'nearest' });
    }
  }
  function importStl() {
    if (typeof openTemplateUpload === 'function') openTemplateUpload();
  }
  function openPieces(opts) {
    if (typeof PiecesEditor !== 'undefined' && PiecesEditor.open) PiecesEditor.open(opts);
  }
  function refresh() {
    const show = !dismissed && !artwork() && !onModel() && !api.active;
    invite.hidden = !show;
    if (show && !plateNoted && typeof templateStatus === 'function') {
      plateNoted = true;
      templateStatus('Build plate. Add an image or text.');
    }
    if (!show && !onModel() && typeof meshObj !== 'undefined' && meshObj && !framed && typeof resetView === 'function') {
      framed = true;
      resetView();
    }
  }
  function setMode(id) {
    const radio = document.getElementById(id);
    if (radio && !radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  function setCurve(on) {
    const box = document.getElementById('curveEnable');
    if (box && box.checked !== on) {
      box.checked = on;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  function watchLithophane() {
    clearInterval(lithoTimer);
    const started = Date.now();
    lithoTimer = setInterval(() => {
      if (!pendingLitho || typeof AppState === 'undefined' || AppState.mode !== 'flat' || Date.now() - started > 600000) {
        pendingLitho = false;
        clearInterval(lithoTimer);
        return;
      }
      if (!AppState.image || globalThis.photoBusy) return;
      pendingLitho = false;
      clearInterval(lithoTimer);
      const radio = document.getElementById('photoStyleLithophane');
      if (radio && !radio.checked) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, 300);
  }
  async function useSample(id) {
    const found = SAMPLES.find((s) => s[0] === id);
    if (!found) return;
    const name = found[1];
    const small = $q('emptyStartSample-' + id + 'Note');
    want = id;
    for (const b of root.querySelectorAll('.es-choices button')) b.disabled = true;
    if (small) small.textContent = 'Opening\u2026';
    try {
      const response = await fetch('samples/' + id + '.stl');
      if (!response.ok) throw Error(String(response.status));
      const buffer = await response.arrayBuffer();
      if (want !== id) return;
      await useCustomTemplateBuffer(buffer, name + ' (sample)', { up: '+z' }, { activate: true, quiet: true });
      if (want === id && api.active) finish();
      return true;
    } catch (error) {
      console.warn('Sample shape', id, error);
      if (want !== id) return;
      want = '';
      resetCards();
      if (small) small.textContent = 'Did not open. Tap to try again.';
      return false;
    }
  }
  // Start card: one example or sample opens at a time. The card closes itself once a design or model is in.
  const more = invite.querySelector('.se-more');
  const moreStatus = invite.querySelector('#studioEmptyStatus');
  let opening = false;
  async function openFromCard(work, doneMessage) {
    if (opening || !more) return false;
    opening = true;
    for (const b of more.querySelectorAll('button')) b.disabled = true;
    moreStatus.textContent = 'Opening\u2026';
    let opened = false;
    try {
      opened = (await work()) !== false;
    } catch (error) {
      console.warn('Start card', error);
    }
    opening = false;
    for (const b of more.querySelectorAll('button')) b.disabled = false;
    moreStatus.textContent = opened ? '' : 'That did not open. Check your connection and try again.';
    if (opened && typeof toast === 'function') toast(doneMessage, 'success');
    refresh();
    return opened;
  }
  // An example is a project file saved by the studio itself, so it opens through the same code as Open project.
  function useExample(id) {
    const found = EXAMPLES.find((e) => e[0] === id);
    if (!found) return Promise.resolve(false);
    return openFromCard(async () => {
      const response = await fetch('examples/' + id + '.json');
      if (!response.ok) throw Error(String(response.status));
      const project = ProjectFormat.decode(await response.text());
      if ((await openProjectData(project, { announce: false })) === false) return false;
      frameWhenBuilt();
      return true;
    }, found[1] + ' example opened. Edit it, then export.');
  }
  // An example on a model is built after the project opens, and the view then moves in on the design. Once that has
  // settled, show the whole model, as its picture on the card does. Touching the view first cancels this.
  function frameWhenBuilt() {
    const view = document.getElementById('threeContainer');
    if (!onModel() || !view || typeof camera === 'undefined' || !camera || typeof resetView !== 'function') return;
    let touched = false;
    const touch = () => (touched = true);
    view.addEventListener('pointerdown', touch, true);
    view.addEventListener('wheel', touch, { capture: true, passive: true });
    const started = Date.now();
    let last = '';
    let still = 0;
    const timer = setInterval(() => {
      const busy = (typeof AppState !== 'undefined' && !!AppState.rebuildTimer) || document.body.classList.contains('is-rebuilding');
      const now = camera.position.toArray().join();
      still = now === last && !busy && typeof meshObj !== 'undefined' && meshObj ? still + 1 : 0;
      last = now;
      const done = still >= 3;
      if (!done && !touched && Date.now() - started < 60000) return;
      clearInterval(timer);
      view.removeEventListener('pointerdown', touch, true);
      view.removeEventListener('wheel', touch, true);
      if (done && !touched && onModel()) resetView();
    }, 200);
  }
  if (more) {
    more.addEventListener('click', (e) => {
      const button = e.target.closest && e.target.closest('button');
      if (!button || button.disabled) return;
      if (button.dataset.example) useExample(button.dataset.example);
      else if (button.dataset.sample) {
        const name = SAMPLES.find((x) => x[0] === button.dataset.sample)[1];
        openFromCard(() => useSample(button.dataset.sample), name + ' opened. Now add an image or text.');
      }
    });
  }
  function choose(which) {
    const button = root.querySelector('[data-shape="' + which + '"]');
    if (button && button.disabled) return;
    pendingLitho = false;
    if (which === 'import') {
      importing = true;
      want = 'import';
      importStl();
      return;
    }
    if (which === 'classic') {
      if (!classic) return;
      want = 'classic';
      classic.disabled = true;
      if (note) note.textContent = 'Opening\u2026';
      if (!api.active) open();
      tick();
      return;
    }
    if (SAMPLES.some((s) => s[0] === which)) {
      useSample(which);
      return;
    }
    setMode(which === 'relief' ? 'exportLogoOnly' : 'exportFlat');
    setCurve(which === 'curved');
    if (which === 'lithophane') {
      pendingLitho = true;
      if (!(typeof AppState !== 'undefined' && AppState.image)) document.getElementById('fileInput')?.click();
    }
    finish();
  }

  invite.querySelector('#studioEmptyImage').onclick = addImage;
  function dismissInvite() {
    if (dismissed) return;
    dismissed = true;
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
    invite.hidden = true;
  }
  invite.querySelector('#studioEmptyClose').onclick = dismissInvite;
  // The public studio shell (studio-shell.js) keeps the card until the user starts or presses Close or Escape.
  document.addEventListener('pointerdown', (event) => {
    if (document.body.classList.contains('sh')) return;
    if (!invite.hidden && !invite.contains(event.target)) dismissInvite();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !invite.hidden) dismissInvite();
  });
  invite.querySelector('#studioEmptyText').onclick = addText;
  invite.querySelector('#studioEmptyImport').onclick = importStl;
  quick.querySelector('#quickImport').onclick = importStl;
  quick.querySelector('#quickCombine').onclick = () => openPieces({ pick: true });
  quick.querySelector('#quickCut').onclick = () => openPieces({ pick: true, mode: 'cut' });
  root.querySelector('.es-choices').addEventListener('click', (e) => {
    const button = e.target.closest && e.target.closest('button[data-shape]');
    if (button) choose(button.dataset.shape);
  });
  $q('emptyStartCombine').onclick = () => openPieces({ pick: true });
  $q('emptyStartCut').onclick = () => openPieces({ pick: true, mode: 'cut' });
  $q('emptyStartClose').onclick = () => finish();
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') finish();
  });
  root.addEventListener('click', (e) => {
    if (e.target === root) finish();
  });
  if (typeof openProjectData === 'function') {
    const prior = openProjectData;
    openProjectData = async function (...args) {
      const result = await prior.apply(this, args);
      if (result !== false) finish();
      refresh();
      return result;
    };
  }
  // Personal mode only: the shape list (sample shapes, flat, curved, relief, lithophane) behind "Choose a shape…".
  const select = builtin && document.getElementById('templateChoice');
  if (select && !document.getElementById('chooseShapeBtn')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'chooseShapeBtn';
    b.className = 'btn btn-ghost btn-sm';
    b.textContent = 'Choose a shape\u2026';
    b.style.marginTop = '8px';
    b.onclick = open;
    select.insertAdjacentElement('afterend', b);
  }
  if (typeof setEmptyState === 'function') {
    const priorEmpty = setEmptyState;
    setEmptyState = function (empty) {
      priorEmpty(empty);
      refresh();
    };
  }
  api.choose = choose;
  api.open = open;
  api.close = () => { if (api.active) finish(); };
  api.isImporting = () => importing;
  api.samples = SAMPLES.map((s) => s[0]);
  api.examples = EXAMPLES.map((e) => e[0]);
  api.example = useExample;
  // The app picks the output itself (outside personal mode): an imported STL gets the design, anything else exports the
  // design on its own as a flat relief. Wrap / Logo only / Flat plate, the fitted cover and the curved plate are gone
  // from the page (simple-studio.js), so settings and projects saved with them open this way too.
  function autoMode() {
    if (builtin || api.active || typeof AppState === 'undefined') return;
    if (AppState.templateId === 'custom-stl') {
      // Still loading: wait. Loaded but switched off by an old setting: put the design on the model.
      if (currentBase() && AppState.mode !== 'sleeve') forceMode('exportSleeve');
      return;
    }
    if (AppState.mode !== 'flat') forceMode('exportFlat');
    if (AppState.curveEnable) {
      // The checkbox may still show the old state; clear both so the change handler runs.
      const box = document.getElementById('curveEnable');
      if (box) box.checked = true;
      setCurve(false);
      AppState.curveEnable = false;
    }
  }
  // The hidden radio can disagree with AppState (state restored without a UI sync): re-check it so its change
  // handler always runs and rebuilds.
  function forceMode(id) {
    const radio = document.getElementById(id);
    if (radio) radio.checked = false;
    setMode(id);
  }
  api.autoMode = autoMode;
  setInterval(() => { tick(); autoMode(); framePlateOnce(); refresh(); }, 300);

  // A fresh shipped session sits on the build plate. A saved session and personal mode keep what they already had.
  if (!builtin && fresh && typeof AppState !== 'undefined' && AppState.templateId !== 'custom-stl') {
    AppState.templateId = 'parametric';
    AppState.mode = 'flat';
    if (typeof projectStateToUI === 'function') projectStateToUI();
  }
  autoMode();
  framePlateOnce();
  refresh();
  return api;
})();
if (typeof window !== 'undefined') window.CaviotEmptyStart = CaviotEmptyStart;
if (typeof module !== 'undefined') module.exports = CaviotEmptyStart;
