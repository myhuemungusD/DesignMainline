
/* ========== iCaviot v2 application (DOM + THREE; mesh via MeshCore) ========== */
'use strict';

const MC = window.MeshCore;
const APP_BUILD = '2026.12.07'; // the one build label; desktop/package.json "version" must match (build-label-tests.mjs)
const SETTINGS_KEY = 'icaviot.settings.v1';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24 * 1024 * 1024;
const MAX_STL_BYTES = 100 * 1024 * 1024;
const MAX_STL_TRIANGLES = 1000000;
const MAX_FONT_BYTES = 10 * 1024 * 1024;
const MAX_FONT_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_FONT_COUNT = 100;
const CUSTOM_FONT_FAMILY = 'iCaviot Custom Font';
const FONT_DB_NAME = 'icaviot.assets.v1';
const FONT_STORE_NAME = 'fonts';

// ---------- Single AppState (source of truth) ----------
const AppState = {
  templateId: 'etsyfolger-v1',
  designAngle: 0, designY: 44.5, designWidth: 30, designHeight: 30, designRotation: 0, uniformDepth: true,
  mode: 'sleeve',          // 'sleeve' | 'logo-only' | 'flat'
  relief: 'raised',        // 'raised' | 'carved'
  depthMm: 0.4,            // magnitude 0.01–5
  detail: 400,             // export long-side
  fullPreview: false,

  // Fitted cover dims (your measurements; personal mode starts on its own preset)
  preset: (typeof CaviotLabels !== 'undefined' && CaviotLabels.personal && CaviotLabels.personal.defaultPreset) || 'custom',
  innerWidth: 25.5,
  innerDepth: 15.2,
  wall: 2.4,
  sleeveHeight: 72,
  tol: 0,
  wrapAngle: 180,          // print orient: flat halves default
  capBottom: false,
  capThick: 1.5,
  capHole: 6,

  // Flat plate
  plateWidth: 100,
  baseThickness: 1.0,
  curveEnable: false,
  curveDirection: 'horizontal',
  curveDiam: 100,
  curveAngle: 30,
  curveFalloff: 60,

  // Design
  logoSizePct: 100,
  invert: true,            // light sticks out
  reliefInvert: false,     // sleeve: the artwork sinks into a raised pad that follows its outline
  crisp: true,
  mirror: false,
  silhouette: true,        // flat plate: trim to the design (text: letters only, or the outline backing below)
  textBacking: 'none',     // flat text with trim on: 'none' | 'outline' | 'rounded' | 'bar' (trim off = solid plate)
  logoPlate: '',           // flat logo: '' follows trim (outline or rectangle); 'none' is the logo with no plate
  outlineMargin: 2,        // mm the outline / rounded / bar backing extends past the letters
  patch: null,             // flat logo or text: patch / tag backing settings (patch-backing.js), null = the backings above
  minFeature: 0,           // flat logo or text: drop specks and pinholes smaller than this many mm (0 = keep everything)
  smoothPasses: 0,
  edgeSmooth: 4,

  // Background removal
  bgEnable: true,
  bgR: 255, bgG: 255, bgB: 255,
  bgTol: 40,
  bgSoft: false,

  // Text
  text: '',
  letterSpacing: 0,
  letterThickness: 0,
  customFontFamily: null,

  // Runtime (not persisted)
  image: null,
  imageName: '',
  // Photo-to-sleeve. Null means a logo or lettering, and the heightmap path is unchanged.
  // photoSource is the original photo while a style is on, so the conversion can be undone.
  photo: null,
  photoSource: null,
  heightmap: null,
  hmRows: 0,
  hmCols: 0,
  mask: null,
  alphaMap: null,
  sourceLabel: '—',
  isPreviewQuality: false,
  lastPreviewRes: 0,
  lastExportRes: 0,
  lastValidation: null,
  lastTextRelief: null,    // info of the last sharp-lettering preview mesh (null when the grid was used)
  lastTextReliefError: null,
  rebuildTimer: null,
  lastSilhouetteToast: 0,
  pickingBg: false,
  textRenderId: 0,
};

