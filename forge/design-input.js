// ---------- Text design ----------
function renderTextToImage(text) {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const ctx = c.getContext('2d');
  // No canvas memory: resolve null (the caller keeps the current design) and say so quietly.
  if (!ctx) {
    quietNote('image', 'Not enough memory to draw the text. Close other tabs and try again.');
    return Promise.resolve(null);
  }
  ctx.scale(2,2);
  const textWidth=1024,textHeight=512;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, textWidth, textHeight);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const family = AppState.customFontFamily || 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif';
  let fontSize = 220;
  ctx.font = '400 ' + fontSize + 'px ' + family;
  const spacing = AppState.letterSpacing;
  // Simple letter-spacing draw
  const chars = text.split('');
  while (fontSize > 40) {
    ctx.font = '400 ' + fontSize + 'px ' + family;
    let total = 0;
    chars.forEach((ch, i) => {
      total += ctx.measureText(ch).width;
      if (i < chars.length - 1) total += spacing;
    });
    if ((spacing===0?ctx.measureText(text).width:total) < textWidth * 0.9) break;
    fontSize -= 8;
  }
  // thickness via stroke
  if (AppState.letterThickness > 0) {
    ctx.lineWidth = AppState.letterThickness * 2;
    ctx.strokeStyle = '#fff';
    ctx.lineJoin = 'round';
  }
  let total = 0;
  chars.forEach((ch, i) => {
    total += ctx.measureText(ch).width;
    if (i < chars.length - 1) total += spacing;
  });
  let x = (textWidth - total) / 2;
  const y = textHeight / 2;
  if(spacing===0){
    if(AppState.letterThickness>0)ctx.strokeText(text,textWidth/2,y);
    ctx.fillText(text,textWidth/2,y);
  } else chars.forEach((ch) => {
    const w = ctx.measureText(ch).width;
    if (AppState.letterThickness > 0) ctx.strokeText(ch, x + w / 2, y);
    ctx.fillText(ch, x + w / 2, y);
    x += w + spacing;
  });
  const img = new Image();
  return new Promise((resolve) => {
    img.onload = () => resolve(img);
    // toBlob encodes off the main thread (toDataURL froze a phone for about a second per letter-spacing step). The
    // data URL is the same string toDataURL makes, so saved projects and the relief do not change.
    const sync = () => { img.src = c.toDataURL('image/png'); };
    if (typeof c.toBlob !== 'function' || typeof FileReader === 'undefined') return sync();
    c.toBlob((blob) => {
      if (!blob) return sync();
      const reader = new FileReader();
      reader.onload = () => { img.src = reader.result; };
      reader.onerror = sync;
      reader.readAsDataURL(blob);
    }, 'image/png');
  });
}

// Text renders still on their way (the PNG encode is asynchronous); tests wait for this to reach 0.
let textRendersPending = 0;
async function applyTextDesign() {
  const t = (AppState.text || '').trim();
  if (!t) return;
  const renderId = ++AppState.textRenderId;
  textRendersPending++;
  try {
    if(typeof selectedFontReady!=='undefined')await selectedFontReady;
    if(renderId!==AppState.textRenderId)return;
    const img = await renderTextToImage(t);
    if (!img) return;
    if (renderId !== AppState.textRenderId || t !== (AppState.text || '').trim()) return;
    setDesignImage(img, 'text:' + t.slice(0, 24));
  } finally {
    textRendersPending--;
  }
}

// ---------- Image load / transform ----------
// What people see for a design's source. Typed text is stored as "text:<words>" (projects and file names rely on
// that prefix), so show it as the words instead.
function sourceLabelForDisplay(label) {
  const value = String(label || '');
  return value.startsWith('text:') ? 'Text \u00b7 \u201c' + value.slice(5) + '\u201d' : value;
}

function setDesignImage(img, label) {
  AppState.image = img;
  AppState.imageName = label || 'image';
  AppState.sourceLabel = label || 'image';
  if (els.fileName) {
    els.fileName.style.display = '';
    els.fileName.textContent = sourceLabelForDisplay(AppState.sourceLabel);
  }
  // A cleaned-up logo sits on pure white: key that white out.
  if (img && img.caviotPrepared) AppState.bgEnable = true;
  if (AppState.bgEnable) autoDetectBgColor(img);
  setEmptyState(false);
  scheduleRebuild(true);
  saveSettings();
}

