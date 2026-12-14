'use strict';
/* Combine STLs: the geometry behind the pieces editor (pieces-ui.js), run in pieces-worker.js.
   Every piece is kept watertight: imports go through Watertight, cuts and merges go through the
   Manifold library (vendor/manifold), whose results are always closed, oriented solids.
   Geometry is in the file's own axes (Z up, millimetres). A piece's matrix is column-major 4x4. */
(function (root) {
  const g = root;
  function applyMatrix(positions, m) {
    if (!m) return positions;
    const out = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i],
        y = positions[i + 1],
        z = positions[i + 2];
      out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    return out;
  }
  // Mirroring matrices flip the winding; put it back so the solid stays outward-facing.
  function det3(m) {
    return m ? m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) : 1;
  }
  function worldMesh(piece) {
    const positions = applyMatrix(piece.positions, piece.matrix);
    let indices = piece.indices;
    if (det3(piece.matrix) < 0) {
      indices = new Uint32Array(indices);
      for (let i = 0; i < indices.length; i += 3) {
        const t = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = t;
      }
    }
    return { positions, indices };
  }
  // Moves a mesh so its local origin is the centre of its footprint at floor level; returns that origin in world space.
  function recentre(mesh, M) {
    const b = g.CustomTemplate.bounds(mesh.positions),
      origin = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]],
      positions = new Float32Array(mesh.positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = mesh.positions[i] - origin[0];
      positions[i + 1] = mesh.positions[i + 1] - origin[1];
      positions[i + 2] = mesh.positions[i + 2] - origin[2];
    }
    let out = { positions, indices: mesh.indices };
    if (M !== undefined && !fileClosed(out)) out = settle(M, out);
    return { ...out, origin, size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] };
  }
  function manifoldOf(M, mesh) {
    let m = g.Watertight.toManifold(M, mesh.positions, mesh.indices);
    if (m) return m;
    // Not a clean solid (should not happen after import, but cut and merge must never fail): repair, then retry.
    const r = g.Watertight.make(mesh.positions, mesh.indices, M);
    return g.Watertight.toManifold(M, r.positions, r.indices);
  }
  // What a slicer sees: the triangles of the STL file, welded by exact position. The library keeps vertices apart
  // where surfaces only touch (a piece resting exactly on another, a duplicate), and once welded those can share an
  // edge between four faces. So every cut and combine result is checked as the file will be read, and repaired again
  // (pure-JS first, the library as the last resort) if needed.
  function asFile(mesh) {
    const P = mesh.positions,
      I = mesh.indices,
      soup = new Float32Array(I.length * 3);
    for (let i = 0; i < I.length; i++) soup.set(P.subarray(I[i] * 3, I[i] * 3 + 3), i * 3);
    const w = g.CustomTemplate.weld(soup);
    return { positions: w.positions, indices: w.indices };
  }
  const fileClosed = (m) => m.indices.length > 0 && g.CustomTemplate.analyze(m.positions, m.indices).closed;
  // Solids that only touch along an edge or at a point (four faces on one edge) cannot be stored in an STL as two
  // solids. Faces are grouped through ordinary two-face edges; where groups meet at a vertex, each group gets its own
  // copy of that vertex pulled PINCH mm into its own side, so they no longer touch.
  const PINCH = 0.01;
  function splitPinches(mesh) {
    const P = mesh.positions,
      I = mesh.indices,
      nf = I.length / 3,
      edges = new Map();
    for (let f = 0; f < nf; f++)
      for (let k = 0; k < 3; k++) {
        const a = I[f * 3 + k],
          b = I[f * 3 + ((k + 1) % 3)],
          key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        const list = edges.get(key);
        if (list) list.push(f);
        else edges.set(key, [f]);
      }
    const parent = new Int32Array(nf).map((_, i) => i);
    const find = (x) => {
      while (parent[x] !== x) x = parent[x] = parent[parent[x]];
      return x;
    };
    for (const list of edges.values()) if (list.length === 2) parent[find(list[0])] = find(list[1]);
    // Per vertex: which groups use it, and the centre of each group's faces around it.
    const use = new Map();
    for (let f = 0; f < nf; f++) {
      const gp = find(f);
      let cx = 0,
        cy = 0,
        cz = 0;
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k];
        cx += P[v * 3] / 3;
        cy += P[v * 3 + 1] / 3;
        cz += P[v * 3 + 2] / 3;
      }
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k];
        let groups = use.get(v);
        if (!groups) use.set(v, (groups = new Map()));
        const c = groups.get(gp) || [0, 0, 0];
        c[0] += cx;
        c[1] += cy;
        c[2] += cz;
        groups.set(gp, c);
      }
    }
    const extra = [],
      remap = new Map();
    let next = P.length / 3;
    for (const [v, groups] of use) {
      if (groups.size < 2) continue;
      for (const [gp, c] of groups) {
        const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]],
          d = [c[0] - p[0], c[1] - p[1], c[2] - p[2]],
          len = Math.hypot(d[0], d[1], d[2]) || 1;
        extra.push(p[0] + (d[0] / len) * PINCH, p[1] + (d[1] / len) * PINCH, p[2] + (d[2] / len) * PINCH);
        remap.set(v + ':' + gp, next++);
      }
    }
    if (!extra.length) return null;
    const positions = new Float32Array(P.length + extra.length);
    positions.set(P);
    positions.set(extra, P.length);
    const indices = new Uint32Array(I.length);
    for (let f = 0; f < nf; f++) {
      const gp = find(f);
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k];
        indices[f * 3 + k] = remap.get(v + ':' + gp) ?? v;
      }
    }
    return { positions, indices };
  }
  function settle(M, mesh) {
    const w = asFile(mesh);
    if (fileClosed(w)) return w;
    const c = g.Watertight.close(w.positions, w.indices),
      cw = asFile(c);
    if (fileClosed(cw)) return cw;
    const sp = splitPinches(w),
      spw = sp && asFile(sp);
    if (spw && fileClosed(spw)) return spw;
    if (!M) return cw;
    const r = asFile(g.Watertight.make(w.positions, w.indices, M));
    if (fileClosed(r)) return r;
    // Surfaces that only touch along an edge or a point: a coarse voxel remesh fuses them into one solid.
    const v = g.Watertight.voxelRemesh(M, w.positions, w.indices);
    const vw = v && asFile(v);
    return vw && fileClosed(vw) ? vw : cw;
  }
  // Moves a mesh to its origin and back to world space as a closed file mesh (float rounding can join vertices).
  function settled(M, mesh) {
    return recentre(settle(M, mesh), M);
  }
  // Fewer triangles while staying a closed solid: Manifold.simplify with a growing tolerance.
  function simplifyTo(m, maxTriangles) {
    if (!(maxTriangles > 0) || m.numTri() <= maxTriangles) return m;
    const b = m.boundingBox(),
      diag = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1;
    let tol = diag * 2e-4,
      cur = m;
    for (let i = 0; i < 14 && cur.numTri() > maxTriangles; i++) {
      const next = m.simplify(tol);
      if (cur !== m) cur.delete();
      cur = next;
      tol *= 1.7;
    }
    if (cur !== m) m.delete();
    return cur;
  }
  // Booleans of coincident surfaces (a duplicate piece, faces touching exactly) can leave specks a few
  // micrometres across. Collapsing edges under 1 µm removes them; that is far below any printer's resolution.
  const SPECK = 1e-3;
  function outMesh(m, maxTriangles) {
    let s = simplifyTo(m, maxTriangles); // takes ownership of m
    try {
      const t = s.simplify(SPECK);
      s.delete();
      s = t;
    } catch {}
    const mesh = g.Watertight.fromManifold(s);
    s.delete();
    return mesh;
  }
  // Import: parse, weld, repair to a closed solid, keep it under the triangle limit.
  function importPiece(M, buffer, { maxTriangles = 0 } = {}) {
    const CT = g.CustomTemplate,
      loaded = CT.load(buffer),
      r = g.Watertight.make(loaded.source.positions, loaded.source.indices, M);
    let mesh = { positions: r.positions, indices: r.indices },
      simplified = 0;
    if (maxTriangles > 0 && mesh.indices.length / 3 > maxTriangles && M) {
      const m = g.Watertight.toManifold(M, mesh.positions, mesh.indices);
      if (m) {
        const before = m.numTri();
        mesh = outMesh(m, maxTriangles);
        simplified = before;
      }
    }
    const c = settled(M, mesh),
      check = CT.analyze(c.positions, c.indices),
      [sx, sy, sz] = c.size;
    // A single sheet or a flat drawing has no inside, so there is no solid to make from it.
    if (!c.indices.length || !(Math.abs(check.volume) > 1e-6 * Math.max(sx * sy * sz, 1e-12)))
      throw new Error('This file is a flat surface with no inside, so it cannot be used as a solid piece.');
    return {
      ...c,
      report: {
        ...r.report,
        sourceTriangles: loaded.report.sourceTriangles,
        triangles: c.indices.length / 3,
        simplifiedFrom: simplified,
        closed: check.closed,
        note: g.Watertight.describe(r.report),
      },
    };
  }
  const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  // Cut a piece with a plane perpendicular to an axis at a world offset. keep: 'above' | 'below' | 'both'.
  // Each kept side comes back closed (Manifold caps the cut face), recentred, in world space via its origin.
  function cutPiece(M, piece, { axis = 'z', offset = 0, keep = 'both', maxTriangles = 0 } = {}) {
    const normal = AXES[axis];
    if (!normal) throw Error('Unknown cut axis.');
    const m = manifoldOf(M, worldMesh(piece));
    if (!m) throw Error('This piece could not be cut.');
    const [above, below] = m.splitByPlane(normal, offset);
    m.delete();
    const out = [];
    // The plane does not cross the piece: nothing is cut, whatever side was asked for.
    out.missed = above.isEmpty() || below.isEmpty();
    for (const [side, part] of [
      ['above', above],
      ['below', below],
    ]) {
      if ((keep === side || keep === 'both') && !part.isEmpty()) {
        out.push({ side, ...settled(M, outMesh(part, maxTriangles)) });
      } else part.delete();
    }
    return out;
  }
  // Fuse all pieces into one solid. Overlapping and touching pieces become one shell. If the boolean cannot run,
  // the closed pieces are kept together as separate shells (still watertight: every edge in exactly two faces).
  function mergePieces(M, pieces, { maxTriangles = 0 } = {}) {
    const solids = [];
    let method = 'union';
    let lost = 0;
    let components = pieces.length;
    for (const p of pieces) {
      const m = manifoldOf(M, worldMesh(p));
      if (m) solids.push(m);
      else lost++;
    }
    if (!pieces.length) throw Error('Nothing to combine.');
    let mesh;
    try {
      // A piece the library cannot read must never be dropped: keep every piece as its own closed shell instead.
      if (lost || !solids.length) {
        for (const s of solids) s.delete();
        throw Error('unreadable piece');
      }
      const u = solids.length === 1 ? solids[0] : M.Manifold.union(solids);
      if (u !== solids[0]) for (const s of solids) s.delete();
      if (u.isEmpty()) {
        u.delete();
        throw Error('empty');
      }
      // Manifold can return one object containing several disconnected solids. Count them so the
      // editor can distinguish a true bond from a valid STL that merely contains separate shells.
      const parts = u.decompose();
      components = parts.length;
      for (const part of parts) part.delete();
      mesh = outMesh(u, maxTriangles);
    } catch {
      method = 'shells';
      const parts = pieces.map((p) => {
        const w = worldMesh(p),
          r = g.Watertight.make(w.positions, w.indices, M);
        return r;
      });
      let nv = 0,
        ni = 0;
      for (const r of parts) {
        nv += r.positions.length;
        ni += r.indices.length;
      }
      const positions = new Float32Array(nv),
        indices = new Uint32Array(ni);
      let ov = 0,
        oi = 0;
      for (const r of parts) {
        positions.set(r.positions, ov);
        for (let i = 0; i < r.indices.length; i++) indices[oi + i] = r.indices[i] + ov / 3;
        ov += r.positions.length;
        oi += r.indices.length;
      }
      components = parts.length;
      mesh = { positions, indices };
    }
    const c = settled(M, mesh),
      check = g.CustomTemplate.analyze(c.positions, c.indices);
    return {
      ...c,
      report: {
        method,
        pieces: pieces.length,
        components,
        bonded: components === 1,
        triangles: c.indices.length / 3,
        closed: check.closed,
        boundary: check.boundary,
        nonManifold: check.nonManifold,
      },
    };
  }
  // Every edge shared by exactly two triangles (the watertight test the e2e and unit tests use).
  function edgeCheck(indices) {
    const count = new Map();
    let max = 0;
    for (let i = 0; i < indices.length; i++) if (indices[i] > max) max = indices[i];
    const vc = max + 1;
    for (let i = 0; i < indices.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j],
          b = indices[i + ((j + 1) % 3)],
          k = a < b ? a * vc + b : b * vc + a;
        count.set(k, (count.get(k) || 0) + 1);
      }
    let bad = 0;
    for (const c of count.values()) if (c !== 2) bad++;
    return { edges: count.size, bad, watertight: bad === 0 && count.size > 0 };
  }
  // TRS matrix, column-major: translate * rotateZ * rotateY * rotateX * uniform scale. Angles in degrees.
  function composeMatrix(position = [0, 0, 0], rotation = [0, 0, 0], scale = 1) {
    const [rx, ry, rz] = rotation.map((d) => (d * Math.PI) / 180),
      cx = Math.cos(rx),
      sx = Math.sin(rx),
      cy = Math.cos(ry),
      sy = Math.sin(ry),
      cz = Math.cos(rz),
      sz = Math.sin(rz);
    const r = [cz * cy, sz * cy, -sy, cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx];
    return [
      r[0] * scale,
      r[1] * scale,
      r[2] * scale,
      0,
      r[3] * scale,
      r[4] * scale,
      r[5] * scale,
      0,
      r[6] * scale,
      r[7] * scale,
      r[8] * scale,
      0,
      position[0],
      position[1],
      position[2],
      1,
    ];
  }
  g.PieceOps = { applyMatrix, worldMesh, recentre, importPiece, cutPiece, mergePieces, edgeCheck, composeMatrix, simplifyTo };
})(typeof self !== 'undefined' ? self : globalThis);