// ---------- DOM helpers ----------
const $ = (id) => document.getElementById(id);
const els = {
  // mode
  exportSleeve: $('exportSleeve'),
  exportLogoOnly: $('exportLogoOnly'),
  exportFlat: $('exportFlat'),
  modeRaised: $('modeRaised'),
  modeCarved: $('modeCarved'),
  // primary
  depthIn: $('depthIn'),
  depthVal: $('depthVal'),
  imageScale: $('imageScale'),
  imageScaleVal: $('imageScaleVal'),
  imageScaleMm: $('imageScaleMm'),
  // source
  fileInput: $('fileInput'),
  stlInput: $('stlInput'),
  fontInput: $('fontInput'),
  fontFolderInput: $('fontFolderInput'),
  uploadBtn: $('uploadBtn'),
  fileName: $('fileName'),
  textInput: $('textInput'),
  letterSpacingIn: $('letterSpacingIn'),
  letterSpacingVal: $('letterSpacingVal'),
  letterThicknessIn: $('letterThicknessIn'),
  letterThicknessVal: $('letterThicknessVal'),
  textStretchField: $('textStretchField'),
  openFont: $('openFont'),
  openFontFolder: $('openFontFolder'),
  clearFont: $('clearFont'),
  fontChoice: $('fontChoice'),
  fontName: $('fontName'),
  rotCcw: $('rotCcw'),
  rot180: $('rot180'),
  rotCw: $('rotCw'),
  flipH: $('flipH'),
  // image processing
  bgEnable: $('bgEnable'),
  bgControls: $('bgControls'),
  bgSwatch: $('bgSwatch'),
  bgColorLabel: $('bgColorLabel'),
  bgAuto: $('bgAuto'),
  bgPick: $('bgPick'),
  bgTol: $('bgTol'),
  bgTolVal: $('bgTolVal'),
  bgSoft: $('bgSoft'),
  crisp: $('crisp'),
  invert: $('invert'),
  invertRelief: $('invertRelief'),
  invertReliefHint: $('invertReliefHint'),
  mirror: $('mirror'),
  silhouette: $('silhouette'),
  resIn: $('resIn'),
  resVal: $('resVal'),
  fullPreview: $('fullPreview'),
  smoothIn: $('smoothIn'),
  smoothVal: $('smoothVal'),
  edgeSmoothIn: $('edgeSmoothIn'),
  edgeSmoothVal: $('edgeSmoothVal'),
  // lighter / sleeve
  lighterChoice: $('lighterChoice'),
  orientFlat: $('orientFlat'),
  orientWhole: $('orientWhole'),
  wrapInnerWidth: $('wrapInnerWidth'),
  wrapInnerDepth: $('wrapInnerDepth'),
  wrapWall: $('wrapWall'),
  wrapWallVal: $('wrapWallVal'),
  wrapHeight: $('wrapHeight'),
  wrapHeightVal: $('wrapHeightVal'),
  wrapTol: $('wrapTol'),
  wrapTolVal: $('wrapTolVal'),
  wrapCapBottom: $('wrapCapBottom'),
  wrapCapThick: $('wrapCapThick'),
  wrapCapThickVal: $('wrapCapThickVal'),
  wrapCapHole: $('wrapCapHole'),
  wrapCapHoleVal: $('wrapCapHoleVal'),
  capBottomControls: $('capBottomControls'),
  sleevePanel: $('sleevePanel'),
  // flat
  bendSection: $('bendSection'),
  flatPanel: $('flatPanel'),
  widthIn: $('widthIn'),
  widthVal: $('widthVal'),
  baseIn: $('baseIn'),
  baseVal: $('baseVal'),
  curveEnable: $('curveEnable'),
  curveControls: $('curveControls'),
  curveDirection: $('curveDirection'),
  curveDiamIn: $('curveDiamIn'),
  curveDiamVal: $('curveDiamVal'),
  curveAngleIn: $('curveAngleIn'),
  curveAngleVal: $('curveAngleVal'),
  curveFalloffIn: $('curveFalloffIn'),
  curveFalloffVal: $('curveFalloffVal'),
  // actions
  generateBtn: $('generateBtn'),
  downloadObjBtn: $('downloadObjBtn'),
  fitRingBtn: $('fitRingBtn'),
  resetViewBtn: $('resetViewBtn'),
  mobileSettingsBtn: $('mobileSettingsBtn'),
  runMeshTests: $('runMeshTests'),
  tipsToggle: $('tipsToggle'),
  tipsContent: $('tipsContent'),
  // canvas
  threeContainer: $('threeContainer'),
  heightmapCanvas: $('heightmapCanvas'),
  hmEmpty: $('hmEmpty'),
  hmInfo: $('hmInfo'),
  // status
  statSource: $('statSource'),
  statGrid: $('statGrid'),
  statTris: $('statTris'),
  statSize: $('statSize'),
  statVol: $('statVol'),
  statQuality: $('statQuality'),
  statQualityMode: $('statQualityMode'),
  toast: $('toast'),
};

