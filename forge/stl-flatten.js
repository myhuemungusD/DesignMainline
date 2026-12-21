'use strict';
/* Trace a model into artwork ("Trace model into artwork"): the model seen from straight above (Z up, the way
   slicers read STL files) becomes a height-map picture. Every triangle is filled, so solid tops, rims and thin
   walls all show; the old version only marked triangle corners, which left a cylinder as two rows of dots.
   Pure and synchronous so it can be unit-tested in Node. */
globalThis.StlFlatten = (() => {
  // soup: Float32Array of triangle corners (x, y, z) * 3 per triangle, in the file's own millimetres.
  function topView(soup, { maxSide = 768, margin = 2 } = {}) {
    const n = Math.floor(soup.length / 9);
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < n * 9; i += 3) {
      const x = soup[i],
        y = soup[i + 1],
        z = soup[i + 2];
      if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (!(maxX >= minX)) return { width: 0, height: 0, heights: new Float32Array(0), filled: 0, size: [0, 0, 0] };
    const rx = maxX - minX,
      ry = maxY - minY,
      rz = maxZ - minZ,
      span = Math.max(rx, ry) || 1,
      side = Math.max(8, Math.min(4096, Math.round(maxSide))),
      inner = side - 1 - 2 * margin,
      scale = inner / span,
      width = Math.max(1, Math.round(rx * scale)) + 1 + 2 * margin,
      height = Math.max(1, Math.round(ry * scale)) + 1 + 2 * margin;
    // -1 = nothing there; otherwise 0 (lowest point of the model) .. 1 (highest).
    const heights = new Float32Array(width * height).fill(-1);
    const px = (x) => (x - minX) * scale + margin,
      py = (y) => (maxY - y) * scale + margin, // image rows run down; +Y is up in the picture
      pz = (z) => (rz > 0 ? (z - minZ) / rz : 1);
    const plot = (x, y, h) => {
      const ix = Math.round(x),
        iy = Math.round(y);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
      const k = iy * width + ix;
      if (h > heights[k]) heights[k] = h;
    };
    const line = (x0, y0, h0, x1, y1, h1) => {
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        plot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, h0 + (h1 - h0) * t);
      }
    };
    for (let f = 0; f < n; f++) {
      const o = f * 9;
      const ax = px(soup[o]),
        ay = py(soup[o + 1]),
        ah = pz(soup[o + 2]),
        bx = px(soup[o + 3]),
        by = py(soup[o + 4]),
        bh = pz(soup[o + 5]),
        cx = px(soup[o + 6]),
        cy = py(soup[o + 7]),
        ch = pz(soup[o + 8]);
      if (!Number.isFinite(ax + ay + ah + bx + by + bh + cx + cy + ch)) continue;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      // Walls seen edge-on (and slivers) have no area from above: draw their edges so thin walls still show.
      if (Math.abs(area) < 1) {
        line(ax, ay, ah, bx, by, bh);
        line(bx, by, bh, cx, cy, ch);
        line(cx, cy, ch, ax, ay, ah);
        if (Math.abs(area) < 1e-9) continue;
      }
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
        x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx))),
        y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))),
        y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
      const inv = 1 / area,
        eps = -1e-6;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          // Barycentric weights at the pixel centre; inside when all three agree with the triangle's winding.
          const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * inv,
            w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * inv,
            w2 = 1 - w0 - w1;
          if (w0 < eps || w1 < eps || w2 < eps) continue;
          const h = w0 * ah + w1 * bh + w2 * ch,
            k = y * width + x;
          if (h > heights[k]) heights[k] = h;
        }
    }
    let filled = 0;
    for (let i = 0; i < heights.length; i++) if (heights[i] >= 0) filled++;
    return { width, height, heights, filled, size: [rx, ry, rz] };
  }
  // RGBA pixels: grey = height (white = highest), see-through where the model is absent.
  function toRGBA(view) {
    const out = new Uint8ClampedArray(view.width * view.height * 4);
    for (let i = 0; i < view.heights.length; i++) {
      const h = view.heights[i];
      if (h < 0) continue;
      const g = Math.round(40 + h * 215);
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g;
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  return { topView, toRGBA };
})();
