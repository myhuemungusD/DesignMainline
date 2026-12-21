'use strict';
/* Patch and tag backings for flat logos and lettering (December 2026). Research: docs/PATCH-BACKING.md.
 *
 * A flat logo becomes a sew-on patch, glue-on patch, hang tag or badge: a backing plate in a chosen shape (follow
 * the outline at a margin, rectangle, rounded rectangle, circle, oval or shield), with an optional raised rim, a soft
 * (chamfered) top edge, printed-in sewing holes and a hang hole on a reinforced tab. The logo is raised, carved or cut
 * all the way through (stencil). Everything is one closed, manifold solid with its back flat at height 0.
 *
 * How: every outline is a level set of one signed distance field on a grid (analytic for the geometric shapes, exact
 * Euclidean distance transforms for "follow the outline"), traced with TextRelief.trace (sub-pixel, never crossing).
 * The rim's inner edge is the same field at -rim width, so the rim is exactly that wide everywhere, also around the
 * hang hole. Sewing holes sit on the level at the edge distance, spaced evenly, and are skipped where they would come
 * closer than 0.8 mm (two 0.4 mm lines) to the logo, the rim or the hang hole. The mesh is a stack of flat terraces:
 * every region between nested outlines gets its height, every outline a vertical wall between the two heights on its
 * sides, and the footprint one flat bottom. TextRelief.check validates the result (closed, manifold, one winding).
 * If a feature cannot be built cleanly (too little margin, a crossing), it is dropped and named in info.notes instead
 * of failing: chamfer, then rim, then sewing holes, then the hang hole, then a plain rectangle.
 *
 * Works in pages, workers and Node vm contexts (globalThis.PatchBacking). Needs TextRelief and earcut at build time.
 */