function loadImageFile(file) {
  if (!file) return;
  const uploadSide=typeof activeDesignSide==='number'&&templateActive()?activeDesignSide:null;
  // Accept any image the browser can decode (PNG, JPG, WebP, GIF, HEIC on Safari); camera photos arrive as JPEG.
  if (typeof Heic !== 'undefined' && Heic.looksLikeHeic(file)) {
    loadHeicFile(file, uploadSide);
    return;
  }
  const looksLikeImage = /^image\//i.test(file.type || '') || (!file.type && /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(file.name || ''));
  if (!looksLikeImage) {
    quietNote('image', 'Use a PNG, JPG or HEIC image');
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    quietNote('image', 'Image is too large — maximum 20 MB');
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const deliver = (image) => deliverLoadedImage(image, file.name || 'image', uploadSide);
    // Phones and tablets: large camera photos are scaled down instead of refused (iOS cannot draw canvases over
    // ~16 megapixels, and phones run short of memory well before that). Desktop keeps the 24 MP limit.
    const mobile = typeof CaviotDevice !== 'undefined' && (CaviotDevice.touch || CaviotDevice.tier === 'light') && (CaviotDevice.iOS || CaviotDevice.android || CaviotDevice.phone);
    const limit = mobile ? Math.min(MAX_IMAGE_PIXELS, CaviotDevice.limits.maxImagePixels) : MAX_IMAGE_PIXELS;
    // Phones also cap the longest side (2,048 px): the relief is sampled at 1,024 px at most, and a decoded 12 MP
    // photo would hold about 48 MB (plus its background-removal copies) for no visible gain.
    const maxSide = mobile && CaviotDevice.device ? CaviotDevice.device.maxImageSide : Infinity;
    const longSide = Math.max(img.width, img.height);
    if (img.width * img.height > limit || longSide > maxSide) {
      const scale = Math.min(Math.sqrt(limit / (img.width * img.height)) * 0.999, maxSide / longSide);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(img.width * scale));
      c.height = Math.max(1, Math.floor(img.height * scale));
      const ctx = c.getContext('2d');
      if (!ctx) { quietNote('image', 'Not enough memory to read this photo — try a smaller image'); return; }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const out = new Image();
      out.onload = () => { toast('Large photo resized to ' + c.width + '×' + c.height + ' to save memory on this device', 'success'); deliver(out); };
      out.onerror = () => quietNote('image', 'Not enough memory to read this photo — try a smaller image');
      out.src = c.toDataURL('image/png');
      return;
    }
    deliver(img);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    const sniff = file.slice ? file.slice(0, 64).arrayBuffer() : Promise.reject();
    sniff.then((buf) => {
      if (typeof Heic !== 'undefined' && Heic.isHeicBytes(new Uint8Array(buf))) loadHeicFile(file, uploadSide);
      else quietNote('image', 'Could not read this image — use a PNG, JPG or HEIC');
    }).catch(() => quietNote('image', 'Could not read this image — use a PNG, JPG or HEIC'));
  };
  img.src = url;
}

function deliverLoadedImage(image, name, uploadSide) {
  prepareUpload(image, (ready) => {
    if (uploadSide !== null && typeof receiveSideUpload === 'function') receiveSideUpload(ready, name, uploadSide);
    else setDesignImage(ready, name);
  });
}

// New uploads only: a logo is redrawn as crisp black artwork on white (see image-prep.js); photos, cut-outs and
// pixel art arrive unchanged. Any failure quietly keeps the original picture.
function prepareUpload(image, done) {
  let info = { kind: 'unchanged' };
  const keep = () => {
    lastUploadPrep = info;
    done(image);
  };
  try {
    if (typeof ImagePrep === 'undefined') return keep();
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    // Tiny pictures (an icon, a thumbnail) hold too few pixels to judge or redraw; the outline trace still
    // smooths them on its own.
    if (!(Math.max(w, h) >= 64 && Math.min(w, h) >= 16)) return keep();
    if (typeof blockPixelSize === 'function' && blockPixelSize(image) >= 3) {
      info = { kind: 'pixel art' };
      return keep();
    }
    const s = Math.min(1, 256 / Math.max(w, h)), tw = Math.max(8, Math.round(w * s)), th = Math.max(8, Math.round(h * s));
    const t = document.createElement('canvas');
    t.width = tw;
    t.height = th;
    const tctx = t.getContext('2d', { willReadFrequently: true });
    if (!tctx) return keep(); // no canvas memory: use the picture as uploaded
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(image, 0, 0, tw, th);
    info = ImagePrep.analyze(tctx.getImageData(0, 0, tw, th).data, tw, th);
    t.width = t.height = 0;
    if (info.kind !== 'logo') return keep();
    const phone = typeof textDeviceLimits === 'function' && !!textDeviceLimits();
    const size = ImagePrep.workingSize(w, h, phone);
    const c = document.createElement('canvas');
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return keep();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, size.w, size.h);
    const id = ctx.getImageData(0, 0, size.w, size.h);
    if (!ImagePrep.prepare(id.data, size.w, size.h, info, size.w / w)) {
      info = { kind: 'unchanged', reason: 'no artwork left' };
      return keep();
    }
    ctx.putImageData(id, 0, 0);
    c.toBlob((blob) => {
      if (!blob) return keep();
      const out = new Image();
      out.onload = () => {
        out.caviotPrepared = info;
        lastUploadPrep = info;
        c.width = c.height = 0;
        done(out);
      };
      out.onerror = keep;
      out.src = URL.createObjectURL(blob);
    }, 'image/png');
  } catch (e) {
    console.warn('Upload clean-up skipped; using the original picture.', e);
    keep();
  }
}
let lastUploadPrep = null;

