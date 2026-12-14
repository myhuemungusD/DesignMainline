'use strict';
/* Automatic watertight repair for every imported STL (Sleeve template import and Combine STLs pieces).
   Runs on its own the moment a file is imported; there is no button for it. Steps, cheapest first:
     1. MeshRepair.repair: weld duplicate vertices, drop collapsed and duplicate faces, patch tiny holes.
        A mesh that is already closed comes back untouched.
     2. Faces on edges shared by more than two faces are dropped (they make the surface ambiguous).
     3. Every remaining hole (boundary loop) is capped: ear-clipped in its best-fit plane, or a fan from
        its centre when ear clipping cannot cover it.
     4. Faces are wound consistently and outward (CustomTemplate.fixOrientation).
     5. Only if the mesh is still not closed, and the Manifold library is loaded: Manifold rebuilds it
        (merge + manifold check), and as the last resort a voxel remesh (ray-parity occupancy voted over
        three axes, surfaced by Manifold.levelSet) gives a closed solid of the same overall shape.
   Needs MeshRepair and CustomTemplate (and earcut when present). Works in pages, workers and Node vm. */
(function (root) {
  const g = root;
  // Undirected edge -> number of faces using it, plus one directed copy for edges used once.
  function edgeCounts(indices, vc) {
    const count = new Map();
    for (let i = 0; i < indices.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j],
          b = indices[i + ((j + 1) % 3)],
          k = a < b ? a * vc + b : b * vc + a;
        count.set(k, (count.get(k) || 0) + 1);
      }
    return count;
  }
  function stats(positions, indices) {
    const vc = positions.length / 3,
      count = edgeCounts(indices, vc);
    let boundary = 0,
      nonManifold = 0;
    for (const c of count.values()) {
      if (c === 1) boundary++;
      else if (c > 2) nonManifold++;
    }
    return { boundary, nonManifold, count };
  }
  // Faces on edges used by more than two faces. Dangling ones (fins, slivers: they also have an open edge) go
  // first, which usually leaves the real surface intact; whatever is still ambiguous is dropped and refilled.
  function dropNonManifold(indices, vc, count) {
    let dropped = 0;
    const key = (a, b) => (a < b ? a * vc + b : b * vc + a);
    for (let round = 0; round < 6; round++) {
      const out = [];
      let changed = 0;
      for (let i = 0; i < indices.length; i += 3) {
        let shared = false,
          open = false;
        for (let j = 0; j < 3; j++) {
          const c = count.get(key(indices[i + j], indices[i + ((j + 1) % 3)]));
          if (c > 2) shared = true;
          else if (c === 1) open = true;
        }
        if (shared && open) changed++;
        else out.push(indices[i], indices[i + 1], indices[i + 2]);
      }
      if (!changed) break;
      dropped += changed;
      indices = new Uint32Array(out);
      count = edgeCounts(indices, vc);
    }
    const out = [];
    for (let i = 0; i < indices.length; i += 3) {
      let bad = false;
      for (let j = 0; j < 3 && !bad; j++) bad = count.get(key(indices[i + j], indices[i + ((j + 1) % 3)])) > 2;
      if (bad) dropped++;
      else out.push(indices[i], indices[i + 1], indices[i + 2]);
    }
    return { indices: new Uint32Array(out), dropped };
  }
  // Closed loops of boundary half-edges, each listed in the direction of its own faces.
  function boundaryLoops(indices, vc, count) {
    const next = new Map();
    for (let i = 0; i < indices.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j],
          b = indices[i + ((j + 1) % 3)];
        if (count.get(a < b ? a * vc + b : b * vc + a) !== 1) continue;
        let l = next.get(a);
        if (!l) next.set(a, (l = []));
        l.push(b);
      }
    const loops = [];
    for (const start of next.keys()) {
      let list = next.get(start);
      while (list && list.length) {
        const loop = [start],
          at = new Map([[start, 0]]);
        let v = list.pop(),
          guard = 0;
        while (v !== start && guard++ < 4e7) {
          // Pinch points (two loops through one vertex): split off the inner loop.
          const k = at.get(v);
          if (k !== undefined) {
            const inner = loop.splice(k);
            for (const w of inner) at.delete(w);
            loops.push(inner);
          }
          at.set(v, loop.length);
          loop.push(v);
          const l = next.get(v);
          if (!l || !l.length) {
            v = -1;
            break;
          }
          v = l.pop();
        }
        if (v === start && loop.length >= 3) loops.push(loop);
        list = next.get(start);
      }
    }
    return loops.filter((l) => l.length >= 3);
  }
  // Triangles that cap one loop. Winding is fixed afterwards by fixOrientation.
  function capLoop(loop, positions, addVertex) {
    const n = loop.length;
    if (n === 3) return [loop[0], loop[2], loop[1]];
    let nx = 0,
      ny = 0,
      nz = 0,
      cx = 0,
      cy = 0,
      cz = 0;
    for (let i = 0; i < n; i++) {
      const a = loop[i] * 3,
        b = loop[(i + 1) % n] * 3;
      nx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2]);
      ny += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b]);
      nz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1]);
      cx += positions[a];
      cy += positions[a + 1];
      cz += positions[a + 2];
    }
    cx /= n;
    cy /= n;
    cz /= n;
    const len = Math.hypot(nx, ny, nz);
    if (len > 0 && typeof g.earcut === 'function') {
      nx /= len;
      ny /= len;
      nz /= len;
      const ux0 = Math.abs(nx) < 0.9 ? [0, -nz, ny] : [-nz, 0, nx],
        ul = Math.hypot(...ux0),
        u = ux0.map((x) => x / ul),
        v = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]];
      const flat = new Array(n * 2);
      for (let i = 0; i < n; i++) {
        const a = loop[i] * 3,
          x = positions[a] - cx,
          y = positions[a + 1] - cy,
          z = positions[a + 2] - cz;
        flat[i * 2] = x * u[0] + y * u[1] + z * u[2];
        flat[i * 2 + 1] = x * v[0] + y * v[1] + z * v[2];
      }
      const t = g.earcut(flat);
      if (t.length === (n - 2) * 3) {
        const out = new Array(t.length);
        for (let i = 0; i < t.length; i += 3) {
          out[i] = loop[t[i]];
          out[i + 1] = loop[t[i + 2]];
          out[i + 2] = loop[t[i + 1]];
        }
        return out;
      }
    }
    const c = addVertex(cx, cy, cz),
      out = [];
    for (let i = 0; i < n; i++) out.push(loop[(i + 1) % n], loop[i], c);
    return out;
  }
  function fillHoles(positions, indices, count) {
    const vc = positions.length / 3,
      loops = boundaryLoops(indices, vc, count),
      extra = [],
      faces = [];
    const addVertex = (x, y, z) => {
      extra.push(x, y, z);
      return vc + extra.length / 3 - 1;
    };
    for (const loop of loops) faces.push(...capLoop(loop, positions, addVertex));
    let P = positions;
    if (extra.length) {
      P = new Float32Array(positions.length + extra.length);
      P.set(positions);
      P.set(extra, positions.length);
    }
    const I = new Uint32Array(indices.length + faces.length);
    I.set(indices);
    I.set(faces, indices.length);
    return { positions: P, indices: I, holes: loops.length, added: faces.length / 3 };
  }
  // Drops faces whose three corners do not span an area (left by ear clipping slivers or welding).
  function dropDegenerate(positions, indices) {
    const out = [];
    let dropped = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3,
        ux = positions[b] - positions[a],
        uy = positions[b + 1] - positions[a + 1],
        uz = positions[b + 2] - positions[a + 2],
        vx = positions[c] - positions[a],
        vy = positions[c + 1] - positions[a + 1],
        vz = positions[c + 2] - positions[a + 2],
        nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      if (indices[i] === indices[i + 1] || indices[i + 1] === indices[i + 2] || indices[i] === indices[i + 2] || nx * nx + ny * ny + nz * nz < 1e-18) dropped++;
      else out.push(indices[i], indices[i + 1], indices[i + 2]);
    }
    return dropped ? new Uint32Array(out) : indices;
  }
  // Collapsed (zero-area) triangles in an otherwise closed mesh: the template check rejects them, and dropping one would
  // open a hole. A cap (one corner lying on the opposite edge) has its longest edge flipped with the neighbouring
  // triangle; a needle (two corners nearly on top of each other) has its short edge collapsed. The mesh stays closed;
  // if a change would break that, the original comes back.
  function area2(P, a, b, c) {
    const ux = P[b * 3] - P[a * 3],
      uy = P[b * 3 + 1] - P[a * 3 + 1],
      uz = P[b * 3 + 2] - P[a * 3 + 2],
      vx = P[c * 3] - P[a * 3],
      vy = P[c * 3 + 1] - P[a * 3 + 1],
      vz = P[c * 3 + 2] - P[a * 3 + 2],
      nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    return nx * nx + ny * ny + nz * nz;
  }
  function d2(P, a, b) {
    const x = P[a * 3] - P[b * 3],
      y = P[a * 3 + 1] - P[b * 3 + 1],
      z = P[a * 3 + 2] - P[b * 3 + 2];
    return x * x + y * y + z * z;
  }
  function fixSlivers(positions, indices, eps = 1e-18) {
    let bad = 0;
    for (let i = 0; i < indices.length; i += 3) if (area2(positions, indices[i], indices[i + 1], indices[i + 2]) < eps) bad++;
    if (!bad) return { positions, indices, fixed: 0 };
    const before = stats(positions, indices);
    if (before.boundary || before.nonManifold) return { positions, indices, fixed: 0 };
    let I = Array.from(indices),
      fixed = 0;
    const nv = positions.length / 3,
      key = (a, b) => a * nv + b;
    for (let round = 0; round < 8; round++) {
      const he = new Map();
      for (let f = 0; f < I.length / 3; f++) if (I[f * 3] >= 0) for (let e = 0; e < 3; e++) he.set(key(I[f * 3 + e], I[f * 3 + ((e + 1) % 3)]), f);
      let changed = 0;
      const remap = new Int32Array(nv).fill(-1),
        touched = new Set();
      for (let f = 0; f < I.length / 3; f++) {
        if (I[f * 3] < 0 || touched.has(f)) continue;
        const v = [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]];
        if (area2(positions, v[0], v[1], v[2]) >= eps) continue;
        const L = [0, 1, 2].map((e) => d2(positions, v[e], v[(e + 1) % 3])),
          long = L.indexOf(Math.max(...L)),
          short = L.indexOf(Math.min(...L));
        if (L[short] <= 1e-8 * L[long] || L[short] < 1e-12) {
          // needle: collapse v[short] -> v[short+1] (both faces on that edge go)
          const a = v[short],
            b = v[(short + 1) % 3],
            g2 = he.get(key(b, a));
          if (g2 === undefined || touched.has(g2) || remap[a] >= 0 || remap[b] >= 0) continue;
          remap[a] = b;
          remap[b] = b;
          I[f * 3] = I[f * 3 + 1] = I[f * 3 + 2] = -1;
          I[g2 * 3] = I[g2 * 3 + 1] = I[g2 * 3 + 2] = -1;
          touched.add(f);
          touched.add(g2);
          changed++;
          continue;
        }
        // cap: flip the longest edge u->v with the neighbour across it
        const u = v[long],
          w = v[(long + 1) % 3],
          x = v[(long + 2) % 3],
          g2 = he.get(key(w, u));
        if (g2 === undefined || touched.has(g2)) continue;
        const gv = [I[g2 * 3], I[g2 * 3 + 1], I[g2 * 3 + 2]],
          y = gv.find((q) => q !== u && q !== w);
        if (y === undefined || y === x || he.has(key(x, y)) || he.has(key(y, x))) continue;
        if (area2(positions, x, u, y) < eps || area2(positions, y, w, x) < eps) continue;
        I[f * 3] = x;
        I[f * 3 + 1] = u;
        I[f * 3 + 2] = y;
        I[g2 * 3] = y;
        I[g2 * 3 + 1] = w;
        I[g2 * 3 + 2] = x;
        touched.add(f);
        touched.add(g2);
        changed++;
      }
      if (remap.some((r) => r >= 0)) for (let i = 0; i < I.length; i++) if (I[i] >= 0 && remap[I[i]] >= 0) I[i] = remap[I[i]];
      const out = [];
      for (let i = 0; i < I.length; i += 3)
        if (I[i] >= 0 && I[i] !== I[i + 1] && I[i + 1] !== I[i + 2] && I[i] !== I[i + 2]) out.push(I[i], I[i + 1], I[i + 2]);
      I = out;
      fixed += changed;
      let left = 0;
      for (let i = 0; i < I.length; i += 3) if (area2(positions, I[i], I[i + 1], I[i + 2]) < eps) left++;
      if (!changed || !left) break;
    }
    const next = new Uint32Array(I),
      after = stats(positions, next);
    if (after.boundary || after.nonManifold) return { positions, indices, fixed: 0 };
    return { positions, indices: next, fixed };
  }
  function closedReport(positions, indices) {
    return g.CustomTemplate.analyze(positions, indices);
  }
  // The pure-JS steps (1-4). Returns {positions, indices, report:{closed, holes, added, dropped, method, ...}}.
  function close(positions, indices) {
    const CT = g.CustomTemplate;
    let P = positions,
      I = indices;
    const info = { holes: 0, added: 0, dropped: 0, welded: 0, removed: 0, method: 'none' };
    I = fixSlivers(P, I).indices; // before repair, which would drop them and leave holes
    const first = g.MeshRepair.repair(P, I);
    P = first.positions;
    I = first.indices;
    if (first.report.alreadyClosed) {
      I = fixSlivers(P, I).indices;
      const o = CT.fixOrientation(P, I);
      return { positions: P, indices: o.indices, report: { ...info, ...closedReport(P, o.indices), alreadyClosed: true } };
    }
    info.welded = first.report.welded;
    info.removed = first.report.removed;
    info.holes += first.report.filled;
    info.added += first.report.filled;
    if (first.report.filled) info.method = 'fill';
    for (let pass = 0; pass < 3; pass++) {
      let s = stats(P, I);
      if (s.nonManifold) {
        const d = dropNonManifold(I, P.length / 3, s.count);
        I = d.indices;
        info.dropped += d.dropped;
        s = stats(P, I);
        info.method = 'fill';
      }
      if (s.boundary) {
        I = CT.fixOrientation(P, I).indices;
        const f = fillHoles(P, I, s.count);
        P = f.positions;
        I = f.indices;
        info.holes += f.holes;
        info.added += f.added;
        info.method = 'fill';
      }
      I = dropDegenerate(P, I);
      const after = stats(P, I);
      if (!after.boundary && !after.nonManifold) break;
    }
    I = fixSlivers(P, I).indices;
    const o = CT.fixOrientation(P, I);
    I = o.indices;
    return { positions: P, indices: I, report: { ...info, nonOrientable: o.nonOrientable, ...closedReport(P, I) } };
  }

  // ---------- Manifold (WASM), loaded only when needed ----------
  let manifoldPromise = null;
  function loadManifold() {
    if (manifoldPromise) return manifoldPromise;
    manifoldPromise = (async () => {
      if (typeof g.ManifoldModule !== 'function') {
        if (typeof g.importScripts !== 'function') throw Error('The geometry library is not available here.');
        g.importScripts('vendor/manifold/manifold.js');
      }
      let wasmBinary = g.manifoldWasmBinary;
      if (!wasmBinary) {
        const r = await fetch('vendor/manifold/manifold.wasm');
        if (!r.ok) throw Error('The geometry library could not be loaded.');
        wasmBinary = await r.arrayBuffer();
      }
      // A blocked or broken WebAssembly compile can leave the module promise pending forever, so give up after 30 s.
      const m = await Promise.race([
        g.ManifoldModule({ wasmBinary, locateFile: (name) => 'vendor/manifold/' + name }),
        new Promise((_, reject) => setTimeout(() => reject(Error('The geometry library could not start.')), 30000)),
      ]);
      m.setup();
      return m;
    })();
    manifoldPromise.catch(() => {
      manifoldPromise = null;
    });
    return manifoldPromise;
  }
  // Manifold object from a triangle list, or null when the input is not a closed 2-manifold.
  function toManifold(M, positions, indices) {
    const mesh = new M.Mesh({
      numProp: 3,
      vertProperties: positions instanceof Float32Array ? positions : new Float32Array(positions),
      triVerts: indices instanceof Uint32Array ? indices : new Uint32Array(indices),
    });
    mesh.merge();
    try {
      const m = new M.Manifold(mesh);
      if (m.status && m.status() !== 'NoError' && m.status() !== 0) {
        m.delete();
        return null;
      }
      return m;
    } catch {
      return null;
    }
  }
  function fromManifold(m) {
    const mesh = m.getMesh(),
      np = mesh.numProp,
      vp = mesh.vertProperties,
      n = vp.length / np,
      positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      positions[i * 3] = vp[i * np];
      positions[i * 3 + 1] = vp[i * np + 1];
      positions[i * 3 + 2] = vp[i * np + 2];
    }
    return { positions, indices: fixSlivers(positions, new Uint32Array(mesh.triVerts)).indices };
  }
  // Inside/outside per voxel by casting rays along each axis and counting crossings; a cell is inside when at
  // least two of the three axes agree, so a hole that spoils one ray direction does not spoil the result.
  function voxelOccupancy(positions, indices, lo, h, dims) {
    const [nx, ny, nz] = dims,
      votes = new Uint8Array(nx * ny * nz),
      idx = (i, j, k) => (k * ny + j) * nx + i;
    for (let axis = 0; axis < 3; axis++) {
      const a1 = (axis + 1) % 3,
        a2 = (axis + 2) % 3,
        n1 = dims[a1],
        n2 = dims[a2],
        na = dims[axis],
        cols = new Array(n1 * n2);
      const j1 = 0.000137 * h,
        j2 = 0.000291 * h; // jitter: rays never pass exactly through a vertex or an edge
      for (let f = 0; f < indices.length; f += 3) {
        const A = indices[f] * 3,
          B = indices[f + 1] * 3,
          C = indices[f + 2] * 3;
        const p1 = [positions[A + a1], positions[B + a1], positions[C + a1]],
          p2 = [positions[A + a2], positions[B + a2], positions[C + a2]],
          pa = [positions[A + axis], positions[B + axis], positions[C + axis]];
        const i0 = Math.max(0, Math.ceil((Math.min(...p1) - lo[a1] - j1) / h - 0.5)),
          i1 = Math.min(n1 - 1, Math.floor((Math.max(...p1) - lo[a1] - j1) / h - 0.5));
        const k0 = Math.max(0, Math.ceil((Math.min(...p2) - lo[a2] - j2) / h - 0.5)),
          k1 = Math.min(n2 - 1, Math.floor((Math.max(...p2) - lo[a2] - j2) / h - 0.5));
        if (i0 > i1 || k0 > k1) continue;
        const d = (p1[1] - p1[0]) * (p2[2] - p2[0]) - (p1[2] - p1[0]) * (p2[1] - p2[0]);
        if (Math.abs(d) < 1e-14) continue;
        for (let i = i0; i <= i1; i++) {
          const x = lo[a1] + (i + 0.5) * h + j1;
          for (let k = k0; k <= k1; k++) {
            const y = lo[a2] + (k + 0.5) * h + j2;
            const u = ((x - p1[0]) * (p2[2] - p2[0]) - (p1[2] - p1[0]) * (y - p2[0])) / d,
              v = ((p1[1] - p1[0]) * (y - p2[0]) - (x - p1[0]) * (p2[1] - p2[0])) / d;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const t = pa[0] + u * (pa[1] - pa[0]) + v * (pa[2] - pa[0]);
            const c = k * n1 + i;
            (cols[c] || (cols[c] = [])).push(t);
          }
        }
      }
      for (let k = 0; k < n2; k++)
        for (let i = 0; i < n1; i++) {
          const list = cols[k * n1 + i];
          if (!list || list.length < 2) continue;
          list.sort((p, q) => p - q);
          for (let s = 0; s + 1 < list.length; s += 2) {
            const c0 = Math.max(0, Math.ceil((list[s] - lo[axis]) / h - 0.5)),
              c1 = Math.min(na - 1, Math.floor((list[s + 1] - lo[axis]) / h - 0.5));
            for (let c = c0; c <= c1; c++) {
              const p = [0, 0, 0];
              p[axis] = c;
              p[a1] = i;
              p[a2] = k;
              votes[idx(p[0], p[1], p[2])]++;
            }
          }
        }
    }
    return votes;
  }
  function voxelRemesh(M, positions, indices, { maxCells = 1200000 } = {}) {
    const b = g.CustomTemplate.bounds(positions),
      ext = [0, 1, 2].map((a) => b.max[a] - b.min[a]),
      vol = Math.max(ext[0], 1e-3) * Math.max(ext[1], 1e-3) * Math.max(ext[2], 1e-3);
    let h = Math.cbrt(vol / maxCells);
    h = Math.max(h, Math.max(...ext) / 400);
    const lo = b.min.map((v) => v - 2 * h),
      dims = ext.map((e) => Math.max(4, Math.ceil(e / h) + 4));
    const votes = voxelOccupancy(positions, indices, lo, h, dims),
      [nx, ny] = dims,
      field = (i) => (i >= 2 ? 1 : -1);
    const sample = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= dims[0] || j >= dims[1] || k >= dims[2] ? -1 : field(votes[(k * ny + j) * nx + i]));
    let inside = 0;
    for (const v of votes) if (v >= 2) inside++;
    if (!inside) return null;
    const sdf = (p) => {
      const x = (p[0] - lo[0]) / h - 0.5,
        y = (p[1] - lo[1]) / h - 0.5,
        z = (p[2] - lo[2]) / h - 0.5,
        i = Math.floor(x),
        j = Math.floor(y),
        k = Math.floor(z),
        fx = x - i,
        fy = y - j,
        fz = z - k;
      let s = 0;
      for (let c = 0; c < 8; c++) {
        const dx = c & 1,
          dy = (c >> 1) & 1,
          dz = (c >> 2) & 1;
        s += (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz) * sample(i + dx, j + dy, k + dz);
      }
      return s;
    };
    const m = M.Manifold.levelSet(sdf, { min: lo, max: lo.map((v, a) => v + dims[a] * h) }, h, 0);
    if (!m || m.isEmpty()) {
      m?.delete();
      return null;
    }
    const out = fromManifold(m);
    m.delete();
    return out;
  }
  // Full repair with the Manifold fallbacks. M is the loaded Manifold module, or null to skip them.
  // opts.maxCells bounds the voxel fallback grid; opts.first reuses an earlier close() result.
  function make(positions, indices, M = null, opts = {}) {
    const first = opts.first || close(positions, indices);
    if (first.report.closed || !M) return first;
    let m = toManifold(M, first.positions, first.indices),
      method = 'manifold';
    if (!m) {
      const s = g.MeshRepair.repair(positions, indices, { alwaysWeld: true });
      m = toManifold(M, s.positions, s.indices);
    }
    let mesh = null;
    if (m) {
      if (!m.isEmpty()) mesh = fromManifold(m);
      m.delete();
    }
    if (!mesh) {
      mesh = voxelRemesh(M, first.positions, first.indices, { maxCells: opts.maxCells || 1200000 });
      method = 'voxel';
    }
    if (!mesh) return first;
    const o = g.CustomTemplate.fixOrientation(mesh.positions, mesh.indices);
    return { positions: mesh.positions, indices: o.indices, report: { ...first.report, method, ...closedReport(mesh.positions, o.indices) } };
  }
  // Async: pure-JS repair first; Manifold is loaded only for meshes that still are not closed.
  async function makeAsync(positions, indices, opts = {}) {
    const first = close(positions, indices);
    if (first.report.closed) return first;
    let M;
    try {
      M = await loadManifold();
    } catch {
      return first;
    }
    return make(positions, indices, M, { ...opts, first });
  }
  // One short neutral sentence for the UI, or '' when nothing needed fixing.
  function describe(r) {
    if (!r || r.alreadyClosed || (r.method === 'none' && !r.welded && !r.removed)) return '';
    if (r.method === 'voxel') return 'Rebuilt as a closed solid automatically (the original surface could not be sealed as it was).';
    const parts = [];
    if (r.holes) parts.push('closed ' + r.holes.toLocaleString() + (r.holes === 1 ? ' hole' : ' holes'));
    if (r.dropped) parts.push('removed ' + r.dropped.toLocaleString() + ' overlapping faces');
    if (r.welded) parts.push('joined ' + r.welded.toLocaleString() + ' duplicate vertices');
    if (r.method === 'manifold') parts.push('rebuilt the surface');
    return parts.length ? 'Made watertight automatically: ' + parts.join(', ') + '.' : '';
  }
  g.Watertight = { close, make, fixSlivers, makeAsync, loadManifold, toManifold, fromManifold, voxelRemesh, boundaryLoops, stats, describe };
})(typeof self !== 'undefined' ? self : globalThis);