// ---------- Status strip tooltips ----------
// Long stat values ellipsize to fit narrow windows and iPads (studio.css); keep the full text reachable as a
// tooltip. Fires only when a stat changes (a handful of times per rebuild), so it costs nothing per frame.
(function syncStatTitles() {
  const strip = document.querySelector('.status-strip');
  if (!strip || typeof MutationObserver === 'undefined') return;
  const sync = () => {
    for (const v of strip.querySelectorAll('.stat-cell .v')) {
      const t = v.textContent.trim();
      // data-tip (a quiet fallback's reason) is added after the value.
      const want = t === '—' ? '' : v.dataset.tip ? t + ' — ' + v.dataset.tip : t;
      if (v.title !== want) v.title = want;
    }
  };
  new MutationObserver(sync).observe(strip, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-tip'] });
  sync();
})();

// ---------- Toast ----------
let toastTimer = null;
function toast(msg, type) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.className = 'toast show ' + (type || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

// ---------- Font note ----------
// Font problems show as a small grey note under the lettering font picker instead of a popup. The note stays until the
// user picks another font, imports fonts or removes fonts, so it cannot be missed the way a short popup can.
function showFontNote(msg) {
  const note = document.getElementById('fontNote');
  if (!note) return;
  const text = String(msg || '');
  // Clear first so the same message twice in a row is announced again.
  note.textContent = '';
  if (text) note.textContent = text;
}
function clearFontNote() {
  const note = document.getElementById('fontNote');
  if (note && note.textContent) note.textContent = '';
}

// ---------- Inline notes ----------
// Problems the user can fix (a wrong file type, a photo that is too big, an export still running, a template that did not
// load) show as a small grey note beside the control they are about, the same quiet style as the font note, instead of
// a red popup. A note is a polite live region, so screen readers announce it. It clears by itself on the user's next action
// (a click, a key, a picked file, a drop or a paste), so it never lingers once the problem is dealt with. Only one note
// shows at a time. Each slot lists where its note may sit, first visible spot wins; if none is on screen (a closed phone
// sheet, a hidden panel) the note goes to the "bar" note under the top bar, and only without that to a popup, so a
// message is never lost.
const NOTE_SLOTS = {
  image: ['#emptyStartNotes', '#uploadBtn'],
  layers: ['#designSidesPanel .design-side-buttons'],
  photo: ['#photoPanel .pill-toggle'],
  model: ['.phone-own-sleeve', '#templateChoice'],
  clean: [{ sel: '#bgPick', parent: true }],
  trim: [{ sel: '#silhouette', parent: true }],
  previewPicture: ['#savePreviewImage'],
  resume: ['#phoneStartExtra'],
  ready: ['#fileReadyHelp'],
};
const noteEls = {};
let barNoteEl = null;
// On screen means it has a size and sits inside the window: a closed phone sheet is slid off screen, not hidden.
function onScreen(el) {
  if (!el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}
function noteHost(slot) {
  for (const spec of NOTE_SLOTS[slot] || []) {
    const sel = typeof spec === 'string' ? spec : spec.sel;
    const anchor = document.querySelector(sel);
    if (anchor && onScreen(anchor)) return spec.parent ? anchor.parentElement : anchor;
  }
  return null;
}
function makeNote(extra) {
  const note = document.createElement('p');
  note.className = 'font-note inline-note' + (extra ? ' ' + extra : '');
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  note.setAttribute('aria-atomic', 'true');
  return note;
}
function clearQuietNotes() {
  for (const note of [...Object.values(noteEls), barNoteEl]) if (note && note.textContent) note.textContent = '';
}
function quietNote(slot, msg) {
  const text = String(msg || '').trim();
  if (!text) return false;
  if (typeof document === 'undefined' || !document.body) return false;
  clearQuietNotes();
  const host = slot === 'bar' ? null : noteHost(slot);
  let note;
  if (host) {
    note = noteEls[slot];
    if (!note || note.previousElementSibling !== host) {
      if (note) note.remove();
      note = noteEls[slot] = makeNote();
      host.after(note);
    }
  } else {
    // Fixed under the top bar: it overlays instead of pushing the page, so nothing jumps.
    note = barNoteEl;
    if (!note || !note.isConnected) {
      note = barNoteEl = makeNote('bar-note');
      document.body.appendChild(note);
    }
    const bar = document.querySelector('.topbar');
    const rect = bar ? bar.getBoundingClientRect() : null;
    note.style.top = (rect && rect.bottom > 0 ? Math.round(rect.bottom) + 6 : 56) + 'px';
  }
  // Clear first so the same message twice in a row is announced again.
  note.textContent = '';
  note.textContent = text;
  // The phone mirrors status errors over the canvas; do not show the same words twice.
  const mirror = document.querySelector('.phone-status');
  if (mirror && mirror.textContent === text) mirror.classList.remove('show');
  return true;
}
// The user's next action clears the note. Real user events only (isTrusted), so code that nudges a control never does.
// Capture phase: it runs before the control's own handler, which may show a fresh note for the new problem.
if (typeof document !== 'undefined') {
  const quiet = (e) => {
    if (e.isTrusted && !(e.type === 'keydown' && (e.key === 'Tab' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt'))) clearQuietNotes();
  };
  for (const type of ['pointerdown', 'keydown', 'change', 'input', 'drop', 'paste']) document.addEventListener(type, quiet, true);
}

// ---------- Settings persistence ----------
function collectSettings() {
  return {
    templateId: AppState.templateId,
    designAngle: AppState.designAngle, designY: AppState.designY, designWidth: AppState.designWidth, designHeight: AppState.designHeight, designRotation: AppState.designRotation, uniformDepth: AppState.uniformDepth,
    mode: AppState.mode,
    relief: AppState.relief,
    depthMm: AppState.depthMm,
    detail: AppState.detail,
    fullPreview: AppState.fullPreview,
    preset: AppState.preset,
    innerWidth: AppState.innerWidth,
    innerDepth: AppState.innerDepth,
    wall: AppState.wall,
    sleeveHeight: AppState.sleeveHeight,
    tol: AppState.tol,
    wrapAngle: AppState.wrapAngle,
    capBottom: AppState.capBottom,
    capThick: AppState.capThick,
    capHole: AppState.capHole,
    plateWidth: AppState.plateWidth,
    baseThickness: AppState.baseThickness,
    curveEnable: AppState.curveEnable,
    curveDirection: AppState.curveDirection,
    curveDiam: AppState.curveDiam,
    curveAngle: AppState.curveAngle,
    curveFalloff: AppState.curveFalloff,
    logoSizePct: AppState.logoSizePct,
    invert: AppState.invert,
    reliefInvert: AppState.reliefInvert,
    crisp: AppState.crisp,
    mirror: AppState.mirror,
    silhouette: AppState.silhouette,
    textBacking: AppState.textBacking,
    logoPlate: AppState.logoPlate,
    outlineMargin: AppState.outlineMargin,
    patch: AppState.patch,
    minFeature: AppState.minFeature,
    smoothPasses: AppState.smoothPasses,
    edgeSmooth: AppState.edgeSmooth,
    bgEnable: AppState.bgEnable,
    bgR: AppState.bgR, bgG: AppState.bgG, bgB: AppState.bgB,
    bgTol: AppState.bgTol,
    bgSoft: AppState.bgSoft,
  };
}

// Outside personal mode there is no built-in sleeve (brand-labels.js): settings that name it show the relief
// on its own instead, and the start screen asks for a shape. Personal mode keeps its built-in model as the default.
function withoutBuiltinSleeve(s) {
  if (s.templateId !== 'etsyfolger-v1' || typeof CaviotLabels === 'undefined' || CaviotLabels.builtinSleeve !== false) return false;
  s.templateId = 'parametric';
  if (s.mode === 'sleeve') s.mode = 'logo-only';
  return true;
}
withoutBuiltinSleeve(AppState);

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(collectSettings()));
  } catch (_) { /* quota / private mode */ }
}

// Patch settings as saved: only the known fields, bounded (patch-backing.js normalize); anything else means no patch.
function sanitizePatch(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || typeof PatchBacking === 'undefined') return null;
  const n = PatchBacking.normalize(p);
  if (!n) return null;
  const out = { shape: n.shape, margin: n.margin, corner: n.corner, rim: n.rim, chamfer: n.chamfer, cut: n.cut };
  out.sew = { on: !!n.sew, d: n.sew ? n.sew.d : (p.sew && +p.sew.d) || 1.2, spacing: n.sew ? n.sew.spacing : (p.sew && +p.sew.spacing) || 5, edge: n.sew ? n.sew.edge : 0 };
  out.hang = { on: !!n.hang, d: n.hang ? n.hang.d : (p.hang && +p.hang.d) || 4 };
  if (!(out.sew.d >= 0.6 && out.sew.d <= 4)) out.sew.d = 1.2;
  if (!(out.sew.spacing >= 2.5 && out.sew.spacing <= 25)) out.sew.spacing = 5;
  if (!(out.hang.d >= 2 && out.hang.d <= 12)) out.hang.d = 4;
  return out;
}

function loadSettings(settingsOverride) {
  try {
    const raw = settingsOverride ? JSON.stringify(settingsOverride) : localStorage.getItem(SETTINGS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    const numberRules = {
      // Wide enough for custom STL templates; the placement UI clamps to the active template.
      designAngle: [-180,180], designY: [0,1000], designWidth: [2,3000], designHeight: [2,1000], designRotation: [-180,180],
      depthMm: [0.01, 5], detail: [50, 400], innerWidth: [3, 200], innerDepth: [3, 200],
      wall: [0.6, 5], sleeveHeight: [10, 200], tol: [0, 2], capThick: [0.6, 5],
      capHole: [0, 15], plateWidth: [10, 500], baseThickness: [0.4, 10],
      curveDiam: [20, 500], curveAngle: [-180, 180], curveFalloff: [0, 90],
      logoSizePct: [10, 100], outlineMargin: [0.5, 10], minFeature: [0, 3], smoothPasses: [0, 3], edgeSmooth: [0, 10], bgTol: [0, 180],
      bgR: [0, 255], bgG: [0, 255], bgB: [0, 255],
    };
    Object.keys(s).forEach((k) => {
      if (!Object.hasOwn(collectSettings(), k)) return;
      if (numberRules[k]) {
        const n = Number(s[k]);
        if (Number.isFinite(n)) AppState[k] = Math.max(numberRules[k][0], Math.min(numberRules[k][1], n));
      } else if (typeof AppState[k] === typeof s[k]) {
        AppState[k] = s[k];
      }
    });
    if (!['etsyfolger-v1','custom-stl','parametric'].includes(AppState.templateId)) AppState.templateId='etsyfolger-v1';
    if (!['sleeve', 'logo-only', 'flat'].includes(AppState.mode)) AppState.mode = 'sleeve';
    withoutBuiltinSleeve(AppState);
    if (!['raised', 'carved'].includes(AppState.relief)) AppState.relief = 'raised';
    if (!['none', 'outline', 'rounded', 'bar'].includes(AppState.textBacking)) AppState.textBacking = 'none';
    if (AppState.logoPlate !== 'none') AppState.logoPlate = '';
    AppState.patch = sanitizePatch(AppState.patch);
    if (![180, 360].includes(Number(AppState.wrapAngle))) AppState.wrapAngle = 180;
    if (!['horizontal', 'vertical', 'all'].includes(AppState.curveDirection)) AppState.curveDirection = 'horizontal';
  } catch (_) { /* ignore */ }
}

// ---------- Fitted cover presets ----------
// innerWidth × innerDepth = cavity (object outer size); sleeveHeight = wrap height along the object.
// tol = default looseness when selecting the preset (user can still tweak).
// Personal mode (personal/personal.js) adds its own presets in front of these.
const PRESETS = {
  ...((typeof CaviotLabels !== 'undefined' && CaviotLabels.personal && CaviotLabels.personal.presets) || {}),
  'cylinder-25': {
    innerWidth: 25, innerDepth: 25, wall: 2.0, sleeveHeight: 80, tol: 0.3,
    tip: 'Round 25 mm tube (pens, markers).',
  },
  'cylinder-32': {
    innerWidth: 32, innerDepth: 32, wall: 2.0, sleeveHeight: 100, tol: 0.3,
    tip: 'Round 32 mm tube.',
  },
};

function updateDevicePresetTip(id) {
  const el = document.getElementById('devicePresetTip');
  if (!el) return;
  const p = PRESETS[id];
  if (p && p.tip) {
    el.textContent = (typeof CaviotLabels !== 'undefined' && CaviotLabels.personal && CaviotLabels.personal.presetTip) || 'Starting dimensions only. The cavity is elliptical, not an exact outline. Measure your object and print a fit ring before the full cover.';
  } else if (id === 'custom') {
    el.innerHTML = 'Your measurements — measure the object with calipers (W × D × height), then fit-ring test.';
  } else {
    el.innerHTML = 'Starting dimensions; verify with calipers. Print a <strong>fit ring</strong> first.';
  }
}

function applyPreset(id) {
  const p = PRESETS[id];
  if (!p) return;
  AppState.preset = id;
  AppState.innerWidth = p.innerWidth;
  AppState.innerDepth = p.innerDepth;
  AppState.wall = p.wall;
  AppState.sleeveHeight = p.sleeveHeight;
  if (typeof p.tol === 'number') AppState.tol = p.tol;
  updateDevicePresetTip(id);
  projectStateToUI();
  scheduleRebuild();
  saveSettings();
}

// ---------- Project AppState → UI ----------
// The one "Invert relief" switch. On the sleeve it sinks the design into a raised pad that hugs its outline.
// On flat plates and logo-only it swaps which parts stick out (light or dark).
function reliefInvertOn() {
  return typeof templateActive === 'function' && templateActive() ? !!AppState.reliefInvert : AppState.invert === false;
}
function toggleReliefInvert() {
  const sleeve = typeof templateActive === 'function' && templateActive();
  if (sleeve) AppState.reliefInvert = !AppState.reliefInvert;
  else AppState.invert = !AppState.invert;
  projectStateToUI();
  scheduleRebuild();
  saveSettings();
  if (typeof dirty === 'function') dirty();
  if (sleeve && AppState.reliefInvert && !AppState.bgEnable && AppState.image && !AppState.text) {
    toast('Turn on Remove background so only the logo flips, not the whole picture.');
  }
}

function projectStateToUI() {
  // Mode pills
  if (els.exportSleeve) els.exportSleeve.checked = AppState.mode === 'sleeve';
  if (els.exportLogoOnly) els.exportLogoOnly.checked = AppState.mode === 'logo-only';
  if (els.exportFlat) els.exportFlat.checked = AppState.mode === 'flat';
  // Relief
  if (els.modeRaised) els.modeRaised.checked = AppState.relief === 'raised';
  if (els.modeCarved) els.modeCarved.checked = AppState.relief === 'carved';
  // Depth magnitude
  if (els.depthIn) els.depthIn.value = String(AppState.depthMm);
  if (els.depthVal) {
    const arrow = AppState.relief === 'carved' ? '↓' : '↑';
    els.depthVal.textContent = arrow + ' ' + AppState.depthMm.toFixed(2);
  }
  document.querySelectorAll('.depth-preset').forEach((button) => {
    button.setAttribute('aria-pressed', String(Math.abs(Number(button.dataset.depth) - AppState.depthMm) < 0.005));
  });
  // Logo size
  if (els.imageScale) els.imageScale.value = String(AppState.logoSizePct);
  if (els.imageScaleVal) els.imageScaleVal.textContent = String(Math.round(AppState.logoSizePct));
  // Processing
  if (els.invert) els.invert.checked = AppState.invert;
  if (els.invertRelief) {
    const on = reliefInvertOn();
    els.invertRelief.setAttribute('aria-pressed', String(on));
    if (els.invertReliefHint) {
      const sleeve = typeof templateActive === 'function' && templateActive();
      els.invertReliefHint.textContent = on
        ? (sleeve ? 'On: the design is sunk into a raised pad that follows its outline.' : 'On: dark parts stick out.')
        : 'Swap what sticks out.';
    }
  }
  if (els.crisp) els.crisp.checked = AppState.crisp;
  if (els.mirror) els.mirror.checked = AppState.mirror;
  if (els.silhouette) els.silhouette.checked = AppState.silhouette;
  if (els.resIn) els.resIn.value = String(AppState.detail);
  if (els.resVal) els.resVal.textContent = String(AppState.detail);
  if (els.fullPreview) els.fullPreview.checked = AppState.fullPreview;
  if (els.smoothIn) els.smoothIn.value = String(AppState.smoothPasses);
  if (els.smoothVal) els.smoothVal.textContent = String(AppState.smoothPasses);
  if (els.edgeSmoothIn) els.edgeSmoothIn.value = String(AppState.edgeSmooth);
  if (els.edgeSmoothVal) els.edgeSmoothVal.textContent = String(AppState.edgeSmooth);
  // BG
  if (els.bgEnable) els.bgEnable.checked = AppState.bgEnable;
  if (els.bgControls) els.bgControls.style.display = AppState.bgEnable ? 'block' : 'none';
  if (els.bgTol) els.bgTol.value = String(AppState.bgTol);
  if (els.bgTolVal) els.bgTolVal.textContent = String(AppState.bgTol);
  if (els.bgSoft) els.bgSoft.checked = AppState.bgSoft;
  updateBgSwatch();
  // Sleeve dims
  if (els.lighterChoice) {
    els.lighterChoice.value = AppState.preset;
    // custom may not be in PRESETS — keep select valid
    if (els.lighterChoice.value !== AppState.preset) els.lighterChoice.value = 'custom';
  }
  updateDevicePresetTip(AppState.preset);
  if (els.wrapInnerWidth) els.wrapInnerWidth.value = String(AppState.innerWidth);
  if (els.wrapInnerDepth) els.wrapInnerDepth.value = String(AppState.innerDepth);
  if (els.wrapWall) els.wrapWall.value = String(AppState.wall);
  if (els.wrapWallVal) els.wrapWallVal.textContent = AppState.wall.toFixed(1);
  if (els.wrapHeight) els.wrapHeight.value = String(AppState.sleeveHeight);
  if (els.wrapHeightVal) els.wrapHeightVal.textContent = String(Math.round(AppState.sleeveHeight));
  if (els.wrapTol) els.wrapTol.value = String(AppState.tol);
  if (els.wrapTolVal) els.wrapTolVal.textContent = AppState.tol.toFixed(2);
  if (els.orientFlat) els.orientFlat.checked = Math.abs(AppState.wrapAngle - 180) < 1 || AppState.wrapAngle < 270;
  if (els.orientWhole) els.orientWhole.checked = Math.abs(AppState.wrapAngle - 360) < 1;
  // If custom angle stored, keep closest
  if (Math.abs(AppState.wrapAngle - 360) < 1) {
    if (els.orientWhole) els.orientWhole.checked = true;
  } else {
    if (els.orientFlat) els.orientFlat.checked = true;
  }
  if (els.wrapCapBottom) els.wrapCapBottom.checked = AppState.capBottom;
  if (els.capBottomControls) els.capBottomControls.style.display = AppState.capBottom ? 'block' : 'none';
  if (els.wrapCapThick) els.wrapCapThick.value = String(AppState.capThick);
  if (els.wrapCapThickVal) els.wrapCapThickVal.textContent = AppState.capThick.toFixed(1);
  if (els.wrapCapHole) els.wrapCapHole.value = String(AppState.capHole);
  if (els.wrapCapHoleVal) els.wrapCapHoleVal.textContent = AppState.capHole.toFixed(1);
  // Flat
  if (els.widthIn) els.widthIn.value = String(AppState.plateWidth);
  if (els.widthVal) els.widthVal.textContent = String(AppState.plateWidth);
  if (els.baseIn) els.baseIn.value = String(AppState.baseThickness);
  if (els.baseVal) els.baseVal.textContent = AppState.baseThickness.toFixed(1);
  if (els.curveEnable) els.curveEnable.checked = AppState.curveEnable;
  if (els.curveControls) els.curveControls.style.display = AppState.curveEnable ? 'block' : 'none';
  if (els.curveDirection) els.curveDirection.value = AppState.curveDirection;
  if (els.curveDiamIn) els.curveDiamIn.value = String(AppState.curveDiam);
  if (els.curveDiamVal) els.curveDiamVal.textContent = Number(AppState.curveDiam).toFixed(1);
  if (els.curveAngleIn) els.curveAngleIn.value = String(AppState.curveAngle);
  if (els.curveAngleVal) els.curveAngleVal.textContent = String(AppState.curveAngle);
  if (els.curveFalloffIn) els.curveFalloffIn.value = String(AppState.curveFalloff);
  if (els.curveFalloffVal) els.curveFalloffVal.textContent = String(AppState.curveFalloff);

  // Mode-aware panels
  const isFlat = AppState.mode === 'flat';
  if (els.sleevePanel) els.sleevePanel.style.display = isFlat ? 'none' : '';
  if (els.flatPanel) els.flatPanel.style.display = isFlat ? '' : 'none';
  if (els.bendSection) els.bendSection.style.display = isFlat ? '' : 'none';
  if (els.silhouette) els.silhouette.closest('label').style.opacity = isFlat ? '1' : '0.45';

  updateLogoScaleMm();
}

function updateBgSwatch() {
  const hex = '#' + [AppState.bgR, AppState.bgG, AppState.bgB].map((c) => {
    const h = Math.max(0, Math.min(255, c | 0)).toString(16);
    return h.length === 1 ? '0' + h : h;
  }).join('');
  if (els.bgSwatch) els.bgSwatch.style.background = hex;
  if (els.bgColorLabel) els.bgColorLabel.textContent = hex.toUpperCase();
}

function updateLogoScaleMm() {
  if (!els.imageScaleMm) return;
  if (AppState.mode === 'flat') {
    const w = AppState.plateWidth * (AppState.logoSizePct / 100);
    els.imageScaleMm.textContent = w.toFixed(1) + ' mm wide';
  } else {
    // approximate wrap arc length for ellipse perimeter fraction
    const a = AppState.innerWidth / 2 + AppState.wall;
    const b = AppState.innerDepth / 2 + AppState.wall;
    const peri = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    const arc = peri * (AppState.wrapAngle / 360) * (AppState.logoSizePct / 100);
    els.imageScaleMm.textContent = '≈' + arc.toFixed(1) + ' mm wrap';
  }
}

// ---------- Custom fonts ----------
let activeCustomFontFaces = [];
let customFontRecords = [];

function openFontDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('Font storage is not supported in this browser'));
      return;
    }
    const request = indexedDB.open(FONT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FONT_STORE_NAME)) db.createObjectStore(FONT_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open font storage'));
  });
}