function downscalePhotoCanvas(canvas) {
  const mobile = typeof CaviotDevice !== 'undefined' && (CaviotDevice.touch || CaviotDevice.tier === 'light') && (CaviotDevice.iOS || CaviotDevice.android || CaviotDevice.phone);
  const limit = mobile ? Math.min(MAX_IMAGE_PIXELS, CaviotDevice.limits.maxImagePixels) : MAX_IMAGE_PIXELS;
  const maxSide = mobile && CaviotDevice.device ? CaviotDevice.device.maxImageSide : Infinity;
  const longSide = Math.max(canvas.width, canvas.height);
  if (canvas.width * canvas.height <= limit && longSide <= maxSide) return canvas;
  const scale = Math.min(Math.sqrt(limit / (canvas.width * canvas.height)) * 0.999, maxSide / longSide);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.floor(canvas.width * scale));
  c.height = Math.max(1, Math.floor(canvas.height * scale));
  const ctx = c.getContext('2d');
  if (!ctx) { quietNote('image', 'Not enough memory to read this photo — try a smaller image'); return null; }
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  canvas.width = canvas.height = 0;
  toast('Large photo resized to ' + c.width + '×' + c.height + ' to save memory on this device', 'success');
  return c;
}

async function loadHeicFile(file, uploadSide) {
  if (file.size > MAX_IMAGE_BYTES) {
    quietNote('image', 'Image is too large — maximum 20 MB');
    return;
  }
  try {
    toast('Reading HEIC photo…', 'success');
    const decoded = await Heic.decodeFile(file);
    const canvas = document.createElement('canvas');
    if (decoded.bitmap) {
      canvas.width = decoded.bitmap.width;
      canvas.height = decoded.bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('Not enough memory to read this photo — try a smaller image');
      ctx.drawImage(decoded.bitmap, 0, 0);
      if (typeof decoded.bitmap.close === 'function') decoded.bitmap.close();
    } else {
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('Not enough memory to read this photo — try a smaller image');
      ctx.putImageData(new ImageData(decoded.rgba, decoded.width, decoded.height), 0, 0);
    }
    const scaled = downscalePhotoCanvas(canvas);
    if (scaled) deliverLoadedImage(scaled, file.name || 'photo.heic', uploadSide);
  } catch (error) {
    quietNote('image', (error && error.message) || 'Could not read this HEIC photo. Export a JPEG from the Photos app and try that.');
  }
}

function transformImage(fn) {
  if (!AppState.image) return;
  const img = AppState.image;
  const c = document.createElement('canvas');
  // fn decides dimensions
  const result = fn(img, c);
  if (!result) return; // no canvas memory: the transform already said so quietly
  const out = new Image();
  out.onload = () => setDesignImage(out, AppState.imageName || 'image');
  out.src = result;
}

function rotateImage(deg) {
  transformImage((img, c) => {
    const rad = deg * Math.PI / 180;
    const w = img.width, h = img.height;
    if (deg % 180 === 0) { c.width = w; c.height = h; }
    else { c.width = h; c.height = w; }
    const ctx = c.getContext('2d');
    if (!ctx) { quietNote('image', 'Not enough memory to rotate this image'); return null; }
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -w / 2, -h / 2);
    return c.toDataURL('image/png');
  });
}

function flipImageH() {
  transformImage((img, c) => {
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    if (!ctx) { quietNote('image', 'Not enough memory to flip this image'); return null; }
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  });
}

