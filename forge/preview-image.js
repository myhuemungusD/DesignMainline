'use strict';
// Save preview picture: a PNG of the 3D view, for sharing. An opt-in setting (off by default) adds a small
// "Made with Caviot Studio" tag in the corner of the picture only. STL, OBJ and 3MF exports never read this
// setting and are byte-for-byte the same with it on or off (e2e/preview-tag-e2e.mjs).
globalThis.CaviotPreviewImage = (() => {
  const TAG_KEY = 'caviot.madeWithTag';
  const TAG_TEXT = 'Made with Caviot Studio';
  const FALLBACK_BACKGROUND = '#101114';

  function tagEnabled(storage) {
    try {
      return (storage || localStorage).getItem(TAG_KEY) === 'on';
    } catch {
      return false;
    }
  }
  function setTagEnabled(on, storage) {
    try {
      (storage || localStorage).setItem(TAG_KEY, on ? 'on' : 'off');
    } catch {
      /* the box still works for this visit */
    }
  }
  // Size and place the tag for a w × h picture: bottom-right, scaled with the picture, never covering much.
  function tagLayout(w, h) {
    const scale = Math.max(1, Math.min(w, h) / 540);
    const font = Math.round(12 * scale);
    const pad = Math.round(7 * scale);
    const margin = Math.round(10 * scale);
    return { font, pad, margin, height: font + pad * 2 };
  }
  function drawTag(g, w, h) {
    const { font, pad, margin, height } = tagLayout(w, h);
    g.save();
    g.font = '600 ' + font + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.textBaseline = 'middle';
    const width = Math.ceil(g.measureText(TAG_TEXT).width) + pad * 2;
    const x = w - margin - width;
    const y = h - margin - height;
    g.fillStyle = 'rgba(16,17,20,0.72)';
    if (typeof g.roundRect === 'function') {
      g.beginPath();
      g.roundRect(x, y, width, height, Math.round(height / 2));
      g.fill();
    } else {
      g.fillRect(x, y, width, height);
    }
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.fillText(TAG_TEXT, x + pad, y + height / 2);
    g.restore();
    return { x, y, width, height };
  }
  function backgroundColour() {
    const el = document.querySelector('.canvas');
    const colour = el ? getComputedStyle(el).backgroundColor : '';
    return colour && !/rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(colour) ? colour : FALLBACK_BACKGROUND;
  }
  // The preview renders on demand and does not keep its last frame, so draw a fresh frame and copy it at once.
  function compose({ tag = tagEnabled() } = {}) {
    if (typeof renderer === 'undefined' || !renderer || !scene || !camera) return null;
    const source = renderer.domElement;
    if (!source.width || !source.height) return null;
    renderer.render(scene, camera);
    const out = document.createElement('canvas');
    out.width = source.width;
    out.height = source.height;
    const g = out.getContext('2d');
    if (!g) return null;
    g.fillStyle = backgroundColour();
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(source, 0, 0);
    if (tag) drawTag(g, out.width, out.height);
    return out;
  }
  function fileName() {
    const stem = typeof safeFilename === 'function' ? safeFilename() : 'caviot-design';
    return stem + '-preview.png';
  }
  async function save() {
    const out = compose();
    if (!out) {
      quietNote('previewPicture', 'The 3D preview is not ready yet.');
      return false;
    }
    const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
    return downloadBlob(blob, fileName());
  }

  const box = document.getElementById('madeWithTag');
  if (box) {
    box.checked = tagEnabled();
    box.addEventListener('change', () => setTagEnabled(box.checked));
  }
  const button = document.getElementById('savePreviewImage');
  if (button)
    button.addEventListener('click', () => {
      save();
    });

  return { TAG_KEY, TAG_TEXT, tagEnabled, setTagEnabled, tagLayout, drawTag, compose, fileName, save };
})();