(function (root) {
  const SHAPES = ['contour', 'rect', 'rounded', 'circle', 'oval', 'shield'];
  const WALL = 0.8; // minimum printed wall: two 0.4 mm nozzle lines
  const HANG_WALL = 2.4; // material around a hang hole (ring that does not tear)
  const DEFAULTS = { shape: 'contour', margin: 3, corner: 3, rim: 0, chamfer: 0, cut: false, minFeature: 0, sew: null, hang: null };
  const LIMITS = {
    margin: [0.5, 25],
    corner: [0, 30],
    rim: [0, 6],
    chamfer: [0, 1.5],
    minFeature: [0, 3],
    sewD: [0.6, 4],
    sewSpacing: [2.5, 25],
    sewEdge: [0, 15],
    hangD: [2, 12],
  };
  const clamp = (v, [a, b], d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d);
  // Math functions as locals: hot per-pixel loops (and Node vm test contexts, where globals are slow lookups).
  const { abs, min, max, sqrt, floor, ceil, round, cos, sin, PI } = Math;
  const hyp = (x, y) => sqrt(x * x + y * y); // Math.hypot is several times slower in the per-pixel loops
  const TR = () => {
    const t = root.TextRelief;
    if (!t) throw Error('Patch backing needs text-relief.js.');
    return t;
  };

  // Settings as stored in projects (AppState.patch) to a clean, bounded description. Unknown shape = no patch.
  function normalize(p) {
    if (!p || !SHAPES.includes(p.shape)) return null;
    const out = {
      shape: p.shape,
      margin: clamp(p.margin, LIMITS.margin, DEFAULTS.margin),
      corner: clamp(p.corner, LIMITS.corner, DEFAULTS.corner),
      rim: clamp(p.rim, LIMITS.rim, 0),
      chamfer: clamp(p.chamfer, LIMITS.chamfer, 0),
      cut: !!p.cut,
      minFeature: clamp(p.minFeature, LIMITS.minFeature, 0),
      sew: null,
      hang: null,
    };
    if (p.sew && p.sew.on !== false)
      out.sew = { d: clamp(p.sew.d, LIMITS.sewD, 1.2), spacing: clamp(p.sew.spacing, LIMITS.sewSpacing, 5), edge: clamp(p.sew.edge, LIMITS.sewEdge, 0) };
    if (p.hang && p.hang.on !== false) out.hang = { d: clamp(p.hang.d, LIMITS.hangD, 4) };
    return out;
  }

  // ---------- Signed distances (negative inside), shapes centred at 0, X right, Y down ----------
  function sdBox(x, y, a, b, r) {
    const qx = abs(x) - a + r,
      qy = abs(y) - b + r;
    return hyp(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - r;
  }
  // Exact distance to an ellipse (iterative closest point, 0xfaded/ellipse_demo): three iterations are < 1e-6 mm.
  function sdEllipse(px, py, a, b) {
    const x = abs(px),
      y = abs(py);
    let tx = 0.70710678,
      ty = 0.70710678;
    for (let i = 0; i < 4; i++) {
      const ex = ((a * a - b * b) * tx * tx * tx) / a,
        ey = ((b * b - a * a) * ty * ty * ty) / b;
      const rx = a * tx - ex,
        ry = b * ty - ey,
        qx = x - ex,
        qy = y - ey;
      const r = hyp(rx, ry),
        q = hyp(qx, qy) || 1e-12;
      tx = min(1, max(0, ((qx * r) / q + ex) / a));
      ty = min(1, max(0, ((qy * r) / q + ey) / b));
      const t = hyp(tx, ty) || 1;
      tx /= t;
      ty /= t;
    }
    const d = hyp(x - a * tx, y - b * ty);
    return (x * x) / (a * a) + (y * y) / (b * b) < 1 ? -d : d;
  }
  // Heater shield, top edge at y = 0 (Y down): flat top with rounded corners, straight sides down to the shoulder at
  // yk, then each side curves to the point along a circle of radius 2a centred a beyond the opposite side (vertical
  // tangent at the shoulder, point at yk + sqrt(3) a). |x| folds the two sides together.
  function sdShield(x, y, a, yk) {
    const rho = min(0.22 * a, 5);
    if (y < yk) return sdBox(x, y - yk - a, a, yk + a, rho);
    return hyp(abs(x) + a, y - yk) - 2 * a;
  }
  // ---------- Grids ----------
  // Even-odd fill of loops (mm) into a w x h mask whose pixel (i, j) has its centre at (x0 + (i+.5)res, y0 + (j+.5)res).
  function rasterize(loops, x0, y0, res, w, h) {
    const rows = Array.from({ length: h }, () => []);
    for (const l of loops) {
      const n = l.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        let ax = l[i * 2],
          ay = l[i * 2 + 1],
          bx = l[j * 2],
          by = l[j * 2 + 1];
        if (ay === by) continue;
        if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
        const r0 = max(0, ceil((ay - y0) / res - 0.5)),
          r1 = min(h - 1, ceil((by - y0) / res - 0.5) - 1);
        for (let r = r0; r <= r1; r++) {
          const yc = y0 + (r + 0.5) * res;
          rows[r].push(ax + ((yc - ay) * (bx - ax)) / (by - ay));
        }
      }
    }
    const mask = new Uint8Array(w * h);
    for (let r = 0; r < h; r++) {
      const xs = rows[r].sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = max(0, ceil((xs[k] - x0) / res - 0.5)),
          c1 = min(w - 1, ceil((xs[k + 1] - x0) / res - 0.5) - 1);
        if (c1 >= c0) mask.fill(1, r * w + c0, r * w + c1 + 1);
      }
    }
    return mask;
  }
  // Signed distance (pixels, negative inside) of a mask: zero half way between an inside and an outside pixel centre.
  function signedField(mask, w, h) {
    const T = TR(),
      out = T.distanceField(mask, w, h),
      inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    const inn = T.distanceField(inv, w, h),
      f = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) f[i] = mask[i] ? 0.5 - inn[i] : out[i] - 0.5;
    return f;
  }
  // Loops of {F < -level} in mm, simplified within tol mm, every loop with positive area (filled side on its left).
  function levelLoops(F, w, h, x0, y0, res, level, tol) {
    const T = TR(),
      neg = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) neg[i] = -F[i];
    const raw = T.trace(neg, w, h, level + 1e-5, -1e9);
    const loops = T.prepare(raw, tol / res, 2);
    return loops.map((l) => {
      const m = new Float64Array(l.length);
      for (let i = 0; i < l.length; i += 2) {
        m[i] = x0 + l[i] * res;
        m[i + 1] = y0 + l[i + 1] * res;
      }
      return T.area(m) < 0 ? T.reverse(m) : m;
    });
  }
  const bilinear = (F, w, h, x0, y0, res, x, y) => {
    const gx = (x - x0) / res - 0.5,
      gy = (y - y0) / res - 0.5;
    const i = max(0, min(w - 2, floor(gx))),
      j = max(0, min(h - 2, floor(gy)));
    const fx = max(0, min(1, gx - i)),
      fy = max(0, min(1, gy - j)),
      k = j * w + i;
    return (F[k] * (1 - fx) + F[k + 1] * fx) * (1 - fy) + (F[k + w] * (1 - fx) + F[k + w + 1] * fx) * fy;
  };
  const circle = (cx, cy, r, step = 0.12) => {
    const n = max(16, ceil((2 * PI * r) / step)),
      out = new Float64Array(n * 2);
    for (let k = 0; k < n; k++) {
      const a = (2 * PI * k) / n;
      out[k * 2] = cx + r * cos(a);
      out[k * 2 + 1] = cy + r * sin(a);
    }
    return out;
  };
  function bbox(loops) {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const l of loops)
      for (let i = 0; i < l.length; i += 2) {
        if (l[i] < x0) x0 = l[i];
        if (l[i] > x1) x1 = l[i];
        if (l[i + 1] < y0) y0 = l[i + 1];
        if (l[i + 1] > y1) y1 = l[i + 1];
      }
    return { x0, y0, x1, y1 };
  }

  // Analytic shape around the silhouette points with at least `m` mm everywhere: smallest fit by bisection.
  function fitShape(kind, pts, box, m, corner) {
    const cx = (box.x0 + box.x1) / 2,
      cy = (box.y0 + box.y1) / 2,
      hw = (box.x1 - box.x0) / 2,
      hh = (box.y1 - box.y0) / 2;
    const worst = (sd) => {
      let d = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        const v = sd.sd(pts[i], pts[i + 1]);
        if (v > d) d = v;
      }
      return d;
    };
    const solve = (make, lo, hi) => {
      if (worst(make(hi)) > -m) hi *= 3;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (worst(make(mid)) <= -m) hi = mid;
        else lo = mid;
      }
      return make(hi);
    };
    if (kind === 'rect') {
      const a = hw + m,
        b = hh + m;
      return { sd: (x, y) => sdBox(x - cx, y - cy, a, b, 0), box: { x0: cx - a, x1: cx + a, y0: cy - b, y1: cy + b } };
    }
    if (kind === 'rounded') {
      const r0 = max(0.2, corner);
      const make = (g) => {
        const a = hw + m + g,
          b = hh + m + g,
          r = min(r0, a, b);
        return { sd: (x, y) => sdBox(x - cx, y - cy, a, b, r), box: { x0: cx - a, x1: cx + a, y0: cy - b, y1: cy + b } };
      };
      return solve((g) => make(g), 0, r0 + m);
    }
    if (kind === 'circle') {
      let R = 0;
      for (let i = 0; i < pts.length; i += 2) R = max(R, hyp(pts[i] - cx, pts[i + 1] - cy));
      R += m;
      return { sd: (x, y) => hyp(x - cx, y - cy) - R, box: { x0: cx - R, x1: cx + R, y0: cy - R, y1: cy + R } };
    }
    if (kind === 'oval') {
      const make = (s) => {
        const a = (hw + m) * s,
          b = (hh + m) * s;
        return { sd: (x, y) => sdEllipse(x - cx, y - cy, a, b), box: { x0: cx - a, x1: cx + a, y0: cy - b, y1: cy + b } };
      };
      return solve(make, 1, 1.6);
    }
    // shield: the logo sits in the upper body, above the point
    const make = (sc) => {
      const a = (hw + m) * sc,
        yk = (hh + m) * sc * 1.1,
        top = cy - 0.42 * (yk + 1.7321 * a);
      return { sd: (x, y) => sdShield(x - cx, y - top, a, yk), box: { x0: cx - a, x1: cx + a, y0: top, y1: top + yk + 1.7321 * a } };
    };
    return solve(make, 0.9, 3);
  }

  // Sets every 0 pixel not connected (4-way) to the grid border to 1.
  function fillHoles(mask, w, h) {
    const n = w * h,
      seen = new Uint8Array(n),
      stack = new Int32Array(n);
    let top = 0;
    const push = (i) => {
      if (!mask[i] && !seen[i]) {
        seen[i] = 1;
        stack[top++] = i;
      }
    };
    for (let i = 0; i < w; i++) {
      push(i);
      push((h - 1) * w + i);
    }
    for (let j = 0; j < h; j++) {
      push(j * w);
      push(j * w + w - 1);
    }
    while (top) {
      const i = stack[--top],
        x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
    for (let i = 0; i < n; i++) if (!mask[i] && !seen[i]) mask[i] = 1;
  }

  // ---------- Plan: every outline of the patch in mm ----------
  // P: {ink, sil (loops in mm), settings (normalize()), maxPixels}. Returns {outer, rimInner, holes, ink, hang, info}.
  function plan(P) {
    const T = TR(),
      s = P.settings,
      notes = [];
    const minA = s.minFeature > 0 ? s.minFeature * s.minFeature : 0;
    const pos = (l) => (T.area(l) < 0 ? T.reverse(l) : l);
    let ink = P.ink.filter((l) => abs(T.area(l)) >= max(minA, 1e-6)).map(pos);
    const droppedSpecks = P.ink.length - ink.length;
    if (!ink.length) throw Error('No logo outline found.');
    const sil = (P.sil && P.sil.length ? P.sil : ink).filter((l) => abs(T.area(l)) >= max(minA, 1e-6));
    const silLoops = sil.length ? sil : ink;
    const sb = bbox(silLoops);
    const m = s.margin;
    // Silhouette points for fitting (at most ~20k).
    let total = 0;
    for (const l of silLoops) total += l.length / 2;
    const step = max(1, ceil(total / 20000)),
      pts = [];
    for (const l of silLoops) for (let i = 0; i < l.length; i += 2 * step) pts.push(l[i], l[i + 1]);
    const shape = s.shape === 'contour' ? null : fitShape(s.shape, pts, sb, m, s.corner);
    const rimW = s.rim;
    const hang = s.hang ? { r: s.hang.d / 2 } : null;
    if (hang) {
      // Above the highest point of the logo (the middle when several share the top), so the tag hangs from its top.
      let tx = 0,
        tn = 0;
      for (let i = 0; i < pts.length; i += 2)
        if (pts[i + 1] <= sb.y0 + 0.5) {
          tx += pts[i];
          tn++;
        }
      // Geometric shapes keep the hole on their centre line.
      hang.x = shape ? (shape.box.x0 + shape.box.x1) / 2 : tn ? tx / tn : (sb.x0 + sb.x1) / 2;
      // Clear of the logo by a wall plus the rim that runs around the hole.
      hang.y = sb.y0 - (WALL + 0.4 + rimW + hang.r);
      hang.R = hang.r + max(HANG_WALL, rimW + WALL);
      // A geometric shape with room above the logo takes the hole inside its top edge (no tab sticking out).
      if (shape) {
        let top = shape.box.y0;
        while (top < sb.y0 && shape.sd(hang.x, top) > 0) top += 0.05;
        const inside = top + (hang.R - hang.r) + hang.r;
        if (inside <= hang.y) hang.y = inside;
      }
    }
    // Follow the outline grows by margin + closing radius first, so its grid needs that much room (plus a border
    // of outside pixels: the distance fields only see what is on the grid).
    const close = Math.min(m, 2),
      grow = shape ? 0 : m + close;
    let dom = shape ? { ...shape.box } : { x0: sb.x0 - grow, y0: sb.y0 - grow, x1: sb.x1 + grow, y1: sb.y1 + grow };
    if (hang) dom = { x0: min(dom.x0, hang.x - hang.R), y0: min(dom.y0, hang.y - hang.R), x1: max(dom.x1, hang.x + hang.R), y1: dom.y1 };
    const spanW = dom.x1 - dom.x0,
      spanH = dom.y1 - dom.y0;
    const maxPx = P.maxPixels > 0 ? P.maxPixels : 3e5;
    const res = max(0.08, sqrt(((spanW + 4) * (spanH + 4)) / maxPx));
    const pad = 4 * res + 1;
    const x0 = dom.x0 - pad,
      y0 = dom.y0 - pad,
      w = ceil((spanW + 2 * pad) / res),
      h = ceil((spanH + 2 * pad) / res);
    if (w * h > maxPx * 1.6) throw Error('Patch is too large for this device.');
    const n = w * h,
      F = new Float32Array(n);
    if (shape) {
      for (let j = 0; j < h; j++) {
        const y = y0 + (j + 0.5) * res;
        for (let i = 0; i < w; i++) F[j * w + i] = shape.sd(x0 + (i + 0.5) * res, y);
      }
    } else {
      // Follow the outline: grow by margin + r, bridge separate pieces, shrink by r (a closing that rounds the
      // inside corners evenly), then the exact signed distance of that region.
      const close = min(m, 2);
      const silMask = rasterize(silLoops, x0, y0, res, w, h);
      const off = T.offsetOutline(silMask, w, h, (m + close) / res, { bridge: true, field: true, maxPixels: 4 * maxPx });
      const grown = new Uint8Array(n),
        Wd = off.W,
        pd = off.pad,
        R = (m + close) / res;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) grown[j * w + i] = off.field[(j + pd) * Wd + i + pd] <= R ? 1 : 0;
      const g = signedField(grown, w, h),
        region = new Uint8Array(n),
        cpx = close / res;
      for (let i = 0; i < n; i++) region[i] = g[i] < -cpx ? 1 : 0;
      // A patch is one plate: the middle of an O or a ring is backing too (sewing and hang holes come later).
      fillHoles(region, w, h);
      const f = signedField(region, w, h);
      for (let i = 0; i < n; i++) F[i] = f[i] * res;
      if (off.bridges) notes.push(off.bridges === 1 ? 'A bridge joins the separate parts.' : off.bridges + ' bridges join the separate parts.');
    }
    if (hang) {
      // Reinforced tab (smooth union, 3 mm fillet so the neck is never thin), then the hole.
      const k = 3;
      for (let j = 0; j < h; j++) {
        const y = y0 + (j + 0.5) * res;
        for (let i = 0; i < w; i++) {
          const x = x0 + (i + 0.5) * res,
            d = hyp(x - hang.x, y - hang.y),
            a = F[j * w + i],
            b = d - hang.R;
          const q = max(k - abs(a - b), 0) / k;
          F[j * w + i] = max(min(a, b) - (q * q * k) / 4, hang.r - d);
        }
      }
    }
    const tol = min(0.02, res * 0.5);
    const outer = levelLoops(F, w, h, x0, y0, res, 0, tol);
    if (!outer.length) throw Error('No backing outline found.');
    const rimInner = rimW > 0 ? levelLoops(F, w, h, x0, y0, res, rimW, tol) : [];
    if (rimW > 0 && !rimInner.length) throw Error('The rim fills the whole patch.');
    // Sewing holes on the line `edge` mm inside the outer edge.
    const holes = [];
    let sewSkipped = 0;
    if (s.sew) {
      // Hole centres run on a line a fixed distance in from the edge: past the rim or soft edge with a wall to spare,
      // and halfway into the margin (at most about 2.5 mm in, where stitches usually go) so the logo keeps a wall too.
      const r = s.sew.d / 2,
        minEdge = max(rimW + WALL, s.chamfer + 0.4, WALL) + r;
      const edge = s.sew.edge > 0 ? max(minEdge, s.sew.edge) : max(minEdge, min((rimW + m) / 2, rimW + r + 2));
      const inkMask = rasterize(ink, x0, y0, res, w, h),
        D = T.distanceField(inkMask, w, h);
      const path = levelLoops(F, w, h, x0, y0, res, edge, min(0.05, res));
      const { depth } = T.nesting(path);
      const clearInk = r + WALL + 0.25 * res;
      for (let k = 0; k < path.length; k++) {
        if (depth[k] % 2) continue; // only lines that run around the outside, not around inner openings
        const l = path[k],
          cnt = l.length / 2,
          cum = [0];
        for (let i = 0; i < cnt; i++) {
          const j = (i + 1) % cnt;
          cum.push(cum[i] + hyp(l[j * 2] - l[i * 2], l[j * 2 + 1] - l[i * 2 + 1]));
        }
        const per = cum[cnt],
          count = floor(per / s.sew.spacing);
        if (count < 3) continue;
        let seg = 0;
        for (let q = 0; q < count; q++) {
          const at = (q * per) / count;
          while (seg < cnt - 1 && cum[seg + 1] < at) seg++;
          const j = (seg + 1) % cnt,
            t = (at - cum[seg]) / max(1e-9, cum[seg + 1] - cum[seg]);
          const px = l[seg * 2] + (l[j * 2] - l[seg * 2]) * t,
            py = l[seg * 2 + 1] + (l[j * 2 + 1] - l[seg * 2 + 1]) * t;
          const dInk = bilinear(D, w, h, x0, y0, res, px, py) * res;
          const nearHang = hang && hyp(px - hang.x, py - hang.y) < hang.r + rimW + r + WALL + 0.4;
          if (dInk < clearInk || nearHang) {
            sewSkipped++;
            continue;
          }
          holes.push(circle(px, py, r, min(0.12, r / 4)));
        }
      }
      if (!holes.length) notes.push('Sewing holes need ' + (minEdge + r + WALL).toFixed(1) + ' mm of margin or more. Make the margin bigger.');
      else if (sewSkipped) notes.push(sewSkipped + ' sewing hole' + (sewSkipped === 1 ? '' : 's') + ' left out where the logo comes close to the edge.');
    }
    let islands = 0;
    if (s.cut) {
      const { depth } = T.nesting(ink);
      const kept = ink.filter((_, k) => depth[k] === 0);
      islands = ink.length - kept.length;
      ink = kept;
      if (islands)
        notes.push(islands + ' inner part' + (islands === 1 ? '' : 's') + ' (like the middle of an O) removed: cut-out shapes cannot hold loose pieces.');
    }
    if (droppedSpecks) notes.push(droppedSpecks + ' tiny bit' + (droppedSpecks === 1 ? '' : 's') + ' under ' + s.minFeature.toFixed(1) + ' mm removed.');
    const ob = bbox(outer);
    return {
      outer,
      rimInner,
      holes,
      ink,
      hang,
      res,
      field: { F, w, h, x0, y0, res },
      info: { width: ob.x1 - ob.x0, height: ob.y1 - ob.y0, sewHoles: holes.length, sewSkipped, islands, specks: droppedSpecks, notes },
    };
  }

  // ---------- Mesh: flat terraces ----------
  // Band between two nested closed outlines (lo below and outside hi, both positive area) with any point counts:
  // walk both, always taking the shorter diagonal. Same face orientation as TextRelief.walls(lo, hi, ..., false).
  function loft(lo, hi, X, Y, faces) {
    const nA = lo.length,
      nB = hi.length,
      d2 = (p, q) => (X[p] - X[q]) ** 2 + (Y[p] - Y[q]) ** 2;
    let j0 = 0,
      best = Infinity;
    for (let j = 0; j < nB; j++) {
      const d = d2(lo[0], hi[j]);
      if (d < best) {
        best = d;
        j0 = j;
      }
    }
    let i = 0,
      j = 0;
    while (i < nA || j < nB) {
      const a = lo[i % nA],
        a1 = lo[(i + 1) % nA],
        b = hi[(j0 + j) % nB],
        b1 = hi[(j0 + j + 1) % nB];
      if (j >= nB || (i < nA && d2(a1, b) <= d2(a, b1))) {
        faces.push(a, a1, b);
        i++;
      } else {
        faces.push(a, b1, b);
        j++;
      }
    }
  }
  // items: [{loop (positive area), hin, expectOut}] in mm. Returns {X, Y, Z, faces} (X right, Y down, Z up).
  function terraces(items, chamfer) {
    const T = TR(),
      loops = items.map((it) => it.loop),
      { parent } = T.nesting(loops);
    const N = loops.length,
      hout = new Float64Array(N),
      kids = Array.from({ length: N }, () => []);
    for (let k = 0; k < N; k++) {
      hout[k] = parent[k] < 0 ? 0 : items[parent[k]].hin;
      if (parent[k] >= 0) kids[parent[k]].push(k);
      if (abs(hout[k] - items[k].expectOut) > 1e-9) throw Error('Patch outlines overlap (' + items[k].kind + ').');
      if (abs(hout[k] - items[k].hin) < 1e-6) throw Error('Patch outline without a step.');
    }
    const V = { X: [], Y: [], Z: [] },
      faces = [],
      rings = new Map();
    const ring = (k, z, loop = loops[k], tag = '') => {
      const key = k + tag + '@' + z;
      if (!rings.has(key)) rings.set(key, T.addCopy(V, loop, z));
      return rings.get(key);
    };
    const top = new Array(N);
    for (let k = 0; k < N; k++) {
      const hin = items[k].hin,
        lo = min(hin, hout[k]),
        hi = max(hin, hout[k]);
      top[k] = { loop: loops[k], ids: hin > 0 ? null : null, tag: '' };
      const ch = items[k].chamfer && chamfer > 0 ? min(chamfer, hi - 0.2) : 0;
      if (ch >= 0.1 && items[k].insetLoop) {
        T.walls(ring(k, 0), ring(k, hi - ch), V.X, V.Y, false, faces);
        loft(ring(k, hi - ch), ring(k, hi, items[k].insetLoop, 'i'), V.X, V.Y, faces);
        top[k] = { loop: items[k].insetLoop, tag: 'i' };
      } else T.walls(ring(k, lo), ring(k, hi), V.X, V.Y, hin < hout[k], faces);
    }
    for (let k = 0; k < N; k++) {
      const hin = items[k].hin;
      if (!(hin > 0)) continue;
      const rl = [top[k].loop, ...kids[k].map((c) => loops[c])],
        ids = [ring(k, hin, top[k].loop, top[k].tag), ...kids[k].map((c) => ring(c, hin))];
      T.triangulate(rl, ids, true, faces, V.X, V.Y, V.Z, hin, 0);
    }
    const fp = [];
    for (let k = 0; k < N; k++) if (items[k].hin > 0 !== hout[k] > 0) fp.push(k);
    T.triangulate(
      fp.map((k) => loops[k]),
      fp.map((k) => ring(k, 0)),
      false,
      faces,
      V.X,
      V.Y,
      V.Z,
      0,
      0
    );
    return { V, faces };
  }

  // Build one patch mesh from a plan and heights. Returns MeshCore-style {positions, indices}.
  function meshPlan(pl, H, chamfer) {
    const T = TR(),
      items = [];
    const outerTop = H.rim ? H.rimTop : H.bg;
    const { depth: od } = T.nesting(pl.outer);
    pl.outer.forEach((l, k) => items.push({ loop: l, kind: 'edge', hin: od[k] % 2 ? 0 : outerTop, expectOut: od[k] % 2 ? outerTop : 0, chamfer: od[k] === 0 }));
    if (H.rim) {
      const { depth } = T.nesting(pl.rimInner);
      pl.rimInner.forEach((l, k) => items.push({ loop: l, kind: 'rim', hin: depth[k] % 2 ? H.rimTop : H.bg, expectOut: depth[k] % 2 ? H.bg : H.rimTop }));
    }
    for (const l of pl.holes) items.push({ loop: l, kind: 'sewing hole', hin: 0, expectOut: H.bg });
    const { depth: id } = T.nesting(pl.ink);
    pl.ink.forEach((l, k) => {
      const even = id[k] % 2 === 0;
      items.push({ loop: l, kind: 'logo', hin: H.cut ? 0 : even ? H.ink : H.bg, expectOut: H.cut ? H.bg : even ? H.bg : H.ink });
    });
    // Chamfer: the field's level at -chamfer gives the inner edge of the sloped band. Each outermost edge needs exactly
    // one such loop inside it (a neck narrower than twice the chamfer would split it), and the band must not reach
    // anything else (rim, holes, logo).
    if (chamfer > 0) {
      const f = pl.field,
        lv = levelLoops(f.F, f.w, f.h, f.x0, f.y0, f.res, chamfer, Math.min(0.02, f.res * 0.5)),
        { depth } = T.nesting(lv);
      const tops = items.filter((it) => it.chamfer),
        inner = lv.filter((_, k) => depth[k] === 0);
      if (inner.length !== tops.length) throw Error('Soft edge does not fit.');
      for (const it of tops) {
        const match = inner.filter((c) => T.nesting([it.loop, c]).depth[1] === 1);
        if (match.length !== 1) throw Error('Soft edge does not fit.');
        it.insetLoop = match[0];
      }
      if (T.intersecting([...inner, ...items.filter((it) => !it.chamfer).map((it) => it.loop)]).length) throw Error('Soft edge reaches the rim or logo.');
      // Everything inside the outer edge must also be inside the band's inner edge.
      for (const it of items) if (!it.chamfer && !inner.some((c) => T.nesting([c, it.loop]).depth[1] === 1)) throw Error('Soft edge reaches the rim or logo.');
    }
    const { V, faces } = terraces(items, chamfer);
    // (X, Y, Z) -> (x, y, z) = (X, Z, Y) mirrors handedness, so every face is reversed to keep normals outward.
    const n = V.X.length,
      positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      positions[i * 3] = V.X[i];
      positions[i * 3 + 1] = V.Z[i];
      positions[i * 3 + 2] = V.Y[i];
    }
    const indices = new Array(faces.length);
    for (let f = 0; f < faces.length; f += 3) {
      indices[f] = faces[f];
      indices[f + 1] = faces[f + 2];
      indices[f + 2] = faces[f + 1];
    }
    return { positions, indices };
  }

  // Heights from MeshCore flat options. Backing top, logo top (raised) or floor (carved), rim top.
  function heights(o, s) {
    const base = max(0.2, +o.base || 1),
      maxH = max(0, +o.maxHeight || 0),
      negative = !!o.negative,
      t = o.textRelief || {};
    if (!s.cut && !(maxH >= 0.05)) throw Error('Logo needs some depth.');
    const level = (h) => (negative ? base + maxH - h : base + h),
      inkH = t.inkHigh === false ? 0 : maxH;
    const ink = s.cut ? 0 : level(inkH),
      bg = s.cut ? base : level(maxH - inkH);
    const rimTop = bg + max(0.2, maxH || 0.8);
    return { base, ink, bg, rimTop, rim: s.rim > 0, cut: s.cut, colourZ: min(ink || bg, bg, base) };
  }

  // Cache of recent plans (tracing and distance fields are the slow part; depth changes reuse the outlines).
  const cache = [];
  function loopsKey(loops) {
    let h = loops.length,
      k = 0;
    for (const l of loops) {
      h = (h * 31 + l.length) | 0;
      for (let i = 0; i < l.length; i += max(1, l.length >> 4)) h = (h * 31 + round(l[i] * 1000) + k++) | 0;
    }
    return h;
  }

  // TextRelief.buildFlat hands over here when o.textRelief.patch is set.
  function buildFlat(o, MC) {
    const T = TR(),
      t = o.textRelief,
      s0 = normalize(t.patch);
    if (!s0) throw Error('Unknown patch shape.');
    const width = max(1, +o.width || 100),
      depth = max(1, +t.depth || width * ((o.rows || 1) / (o.cols || 1)));
    const fx = (u) => (u - 0.5) * width,
      fy = (v) => (v - 0.5) * depth;
    const map = (loops) =>
      (loops || [])
        .map((l) => {
          const out = new Float64Array(l.length);
          for (let i = 0; i < l.length; i += 2) {
            out[i] = fx(l[i]);
            out[i + 1] = fy(l[i + 1]);
          }
          return T.clean(out, 1e-4);
        })
        .filter(Boolean);
    const ink = map(t.loops),
      sil = map(t.patch.silhouette);
    if (!ink.length) throw Error('No logo outline found.');
    // Feature fallbacks, most complete first. Each step names what it had to leave out.
    const tries = [
      [s0, ''],
      [{ ...s0, chamfer: 0 }, 'Soft edge left out: it needs more room at the edge.'],
      [{ ...s0, chamfer: 0, rim: 0 }, 'Rim left out: it needs more margin.'],
      [{ ...s0, chamfer: 0, rim: 0, sew: null }, 'Sewing holes left out.'],
      [{ ...s0, chamfer: 0, rim: 0, sew: null, hang: null }, 'Hang hole left out.'],
      [{ ...s0, shape: 'rect', chamfer: 0, rim: 0, sew: null, hang: null, cut: false }, 'Backing shape could not be built; using a rectangle.'],
    ];
    const maxPixels = +t.patch.maxPixels > 0 ? +t.patch.maxPixels : 3e5;
    let lastError = null;
    const skipped = [];
    for (const [s, why] of tries) {
      if (why && s0.chamfer === s.chamfer && s0.rim === s.rim && !!s0.sew === !!s.sew && !!s0.hang === !!s.hang && s0.shape === s.shape && s0.cut === s.cut)
        continue;
      if (why) skipped.push(why);
      try {
        const key = JSON.stringify({ ...s, chamfer: 0 }) + '|' + loopsKey(ink) + '|' + loopsKey(sil) + '|' + width + '|' + depth + '|' + maxPixels;
        let pl = cache.find((c) => c.key === key)?.plan;
        if (!pl) {
          pl = plan({ ink, sil, settings: s, maxPixels });
          cache.unshift({ key, plan: pl });
          if (cache.length > 4) cache.pop();
        }
        const H = heights(o, s);
        const mesh = meshPlan(pl, H, s.chamfer);
        T.check(mesh.positions, mesh.indices, MC);
        const notes = [...skipped.slice(-1), ...pl.info.notes];
        const total = H.rim ? H.rimTop : max(H.ink, H.bg);
        return {
          positions: mesh.positions,
          indices: mesh.indices,
          textRelief: true,
          info: {
            pieces: 1,
            outlinePoints: pl.ink.reduce((a, l) => a + l.length / 2, 0),
            patch: {
              ...pl.info,
              notes,
              shape: s.shape,
              thickness: total,
              backing: H.bg,
              colourZ: H.base,
              rim: H.rim,
              chamfer: s.chamfer,
              cut: s.cut,
              hang: !!pl.hang,
              fallback: why || '',
            },
          },
        };
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError || Error('Patch backing failed.');
  }

  // Two-colour print: the backing is colour 1, everything above it colour 2. With layer height lh and first layer fl,
  // the last backing layer (Cura preview numbering, from 1) and the height of the first layer above it. Cura's
  // "Pause at Height" script takes either ("Pause at end of layer" or "By height"); Bambu Studio, OrcaSlicer and
  // PrusaSlicer add a pause or filament change on the layer slider at nextZ. exact is false when the backing is not a
  // whole number of layers (the change then lands inside a layer).
  function colourChange(z, lh = 0.2, fl = lh) {
    lh = max(0.04, +lh || 0.2);
    fl = max(0.04, +fl || lh);
    const k = (z - fl) / lh,
      n = round(k),
      exact = abs(k - n) < 1e-6 && n >= 0;
    const lastLayer = 1 + max(0, exact ? n : floor(k + 1e-9));
    return { z: +z.toFixed(3), lastLayer, nextZ: +(fl + lastLayer * lh).toFixed(3), exact };
  }

  root.PatchBacking = {
    SHAPES,
    DEFAULTS,
    LIMITS,
    WALL,
    normalize,
    plan,
    meshPlan,
    heights,
    buildFlat,
    colourChange,
    sdEllipse,
    sdShield,
    sdBox,
    rasterize,
    loft,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