// ---------- Trace model into artwork (the deliberate "flatten" button) ----------
// Importing or dropping a model loads it as the 3D shape (custom-template-ui.js). This button alone turns a model
// into flat artwork: its top view (Z up, as slicers read STL) with every triangle filled (stl-flatten.js).
// Problems are shown in a quiet note under the button, never a popup.
function flattenNote(text, level) {
  const el = document.getElementById('flattenStlNote');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('bad', level === 'bad');
}
async function importSTLFile(file) {
  if (!file) return;
  if (file.size > MAX_STL_BYTES) return flattenNote('That file is larger than 100 MB. Simplify it in your mesh tool first.', 'bad');
  flattenNote('Tracing the model…');
  try {
    let buffer = await file.arrayBuffer();
    if (typeof TemplateFormats !== 'undefined') {
      const kind = TemplateFormats.detect(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096)), file.name || '', file.size);
      if (kind !== 'stl') buffer = TemplateFormats.toSTL(buffer, file.name || 'model').buffer;
    }
    const { soup } = CustomTemplate.parseSTL(buffer);
    // Phones get a smaller picture (less memory); the relief is sampled at about 1,000 px at most anyway.
    const light = typeof CaviotDevice !== 'undefined' && (CaviotDevice.tier === 'light' || CaviotDevice.phone);
    const view = StlFlatten.topView(soup, { maxSide: light ? 512 : 768 });
    if (!view.filled) return flattenNote('This model has nothing to trace from above.', 'bad');
    const c = document.createElement('canvas');
    c.width = view.width;
    c.height = view.height;
    const ctx = c.getContext('2d');
    if (!ctx) return flattenNote('Not enough memory to make a picture from this model. Close other tabs and try again.', 'bad');
    const img = ctx.createImageData(view.width, view.height);
    img.data.set(StlFlatten.toRGBA(view));
    ctx.putImageData(img, 0, 0);
    const im = new Image();
    im.onload = () => {
      setDesignImage(im, 'Model top view');
      flattenNote('Traced from above (' + view.size[0].toFixed(0) + ' × ' + view.size[1].toFixed(0) + ' mm).');
    };
    im.onerror = () => flattenNote('Could not make a picture from this model.', 'bad');
    im.src = c.toDataURL('image/png');
  } catch (e) {
    flattenNote('Could not read this model: ' + (e && e.message ? e.message : 'unknown problem') , 'bad');
  }
}

// ---------- Browser self-tests ----------
function runBrowserMeshTests() {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, ok: !!cond, detail: detail || '' });
  }
  // cube
  {
    const positions = new Float32Array([
      0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1,
    ]);
    const indices = [0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,2,3,7,2,7,6,0,4,7,0,7,3,1,2,6,1,6,5];
    const v = MC.validateMesh(positions, indices);
    check('closed cube', v.boundary === 0 && v.nonManifold === 0, JSON.stringify(v));
  }
  const rows = 16, cols = 24;
  const hm = new Float32Array(rows * cols);
  for (let i = 0; i < hm.length; i++) hm[i] = Math.random();
  const modes = [
    { mode: 'sleeve', wrapAngle: 360, negative: false },
    { mode: 'sleeve', wrapAngle: 180, negative: true },
    { mode: 'logo-only', wrapAngle: 360, negative: false },
    { mode: 'flat', negative: false },
  ];
  modes.forEach((m) => {
    const mesh = MC.buildMesh({
      mode: m.mode,
      heightmap: hm,
      rows, cols,
      maxHeight: 1.2,
      negative: !!m.negative,
      innerWidth: 25.5, innerDepth: 15.2, wall: 2.4, sleeveHeight: 40,
      wrapAngle: m.wrapAngle || 360,
      width: 40, base: 1,
    });
    const v = MC.validateMesh(mesh.positions, mesh.indices);
    check(m.mode + (m.wrapAngle || '') + (m.negative ? '-carved' : '-raised'),
      v.boundary === 0 && v.nonManifold === 0 && v.zeroArea === 0, JSON.stringify(v));
  });
  const failed = results.filter((r) => !r.ok);
  const msg = results.length - failed.length + '/' + results.length + ' passed';
  if (failed.length) toast('Mesh tests: ' + msg, 'error');
  else toast('Mesh tests: ' + msg, 'success');
  console.table(results);
  return results;
}

window.__icaviotTests = runBrowserMeshTests;
window.AppState = AppState;
window.MeshCore = MC;

// ---------- Wire UI ----------
