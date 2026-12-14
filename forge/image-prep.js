// Upload clean-up. A freshly imported picture is sorted into "logo" (a flat background with artwork on it) or
// "photo" (shading and texture). Single-shade logos are redrawn as sharp black artwork on a pure white background so the relief
// is crisp and legible whatever the original looked like: grayscale, levels stretched to full contrast, blurry or
// low-contrast edges pulled tight around the right threshold, a solid or white-box background turned pure white
// (the background remover then keys it out exactly), and light-on-dark artwork flipped to dark-on-light. Logos in
// several shades (navy and orange, say) get the same background clean-up but keep each shade's grey. Photos,
// transparent cut-outs and pixel art are passed through untouched. Only new uploads go through here: saved
// projects and their exports never change.
window.ImagePrep = (function ImagePrepFactory() {
  'use strict';
  const MAXD = Math.sqrt(3) * 255;
  // Logo test limits, checked against real photos (a pet, an apple on white, a sepia portrait) and logos (clean,
  // blurry and faint, white box, light on dark, line art); see image-prep-tests.mjs.
  // otherTone: share of the artwork's flat areas in a clearly different grey (TONE_GAP of the range away from the
  // main shade) that makes it a multi-shade logo.
  const LOGO = { coreEta: 0.9, colors: 6, lineEta: 0.8, otherTone: 0.02 };
  const CLUSTER = 16,
    TONE_BINS = 32,
    TONE_GAP = 0.2;
  const lum3 = (r, g, b) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  // Most common colour on the outer 2-pixel ring of opaque pixels (4-bit bins, averaged), and how much of the ring
  // matches it within tol.
  function borderColor(d, w, h, tol) {
    const bins = new Map();
    let ring = 0,
      transparent = 0;
    const visit = (x, y) => {
      const i = (y * w + x) * 4;
      ring++;
      if (d[i + 3] < 128) {
        transparent++;
        return;
      }
      const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
      let b = bins.get(k);
      if (!b) bins.set(k, (b = { n: 0, r: 0, g: 0, b: 0 }));
      b.n++;
      b.r += d[i];
      b.g += d[i + 1];
      b.b += d[i + 2];
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) visit(x, y);
    const best = [...bins.values()].sort((a, b) => b.n - a.n)[0];
    if (!best) return { transparent: 1, agree: 0, color: null };
    const color = [best.r / best.n, best.g / best.n, best.b / best.n];
    let agree = 0,
      opaque = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!(x < 2 || y < 2 || x >= w - 2 || y >= h - 2)) continue;
        const i = (y * w + x) * 4;
        if (d[i + 3] < 128) continue;
        opaque++;
        if (dist(d, i, color) <= tol) agree++;
      }
    return { transparent: transparent / ring, agree: opaque ? agree / opaque : 0, color };
  }
  function dist(d, i, c) {
    const r = d[i] - c[0],
      g = d[i + 1] - c[1],
      b = d[i + 2] - c[2];
    return Math.sqrt(r * r + g * g + b * b);
  }
  const lum = (c) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

  // A light rectangle (or rounded rectangle) on a transparent canvas with the logo printed on it. Its colour is the
  // most common one along the inside of the transparent edge; it must fill its bounding box like a box does.
  function whiteBox(d, w, h) {
    const bins = new Map();
    let x0 = w,
      y0 = h,
      x1 = -1,
      y1 = -1,
      opaque = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] < 128) continue;
        opaque++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        const rim =
          x === 0 || y === 0 || x === w - 1 || y === h - 1 || d[i - 4 + 3] < 128 || d[i + 4 + 3] < 128 || d[i - 4 * w + 3] < 128 || d[i + 4 * w + 3] < 128;
        if (!rim) continue;
        const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        let b = bins.get(k);
        if (!b) bins.set(k, (b = { n: 0, r: 0, g: 0, b: 0 }));
        b.n++;
        b.r += d[i];
        b.g += d[i + 1];
        b.b += d[i + 2];
      }
    if (!opaque) return null;
    const all = [...bins.values()],
      best = all.sort((a, b) => b.n - a.n)[0];
    const rimTotal = all.reduce((s, b) => s + b.n, 0);
    if (!best || best.n < rimTotal * 0.6) return null;
    const color = [best.r / best.n, best.g / best.n, best.b / best.n];
    const fill = opaque / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (lum(color) < 0.75 || fill < 0.85) return null;
    return color;
  }

  // Otsu's threshold on values in 0..1 (64 bins). eta is how cleanly two classes explain the spread (1 = two flat
  // colours, photos land well below).
  function otsu(v, count) {
    const B = 64,
      hist = new Float64Array(B),
      hsum = new Float64Array(B);
    let n = 0,
      sum = 0,
      sum2 = 0;
    for (let i = 0; i < count; i++) {
      const x = v[i];
      if (x < 0) continue;
      const k = Math.min(B - 1, (x * B) | 0);
      hist[k]++;
      hsum[k] += x;
      n++;
      sum += x;
      sum2 += x * x;
    }
    if (!n) return null;
    const mean = sum / n,
      total = sum2 / n - mean * mean;
    let best = -1,
      t = 0,
      w0 = 0,
      s0 = 0,
      m0 = 0,
      m1 = 0;
    for (let k = 0; k < B - 1; k++) {
      w0 += hist[k];
      s0 += hsum[k];
      const w1 = n - w0;
      if (!w0 || !w1) continue;
      const a = s0 / w0,
        b = (sum - s0) / w1,
        between = (w0 / n) * (w1 / n) * (a - b) * (a - b);
      if (between > best) {
        best = between;
        t = (k + 1) / B;
        m0 = a;
        m1 = b;
      }
    }
    return { t, m0, m1, eta: total > 1e-9 ? best / total : 0 };
  }

  // Decide what kind of picture this is (on a small copy). Returns {kind, ...parameters for prepare}.
  function analyze(d, w, h) {
    const n = w * h;
    const border = borderColor(d, w, h, 40);
    let bg,
      box = false;
    if (border.transparent >= 0.5) {
      bg = whiteBox(d, w, h);
      if (!bg) return { kind: 'cutout', reason: 'already transparent' };
      box = true;
    } else if (border.agree >= 0.6) bg = border.color;
    else return { kind: 'photo', reason: 'no solid background' };
    // Distance from the background colour: 0 = background, high = artwork (any colour, light or dark).
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = d[i * 4 + 3] < 128 ? 0 : dist(d, i * 4, bg) / MAXD;
    const o = otsu(v, n);
    if (!o || o.m1 - o.m0 < 0.04) return { kind: 'photo', reason: 'nothing on the background' };
    // Photos (a product or a pet on a plain backdrop) have shading inside the subject; logos are flat fills with
    // soft edges at most. So look only at "core" pixels, at least 2 pixels away from any edge between artwork and
    // background (the blur and anti-aliasing live in that band): in a logo the core is a handful of flat colours,
    // in a photo it is a spread of shades.
    const isArt = new Uint8Array(n);
    let art = 0;
    for (let p = 0; p < n; p++)
      if (v[p] >= o.t) {
        isArt[p] = 1;
        art++;
      }
    if (art < 16) return { kind: 'photo', reason: 'nothing on the background' };
    const R = 2,
      core = new Float32Array(n).fill(-1),
      colors = new Map(),
      tones = new Float64Array(TONE_BINS);
    let coreArt = 0;
    for (let y = R; y < h - R; y++)
      for (let x = R; x < w - R; x++) {
        const p = y * w + x,
          a = isArt[p];
        let mixed = false;
        for (let dy = -R; dy <= R && !mixed; dy++)
          for (let dx = -R; dx <= R; dx++)
            if (isArt[p + dy * w + dx] !== a) {
              mixed = true;
              break;
            }
        if (mixed) continue;
        core[p] = v[p];
        if (!a) continue;
        coreArt++;
        const i = p * 4;
        tones[Math.min(TONE_BINS - 1, Math.floor(lum3(d[i], d[i + 1], d[i + 2]) * TONE_BINS))]++;
        const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        let b = colors.get(k);
        if (!b) colors.set(k, (b = { n: 0, r: 0, g: 0, b: 0 }));
        b.n++;
        b.r += d[i];
        b.g += d[i + 1];
        b.b += d[i + 2];
      }
    let noiseSum = 0,
      noiseN = 0;
    for (let p = 0; p < n - 1; p++)
      if (core[p] >= 0 && core[p + 1] >= 0 && !isArt[p] && !isArt[p + 1]) {
        noiseSum += Math.abs(v[p] - v[p + 1]);
        noiseN++;
      }
    const oc = otsu(core, n);
    // Group the core's colours: the most common shade takes every shade within CLUSTER of it, and so on. Count the
    // groups needed to cover 90% of the core (JPEG noise stays in one group, shading spreads over many).
    const groups = [...colors.values()].map((b) => ({ n: b.n, c: [b.r / b.n, b.g / b.n, b.b / b.n], used: false })).sort((a, b) => b.n - a.n);
    let covered = 0,
      bins = 0;
    for (const g of groups) {
      if (covered >= coreArt * 0.9) break;
      if (g.used) continue;
      bins++;
      for (const o2 of groups)
        if (!o2.used && Math.hypot(o2.c[0] - g.c[0], o2.c[1] - g.c[1], o2.c[2] - g.c[2]) <= CLUSTER) {
          o2.used = true;
          covered += o2.n;
        }
    }
    // More than one ink shade (navy and orange on white, say)? Then the shades themselves are the design, and
    // turning every colour into the same black would erase part of it: such a logo keeps its own grey levels.
    let peak = 0;
    for (let k = 1; k < TONE_BINS; k++) if (tones[k] > tones[peak]) peak = k;
    let other = 0;
    for (let k = 0; k < TONE_BINS; k++) if (Math.abs(k - peak) >= TONE_BINS * TONE_GAP) other += tones[k];
    const stats = {
      tones: coreArt ? +(other / coreArt).toFixed(3) : 0,
      eta: +o.eta.toFixed(3),
      coreEta: oc && coreArt ? +oc.eta.toFixed(3) : 0,
      coreShare: +(coreArt / art).toFixed(3),
      colors90: bins,
      contrast: +(o.m1 - o.m0).toFixed(3),
      bgLum: +lum(bg).toFixed(3),
      noise: +(noiseN ? noiseSum / noiseN / Math.max(0.01, o.m1 - o.m0) : 0).toFixed(3),
    };
    // Thin line art has almost no core; it only needs two clean classes overall.
    const lineArt = stats.coreShare < 0.15 && o.eta >= LOGO.lineEta;
    const logo = lineArt || (bins <= LOGO.colors && stats.coreEta >= LOGO.coreEta);
    if (!logo) return { kind: 'photo', reason: 'shaded subject', ...stats };
    return { kind: 'logo', bg, box, t: o.t, m0: o.m0, m1: o.m1, flipped: lum(bg) < 0.5, multiTone: stats.tones >= LOGO.otherTone, ...stats };
  }

  // Box blur of a float image, two passes each way (close to a Gaussian), radius r.
  function soften(v, w, h, r) {
    if (r < 1) return;
    const tmp = new Float32Array(Math.max(w, h));
    const run = (len, get, set) => {
      let s = 0;
      for (let k = -r; k <= r; k++) s += get(Math.min(len - 1, Math.max(0, k)));
      for (let i = 0; i < len; i++) {
        tmp[i] = s / (2 * r + 1);
        s += get(Math.min(len - 1, i + r + 1)) - get(Math.max(0, i - r));
      }
      for (let i = 0; i < len; i++) set(i, tmp[i]);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++)
        run(
          w,
          (x) => v[y * w + x],
          (x, val) => (v[y * w + x] = val)
        );
      for (let x = 0; x < w; x++)
        run(
          h,
          (y) => v[y * w + x],
          (y, val) => (v[y * w + x] = val)
        );
    }
  }

  // Redraw a logo (RGBA at working size) as black artwork on pure white, in place. a = analyze() result; scale =
  // working size / original size.
  function prepare(d, w, h, a, scale = 1) {
    const n = w * h,
      v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = d[i * 4 + 3] < 128 ? 0 : dist(d, i * 4, a.bg) / MAXD;
    // Smooth away grain (JPEG noise, paper texture, the blockiness of an enlarged small picture) before the
    // threshold, so the cleaned edge is a smooth curve rather than a ragged one. More grain, more smoothing; never
    // more than 1% of the picture.
    const r = Math.round(Math.min(Math.max(w, h) * 0.01, Math.max(0.5, scale * 0.5) * (1 + 60 * (a.noise || 0))));
    soften(v, w, h, r);
    // Pull the edge tight around the threshold: a blurred or faint edge becomes a crisp one (about a pixel of
    // anti-aliasing is kept so the outline traces smoothly).
    const span = Math.max(0.02, (a.m1 - a.m0) * 0.18);
    // Background connected to the picture's edge (or the white box around the logo) becomes pure white, so JPEG
    // noise and paper texture never turn into bumps.
    const seen = new Uint8Array(n),
      stack = new Int32Array(n);
    let top = 0;
    const open = (p) => v[p] < a.t - span * 0.5;
    const push = (p) => {
      if (!seen[p] && open(p)) {
        seen[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (top) {
      const p = stack[--top],
        x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < n - w) push(p + w);
    }
    let ink = 0;
    if (a.multiTone) {
      // Several ink shades: the background is cleaned (pure white, box and transparency gone, dark backgrounds
      // flipped to light) and every other pixel keeps its own grey level, so each shade stays where it was.
      for (let p = 0; p < n; p++) {
        const i = p * 4,
          al = d[i + 3] / 255;
        let g = 255;
        if (!seen[p] && al > 0) {
          const l = lum3(d[i], d[i + 1], d[i + 2]),
            t = a.flipped ? 1 - l : l;
          g = Math.round(255 * (t * al + (1 - al)));
        }
        if (g < 128) ink++;
        d[i] = d[i + 1] = d[i + 2] = g;
        d[i + 3] = 255;
      }
      return ink;
    }
    for (let p = 0; p < n; p++) {
      const g = seen[p] ? 255 : Math.round(255 * Math.max(0, Math.min(1, 0.5 - (v[p] - a.t) / span)));
      if (g < 128) ink++;
      const i = p * 4;
      d[i] = d[i + 1] = d[i + 2] = g;
      d[i + 3] = 255;
    }
    return ink;
  }

  // Working size for a logo: small logos are enlarged (smoothly) so the cleaned edge has sub-pixel room; very large
  // ones are reduced to what the relief can use.
  function workingSize(w, h, phone) {
    const long = Math.max(w, h),
      target = Math.max(1200, Math.min(phone ? 1600 : 2400, long));
    const s = target / long;
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
  }

  return { analyze, prepare, workingSize, otsu };
})();