async function saveCustomFontRecord(record) {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
    tx.objectStore(FONT_STORE_NAME).put(record, 'active');
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function readCustomFontRecord() {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FONT_STORE_NAME, 'readonly');
    const request = tx.objectStore(FONT_STORE_NAME).get('active');
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function deleteCustomFontRecord() {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
    tx.objectStore(FONT_STORE_NAME).delete('active');
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

function fontFamilyForIndex(index) {
  return CUSTOM_FONT_FAMILY + ' ' + (index + 1);
}

function updateCustomFontUi(activeName) {
  const count = customFontRecords.length;
  if (els.fontName) {
    els.fontName.style.display = count ? '' : 'none';
    els.fontName.textContent = count ? count + (count === 1 ? ' font loaded' : ' fonts loaded') : '';
  }
  if (els.clearFont) els.clearFont.style.display = count ? '' : 'none';
  if (els.fontChoice) {
    els.fontChoice.replaceChildren();
    customFontRecords.forEach((record, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = record.name;
      if (record.name === activeName) option.selected = true;
      els.fontChoice.appendChild(option);
    });
    els.fontChoice.style.display = count ? '' : 'none';
  }
}

async function activateCustomFonts(records, activeName) {
  if (!('FontFace' in window)) throw new Error('Custom fonts are not supported in this browser');
  // Load every font first. If one is corrupt this throws before anything changes, so the fonts already in use
  // (and the saved list) are left exactly as they were.
  const faces = [];
  for (let i = 0; i < records.length; i++) {
    const face = new FontFace(fontFamilyForIndex(i), records[i].buffer);
    await face.load();
    faces.push(face);
  }
  activeCustomFontFaces.forEach((face) => document.fonts.delete(face));
  activeCustomFontFaces = [];
  customFontRecords = records.slice();
  for (const face of faces) {
    document.fonts.add(face);
    activeCustomFontFaces.push(face);
  }
  let activeIndex = customFontRecords.findIndex((record) => record.name === activeName);
  if (activeIndex < 0) activeIndex = Math.max(0, customFontRecords.length - 1);
  AppState.customFontFamily = customFontRecords.length ? JSON.stringify(fontFamilyForIndex(activeIndex)) : null;
  updateCustomFontUi(customFontRecords[activeIndex] && customFontRecords[activeIndex].name);
  if ((AppState.text || '').trim()) applyTextDesign();
}

async function loadCustomFontFiles(files) {
  clearFontNote();
  const accepted = Array.from(files || []).filter((file) => /\.(ttf|otf|woff2?)$/i.test(file.name || ''));
  if (!accepted.length) {
    showFontNote('Use TTF, OTF, WOFF, or WOFF2 fonts');
    return;
  }
  if (accepted.some((file) => file.size > MAX_FONT_BYTES)) {
    showFontNote('Each font must be 10 MB or less');
    return;
  }
  if (accepted.length > MAX_FONT_COUNT || accepted.reduce((sum, file) => sum + file.size, 0) > MAX_FONT_TOTAL_BYTES) {
    showFontNote('Choose up to 100 fonts totaling 50 MB or less');
    return;
  }
  try {
    const incoming = await Promise.all(accepted.map(async (file) => ({
      name: file.webkitRelativePath || file.name,
      type: file.type || '',
      buffer: await file.arrayBuffer(),
    })));
    const merged = customFontRecords.filter((old) => !incoming.some((next) => next.name === old.name)).concat(incoming);
    const activeName = incoming[incoming.length - 1].name;
    await activateCustomFonts(merged, activeName);
    await saveCustomFontRecord({ fonts: merged, activeName });
    toast(incoming.length + (incoming.length === 1 ? ' font loaded' : ' fonts loaded'), 'success');
  } catch (e) {
    console.error(e);
    showFontNote('Could not load one or more fonts');
  }
}

async function restoreCustomFont() {
  try {
    const record = await readCustomFontRecord();
    if (!record) return;
    // Migrate the original one-font record shape automatically.
    const fonts = Array.isArray(record.fonts) ? record.fonts : (record.buffer ? [record] : []);
    if (fonts.length) await activateCustomFonts(fonts, record.activeName || fonts[0].name);
  } catch (_) { /* font storage may be unavailable in private mode */ }
}

async function clearCustomFont() {
  clearFontNote();
  activeCustomFontFaces.forEach((face) => document.fonts.delete(face));
  activeCustomFontFaces = [];
  customFontRecords = [];
  AppState.customFontFamily = null;
  updateCustomFontUi('');
  try { await deleteCustomFontRecord(); } catch (_) { /* ignore storage failure */ }
  if ((AppState.text || '').trim()) applyTextDesign();
  toast('Custom fonts removed', 'success');
}

