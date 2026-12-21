'use strict';
/* Custom STL templates: parse any binary/ASCII STL, weld, orient and prepare the
   same per-template surface data as the precomputed built-in model assets
   (positions, normals, indices, distance, thickness, uv, outer, chart, height). */
globalThis.CustomTemplate = (() => {
  const WALL_CAP = 4,
    MAX_BYTES = 100 * 1024 * 1024,
    MAX_TRIANGLES = 2000000,
    DISPLAY_TRIANGLES = 300000,
    BOTTOM_BAND = 12;
  const UP_AXES = ['auto', '+z', '-z', '+y', '-y', '+x', '-x'],
    TURNS = [0, 90, 180, 270],
    UNITS = { mm: 1, cm: 10, in: 25.4, m: 1000 };
  const fail = (message, code) => {
    const e = Error(message);
    if (code) e.code = code;
    return e;
  };

  // ---------- Hash tables on typed arrays ----------
  // Welding, decimation and refinement look up millions of vertex triples and edges. A Map with a string or
  // 53-bit number key allocates per entry; on a 1.3M-triangle file those Maps took over 2 s plus most of the
  // garbage collection. These open-addressing tables give the same answers (lookups only, nothing iterates them),
  // so every result, and every export, is unchanged.
  const nextPow2 = (n) => {
    let s = 16;
    while (s < n) s *= 2;
    return s;
  };
  const mix = (h) => {
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return h ^ (h >>> 16);
  };
  // Unordered vertex pair (an edge) -> a non-negative integer. get() returns -1 when the edge is not stored.
  function pairTable(hint = 1024) {
    let size = nextPow2(hint * 2),
      mask = size - 1,
      lo = new Uint32Array(size),
      hi = new Uint32Array(size),
      val = new Int32Array(size).fill(-1),
      count = 0;
    const find = (a, b) => {
      let h = mix(Math.imul(a, 0x9e3779b1) ^ b) & mask;
      while (val[h] >= 0 && (lo[h] !== a || hi[h] !== b)) h = (h + 1) & mask;
      return h;
    };
    const grow = () => {
      const oLo = lo,
        oHi = hi,
        oVal = val;
      size *= 2;
      mask = size - 1;
      lo = new Uint32Array(size);
      hi = new Uint32Array(size);
      val = new Int32Array(size).fill(-1);
      for (let i = 0; i < oVal.length; i++)
        if (oVal[i] >= 0) {
          const h = find(oLo[i], oHi[i]);
          lo[h] = oLo[i];
          hi[h] = oHi[i];
          val[h] = oVal[i];
        }
    };
    return {
      get(a, b) {
        return a < b ? val[find(a, b)] : val[find(b, a)];
      },
      set(a, b, v) {
        if (a > b) [a, b] = [b, a];
        let h = find(a, b);
        if (val[h] < 0) {
          if ((count + 1) * 2 > size) {
            grow();
            h = find(a, b);
          }
          count++;
          lo[h] = a;
          hi[h] = b;
        }
        val[h] = v;
      },
      get size() {
        return count;
      },
    };
  }

  // ---------- Parsing ----------
  function parseSTL(buffer) {
    if (ArrayBuffer.isView(buffer)) buffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    if (!buffer || typeof buffer.byteLength !== 'number') throw fail('No STL data was provided.', 'EMPTY');
    if (!buffer.byteLength) throw fail('The STL file is empty.', 'EMPTY');
    if (buffer.byteLength > MAX_BYTES) throw fail('The STL is larger than 100 MB. Simplify it in your CAD or mesh tool first.', 'TOO_LARGE');
    const view = new DataView(buffer),
      bytes = new Uint8Array(buffer),
      head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
    // Binary exporters often write "solid" into the 80-byte header, so only treat the file as ASCII when it also has ASCII facets.
    const looksAscii = /^\s*solid\b/i.test(head) && /\bfacet\b|\bendsolid\b/i.test(head);
    if (buffer.byteLength >= 84) {
      const count = view.getUint32(80, true),
        expected = 84 + count * 50;
      // Some exporters pad binary files with a few trailing bytes; accept that, but never a short file.
      if (count && (expected === buffer.byteLength || (!looksAscii && expected < buffer.byteLength && buffer.byteLength - expected < 512))) {
        if (count > MAX_TRIANGLES)
          throw fail(
            'The STL has ' + count.toLocaleString() + ' triangles; the limit is ' + MAX_TRIANGLES.toLocaleString() + '. Decimate it first.',
            'TOO_LARGE'
          );
        const soup = new Float32Array(count * 9);
        for (let f = 0, o = 84; f < count; f++, o += 50)
          for (let k = 0; k < 9; k++) {
            const v = view.getFloat32(o + 12 + k * 4, true);
            if (!Number.isFinite(v))
              throw fail('The STL contains invalid (NaN or infinite) coordinates in triangle ' + (f + 1).toLocaleString() + '.', 'BAD_COORDS');
            soup[f * 9 + k] = v;
          }
        return { soup, triangles: count, format: 'binary' };
      }
      if (!count && expected === buffer.byteLength) throw fail('The STL contains no triangles.', 'EMPTY');
    }
    if (!looksAscii) {
      if (buffer.byteLength >= 84) {
        const count = view.getUint32(80, true);
        if (count && count <= MAX_TRIANGLES && 84 + count * 50 > buffer.byteLength)
          throw fail(
            'This STL is truncated: it declares ' +
              count.toLocaleString() +
              ' triangles but only ' +
              Math.max(0, Math.floor((buffer.byteLength - 84) / 50)).toLocaleString() +
              ' are present. Export or download it again.',
            'BAD_FORMAT'
          );
        throw fail('This is not a valid STL: the binary triangle count does not match the file size, and it is not ASCII STL.', 'BAD_FORMAT');
      }
      throw fail('This is not a valid STL file.', 'BAD_FORMAT');
    }
    // ASCII: scan in chunks into a growing Float32Array (a plain number array would need ~4x the memory).
    const decoder = new TextDecoder(),
      re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi,
      CHUNK = 8 * 1024 * 1024;
    let soup = new Float32Array(9 * 4096),
      n = 0,
      carry = '';
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      const last = offset + CHUNK >= bytes.length,
        text = carry + decoder.decode(bytes.subarray(offset, offset + CHUNK), { stream: !last });
      // Keep the unfinished final line for the next chunk.
      const cut = last ? text.length : text.lastIndexOf('\n') + 1;
      const part = text.slice(0, cut);
      carry = text.slice(cut);
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(part))) {
        if (n + 3 > soup.length) {
          if (soup.length >= MAX_TRIANGLES * 9)
            throw fail('The STL has more than ' + MAX_TRIANGLES.toLocaleString() + ' triangles. Decimate it first.', 'TOO_LARGE');
          const g = new Float32Array(Math.min(MAX_TRIANGLES * 9, soup.length * 2));
          g.set(soup);
          soup = g;
        }
        for (let k = 1; k <= 3; k++) {
          const v = Number(m[k]);
          if (!Number.isFinite(v)) throw fail('The ASCII STL contains an invalid coordinate: ' + m[k].slice(0, 30), 'BAD_COORDS');
          soup[n++] = v;
        }
      }
    }
    if (!n) throw fail('The ASCII STL contains no triangles.', 'EMPTY');
    if (n % 9) throw fail('The ASCII STL is truncated: a facet does not have exactly three vertices.', 'BAD_FORMAT');
    return { soup: soup.slice(0, n), triangles: n / 9, format: 'ascii' };
  }

  // ---------- Welding and topology ----------
  function weld(soup, tolerance = 1e-5) {
    const n = soup.length / 3,
      scale = 1 / tolerance;
    let size = 1;
    while (size < n * 2) size <<= 1;
    const mask = size - 1,
      table = new Int32Array(size).fill(-1);
    const q = new Float64Array(n * 3),
      remap = new Uint32Array(n),
      out = new Float32Array(n * 3);
    let count = 0;
    for (let i = 0; i < n; i++) {
      const x = Math.round(soup[i * 3] * scale),
        y = Math.round(soup[i * 3 + 1] * scale),
        z = Math.round(soup[i * 3 + 2] * scale);
      let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & mask;
      for (;;) {
        const v = table[h];
        if (v < 0) {
          table[h] = count;
          q[count * 3] = x;
          q[count * 3 + 1] = y;
          q[count * 3 + 2] = z;
          out[count * 3] = soup[i * 3];
          out[count * 3 + 1] = soup[i * 3 + 1];
          out[count * 3 + 2] = soup[i * 3 + 2];
          remap[i] = count++;
          break;
        }
        if (q[v * 3] === x && q[v * 3 + 1] === y && q[v * 3 + 2] === z) {
          remap[i] = v;
          break;
        }
        h = (h + 1) & mask;
      }
    }
    const positions = out.slice(0, count * 3),
      triangles = n / 3,
      faces = new Uint32Array(triangles * 3),
      sorted = new Uint32Array(triangles * 3),
      faceSize = nextPow2(triangles * 2),
      faceMask = faceSize - 1,
      faceTable = new Int32Array(faceSize).fill(-1);
    let degenerate = 0,
      duplicate = 0,
      kept = 0;
    // A face is a duplicate when an earlier kept face uses the same three vertices in any order.
    for (let f = 0; f < triangles; f++) {
      const a = remap[f * 3],
        b = remap[f * 3 + 1],
        c = remap[f * 3 + 2];
      if (a === b || b === c || c === a) {
        degenerate++;
        continue;
      }
      const s0 = Math.min(a, b, c),
        s2 = Math.max(a, b, c),
        s1 = a + b + c - s0 - s2;
      let h = mix(Math.imul(s0, 0x9e3779b1) ^ Math.imul(s1, 0x85ebca77) ^ Math.imul(s2, 0xc2b2ae3d)) & faceMask,
        dup = false;
      for (;;) {
        const k = faceTable[h];
        if (k < 0) break;
        if (sorted[k * 3] === s0 && sorted[k * 3 + 1] === s1 && sorted[k * 3 + 2] === s2) {
          dup = true;
          break;
        }
        h = (h + 1) & faceMask;
      }
      if (dup) {
        duplicate++;
        continue;
      }
      faceTable[h] = kept;
      sorted[kept * 3] = s0;
      sorted[kept * 3 + 1] = s1;
      sorted[kept * 3 + 2] = s2;
      faces[kept * 3] = a;
      faces[kept * 3 + 1] = b;
      faces[kept * 3 + 2] = c;
      kept++;
    }
    return { positions, indices: faces.slice(0, kept * 3), welded: n - count, degenerate, duplicate };
  }
  // Half-edge groups via a vertex-bucketed table; avoids millions of string keys.
  function edgeTable(indices, vertexCount) {
    const he = indices.length,
      counts = new Uint32Array(vertexCount + 1);
    for (let i = 0; i < he; i++) {
      const a = indices[i],
        b = indices[i - (i % 3) + (((i % 3) + 1) % 3)];
      counts[Math.min(a, b) + 1]++;
    }
    for (let v = 0; v < vertexCount; v++) counts[v + 1] += counts[v];
    const cursor = counts.slice(0, vertexCount),
      hi = new Uint32Array(he),
      id = new Uint32Array(he);
    for (let i = 0; i < he; i++) {
      const a = indices[i],
        b = indices[i - (i % 3) + (((i % 3) + 1) % 3)],
        lo = Math.min(a, b),
        p = cursor[lo]++;
      hi[p] = Math.max(a, b);
      id[p] = i;
    }
    const partner = new Int32Array(he).fill(-1);
    let boundary = 0,
      nonManifold = 0,
      conflicts = 0,
      edges = 0;
    for (let v = 0; v < vertexCount; v++) {
      const s = counts[v],
        e = counts[v + 1];
      for (let i = s; i < e; i++) {
        if (hi[i] === 0xffffffff) continue;
        let group = [id[i]];
        for (let j = i + 1; j < e; j++)
          if (hi[j] === hi[i]) {
            group.push(id[j]);
            hi[j] = 0xffffffff;
          }
        hi[i] = 0xffffffff;
        edges++;
        if (group.length === 1) boundary++;
        else if (group.length > 2) nonManifold++;
        else {
          partner[group[0]] = group[1];
          partner[group[1]] = group[0];
          const d = (h) => indices[h] < indices[h - (h % 3) + (((h % 3) + 1) % 3)];
          if (d(group[0]) === d(group[1])) conflicts++;
        }
      }
    }
    return { partner, boundary, nonManifold, conflicts, edges };
  }
  function signedVolume(positions, indices, faceFilter) {
    let v = 0;
    for (let f = 0; f < indices.length / 3; f++) {
      if (faceFilter && !faceFilter(f)) continue;
      const a = indices[f * 3] * 3,
        b = indices[f * 3 + 1] * 3,
        c = indices[f * 3 + 2] * 3;
      v +=
        positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
        positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
        positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
    }
    return v / 6;
  }
  // Make winding consistent across manifold edges, then point every closed shell outward.
  function fixOrientation(positions, indices) {
    const vc = positions.length / 3,
      faces = indices.length / 3,
      t = edgeTable(indices, vc),
      flip = new Uint8Array(faces),
      comp = new Int32Array(faces).fill(-1);
    let components = 0,
      nonOrientable = 0,
      flippedFaces = 0;
    const dir = (h) => indices[h] < indices[h - (h % 3) + (((h % 3) + 1) % 3)];
    for (let s = 0; s < faces; s++) {
      if (comp[s] >= 0) continue;
      const stack = [s];
      comp[s] = components;
      while (stack.length) {
        const f = stack.pop();
        for (let e = 0; e < 3; e++) {
          const h = f * 3 + e,
            p = t.partner[h];
          if (p < 0) continue;
          const g = (p / 3) | 0,
            need = flip[f] ^ (dir(h) === dir(p) ? 1 : 0);
          if (comp[g] < 0) {
            comp[g] = components;
            flip[g] = need;
            stack.push(g);
          } else if (flip[g] !== need) nonOrientable++;
        }
      }
      components++;
    }
    const out = new Uint32Array(indices);
    for (let f = 0; f < faces; f++)
      if (flip[f]) {
        const b = out[f * 3 + 1];
        out[f * 3 + 1] = out[f * 3 + 2];
        out[f * 3 + 2] = b;
        flippedFaces++;
      }
    const volumes = new Float64Array(components);
    for (let f = 0; f < faces; f++) {
      const a = out[f * 3] * 3,
        b = out[f * 3 + 1] * 3,
        c = out[f * 3 + 2] * 3;
      volumes[comp[f]] +=
        (positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
          positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
          positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c])) /
        6;
    }
    // Nested shells (a separate inner cavity surface) legitimately have negative volume; only flip when the largest shell is inverted.
    let largest = 0;
    for (let i = 1; i < components; i++) if (Math.abs(volumes[i]) > Math.abs(volumes[largest])) largest = i;
    let inverted = false;
    if (components && volumes[largest] < 0) {
      inverted = true;
      for (let f = 0; f < faces; f++) {
        const b = out[f * 3 + 1];
        out[f * 3 + 1] = out[f * 3 + 2];
        out[f * 3 + 2] = b;
      }
    }
    return { indices: out, components, nonOrientable: Math.ceil(nonOrientable / 2), flippedFaces, inverted };
  }
  function analyze(positions, indices) {
    const t = edgeTable(indices, positions.length / 3);
    // Collapsed means under about 0.00000003 mm2 on a 100 mm model; tiny (metres or inches) files scale the limit with them.
    const bb = bounds(positions),
      longest = Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]),
      rel = Number.isFinite(longest) && longest > 0 && longest < 100 ? (longest / 100) ** 4 : 1,
      zeroLimit = 1e-18 * rel;
    let zeroArea = 0;
    for (let f = 0; f < indices.length / 3; f++) {
      const a = indices[f * 3] * 3,
        b = indices[f * 3 + 1] * 3,
        c = indices[f * 3 + 2] * 3,
        ux = positions[b] - positions[a],
        uy = positions[b + 1] - positions[a + 1],
        uz = positions[b + 2] - positions[a + 2],
        vx = positions[c] - positions[a],
        vy = positions[c + 1] - positions[a + 1],
        vz = positions[c + 2] - positions[a + 2],
        nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz < zeroLimit) zeroArea++;
    }
    return {
      triangles: indices.length / 3,
      vertices: positions.length / 3,
      boundary: t.boundary,
      nonManifold: t.nonManifold,
      windingConflicts: t.conflicts,
      zeroArea,
      closed: !t.boundary && !t.nonManifold && !t.conflicts && !zeroArea,
      volume: signedVolume(positions, indices),
    };
  }
  // Full clean-up from raw STL bytes: parse, weld, orient faces consistently, optionally run the existing conservative repair.
  // 0.00001 file units joins corners that differ only by rounding. Files saved in metres or inches are a few units
  // across, where that would also join real corners (0.01 mm apart in a metres file), so tiny models use a
  // tolerance relative to their size instead (what 0.00001 mm is to a 100 mm model). Models 100 units or more across keep the fixed tolerance.
  function weldTolerance(soup) {
    const b = bounds(soup),
      longest = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    return Number.isFinite(longest) && longest > 0 ? Math.min(1e-5, longest * 1e-7) : 1e-5;
  }
  function load(buffer, { repair = false } = {}) {
    const parsed = parseSTL(buffer),
      w = weld(parsed.soup, weldTolerance(parsed.soup));
    if (!w.indices.length) throw fail('Every triangle in this STL is degenerate (zero size). The file cannot be used as a template.', 'EMPTY');
    let positions = w.positions,
      indices = w.indices,
      repairReport = null;
    if (repair) {
      if (!globalThis.MeshRepair) throw fail('Repair is unavailable.');
      const r = MeshRepair.repair(positions, indices);
      positions = r.positions;
      indices = r.indices;
      repairReport = r.report;
    }
    const o = fixOrientation(positions, indices);
    indices = o.indices;
    const report = {
      format: parsed.format,
      sourceTriangles: parsed.triangles,
      welded: w.welded,
      degenerate: w.degenerate,
      duplicate: w.duplicate,
      components: o.components,
      nonOrientable: o.nonOrientable,
      flippedFaces: o.flippedFaces,
      inverted: o.inverted,
      repaired: !!repair,
      repairReport,
      ...analyze(positions, indices),
    };
    return { source: { positions, indices, closed: report.closed }, report };
  }

  // ---------- Orientation ----------
  const upMaps = {
    '+z': (p) => [p[0], p[2], -p[1]],
    '-z': (p) => [p[0], -p[2], p[1]],
    '+y': (p) => [p[0], p[1], p[2]],
    '-y': (p) => [p[0], -p[1], -p[2]],
    '+x': (p) => [-p[1], p[0], p[2]],
    '-x': (p) => [p[1], -p[0], p[2]],
  };
  function bounds(positions) {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3)
      for (let a = 0; a < 3; a++) {
        const v = positions[i + a];
        if (v < lo[a]) lo[a] = v;
        if (v > hi[a]) hi[a] = v;
      }
    return { min: lo, max: hi };
  }
  // STL has no units and is read as millimetres. A model that is implausibly small was almost certainly saved in
  // metres (Blender's default) or inches. Under 1 unit across: metres. Under 8 units: inches (PrusaSlicer asks below
  // 9 mm3 of volume, which misses a whole sleeve saved in inches; nothing that small can carry artwork anyway).
  // Only when the converted model lands at a printable size (5 to 600 mm across), so a part meant to be tiny stays.
  function guessUnits(size) {
    const s = (size || []).map((v) => Math.abs(Number(v) || 0)),
      longest = Math.max(...s, 0),
      fits = (k) => longest * k >= 5 && longest * k <= 600;
    if (!(longest > 0)) return 'mm';
    if (longest < 1 && fits(UNITS.m)) return 'm';
    if (longest < 8 && fits(UNITS.in)) return 'in';
    return 'mm';
  }
  // Size of a binary or ASCII STL without building the mesh. Binary files are scanned in place (no copy), so this
  // adds a few milliseconds even for 2 million triangles; large ASCII files return null (the panel note still warns).
  function quickSize(buffer) {
    try {
      if (ArrayBuffer.isView(buffer)) buffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      const view = new DataView(buffer),
        count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0,
        expected = 84 + count * 50;
      if (count && count <= MAX_TRIANGLES && expected <= buffer.byteLength && buffer.byteLength - expected < 512) {
        for (let f = 0, o = 96; f < count; f++, o += 50)
          for (let k = 0; k < 9; k++) {
            const v = view.getFloat32(o + k * 4, true),
              a = k % 3;
            if (v < lo[a]) lo[a] = v;
            if (v > hi[a]) hi[a] = v;
          }
      } else if (buffer.byteLength <= 20 * 1024 * 1024) {
        const b = bounds(parseSTL(buffer).soup);
        return [0, 1, 2].map((a) => b.max[a] - b.min[a]);
      } else return null;
      const size = [0, 1, 2].map((a) => hi[a] - lo[a]);
      return size.every(Number.isFinite) ? size : null;
    } catch {
      return null;
    }
  }
  function normalizeOrientation(o = {}) {
    return {
      // Imported models keep the file's own orientation by default (Z up, as Cura, PrusaSlicer and Bambu Studio read it).
      // 'auto' (longest side up) and the widest-side-to-front turn are opt-in; saved projects always store both explicitly.
      up: UP_AXES.includes(o.up) ? o.up : '+z',
      turn: TURNS.includes(Number(o.turn)) ? Number(o.turn) : 0,
      units: Object.hasOwn(UNITS, o.units) ? o.units : 'mm',
      autoAlign: o.autoAlign === true,
      raiseOnTexture: o.raiseOnTexture !== false,
    };
  }
  // Principal horizontal direction of the outline: second moments of the cross-section perimeter at three heights,
  // integrated along each cut segment (length-weighted, so triangle density does not bias it). Heights are offset
  // slightly so a slice never passes exactly through a vertex. Returns 0 for near-round outlines, keeping the file's
  // own rotation instead of an arbitrary one.
  function outlineAngle(positions, indices, b) {
    const h = b.max[1] - b.min[1];
    let L = 0,
      sx = 0,
      sz = 0;
    const segs = [];
    for (const t of [0.3013, 0.5007, 0.7019]) {
      const y = b.min[1] + h * t;
      for (let f = 0; f < indices.length; f += 3) {
        const cut = [];
        for (let e = 0; e < 3; e++) {
          const a = indices[f + e] * 3,
            c = indices[f + ((e + 1) % 3)] * 3,
            ya = positions[a + 1],
            yc = positions[c + 1];
          if (ya < y !== yc < y) {
            const k = (y - ya) / (yc - ya);
            cut.push(positions[a] + k * (positions[c] - positions[a]), positions[a + 2] + k * (positions[c + 2] - positions[a + 2]));
          }
        }
        if (cut.length === 4) {
          const l = Math.hypot(cut[2] - cut[0], cut[3] - cut[1]);
          if (l > 0) {
            segs.push(cut, l);
            L += l;
            sx += (l * (cut[0] + cut[2])) / 2;
            sz += (l * (cut[1] + cut[3])) / 2;
          }
        }
      }
    }
    if (!(L > 0)) return 0;
    const mx = sx / L,
      mz = sz / L;
    let xx = 0,
      xz = 0,
      zz = 0;
    for (let i = 0; i < segs.length; i += 2) {
      const [px, pz, qx, qz] = segs[i].map((v, k) => v - (k % 2 ? mz : mx)),
        l = segs[i + 1];
      xx += (l * (px * px + px * qx + qx * qx)) / 3;
      zz += (l * (pz * pz + pz * qz + qz * qz)) / 3;
      xz += (l * (2 * px * pz + px * qz + qx * pz + 2 * qx * qz)) / 6;
    }
    const spread = Math.hypot(xx - zz, 2 * xz) / (xx + zz || 1);
    return spread < 0.05 ? 0 : 0.5 * Math.atan2(2 * xz, xx - zz);
  }
  function orient(source, orientation = {}) {
    const o = normalizeOrientation(orientation),
      src = source.positions,
      b0 = bounds(src),
      ext = b0.max.map((v, a) => v - b0.min[a]);
    let up = o.up;
    if (up === 'auto') {
      const axis = ext[2] >= ext[0] && ext[2] >= ext[1] ? 2 : ext[1] >= ext[0] ? 1 : 0;
      up = '+' + 'xyz'[axis];
    }
    const map = upMaps[up],
      scale = UNITS[o.units],
      n = src.length / 3,
      out = new Float32Array(src.length);
    for (let i = 0; i < n; i++) {
      const p = map([src[i * 3], src[i * 3 + 1], src[i * 3 + 2]]);
      out[i * 3] = p[0] * scale;
      out[i * 3 + 1] = p[1] * scale;
      out[i * 3 + 2] = p[2] * scale;
    }
    let b = bounds(out);
    const cx = (b.min[0] + b.max[0]) / 2,
      cz = (b.min[2] + b.max[2]) / 2;
    let angle = 0;
    if (o.autoAlign) angle = outlineAngle(out, source.indices, b);
    // Rotate the widest horizontal axis to X (front faces +Z), then apply the user's quarter turn.
    const theta = -angle + (o.turn * Math.PI) / 180,
      c = Math.cos(theta),
      s = Math.sin(theta);
    for (let i = 0; i < n; i++) {
      const x = out[i * 3] - cx,
        z = out[i * 3 + 2] - cz;
      out[i * 3] = c * x - s * z;
      out[i * 3 + 2] = s * x + c * z;
    }
    b = bounds(out);
    const ox = (b.min[0] + b.max[0]) / 2,
      oz = (b.min[2] + b.max[2]) / 2,
      oy = b.min[1];
    for (let i = 0; i < n; i++) {
      out[i * 3] -= ox;
      out[i * 3 + 1] -= oy;
      out[i * 3 + 2] -= oz;
    }
    b = bounds(out);
    const height = b.max[1] - b.min[1];
    if (!(height > 0)) throw fail('The model is flat along the chosen up axis. Choose another up axis.', 'FLAT');
    const base = { positions: out, indices: source.indices, height, bounds: b, closed: !!source.closed, orientation: { ...o, resolvedUp: up } };
    base.chart = profile(base);
    return base;
  }
  // Same cylindrical chart as SleeveTemplate.profile, on typed arrays.
  function profile(base) {
    const P = base.positions,
      I = base.indices,
      y = base.height / 2,
      seg = [];
    for (let f = 0; f < I.length; f += 3) {
      const hits = [];
      for (let e = 0; e < 3; e++) {
        const a = I[f + e] * 3,
          b = I[f + ((e + 1) % 3)] * 3;
        if (P[a + 1] < y !== P[b + 1] < y) {
          const t = (y - P[a + 1]) / (P[b + 1] - P[a + 1]);
          hits.push(P[a] + t * (P[b] - P[a]), P[a + 2] + t * (P[b + 2] - P[a + 2]));
        }
      }
      if (hits.length === 4) seg.push(...hits);
    }
    const count = 720,
      radii = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const t = (i / count) * Math.PI * 2,
        dx = Math.cos(t),
        dz = Math.sin(t);
      for (let k = 0; k < seg.length; k += 4) {
        const ax = seg[k],
          az = seg[k + 1],
          ex = seg[k + 2] - ax,
          ez = seg[k + 3] - az,
          det = dx * ez - dz * ex;
        if (Math.abs(det) < 1e-9) continue;
        const r = (ax * ez - az * ex) / det,
          u = (ax * dz - az * dx) / det;
        if (r > 0 && u >= 0 && u <= 1 && r > radii[i]) radii[i] = r;
      }
    }
    let any = false;
    for (let i = 0; i < count; i++) if (radii[i]) any = true;
    if (!any) {
      const r = Math.max(1, Math.hypot(base.bounds.max[0] - base.bounds.min[0], base.bounds.max[2] - base.bounds.min[2]) / 2);
      radii.fill(r);
    }
    for (let i = 0; i < count; i++)
      if (!radii[i]) {
        let a = 1,
          b = 1;
        while (!radii[(i - a + count) % count] && a < count) a++;
        while (!radii[(i + b) % count] && b < count) b++;
        radii[i] = (radii[(i - a + count) % count] * b + radii[(i + b) % count] * a) / (a + b);
      }
    const arcOf = (r) => {
      const arc = new Float32Array(count + 1);
      for (let i = 1; i <= count; i++) {
        const a = ((i - 1) / count) * Math.PI * 2,
          b = (i / count) * Math.PI * 2,
          ra = r[i - 1],
          rb = r[i % count];
        arc[i] = arc[i - 1] + Math.hypot(ra * Math.cos(a) - rb * Math.cos(b), ra * Math.sin(a) - rb * Math.sin(b));
      }
      return arc;
    };
    let arc = arcOf(radii);
    // A textured outside (discs, knurls, ribs) makes the cross-section zigzag: every bump edge adds its height to
    // the arc length, so artwork would be squeezed over bump flanks and a width in mm would cover far too little
    // of the sleeve. Measure along a smooth envelope instead (highs within ~3 mm, then averaged) when the
    // outline is much longer than that envelope. Smooth outlines, corners included, stay on their exact outline.
    const sorted = Float32Array.from(radii).sort(),
      half = Math.max(1, Math.round((3 / Math.max(sorted[count >> 1], 1e-3) / (Math.PI * 2)) * count));
    const spread = new Float32Array(count),
      envelope = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let m = 0;
      for (let d = -half; d <= half; d++) m = Math.max(m, radii[(i + d + count) % count]);
      spread[i] = m;
    }
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let d = -half; d <= half; d++) sum += spread[(i + d + count) % count];
      envelope[i] = sum / (2 * half + 1);
    }
    const smooth = arcOf(envelope);
    if (smooth[count] * 1.1 < arc[count]) return { arc: smooth, radii: envelope, perimeter: smooth[count], textured: true };
    return { arc, radii, perimeter: arc[count] };
  }
  // Vertex clustering for the interactive preview of very dense meshes. Export uses the full mesh.
  function decimate(base, target = DISPLAY_TRIANGLES) {
    const tris = base.indices.length / 3;
    if (tris <= target) return base;
    const ext = base.bounds.max.map((v, a) => v - base.bounds.min[a]);
    let cell = Math.cbrt(ext[0] * ext[1] * ext[2] || 1) / Math.sqrt(target / 2);
    const P = base.positions,
      I = base.indices,
      n = P.length / 3,
      remap = new Uint32Array(n),
      sums = new Float64Array(n * 4),
      out = new Uint32Array(I.length),
      minX = base.bounds.min[0],
      minZ = base.bounds.min[2];
    for (let attempt = 0; attempt < 8; attempt++) {
      // Grid cell (ix, iy, iz) -> cluster id, numbered in first-seen order (as the Map it replaces did).
      let size = nextPow2(Math.min(n, target) * 2),
        keys = new Float64Array(size * 3),
        ids = new Int32Array(size).fill(-1),
        clusters = 0;
      const slot = (x, y, z) => {
        let h = mix(Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (size - 1);
        while (ids[h] >= 0 && (keys[h * 3] !== x || keys[h * 3 + 1] !== y || keys[h * 3 + 2] !== z)) h = (h + 1) & (size - 1);
        return h;
      };
      sums.fill(0);
      for (let i = 0; i < n; i++) {
        const x = Math.floor((P[i * 3] - minX) / cell),
          y = Math.floor(P[i * 3 + 1] / cell),
          z = Math.floor((P[i * 3 + 2] - minZ) / cell);
        let h = slot(x, y, z),
          v = ids[h];
        if (v < 0) {
          if ((clusters + 1) * 2 > size) {
            const oKeys = keys,
              oIds = ids;
            size *= 2;
            keys = new Float64Array(size * 3);
            ids = new Int32Array(size).fill(-1);
            for (let j = 0; j < oIds.length; j++)
              if (oIds[j] >= 0) {
                const g = slot(oKeys[j * 3], oKeys[j * 3 + 1], oKeys[j * 3 + 2]);
                keys[g * 3] = oKeys[j * 3];
                keys[g * 3 + 1] = oKeys[j * 3 + 1];
                keys[g * 3 + 2] = oKeys[j * 3 + 2];
                ids[g] = oIds[j];
              }
            h = slot(x, y, z);
          }
          v = clusters++;
          ids[h] = v;
          keys[h * 3] = x;
          keys[h * 3 + 1] = y;
          keys[h * 3 + 2] = z;
        }
        sums[v * 4] += P[i * 3];
        sums[v * 4 + 1] += P[i * 3 + 1];
        sums[v * 4 + 2] += P[i * 3 + 2];
        sums[v * 4 + 3]++;
        remap[i] = v;
      }
      const positions = new Float32Array(clusters * 3);
      for (let v = 0; v < clusters; v++) for (let a = 0; a < 3; a++) positions[v * 3 + a] = sums[v * 4 + a] / sums[v * 4 + 3];
      let kept = 0;
      for (let f = 0; f < I.length; f += 3) {
        const a = remap[I[f]],
          b = remap[I[f + 1]],
          c = remap[I[f + 2]];
        if (a !== b && b !== c && c !== a) {
          out[kept++] = a;
          out[kept++] = b;
          out[kept++] = c;
        }
      }
      if (kept / 3 <= target * 1.15 || attempt === 7) {
        const d = { ...base, positions, indices: out.slice(0, kept), decimated: true, sourceTriangles: tris };
        d.bounds = bounds(positions);
        return d;
      }
      cell *= Math.sqrt(kept / 3 / target);
    }
  }

  // ---------- Preparation (typed-array port of SleeveTemplate.prepare) ----------
  // Bounding-volume tree over the faces, used only by rayNearest (the wall-thickness rays). The tree shape, node order
  // and box values are the same as the earlier version that used plain arrays; the storage is flat typed arrays, and
  // each leaf's triangle corners are copied next to each other in leaf order ('tri', in the positions' own number
  // type, so every corner value is exactly the same). The rays then read memory in a straight line instead of
  // jumping through order -> indices -> positions for every triangle.
  function buildBVH(P, I) {
    const faces = I.length / 3,
      order = new Uint32Array(faces),
      cent = new Float32Array(faces * 3);
    // Per-face boxes (min and max of the three corners, so a node's box is the same min/max over its corners).
    const fb = new P.constructor(faces * 6);
    for (let f = 0; f < faces; f++) {
      order[f] = f;
      for (let a = 0; a < 3; a++) {
        const x = P[I[f * 3] * 3 + a],
          y = P[I[f * 3 + 1] * 3 + a],
          z = P[I[f * 3 + 2] * 3 + a];
        cent[f * 3 + a] = (x + y + z) / 3;
        let lo = x,
          hi = x;
        if (y < lo) lo = y;
        if (y > hi) hi = y;
        if (z < lo) lo = z;
        if (z > hi) hi = z;
        fb[f * 6 + a] = lo;
        fb[f * 6 + 3 + a] = hi;
      }
    }
    // Leaves hold at most 8 faces and a split halves the range, so every leaf has at least 4 faces (unless the
    // whole mesh has fewer than 9): at most faces / 4 leaves and faces / 2 nodes.
    const cap = (faces >> 1) + 2,
      box = new Float64Array(cap * 6),
      left = new Int32Array(cap),
      right = new Int32Array(cap),
      start = new Uint32Array(cap),
      count = new Uint32Array(cap);
    let nodes = 0;
    const make = (s, e) => {
      const node = nodes++;
      let l0 = Infinity,
        l1 = Infinity,
        l2 = Infinity,
        h0 = -Infinity,
        h1 = -Infinity,
        h2 = -Infinity;
      for (let i = s; i < e; i++) {
        const q = order[i] * 6;
        if (fb[q] < l0) l0 = fb[q];
        if (fb[q + 1] < l1) l1 = fb[q + 1];
        if (fb[q + 2] < l2) l2 = fb[q + 2];
        if (fb[q + 3] > h0) h0 = fb[q + 3];
        if (fb[q + 4] > h1) h1 = fb[q + 4];
        if (fb[q + 5] > h2) h2 = fb[q + 5];
      }
      const b6 = node * 6;
      box[b6] = l0;
      box[b6 + 1] = l1;
      box[b6 + 2] = l2;
      box[b6 + 3] = h0;
      box[b6 + 4] = h1;
      box[b6 + 5] = h2;
      left[node] = -1;
      right[node] = -1;
      start[node] = s;
      count[node] = e - s;
      if (e - s <= 8) return node;
      const ext = [h0 - l0, h1 - l1, h2 - l2],
        axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2,
        m = (s + e) >> 1;
      // quickselect on the centroid axis
      let a = s,
        b = e - 1;
      while (b > a) {
        const pv = cent[order[(a + b) >> 1] * 3 + axis];
        let i = a,
          j = b;
        while (i <= j) {
          while (cent[order[i] * 3 + axis] < pv) i++;
          while (cent[order[j] * 3 + axis] > pv) j--;
          if (i <= j) {
            const t = order[i];
            order[i] = order[j];
            order[j] = t;
            i++;
            j--;
          }
        }
        if (m <= j) b = j;
        else if (m >= i) a = i;
        else break;
      }
      const L = make(s, m),
        R = make(m, e);
      left[node] = L;
      right[node] = R;
      return node;
    };
    make(0, faces);
    const tri = new P.constructor(faces * 9);
    for (let i = 0; i < faces; i++) {
      const f = order[i];
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k] * 3,
          o = i * 9 + k * 3;
        tri[o] = P[v];
        tri[o + 1] = P[v + 1];
        tri[o + 2] = P[v + 2];
      }
    }
    return { nodes, box, left, right, start, count, tri, order, P, I };
  }
  // Nearest hit along a ray, ignoring hits closer than 0.002 mm and stopping at 'limit'. The traversal order (right
  // child first), the box and triangle tests and their arithmetic are exactly those of the earlier version, so every
  // thickness, and every export, is the same (big-model-tests.mjs pins this against a copy of the earlier code).
  // 'roots' lists where the walk starts, in walk order: [0] for the whole tree, or the nodes near a group of rays.
  // Starting below the root only skips box tests of parent nodes, which never change the answer: a parent's box
  // holds its children's, and the box test is monotone in the box bounds and in 'nearest', so whenever a leaf's own
  // test passes, every parent on its path passed when it was tested.
  let rayStack = new Int32Array(256);
  const WHOLE_TREE = new Int32Array(1);
  function traceRay(t, roots, rootCount, ox, oy, oz, dx, dy, dz, limit) {
    let nearest = limit,
      stack = rayStack;
    const box = t.box,
      left = t.left,
      right = t.right,
      start = t.start,
      count = t.count,
      T = t.tri,
      flatX = Math.abs(dx) < 1e-12,
      flatY = Math.abs(dy) < 1e-12,
      flatZ = Math.abs(dz) < 1e-12,
      // Near and far box planes on each axis. For d > 0 the low plane is always the near one ((l - o) / d is
      // monotone in l), so the swap the earlier code did never changes which value is near.
      nx = dx > 0 ? 0 : 3,
      fx = 3 - nx,
      ny = dy > 0 ? 1 : 4,
      fy = 5 - ny,
      nz = dz > 0 ? 2 : 5,
      fz = 7 - nz;
    for (let r = 0; r < rootCount; r++) {
      let top = 0;
      stack[top++] = roots[r];
      while (top) {
        const node = stack[--top],
          b6 = node * 6;
        // Slab test, one axis at a time. A ray parallel to an axis only checks that its origin lies inside that
        // slab (with a small tolerance). Near plane first: once the interval is empty the far plane cannot reopen
        // it, so a miss skips one division.
        let tmin = 0,
          tmax = nearest,
          s;
        if (flatX) {
          if (ox < box[b6] - 1e-7 || ox > box[b6 + 3] + 1e-7) continue;
        } else {
          s = (box[b6 + nx] - ox) / dx;
          if (s > tmin) tmin = s;
          if (tmin > tmax) continue;
          s = (box[b6 + fx] - ox) / dx;
          if (s < tmax) tmax = s;
          if (tmin > tmax) continue;
        }
        if (flatY) {
          if (oy < box[b6 + 1] - 1e-7 || oy > box[b6 + 4] + 1e-7) continue;
        } else {
          s = (box[b6 + ny] - oy) / dy;
          if (s > tmin) tmin = s;
          if (tmin > tmax) continue;
          s = (box[b6 + fy] - oy) / dy;
          if (s < tmax) tmax = s;
          if (tmin > tmax) continue;
        }
        if (flatZ) {
          if (oz < box[b6 + 2] - 1e-7 || oz > box[b6 + 5] + 1e-7) continue;
        } else {
          s = (box[b6 + nz] - oz) / dz;
          if (s > tmin) tmin = s;
          if (tmin > tmax) continue;
          s = (box[b6 + fz] - oz) / dz;
          if (s < tmax) tmax = s;
          if (tmin > tmax) continue;
        }
        const L = left[node];
        if (L >= 0) {
          if (top + 2 > stack.length) {
            const bigger = new Int32Array(stack.length * 2);
            bigger.set(stack);
            stack = rayStack = bigger;
          }
          stack[top++] = L;
          stack[top++] = right[node];
          continue;
        }
        // Moller-Trumbore against each triangle of the leaf (corners read from the tree's contiguous copy).
        for (let k = start[node] * 9, e = k + count[node] * 9; k < e; k += 9) {
          const ax = T[k],
            ay = T[k + 1],
            az = T[k + 2],
            e1x = T[k + 3] - ax,
            e1y = T[k + 4] - ay,
            e1z = T[k + 5] - az,
            e2x = T[k + 6] - ax,
            e2y = T[k + 7] - ay,
            e2z = T[k + 8] - az,
            hx = dy * e2z - dz * e2y,
            hy = dz * e2x - dx * e2z,
            hz = dx * e2y - dy * e2x,
            det = e1x * hx + e1y * hy + e1z * hz;
          if (Math.abs(det) < 1e-10) continue;
          const inv = 1 / det,
            sx = ox - ax,
            sy = oy - ay,
            sz = oz - az,
            u = inv * (sx * hx + sy * hy + sz * hz);
          if (u < -1e-6 || u > 1 + 1e-6) continue;
          const qx = sy * e1z - sz * e1y,
            qy = sz * e1x - sx * e1z,
            qz = sx * e1y - sy * e1x,
            v = inv * (dx * qx + dy * qy + dz * qz);
          if (v < -1e-6 || u + v > 1 + 1e-6) continue;
          const tt = inv * (e2x * qx + e2y * qy + e2z * qz);
          if (tt > 0.002 && tt < nearest) nearest = tt;
        }
      }
    }
    return nearest;
  }
  function rayNearest(t, ox, oy, oz, dx, dy, dz, limit = Infinity) {
    return traceRay(t, WHOLE_TREE, 1, ox, oy, oz, dx, dy, dz, limit);
  }
  // Thickness rays of a closed mesh (all with the same finite limit), many at a time; out[i] gets exactly what
  // rayNearest gives for the ray from point i along -N. The rays are sorted along a Morton curve and taken in groups
  // of neighbours. One walk per group collects the tree nodes about the size of a ray (or leaves) that come within
  // a margin of the box around all the group's ray segments (origin to origin + limit along the ray); each ray then
  // walks only those, in the same order. A node outside that box, by a margin far above rounding error, would fail
  // its box test for every ray of the group, so leaving it out changes nothing. Measured on a 1.3M-triangle model
  // this takes about 40% less time than one walk from the root per ray. onGroup(done) reports progress.
  const RAY_GROUP = 24;
  let groupRoots = new Int32Array(256);
  function rayGroups(t, P, N, list, limit, out, onGroup) {
    const n = list.length,
      box = t.box,
      left = t.left,
      right = t.right;
    if (!n) return;
    if (!(limit > 0 && limit < Infinity)) throw Error('rayGroups needs a finite ray limit');
    let gx0 = Infinity,
      gy0 = Infinity,
      gz0 = Infinity,
      gx1 = -Infinity,
      gy1 = -Infinity,
      gz1 = -Infinity;
    for (let r = 0; r < n; r++) {
      const i = list[r] * 3;
      if (P[i] < gx0) gx0 = P[i];
      if (P[i] > gx1) gx1 = P[i];
      if (P[i + 1] < gy0) gy0 = P[i + 1];
      if (P[i + 1] > gy1) gy1 = P[i + 1];
      if (P[i + 2] < gz0) gz0 = P[i + 2];
      if (P[i + 2] > gz1) gz1 = P[i + 2];
    }
    // Rounding error of a box test is around 1e-16 of the coordinates; the margin is millions of times that.
    const scale = Math.max(Math.abs(gx0), Math.abs(gx1), Math.abs(gy0), Math.abs(gy1), Math.abs(gz0), Math.abs(gz1)) + limit,
      margin = 1e-6 + scale * 1e-9,
      size = limit * 1.5;
    // Morton key of each origin (10 bits per axis) above the ray's place in 'list' (21 bits).
    const spread = (v) => {
      v = (v | (v << 16)) & 0x030000ff;
      v = (v | (v << 8)) & 0x0300f00f;
      v = (v | (v << 4)) & 0x030c30c3;
      return (v | (v << 2)) & 0x09249249;
    };
    const cell = (v, lo, hi) => (hi > lo ? Math.min(1023, Math.max(0, Math.floor(((v - lo) / (hi - lo)) * 1024))) : 0) | 0;
    if (n > 2097152) throw Error('rayGroups: too many rays');
    const keys = new Float64Array(n);
    for (let r = 0; r < n; r++) {
      const i = list[r] * 3;
      keys[r] = ((spread(cell(P[i], gx0, gx1)) | (spread(cell(P[i + 1], gy0, gy1)) << 1) | (spread(cell(P[i + 2], gz0, gz1)) << 2)) >>> 0) * 2097152 + r;
    }
    keys.sort();
    const stack = new Int32Array(256);
    for (let g = 0; g < n; g += RAY_GROUP) {
      const ge = Math.min(n, g + RAY_GROUP);
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (let r = g; r < ge; r++) {
        const i = list[keys[r] % 2097152] * 3;
        for (let e = 0; e < 2; e++) {
          const x = e ? P[i] - N[i] * limit : P[i],
            y = e ? P[i + 1] - N[i + 1] * limit : P[i + 1],
            z = e ? P[i + 2] - N[i + 2] * limit : P[i + 2];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (z < z0) z0 = z;
          if (z > z1) z1 = z;
        }
      }
      x0 -= margin;
      y0 -= margin;
      z0 -= margin;
      x1 += margin;
      y1 += margin;
      z1 += margin;
      // Nodes near the group, in walk order (right child first). A NaN anywhere keeps the node (comparisons with
      // NaN are false), so a malformed ray only loses the shortcut, never a hit.
      let roots = 0,
        top = 0;
      stack[top++] = 0;
      while (top) {
        const node = stack[--top],
          b6 = node * 6;
        if (box[b6 + 3] < x0 || box[b6] > x1 || box[b6 + 4] < y0 || box[b6 + 1] > y1 || box[b6 + 5] < z0 || box[b6 + 2] > z1) continue;
        if (left[node] >= 0 && Math.max(box[b6 + 3] - box[b6], box[b6 + 4] - box[b6 + 1], box[b6 + 5] - box[b6 + 2]) > size) {
          // The tree is at most about 2 log2(faces) deep, far below this stack's size.
          stack[top++] = left[node];
          stack[top++] = right[node];
          continue;
        }
        if (roots === groupRoots.length) {
          const bigger = new Int32Array(roots * 2);
          bigger.set(groupRoots);
          groupRoots = bigger;
        }
        groupRoots[roots++] = node;
      }
      for (let r = g; r < ge; r++) {
        const pi = list[keys[r] % 2097152],
          i = pi * 3;
        out[pi] = traceRay(t, groupRoots, roots, P[i], P[i + 1], P[i + 2], -N[i], -N[i + 1], -N[i + 2], limit);
      }
      if (onGroup) onGroup(ge);
    }
  }
  // Sculpted templates (fabric folds, wrinkles) have small steep patches in the middle of the outer surface. Treated as
  // openings they got the 1.2 mm keep-out band, which bit ragged holes into artwork over them. A patch of non-outer faces
  // that fits in a 3 mm box, is less than 1 mm deep (radially) and does not border the underside is part of the outer
  // surface. Rims, openings, the cavity and the underside are larger; texture bumps (discs, knurling) are deeper, so
  // the textured-template handling still sees their walls.
  function keepSmallFolds(P, I, outer) {
    const faces = I.length / 3,
      first = pairTable(faces * 2),
      parent = new Int32Array(faces).map((_, i) => i),
      nearBottom = new Set(),
      box = new Map();
    let added = 0;
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const pairs = [];
    for (let f = 0; f < faces; f++)
      for (let e = 0; e < 3; e++) {
        const a = I[f * 3 + e],
          b = I[f * 3 + ((e + 1) % 3)],
          o = first.get(a, b);
        if (o < 0) first.set(a, b, f);
        else pairs.push(f, o);
      }
    for (let k = 0; k < pairs.length; k += 2) {
      const f = pairs[k],
        o = pairs[k + 1];
      if (outer[f] === 0 && outer[o] === 0) parent[find(f)] = find(o);
    }
    for (let k = 0; k < pairs.length; k += 2) {
      const f = pairs[k],
        o = pairs[k + 1];
      if (outer[f] === 0 && outer[o] === 2) nearBottom.add(find(f));
      if (outer[o] === 0 && outer[f] === 2) nearBottom.add(find(o));
    }
    const area = new Float64Array(faces),
      radial = new Map();
    for (let f = 0; f < faces; f++) {
      if (outer[f] !== 0) continue;
      const r = find(f);
      let bb = box.get(r);
      if (!bb) {
        bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        box.set(r, bb);
      }
      let rr = radial.get(r);
      if (!rr) {
        rr = [Infinity, -Infinity];
        radial.set(r, rr);
      }
      for (let j = 0; j < 3; j++) {
        const v = I[f * 3 + j] * 3;
        for (let c = 0; c < 3; c++) {
          bb[c] = Math.min(bb[c], P[v + c]);
          bb[c + 3] = Math.max(bb[c + 3], P[v + c]);
        }
        const q = Math.hypot(P[v], P[v + 2]);
        rr[0] = Math.min(rr[0], q);
        rr[1] = Math.max(rr[1], q);
      }
      const a = I[f * 3] * 3,
        c = I[f * 3 + 1] * 3,
        d = I[f * 3 + 2] * 3,
        ux = P[c] - P[a],
        uy = P[c + 1] - P[a + 1],
        uz = P[c + 2] - P[a + 2],
        vx = P[d] - P[a],
        vy = P[d + 1] - P[a + 1],
        vz = P[d + 2] - P[a + 2];
      area[f] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    const small = new Set();
    for (const [r, bb] of box) {
      const [lo, hi] = radial.get(r);
      if (!nearBottom.has(r) && bb[3] - bb[0] < 3 && bb[4] - bb[1] < 3 && bb[5] - bb[2] < 3 && hi - lo < 1) small.add(r);
    }
    for (let f = 0; f < faces; f++) {
      if (outer[f] !== 0) continue;
      const r = find(f);
      if (small.has(r)) {
        outer[f] = 1;
        added += area[f];
      }
    }
    return added;
  }
  function classify(P, I) {
    const faces = I.length / 3,
      outer = new Uint8Array(faces),
      fn = new Float32Array(faces * 3);
    let outerArea = 0;
    for (let f = 0; f < faces; f++) {
      const a = I[f * 3] * 3,
        b = I[f * 3 + 1] * 3,
        c = I[f * 3 + 2] * 3,
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const area = Math.hypot(nx, ny, nz);
      if (area > 1e-12) {
        nx /= area;
        ny /= area;
        nz /= area;
      } else nx = ny = nz = 0;
      fn[f * 3] = nx;
      fn[f * 3 + 1] = ny;
      fn[f * 3 + 2] = nz;
      let rx = P[a] + P[b] + P[c],
        rz = P[a + 2] + P[b + 2] + P[c + 2];
      const rl = Math.hypot(rx, rz);
      if (rl > 1e-12) {
        rx /= rl;
        rz /= rl;
      } else rx = rz = 0;
      // 1 = outward-facing side, 2 = flat face inside the bottom band (underside or inside floor).
      const o =
        nx * rx + nz * rz > 0.25 && Math.abs(ny) < 0.78
          ? 1
          : Math.abs(ny) > 0.95 && P[a + 1] < BOTTOM_BAND && P[b + 1] < BOTTOM_BAND && P[c + 1] < BOTTOM_BAND
            ? 2
            : 0;
      outer[f] = o;
      if (o) outerArea += area / 2;
    }
    outerArea += keepSmallFolds(P, I, outer);
    return { outer, fn, outerArea };
  }
  // Pick the finest spacing (not below the quality minimum) whose predicted refinement fits the
  // triangle target. Longest-edge bisection yields about 22 triangles per spacing² of refined area
  // (calibrated on the built-in model); faces already shorter than the spacing are not refined, so dense
  // inputs are charged only for their existing triangles. The estimate is optimistic for long slivers;
  // prepare() backs off to coarser spacing if the real refinement overflows its budget.
  function chooseSpacing(base, quality) {
    const P = base.positions,
      I = base.indices,
      { outer } = classify(P, I),
      min = quality === 'print' ? 0.5 : 1.1,
      target = quality === 'print' ? 1200000 : 300000,
      faces = I.length / 3;
    const area = [],
      longest = [];
    for (let f = 0; f < faces; f++) {
      if (!outer[f]) continue;
      let l = 0;
      const a = I[f * 3] * 3,
        b = I[f * 3 + 1] * 3,
        c = I[f * 3 + 2] * 3;
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ])
        l = Math.max(l, (P[x] - P[y]) ** 2 + (P[x + 1] - P[y + 1]) ** 2 + (P[x + 2] - P[y + 2]) ** 2);
      const ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      area.push(Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2);
      longest.push(Math.sqrt(l));
    }
    const predicted = (s) => {
      let t = faces;
      for (let i = 0; i < area.length; i++) if (longest[i] > s) t += Math.max(0, (22 * area[i]) / (s * s) - 1);
      return t;
    };
    let s = min;
    while (predicted(s) > Math.max(target, faces * 1.3) && s < 1000) s *= 1.15;
    return s;
  }
  // ---------- Underside remeshing ----------
  // CAD exporters often triangulate flat bottoms as fans of long, thin triangles. Longest-edge bisection of a fan
  // cascades (every split forces its neighbours to split) and can add over a million vertices, so on dense
  // templates the budget fallback used to leave the bottom with no interior vertices and bottom logos could not
  // be formed. Instead, each planar underside patch gets new interior points on a hexagonal grid at spacing h,
  // inserted into the existing triangulation with Lawson flips (constrained Delaunay insertion). Only interior
  // edges are ever flipped and every point lies strictly inside the patch, so the patch boundary - and the edges
  // shared with the walls - are untouched and the mesh stays watertight. Non-planar or irregular patches are
  // left exactly as they were.
  const PLANE_TOL = 2e-3,
    MAX_UNDERSIDE_POINTS = 150000;
  function remeshUnderside(base, h, maxNew = MAX_UNDERSIDE_POINTS) {
    if (!(h > 0 && Number.isFinite(h)) || maxNew < 1) return { base, added: 0 };
    const P = base.positions,
      I = base.indices,
      faces = I.length / 3,
      { outer, fn } = classify(P, I);
    const key = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a),
      edgeFaces = new Map();
    for (let f = 0; f < faces; f++)
      if (outer[f] === 2)
        for (let e = 0; e < 3; e++) {
          const k = key(I[f * 3 + e], I[f * 3 + ((e + 1) % 3)]),
            list = edgeFaces.get(k);
          if (list) list.push(f);
          else edgeFaces.set(k, [f]);
        }
    if (!edgeFaces.size) return { base, added: 0 };
    // Group underside faces into patches that share edges and face the same way (within about 1 degree).
    const patchOf = new Int32Array(faces).fill(-1),
      patches = [];
    for (let f = 0; f < faces; f++) {
      if (outer[f] !== 2 || patchOf[f] >= 0) continue;
      const list = [f],
        id = patches.length;
      patchOf[f] = id;
      for (let q = 0; q < list.length; q++) {
        const g = list[q];
        for (let e = 0; e < 3; e++) {
          const shared = edgeFaces.get(key(I[g * 3 + e], I[g * 3 + ((e + 1) % 3)]));
          if (shared.length !== 2) continue;
          const o = shared[0] === g ? shared[1] : shared[0];
          if (patchOf[o] < 0 && fn[g * 3] * fn[o * 3] + fn[g * 3 + 1] * fn[o * 3 + 1] + fn[g * 3 + 2] * fn[o * 3 + 2] > 0.9998) {
            patchOf[o] = id;
            list.push(o);
          }
        }
      }
      patches.push(list);
    }
    const newPos = [],
      newFaces = new Map();
    let nextVertex = P.length / 3,
      budget = maxNew;
    // Largest patches first, so the budget goes where a logo is most likely to sit.
    const areaOf = (f) => {
      const a = I[f * 3] * 3,
        b = I[f * 3 + 1] * 3,
        c = I[f * 3 + 2] * 3;
      return Math.abs((P[b] - P[a]) * (P[c + 2] - P[a + 2]) - (P[c] - P[a]) * (P[b + 2] - P[a + 2])) / 2;
    };
    const sized = patches.map((list, id) => ({ id, list, area: list.reduce((s, f) => s + areaOf(f), 0) })).sort((x, y) => y.area - x.area);
    for (const patch of sized) {
      if (patch.area < 4 * h * h || budget < 1) continue;
      const r = remeshPatch(P, I, patch.list, edgeFaces, key, h, budget, nextVertex);
      if (!r) continue;
      for (let i = 0; i < r.positions.length; i++) newPos.push(r.positions[i]);
      nextVertex += r.positions.length / 3;
      budget -= r.positions.length / 3;
      newFaces.set(patch.id, r.indices);
    }
    if (!newFaces.size) return { base, added: 0 };
    const out = [];
    for (let f = 0; f < faces; f++) {
      const id = patchOf[f];
      if (id >= 0 && newFaces.has(id)) continue;
      out.push(I[f * 3], I[f * 3 + 1], I[f * 3 + 2]);
    }
    for (const tris of newFaces.values()) for (let i = 0; i < tris.length; i++) out.push(tris[i]);
    const positions = new Float32Array(P.length + newPos.length);
    positions.set(P);
    positions.set(newPos, P.length);
    return { base: { ...base, positions, indices: Uint32Array.from(out) }, added: newPos.length / 3 };
  }
  // Returns {positions,indices} for one patch, or null when the patch is not a clean planar triangulation.
  function remeshPatch(P, I, list, edgeFaces, key, h, maxNew, firstVertex) {
    // Plane from the area-weighted normal and centroid; every vertex must lie on it.
    let nx = 0,
      ny = 0,
      nz = 0,
      cx = 0,
      cy = 0,
      cz = 0,
      total = 0;
    for (const f of list) {
      const a = I[f * 3] * 3,
        b = I[f * 3 + 1] * 3,
        c = I[f * 3 + 2] * 3,
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx,
        w = Math.hypot(x, y, z);
      nx += x;
      ny += y;
      nz += z;
      cx += (P[a] + P[b] + P[c]) * w;
      cy += (P[a + 1] + P[b + 1] + P[c + 1]) * w;
      cz += (P[a + 2] + P[b + 2] + P[c + 2]) * w;
      total += w * 3;
    }
    const nl = Math.hypot(nx, ny, nz);
    if (!(nl > 0) || !(total > 0)) return null;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    cx /= total;
    cy /= total;
    cz /= total;
    if (Math.abs(ny) < 0.95) return null;
    // Local triangulation in the x/z projection (one-to-one because |ny| > 0.95), stored counter-clockwise.
    const local = new Map(),
      U = [],
      V = [],
      global = [];
    const vertexOf = (g) => {
      let l = local.get(g);
      if (l === undefined) {
        if (Math.abs(nx * (P[g * 3] - cx) + ny * (P[g * 3 + 1] - cy) + nz * (P[g * 3 + 2] - cz)) > PLANE_TOL) return -1;
        l = U.length;
        local.set(g, l);
        U.push(P[g * 3]);
        V.push(P[g * 3 + 2]);
        global.push(g);
      }
      return l;
    };
    const orient = (a, b, c) => (U[b] - U[a]) * (V[c] - V[a]) - (V[b] - V[a]) * (U[c] - U[a]);
    const tv = [],
      tn = [];
    let sign = 0;
    for (const f of list) {
      const a = vertexOf(I[f * 3]),
        b = vertexOf(I[f * 3 + 1]),
        c = vertexOf(I[f * 3 + 2]);
      if (a < 0 || b < 0 || c < 0) return null;
      const o = orient(a, b, c);
      if (Math.abs(o) < 1e-12) return null;
      const s = o > 0 ? 1 : -1;
      if (!sign) sign = s;
      else if (s !== sign) return null;
      if (sign > 0) tv.push(a, b, c);
      else tv.push(a, c, b);
      tn.push(-1, -1, -1);
    }
    // Neighbours across interior edges; patch boundary edges stay -1 and are never flipped.
    const halfEdges = new Map();
    for (let t = 0; t < list.length; t++)
      for (let e = 0; e < 3; e++) {
        const a = tv[t * 3 + e],
          b = tv[t * 3 + ((e + 1) % 3)];
        if (edgeFaces.get(key(global[a], global[b])).length > 2) return null;
        const k = b * 4294967296 + a,
          other = halfEdges.get(k);
        if (other !== undefined) {
          tn[t * 3 + e] = other >> 2;
          tn[(other >> 2) * 3 + (other & 3)] = t;
        } else {
          if (halfEdges.has(a * 4294967296 + b)) return null;
          halfEdges.set(a * 4294967296 + b, t * 4 + e);
        }
      }
    // Candidate points: hexagonal grid over the patch, offset so points rarely land on axis-aligned CAD edges.
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity,
      area = 0;
    for (let i = 0; i < U.length; i++) {
      minU = Math.min(minU, U[i]);
      maxU = Math.max(maxU, U[i]);
      minV = Math.min(minV, V[i]);
      maxV = Math.max(maxV, V[i]);
    }
    for (let t = 0; t < list.length; t++) area += orient(tv[t * 3], tv[t * 3 + 1], tv[t * 3 + 2]) / 2;
    if ((area * 1.16) / (h * h) > maxNew) h = Math.sqrt((area * 1.16) / maxNew);
    const rowStep = (h * Math.sqrt(3)) / 2;
    // Bucket grid for point location; triangles are (re)registered whenever their corners change.
    let cell = h * 1.5;
    const spanU = maxU - minU,
      spanV = maxV - minV;
    while ((spanU / cell + 1) * (spanV / cell + 1) > 4e6) cell *= 1.5;
    const gw = Math.floor(spanU / cell) + 1,
      gh = Math.floor(spanV / cell) + 1,
      buckets = new Map();
    const register = (t) => {
      const a = tv[t * 3],
        b = tv[t * 3 + 1],
        c = tv[t * 3 + 2],
        v0 = Math.min(V[a], V[b], V[c]),
        v1 = Math.max(V[a], V[b], V[c]);
      const r0 = Math.max(0, Math.floor((v0 - minV) / cell)),
        r1 = Math.min(gh - 1, Math.floor((v1 - minV) / cell));
      for (let row = r0; row <= r1; row++) {
        const lo = Math.max(v0, minV + row * cell),
          hi = Math.min(v1, minV + (row + 1) * cell);
        let u0 = Infinity,
          u1 = -Infinity;
        // u-range of the triangle inside this row's slab: corners in the slab plus edge crossings of its borders.
        for (let e = 0; e < 3; e++) {
          const p = e === 0 ? a : e === 1 ? b : c,
            q = e === 0 ? b : e === 1 ? c : a;
          if (V[p] >= lo && V[p] <= hi) {
            if (U[p] < u0) u0 = U[p];
            if (U[p] > u1) u1 = U[p];
          }
          for (let side = 0; side < 2; side++) {
            const y = side ? hi : lo;
            if ((V[p] - y) * (V[q] - y) < 0) {
              const u = U[p] + ((U[q] - U[p]) * (y - V[p])) / (V[q] - V[p]);
              if (u < u0) u0 = u;
              if (u > u1) u1 = u;
            }
          }
        }
        if (u0 > u1) continue;
        const c0 = Math.max(0, Math.floor((u0 - minU) / cell)),
          c1 = Math.min(gw - 1, Math.floor((u1 - minU) / cell));
        for (let col = c0; col <= c1; col++) {
          const k = row * gw + col,
            b2 = buckets.get(k);
          if (b2) b2.push(t);
          else buckets.set(k, [t]);
        }
      }
    };
    for (let t = 0; t < list.length; t++) register(t);
    const locate = (u, v) => {
      const k = Math.floor((v - minV) / cell) * gw + Math.floor((u - minU) / cell),
        cand = buckets.get(k);
      if (!cand) return -1;
      for (let i = cand.length - 1; i >= 0; i--) {
        const t = cand[i],
          a = tv[t * 3],
          b = tv[t * 3 + 1],
          c = tv[t * 3 + 2],
          area2 = orient(a, b, c);
        const w0 = ((U[b] - u) * (V[c] - v) - (V[b] - v) * (U[c] - u)) / area2,
          w1 = ((U[c] - u) * (V[a] - v) - (V[c] - v) * (U[a] - u)) / area2,
          w2 = 1 - w0 - w1;
        if (w0 > 1e-9 && w1 > 1e-9 && w2 > 1e-9) return t;
      }
      return -1;
    };
    const segDist = (u, v, a, b) => {
      const dx = U[b] - U[a],
        dy = V[b] - V[a],
        l = dx * dx + dy * dy,
        s = l ? Math.max(0, Math.min(1, ((u - U[a]) * dx + (v - V[a]) * dy) / l)) : 0;
      return Math.hypot(u - U[a] - s * dx, v - V[a] - s * dy);
    };
    // d inside the circumcircle of counter-clockwise (a,b,c), with a small margin so near-cocircular grids terminate.
    const inCircle = (a, b, c, d) => {
      const ax = U[a] - U[d],
        ay = V[a] - V[d],
        bx = U[b] - U[d],
        by = V[b] - V[d],
        qx = U[c] - U[d],
        qy = V[c] - V[d];
      return (
        (ax * ax + ay * ay) * (bx * qy - qx * by) - (bx * bx + by * by) * (ax * qy - qx * ay) + (qx * qx + qy * qy) * (ax * by - bx * ay) >
        1e-10 * h * h * h * h
      );
    };
    const setNeighbor = (t, from, to) => {
      if (t < 0) return;
      for (let e = 0; e < 3; e++)
        if (tn[t * 3 + e] === from) {
          tn[t * 3 + e] = to;
          return;
        }
    };
    let flips = 0;
    const touched = new Set(),
      flipLimit = 64 * (maxNew + list.length);
    // Triangles created by insertion keep the new point at corner 2, so edge 0 is the edge to legalize.
    const legalize = (t0) => {
      const stack = [t0];
      while (stack.length) {
        const t = stack.pop(),
          u = tn[t * 3];
        if (u < 0) continue;
        const x = tv[t * 3],
          y = tv[t * 3 + 1],
          p = tv[t * 3 + 2];
        let j = 0;
        while (j < 3 && tn[u * 3 + j] !== t) j++;
        if (j === 3) continue;
        const q = tv[u * 3 + ((j + 2) % 3)];
        if (!inCircle(x, y, p, q)) continue;
        if (orient(x, q, p) <= 0 || orient(q, y, p) <= 0) continue;
        if (++flips > flipLimit) throw fail('flip limit', 'REMESH');
        const A = tn[u * 3 + ((j + 1) % 3)],
          B = tn[u * 3 + ((j + 2) % 3)],
          C = tn[t * 3 + 1],
          D = tn[t * 3 + 2];
        // t=(x,y,p) and u=(y,x,q) become t=(x,q,p) and u=(q,y,p).
        tv[t * 3] = x;
        tv[t * 3 + 1] = q;
        tv[t * 3 + 2] = p;
        tn[t * 3] = A;
        tn[t * 3 + 1] = u;
        tn[t * 3 + 2] = D;
        tv[u * 3] = q;
        tv[u * 3 + 1] = y;
        tv[u * 3 + 2] = p;
        tn[u * 3] = B;
        tn[u * 3 + 1] = C;
        tn[u * 3 + 2] = t;
        setNeighbor(A, u, t);
        setNeighbor(C, t, u);
        touched.add(t);
        touched.add(u);
        stack.push(t, u);
      }
    };
    const minGap = h * 0.5;
    let added = 0;
    // Keep new points away from the patch boundary: at least half a spacing, and 0.9x the boundary edge's length,
    // so the triangle on a boundary edge never has that edge as its longest. Otherwise refinement would split
    // the boundary edge first and cut the neighbouring wall triangles into long slivers.
    const guard = new Map(),
      gr = [];
    for (let t = 0; t < list.length; t++)
      for (let e = 0; e < 3; e++) {
        if (tn[t * 3 + e] >= 0) continue;
        const a = tv[t * 3 + e],
          b = tv[t * 3 + ((e + 1) % 3)],
          r = Math.max(minGap, 0.9 * Math.hypot(U[b] - U[a], V[b] - V[a])),
          id = gr.length / 3;
        gr.push(a, b, r);
        const c0 = Math.max(0, Math.floor((Math.min(U[a], U[b]) - r - minU) / cell)),
          c1 = Math.min(gw - 1, Math.floor((Math.max(U[a], U[b]) + r - minU) / cell)),
          r0 = Math.max(0, Math.floor((Math.min(V[a], V[b]) - r - minV) / cell)),
          r1 = Math.min(gh - 1, Math.floor((Math.max(V[a], V[b]) + r - minV) / cell));
        for (let row = r0; row <= r1; row++)
          for (let col = c0; col <= c1; col++) {
            const k = row * gw + col,
              g = guard.get(k);
            if (g) g.push(id);
            else guard.set(k, [id]);
          }
      }
    const nearBoundary = (u, v) => {
      const g = guard.get(Math.floor((v - minV) / cell) * gw + Math.floor((u - minU) / cell));
      if (g) for (const id of g) if (segDist(u, v, gr[id * 3], gr[id * 3 + 1]) < gr[id * 3 + 2]) return true;
      return false;
    };
    try {
      // Coarse-to-fine order (every 16th grid point first, then 8th, ...): triangles shrink quickly, so few
      // long triangles are re-registered, and a point budget that runs out still leaves even coverage.
      const cand = [],
        level = (i, j) => {
          let l = 0;
          while (l < 4 && !((i | j) & ((2 << l) - 1))) l++;
          return l;
        };
      for (let row = 0, v = minV + h * 0.377; v < maxV; row++, v += rowStep)
        for (let col = 0, u = minU + h * 0.123 + (row & 1 ? h / 2 : 0); u < maxU; col++, u += h) {
          // A small deterministic jitter keeps grid rows from lying exactly on edges between earlier grid points.
          const j1 = Math.sin(row * 12.9898 + col * 78.233) * 43758.5453,
            j2 = Math.sin(row * 39.346 + col * 11.135) * 24634.6345;
          cand.push(level(row, col), u + (j1 - Math.floor(j1) - 0.5) * h * 0.1, v + (j2 - Math.floor(j2) - 0.5) * h * 0.1);
        }
      const order = Array.from({ length: cand.length / 3 }, (_, i) => i).sort((x, y) => cand[y * 3] - cand[x * 3] || x - y);
      for (const ci of order) {
        if (added >= maxNew) break;
        const u = cand[ci * 3 + 1],
          v = cand[ci * 3 + 2];
        const t = locate(u, v);
        if (t < 0) continue;
        const a = tv[t * 3],
          b = tv[t * 3 + 1],
          c = tv[t * 3 + 2];
        if (Math.hypot(u - U[a], v - V[a]) < minGap || Math.hypot(u - U[b], v - V[b]) < minGap || Math.hypot(u - U[c], v - V[c]) < minGap) continue;
        if (nearBoundary(u, v)) continue;
        const p = U.length;
        U.push(u);
        V.push(v);
        added++;
        const n0 = tn[t * 3],
          n1 = tn[t * 3 + 1],
          n2 = tn[t * 3 + 2],
          t1 = tv.length / 3,
          t2 = t1 + 1;
        tv[t * 3] = a;
        tv[t * 3 + 1] = b;
        tv[t * 3 + 2] = p;
        tn[t * 3] = n0;
        tn[t * 3 + 1] = t1;
        tn[t * 3 + 2] = t2;
        tv.push(b, c, p, c, a, p);
        tn.push(n1, t2, t, n2, t, t1);
        setNeighbor(n1, t, t1);
        setNeighbor(n2, t, t2);
        touched.add(t);
        touched.add(t1);
        touched.add(t2);
        legalize(t);
        legalize(t1);
        legalize(t2);
        // Register each changed triangle once, with its final corners, before the next point is located.
        for (const x of touched) register(x);
        touched.clear();
      }
    } catch (e) {
      if (e.code === 'REMESH') return null;
      throw e;
    }
    if (!added) return null;
    const positions = new Float32Array(added * 3),
      base = U.length - added;
    for (let i = 0; i < added; i++) {
      const u = U[base + i],
        v = V[base + i];
      positions[i * 3] = u;
      positions[i * 3 + 1] = cy - (nx * (u - cx) + nz * (v - cz)) / ny;
      positions[i * 3 + 2] = v;
    }
    const toGlobal = (l) => (l < base ? global[l] : firstVertex + l - base),
      indices = new Uint32Array(tv.length);
    for (let t = 0; t < tv.length / 3; t++) {
      const a = toGlobal(tv[t * 3]),
        b = toGlobal(tv[t * 3 + 1]),
        c = toGlobal(tv[t * 3 + 2]);
      indices[t * 3] = a;
      if (sign > 0) {
        indices[t * 3 + 1] = b;
        indices[t * 3 + 2] = c;
      } else {
        indices[t * 3 + 1] = c;
        indices[t * 3 + 2] = b;
      }
    }
    return { positions, indices };
  }
  // Budget: 900k vertices, or the input plus 400k for already-dense meshes, capped at 1.1M so sharp-edge
  // export (1.4M-vertex limit) keeps room for contours. If full refinement overflows after coarser retries
  // (or the input alone is near the budget), only faces that are large in both directions are refined, so long
  // slivers are not multiplied. The last resort is the unrefined surface. Every attempt first remeshes flat
  // undersides (remeshUnderside), which keeps bottom branding possible even on the fallbacks.
  function prepare(base, { spacing, quality = 'preview', onProgress = () => {}, maxPoints } = {}) {
    if (!spacing) spacing = chooseSpacing(base, quality);
    const vertices = base.positions.length / 3,
      budget = maxPoints || Math.min(1100000, Math.max(900000, vertices + 400000)),
      first = spacing;
    const retry = (e, s) => {
      if (e.code !== 'DETAIL') throw e;
      onProgress('Mesh too dense at this spacing; retrying at ' + s.toFixed(2) + ' mm');
    };
    for (let attempt = 0; attempt < 4 && vertices < budget * 0.9; attempt++) {
      try {
        return prepareAt(base, spacing, onProgress, budget);
      } catch (e) {
        spacing *= 1.4;
        retry(e, spacing);
      }
    }
    spacing = first;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        return prepareAt(base, spacing, onProgress, budget, spacing * spacing);
      } catch (e) {
        spacing *= 1.4;
        retry(e, spacing);
      }
    }
    onProgress('Using the original triangles without refinement');
    return prepareAt(base, Infinity, onProgress, Infinity, 0, first, Math.max(0, Math.min(60000, budget - vertices)));
  }
  // Splitting the thin strips CAD exports use for gently curved faces leaves split points a few microns apart.
  // Edges shorter than SHORT_EDGE between outer faces are collapsed (surface moves at most half of that), as long
  // as the mesh stays manifold and no face turns over. Unused points are removed afterwards.
  const SHORT_EDGE = 0.02;
  function collapseShort(P, N, tris, tags, nPts, minLen) {
    const nf = tris.length / 3,
      faces = Array.from({ length: nPts }, () => []),
      dead = new Uint8Array(nf),
      gone = new Uint8Array(nPts),
      min2 = minLen * minLen;
    for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) faces[tris[f * 3 + k]].push(f);
    const d2 = (a, b) => (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
    const normal = (f, from, to, o) => {
      const v = [0, 1, 2].map((k) => {
        const i = tris[f * 3 + k];
        return i === from ? to : i;
      });
      const a = v[0] * 3,
        b = v[1] * 3,
        c = v[2] * 3,
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      o[0] = uy * vz - uz * vy;
      o[1] = uz * vx - ux * vz;
      o[2] = ux * vy - uy * vx;
      return o;
    };
    const n0 = [0, 0, 0],
      n1 = [0, 0, 0];
    let collapsed = 0;
    for (let f = 0; f < nf; f++) {
      if (dead[f] || !tags[f]) continue;
      for (let e = 0; e < 3; e++) {
        const u = tris[f * 3 + e],
          v = tris[f * 3 + ((e + 1) % 3)];
        if (d2(u, v) >= min2) continue;
        const fu = faces[u],
          fv = faces[v];
        if (fu.some((g) => !tags[g]) || fv.some((g) => !tags[g])) continue;
        // Link condition: u and v share exactly the two faces on the edge's neighbours.
        const nu = new Set();
        for (const g of fu) for (let k = 0; k < 3; k++) nu.add(tris[g * 3 + k]);
        let common = 0;
        const nv = new Set();
        for (const g of fv)
          for (let k = 0; k < 3; k++) {
            const w = tris[g * 3 + k];
            if (w !== u && w !== v && !nv.has(w)) {
              nv.add(w);
              if (nu.has(w)) common++;
            }
          }
        const shared = fu.filter((g) => fv.includes(g));
        if (common !== 2 || shared.length !== 2) continue;
        // u moves onto v: every remaining face of u must keep facing the same way.
        let ok = true;
        for (const g of fu) {
          if (shared.includes(g)) continue;
          normal(g, -1, -1, n0);
          normal(g, u, v, n1);
          const l0 = Math.hypot(...n0),
            l1 = Math.hypot(...n1);
          if (!(l1 > 1e-14) || n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.5 * l0 * l1) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (const g of shared) {
          dead[g] = 1;
          for (let k = 0; k < 3; k++) {
            const w = tris[g * 3 + k];
            if (w !== u) {
              const l = faces[w],
                i = l.indexOf(g);
              if (i >= 0) l.splice(i, 1);
            }
          }
        }
        for (const g of fu) {
          if (dead[g]) continue;
          for (let k = 0; k < 3; k++) if (tris[g * 3 + k] === u) tris[g * 3 + k] = v;
          fv.push(g);
        }
        faces[u] = [];
        gone[u] = 1;
        collapsed++;
        break;
      }
    }
    if (!collapsed) return { tris, tags, nPts };
    const map = new Int32Array(nPts);
    let m = 0;
    for (let i = 0; i < nPts; i++) {
      if (gone[i]) {
        map[i] = -1;
        continue;
      }
      map[i] = m;
      if (m !== i)
        for (let a = 0; a < 3; a++) {
          P[m * 3 + a] = P[i * 3 + a];
          N[m * 3 + a] = N[i * 3 + a];
        }
      m++;
    }
    const live = nf - dead.reduce((s, x) => s + x, 0),
      outT = new Uint32Array(live * 3),
      outTags = new Uint8Array(live);
    let t = 0;
    for (let f = 0; f < nf; f++) {
      if (dead[f]) continue;
      for (let k = 0; k < 3; k++) outT[t * 3 + k] = map[tris[f * 3 + k]];
      outTags[t++] = tags[f];
    }
    return { tris: outT, tags: outTags, nPts: m };
  }
  // Longest-edge splitting cuts long CAD triangles (and their neighbours, to stay conforming) into needle
  // triangles whose corners are nearly in line. Relief moves those corners by slightly different amounts, which
  // flips the needles over: dark speckles in the preview and self-intersections in the export. Flipping the shared
  // edge of two (nearly) coplanar triangles moves the surface by at most FLAT_TOL (2 µm, far below print resolution),
  // so needles are flipped into fat triangles. Only faces worse than TIDY_BELOW start the search.
  const FLAT_TOL = 0.002,
    TIDY_BELOW = 0.3;
  function tidyFlat(P, tris, tags) {
    // opp[h]: the half-edge on the other side of half-edge h (face*3+slot, slot k runs corner k -> k+1), or -1.
    const nf = tris.length / 3,
      opp = new Int32Array(nf * 3).fill(-1),
      open = new Map();
    for (let h = 0; h < nf * 3; h++) {
      const a = tris[h],
        b = tris[h - (h % 3) + (((h % 3) + 1) % 3)],
        k = a < b ? a * 4294967296 + b : b * 4294967296 + a,
        o = open.get(k);
      if (o === undefined) open.set(k, h);
      else {
        opp[h] = o;
        opp[o] = h;
        open.delete(k);
      }
    }
    open.clear();
    const cross = (a, b, c, o) => {
      const ux = P[b * 3] - P[a * 3],
        uy = P[b * 3 + 1] - P[a * 3 + 1],
        uz = P[b * 3 + 2] - P[a * 3 + 2],
        vx = P[c * 3] - P[a * 3],
        vy = P[c * 3 + 1] - P[a * 3 + 1],
        vz = P[c * 3 + 2] - P[a * 3 + 2];
      o[0] = uy * vz - uz * vy;
      o[1] = uz * vx - ux * vz;
      o[2] = ux * vy - uy * vx;
      return o;
    };
    const d2 = (a, b) => (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
    const n1 = [0, 0, 0],
      n2 = [0, 0, 0],
      m1 = [0, 0, 0],
      m2 = [0, 0, 0];
    // Shape quality: 1 for equilateral, 0 for a degenerate triangle.
    const quality = (a, b, c, n) => {
      const s = d2(a, b) + d2(b, c) + d2(c, a);
      return s > 0 ? (2 * Math.sqrt(3) * Math.hypot(n[0], n[1], n[2])) / s : 0;
    };
    // True if c and d already share an edge (walks the closed fan of faces around c; open fans count as "yes").
    const linked = (f, k, c, d) => {
      let F = f,
        K = k;
      for (let n = 0; n < 256; n++) {
        if (tris[F * 3 + ((K + 1) % 3)] === d || tris[F * 3 + ((K + 2) % 3)] === d) return true;
        const h = opp[F * 3 + ((K + 2) % 3)];
        if (h < 0) return true;
        F = (h / 3) | 0;
        K = h % 3;
        if (F === f) return false;
      }
      return true;
    };
    let queue = [];
    for (let f = 0; f < nf; f++)
      if (tags[f] && quality(tris[f * 3], tris[f * 3 + 1], tris[f * 3 + 2], cross(tris[f * 3], tris[f * 3 + 1], tris[f * 3 + 2], n1)) < TIDY_BELOW)
        queue.push(f * 3, f * 3 + 1, f * 3 + 2);
    for (let round = 0; round < 8 && queue.length; round++) {
      const next = [];
      for (const h of queue) {
        const o = opp[h];
        if (o < 0) continue;
        const f = (h / 3) | 0,
          e = h % 3,
          g = (o / 3) | 0,
          j = o % 3;
        if (g === f || tags[g] !== tags[f]) continue;
        const a = tris[f * 3 + e],
          b = tris[f * 3 + ((e + 1) % 3)],
          c = tris[f * 3 + ((e + 2) % 3)],
          d = tris[g * 3 + ((j + 2) % 3)];
        if (c === d) continue;
        cross(a, b, c, n1);
        cross(b, a, d, n2);
        cross(c, a, d, m1);
        cross(d, b, c, m2);
        const l1 = Math.hypot(m1[0], m1[1], m1[2]),
          l2 = Math.hypot(m2[0], m2[1], m2[2]);
        if (!(l1 > 0 && l2 > 0)) continue;
        // The four corners must be coplanar within FLAT_TOL (tetrahedron height over the smaller new triangle).
        const vol = Math.abs((P[d * 3] - P[a * 3]) * n1[0] + (P[d * 3 + 1] - P[a * 3 + 1]) * n1[1] + (P[d * 3 + 2] - P[a * 3 + 2]) * n1[2]);
        if (vol > FLAT_TOL * Math.min(l1, l2)) continue;
        // New triangles must face the same way as the pair they replace.
        const sx = n1[0] + n2[0],
          sy = n1[1] + n2[1],
          sz = n1[2] + n2[2];
        if (m1[0] * sx + m1[1] * sy + m1[2] * sz <= 0 || m2[0] * sx + m2[1] * sy + m2[2] * sz <= 0) continue;
        if (Math.min(quality(c, a, d, m1), quality(d, b, c, m2)) <= Math.min(quality(a, b, c, n1), quality(b, a, d, n2)) * 1.001 + 1e-9) continue;
        if (linked(f, (e + 2) % 3, c, d)) continue;
        // (a,b,c)+(b,a,d) become f=(c,a,d) and g=(d,b,c), with their outside neighbours re-linked.
        const nbc = opp[f * 3 + ((e + 1) % 3)],
          nca = opp[f * 3 + ((e + 2) % 3)],
          nad = opp[g * 3 + ((j + 1) % 3)],
          ndb = opp[g * 3 + ((j + 2) % 3)];
        tris[f * 3] = c;
        tris[f * 3 + 1] = a;
        tris[f * 3 + 2] = d;
        tris[g * 3] = d;
        tris[g * 3 + 1] = b;
        tris[g * 3 + 2] = c;
        const link = (x, y) => {
          opp[x] = y;
          if (y >= 0) opp[y] = x;
        };
        link(f * 3, nca);
        link(f * 3 + 1, nad);
        link(g * 3, ndb);
        link(g * 3 + 1, nbc);
        opp[f * 3 + 2] = g * 3 + 2;
        opp[g * 3 + 2] = f * 3 + 2;
        next.push(f * 3, f * 3 + 1, g * 3, g * 3 + 1);
      }
      queue = next;
    }
  }
  // minArea (optional): only split faces with at least this area (skips long thin slivers).
  // bottomSpacing/bottomPoints: target spacing and point budget for remeshing flat undersides (see remeshUnderside).
  function prepareAt(base, spacing, onProgress, maxPoints, minArea = 0, bottomSpacing = spacing, bottomPoints) {
    if (Number.isFinite(bottomSpacing)) {
      const room = Number.isFinite(maxPoints) ? Math.floor((maxPoints - base.positions.length / 3) / 2) : MAX_UNDERSIDE_POINTS;
      onProgress('Remeshing flat underside');
      base = remeshUnderside(base, bottomSpacing * 0.8, Math.min(bottomPoints ?? MAX_UNDERSIDE_POINTS, room)).base;
    }
    const P0 = base.positions,
      I0 = base.indices,
      faces0 = I0.length / 3,
      { outer: faceOuter, fn } = classify(P0, I0);
    let nPts = P0.length / 3,
      cap = Math.max(nPts * 2, 1024);
    let P = new Float64Array(cap * 3),
      N = new Float64Array(cap * 3);
    P.set(P0);
    for (let f = 0; f < faces0; f++)
      if (faceOuter[f])
        for (let j = 0; j < 3; j++) {
          const i = I0[f * 3 + j],
            pj = I0[f * 3 + ((j + 1) % 3)],
            pk = I0[f * 3 + ((j + 2) % 3)];
          let ux = P[pj * 3] - P[i * 3],
            uy = P[pj * 3 + 1] - P[i * 3 + 1],
            uz = P[pj * 3 + 2] - P[i * 3 + 2],
            vx = P[pk * 3] - P[i * 3],
            vy = P[pk * 3 + 1] - P[i * 3 + 1],
            vz = P[pk * 3 + 2] - P[i * 3 + 2];
          const lu = Math.hypot(ux, uy, uz) || 1,
            lv = Math.hypot(vx, vy, vz) || 1;
          const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv))));
          for (let a = 0; a < 3; a++) N[i * 3 + a] += fn[f * 3 + a] * angle;
        }
    for (let i = 0; i < nPts; i++) {
      const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
      if (l > 1e-12) for (let a = 0; a < 3; a++) N[i * 3 + a] /= l;
      else N[i * 3] = N[i * 3 + 1] = N[i * 3 + 2] = 0;
    }
    onProgress('Indexing surface');
    const tree = buildBVH(P0, I0);
    let tris = new Uint32Array(I0),
      tags = Uint8Array.from(faceOuter);
    const grow = (need) => {
      if (need <= cap) return;
      cap = Math.max(need, cap * 2);
      const p = new Float64Array(cap * 3);
      p.set(P);
      P = p;
      const n = new Float64Array(cap * 3);
      n.set(N);
      N = n;
    };
    const s2 = spacing * spacing,
      triArea = (f) => {
        const a = tris[f * 3] * 3,
          b = tris[f * 3 + 1] * 3,
          c = tris[f * 3 + 2] * 3,
          ux = P[b] - P[a],
          uy = P[b + 1] - P[a + 1],
          uz = P[b + 2] - P[a + 2],
          vx = P[c] - P[a],
          vy = P[c + 1] - P[a + 1],
          vz = P[c + 2] - P[a + 2];
        return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      };
    for (let pass = 0; pass < 24; pass++) {
      const nf = tris.length / 3,
        split = pairTable(Math.max(1024, nf >> 2));
      for (let f = 0; f < nf; f++) {
        if (!tags[f] || (minArea && triArea(f) < minArea)) continue;
        let longest = s2,
          edge = -1;
        for (let e = 0; e < 3; e++) {
          const a = tris[f * 3 + e] * 3,
            b = tris[f * 3 + ((e + 1) % 3)] * 3,
            l = (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2;
          if (l > longest) {
            longest = l;
            edge = e;
          }
        }
        if (edge < 0) continue;
        const a = tris[f * 3 + edge],
          b = tris[f * 3 + ((edge + 1) % 3)];
        if (split.get(a, b) >= 0) continue;
        grow(nPts + 1);
        const m = nPts++;
        split.set(a, b, m);
        for (let x = 0; x < 3; x++) {
          P[m * 3 + x] = (P[a * 3 + x] + P[b * 3 + x]) / 2;
          N[m * 3 + x] = N[a * 3 + x] + N[b * 3 + x];
        }
        const l = Math.hypot(N[m * 3], N[m * 3 + 1], N[m * 3 + 2]);
        if (l > 1e-12) for (let x = 0; x < 3; x++) N[m * 3 + x] /= l;
      }
      if (!split.size) break;
      if (nPts > maxPoints) throw fail('Template detail is too high for spacing ' + spacing.toFixed(2) + ' mm.', 'DETAIL');
      // Each face becomes 1 to 4 faces; sized up front (one lookup pass) so the output is written straight into typed arrays.
      const mids = new Int32Array(nf * 3);
      let total = 0;
      for (let f = 0; f < nf; f++) {
        const a = tris[f * 3],
          b = tris[f * 3 + 1],
          c = tris[f * 3 + 2],
          ab = (mids[f * 3] = split.get(a, b)),
          bc = (mids[f * 3 + 1] = split.get(b, c)),
          ca = (mids[f * 3 + 2] = split.get(c, a));
        total += 1 + (ab >= 0) + (bc >= 0) + (ca >= 0);
      }
      const next = new Uint32Array(total * 3),
        nextTags = new Uint8Array(total);
      let w = 0;
      for (let f = 0; f < nf; f++) {
        const a = tris[f * 3],
          b = tris[f * 3 + 1],
          c = tris[f * 3 + 2],
          ab = mids[f * 3],
          bc = mids[f * 3 + 1],
          ca = mids[f * 3 + 2],
          t = tags[f];
        const bits = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 2 : 0) + (ca >= 0 ? 4 : 0);
        let out;
        switch (bits) {
          case 0:
            out = [a, b, c];
            break;
          case 1:
            out = [a, ab, c, ab, b, c];
            break;
          case 2:
            out = [b, bc, a, bc, c, a];
            break;
          case 4:
            out = [c, ca, b, ca, a, b];
            break;
          case 3:
            out = [b, bc, ab, a, ab, c, ab, bc, c];
            break;
          case 5:
            out = [a, ab, ca, ab, b, c, ab, c, ca];
            break;
          case 6:
            out = [c, ca, bc, a, b, ca, b, bc, ca];
            break;
          case 7:
            out = [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca];
            break;
        }
        for (let i = 0; i < out.length; i++) next[w * 3 + i] = out[i];
        for (let i = 0; i < out.length / 3; i++) nextTags[w + i] = t;
        w += out.length / 3;
      }
      tris = next;
      tags = nextTags;
      onProgress('Refining surface: ' + nPts.toLocaleString() + ' vertices');
    }
    onProgress('Smoothing triangle shapes');
    ({ tris, tags, nPts } = collapseShort(P, N, tris, tags, nPts, SHORT_EDGE));
    tidyFlat(P, tris, tags);
    onProgress('Protecting rims and openings');
    const membership = new Uint8Array(nPts),
      nf = tris.length / 3,
      deg = new Uint32Array(nPts + 1);
    for (let f = 0; f < nf; f++)
      for (let e = 0; e < 3; e++) {
        membership[tris[f * 3 + e]] |= tags[f] ? 1 : 2;
        if (tags[f]) {
          deg[tris[f * 3 + e] + 1]++;
          deg[tris[f * 3 + ((e + 1) % 3)] + 1]++;
        }
      }
    for (let i = 0; i < nPts; i++) deg[i + 1] += deg[i];
    const cur = deg.slice(0, nPts),
      nb = new Uint32Array(deg[nPts]),
      nl = new Float32Array(deg[nPts]);
    for (let f = 0; f < nf; f++)
      if (tags[f])
        for (let e = 0; e < 3; e++) {
          const a = tris[f * 3 + e],
            b = tris[f * 3 + ((e + 1) % 3)],
            l = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
          nb[cur[a]] = b;
          nl[cur[a]++] = l;
          nb[cur[b]] = a;
          nl[cur[b]++] = l;
        }
    const distance = new Float32Array(nPts).fill(1.2),
      hid = [],
      hd = [];
    const push = (id, d) => {
      hid.push(id);
      hd.push(d);
      let i = hid.length - 1;
      while (i) {
        const p = (i - 1) >> 1;
        if (hd[p] <= d) break;
        hid[i] = hid[p];
        hd[i] = hd[p];
        i = p;
      }
      hid[i] = id;
      hd[i] = d;
    };
    const pop = () => {
      const id = hid[0],
        d = hd[0],
        li = hid.pop(),
        ld = hd.pop();
      if (hid.length) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= hid.length) break;
          if (c + 1 < hid.length && hd[c + 1] < hd[c]) c++;
          if (ld <= hd[c]) break;
          hid[i] = hid[c];
          hd[i] = hd[c];
          i = c;
        }
        hid[i] = li;
        hd[i] = ld;
      }
      return [id, d];
    };
    for (let i = 0; i < nPts; i++)
      if (membership[i] !== 1) {
        distance[i] = 0;
        if (membership[i] === 3) push(i, 0);
      }
    while (hid.length) {
      const [id, d] = pop();
      if (d > distance[id] + 1e-6) continue;
      for (let k = deg[id]; k < deg[id + 1]; k++) {
        const j = nb[k],
          nd = d + nl[k];
        if (nd < distance[j]) {
          distance[j] = nd;
          push(j, nd);
        }
      }
    }
    onProgress('Measuring wall thickness');
    // Relief only needs walls up to 3.8 mm (0.8 mm guard + 3 mm maximum deboss). On a closed mesh an inward ray
    // always hits, so rays stop at 4 mm and "farther" is stored as 4 - identical results, far fewer BVH visits.
    // Open meshes keep unlimited rays so escaping rays stay Infinity (no relief where the wall is unknown).
    const rayLimit = base.closed ? WALL_CAP : Infinity;
    const thickness = new Float32Array(nPts),
      uv = new Float32Array(nPts),
      chart = base.chart || profile(base);
    let outerCount = 0,
      thin = 0;
    const rayPoints = [];
    for (let i = 0; i < nPts; i++) {
      uv[i] = SleeveTemplateArc(chart, Math.atan2(P[i * 3 + 2], P[i * 3]));
      if (membership[i] === 1 && distance[i] > 0.001) rayPoints.push(i);
    }
    outerCount = rayPoints.length;
    const rayEvery = Math.max(1, Math.round(outerCount / 10));
    let rayNext = rayEvery;
    const rayProgress = (done) => {
      if (done < rayNext) return;
      rayNext = done + rayEvery;
      onProgress('Measuring wall thickness: ' + Math.round((done / outerCount) * 100) + '%');
    };
    // Full-precision results first: the thin-wall count uses them, as before, not the stored 32-bit values.
    const wall = new Float64Array(nPts);
    if (Number.isFinite(rayLimit)) rayGroups(tree, P, N, rayPoints, rayLimit, wall, rayProgress);
    else
      for (let r = 0; r < outerCount; r++) {
        const i = rayPoints[r];
        wall[i] = rayNearest(tree, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], -N[i * 3], -N[i * 3 + 1], -N[i * 3 + 2], rayLimit);
        rayProgress(r + 1);
      }
    for (let r = 0; r < outerCount; r++) {
      const i = rayPoints[r];
      thickness[i] = wall[i];
      if (!(wall[i] >= 1.6)) thin++;
    }
    return {
      positions: Float32Array.from(P.subarray(0, nPts * 3)),
      normals: Float32Array.from(N.subarray(0, nPts * 3)),
      indices: tris,
      distance,
      thickness,
      uv,
      outer: Uint8Array.from(membership, (x) => x & 1),
      chart,
      height: base.height,
      spacing,
      texture: textureMap(P, tris, tags, thickness, chart, base.height),
      stats: { outerVertices: outerCount, thinVertices: thin, triangles: nf, vertices: nPts },
    };
  }
  // ---------- Textured surfaces ----------
  // Templates whose outside is covered in bumps (domes, discs, knurling, ribs) break a draped relief into pieces:
  // every bump edge counts as a rim (keep-out band), steep bump walls face sideways or up/down and get no relief,
  // and thin walls in the recesses suppress it too. So for textured templates an embossed design is built as a
  // separate raised "pad" instead: its top follows the smooth envelope over the bumps (plus the design depth),
  // its bottom is sunk below the recesses, and the two are joined by vertical walls along the artwork contour.
  // The pad is a closed shell that overlaps the template; slicers merge overlapping shells of one object.
  // textureMap() samples the outer skin on a grid over (arc length, height); buildTexturePads() uses it.
  const TEXTURE_CELL = 0.5,
    TEXTURE_MIN_DEPTH = 0.5,
    PAD_KEEP_OUT = 1.2,
    PAD_EMBED = 0.3,
    PAD_MAX_POINTS = 600000;
  // Box filter over the texture grid: a window of 2k + 1 cells across (wrapping around the template) and then
  // 2k + 1 rows down (clipped at the ends). 'max' and 'min' use the van Herk / Gil-Werman running method (about
  // three comparisons per cell whatever the window size); Math.max and Math.min give the same value whatever order
  // they see the window's cells in, so the result is the same as comparing every cell of every window. 'mean'
  // keeps its left-to-right sum per window (a running sum would round differently) but reads a padded copy of the
  // row instead of working out a wrapped index for every term.
  function gridFilter(src, cols, rows, radius, op) {
    const k = Math.max(0, Math.round(radius / TEXTURE_CELL)),
      tmp = new Float32Array(src.length),
      out = new Float32Array(src.length);
    if (!k) {
      out.set(src);
      return out;
    }
    const w = 2 * k + 1,
      len = Math.max(cols, rows) + 2 * k,
      line = new Float64Array(len),
      pre = new Float64Array(len),
      suf = new Float64Array(len);
    if (op === 'max' || op === 'min') {
      const pick = op === 'max' ? Math.max : Math.min,
        pad = op === 'max' ? -Infinity : Infinity;
      // Running max/min of every w-wide window of line[0 .. n): window i covers line[i .. i + w).
      const windows = (n, put) => {
        for (let b = 0; b < n; b += w) {
          const e = Math.min(n, b + w);
          pre[b] = line[b];
          for (let i = b + 1; i < e; i++) pre[i] = pick(pre[i - 1], line[i]);
          suf[e - 1] = line[e - 1];
          for (let i = e - 2; i >= b; i--) suf[i] = pick(suf[i + 1], line[i]);
        }
        for (let i = 0; i + w <= n; i++) put(i, pick(suf[i], pre[i + w - 1]));
      };
      for (let y = 0; y < rows; y++) {
        const row = y * cols;
        for (let i = 0; i < cols + 2 * k; i++) line[i] = src[row + ((((i - k) % cols) + cols) % cols)];
        windows(cols + 2 * k, (x, v) => (tmp[row + x] = v));
      }
      for (let x = 0; x < cols; x++) {
        for (let i = 0; i < rows + 2 * k; i++) {
          const yy = i - k;
          line[i] = yy < 0 || yy >= rows ? pad : tmp[yy * cols + x];
        }
        windows(rows + 2 * k, (y, v) => (out[y * cols + x] = v));
      }
      return out;
    }
    for (let y = 0; y < rows; y++) {
      const row = y * cols;
      for (let i = 0; i < cols + 2 * k; i++) line[i] = src[row + ((((i - k) % cols) + cols) % cols)];
      for (let x = 0; x < cols; x++) {
        let v = 0;
        for (let i = x, e = x + w; i < e; i++) v = v + line[i];
        tmp[row + x] = v / w;
      }
    }
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        let v = 0,
          n = 0;
        for (let yy = Math.max(0, y - k), e = Math.min(rows - 1, y + k); yy <= e; yy++) {
          v = v + tmp[yy * cols + x];
          n++;
        }
        out[y * cols + x] = v / n;
      }
    return out;
  }
  function textureMap(P, tris, tags, thickness, chart, height) {
    const cell = TEXTURE_CELL,
      cols = Math.max(3, Math.ceil(chart.perimeter / cell)),
      rows = Math.max(3, Math.ceil(height / cell) + 1),
      n = cols * rows;
    const env = new Float32Array(n).fill(-Infinity),
      floor = new Float32Array(n).fill(Infinity),
      inner = new Float32Array(n).fill(-Infinity);
    // Sample every outer side face densely (not just its vertices), so coarse meshes - a box is 12 triangles -
    // fill the grid evenly. Up/down-facing faces (ends, flange tops, undersides) are skipped.
    const step = cell * 0.5;
    for (let f = 0; f < tris.length / 3; f++) {
      if (!tags[f]) continue;
      const a = tris[f * 3],
        b = tris[f * 3 + 1],
        c = tris[f * 3 + 2];
      const ux = P[b * 3] - P[a * 3],
        uy = P[b * 3 + 1] - P[a * 3 + 1],
        uz = P[b * 3 + 2] - P[a * 3 + 2],
        vx = P[c * 3] - P[a * 3],
        vy = P[c * 3 + 1] - P[a * 3 + 1],
        vz = P[c * 3 + 2] - P[a * 3 + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx,
        len = Math.hypot(nx, ny, nz);
      if (!(len > 1e-12) || Math.abs(ny / len) >= 0.78) continue;
      const edge = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2)),
        m = Math.min(64, Math.max(1, Math.ceil(edge / step)));
      const ta = thickness[a],
        tb = thickness[b],
        tc = thickness[c],
        known = ta > 0 && tb > 0 && tc > 0 && Number.isFinite(ta + tb + tc);
      for (let i = 0; i <= m; i++)
        for (let j = 0; j <= m - i; j++) {
          const wb = i / m,
            wc = j / m,
            wa = 1 - wb - wc,
            x = P[a * 3] + ux * wb + vx * wc,
            y = P[a * 3 + 1] + uy * wb + vy * wc,
            z = P[a * 3 + 2] + uz * wb + vz * wc;
          const gx = Math.min(cols - 1, Math.floor(SleeveTemplateArc(chart, Math.atan2(z, x)) / cell)),
            gy = Math.min(rows - 1, Math.max(0, Math.floor(y / cell))),
            k = gy * cols + gx,
            r = Math.hypot(x, z);
          if (r > env[k]) env[k] = r;
          if (r < floor[k]) floor[k] = r;
          if (known) {
            const q = r - (ta * wa + tb * wb + tc * wc);
            if (q > inner[k]) inner[k] = q;
          }
        }
    }
    // Close pinholes (bins that fall between the vertices of a coarse surface) from their neighbours.
    for (let pass = 0; pass < 3; pass++) {
      let filled = 0;
      const e0 = env.slice(),
        f0 = floor.slice(),
        i0 = inner.slice();
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const k = y * cols + x;
          if (e0[k] > -Infinity) continue;
          let e = -Infinity,
            f = Infinity,
            q = -Infinity;
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const yy = y + dy;
            if (yy < 0 || yy >= rows) continue;
            const j = yy * cols + ((((x + dx) % cols) + cols) % cols);
            if (e0[j] > e) e = e0[j];
            if (f0[j] < f) f = f0[j];
            if (i0[j] > q) q = i0[j];
          }
          if (e > -Infinity) {
            env[k] = e;
            floor[k] = f;
            inner[k] = q;
            filled++;
          }
        }
      if (!filled) break;
    }
    // Distance (mm) from each bin to the nearest bin without skin - openings, rims and the ends of the template.
    const valid = new Float32Array(n);
    for (let k = 0; k < n; k++) valid[k] = env[k] > -Infinity ? 1e6 : 0;
    const diag = cell * Math.SQRT2;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < rows; y++)
        for (let xi = 0; xi < 2 * cols; xi++) {
          const x = xi % cols,
            k = y * cols + x,
            l = y * cols + ((x + cols - 1) % cols);
          let v = Math.min(valid[k], valid[l] + cell);
          if (y) {
            const u = (y - 1) * cols;
            v = Math.min(v, valid[u + x] + cell, valid[u + ((x + cols - 1) % cols)] + diag, valid[u + ((x + 1) % cols)] + diag);
          }
          valid[k] = v;
        }
      for (let y = rows - 1; y >= 0; y--)
        for (let xi = 2 * cols - 1; xi >= 0; xi--) {
          const x = xi % cols,
            k = y * cols + x,
            l = y * cols + ((x + 1) % cols);
          let v = Math.min(valid[k], valid[l] + cell);
          if (y < rows - 1) {
            const u = (y + 1) * cols;
            v = Math.min(v, valid[u + x] + cell, valid[u + ((x + cols - 1) % cols)] + diag, valid[u + ((x + 1) % cols)] + diag);
          }
          valid[k] = v;
        }
    }
    for (let k = 0; k < n; k++) {
      if (!(env[k] > -Infinity)) {
        env[k] = 0;
        floor[k] = 0;
        inner[k] = 0;
      } else if (!(inner[k] > -Infinity)) inner[k] = floor[k] - 4;
      const yc = (Math.floor(k / cols) + 0.5) * cell;
      valid[k] = Math.max(0, Math.min(valid[k] - cell / 2, yc, height - yc));
    }
    // Texture depth: spread between the skin's highs and lows within 3 mm, minus the same spread of a 4 mm
    // average, so slopes and corners of a smooth wall (a box, a tapered or oval sleeve) do not count. Taken as the median over the usable area, so a
    // few features on an otherwise smooth template (a flange, a handle, a molded label) do not make it "textured".
    // It must also agree with the cross-section (profile(): the outline zigzags, see chart.textured), which rules
    // out plates and other shapes whose radius swings widely without any surface texture.
    const trend = gridFilter(env, cols, rows, 4, 'mean'),
      hi = gridFilter(env, cols, rows, 3, 'max'),
      lo = gridFilter(floor, cols, rows, 3, 'min'),
      trendHi = gridFilter(trend, cols, rows, 3, 'max'),
      trendLo = gridFilter(trend, cols, rows, 3, 'min');
    const spread = [];
    for (let k = 0; k < n; k++) if (valid[k] > 3) spread.push(hi[k] - lo[k] - (trendHi[k] - trendLo[k]));
    spread.sort((a, b) => a - b);
    const depth = spread.length ? spread[Math.floor(spread.length * 0.5)] : 0;
    // Pad top: the skin's highs spread 3.5 mm then averaged over 1.5 mm, which stays at or above every bump within
    // 2 mm while bridging the recesses. Capped at the local lows plus the texture depth, so a flange or handle next
    // to the design cannot lift the pad. Pad bottom: the local lows minus the embed, but clear of the cavity.
    const lows = gridFilter(floor, cols, rows, 3.5, 'min'),
      capped = gridFilter(env, cols, rows, 3.5, 'max').map((v, k) => Math.min(v, lows[k] + depth + 0.2));
    const top = gridFilter(capped, cols, rows, 1.5, 'mean'),
      near = gridFilter(floor, cols, rows, 1, 'min'),
      cavity = gridFilter(inner, cols, rows, 1, 'max');
    const bottom = near.map((v, k) => Math.max(v - PAD_EMBED, Math.min(v - 0.05, cavity[k] + 0.3)));
    return { cell, cols, rows, perimeter: chart.perimeter, height, depth, textured: !!chart.textured && depth >= TEXTURE_MIN_DEPTH, top, bottom, valid };
  }
  function sampleGrid(t, field, s, y) {
    const gx = (((s / t.cell - 0.5) % t.cols) + t.cols) % t.cols,
      gy = Math.max(0, Math.min(t.rows - 1, y / t.cell - 0.5)),
      x0 = Math.floor(gx),
      y0 = Math.floor(gy),
      x1 = (x0 + 1) % t.cols,
      y1 = Math.min(t.rows - 1, y0 + 1),
      fx = gx - x0,
      fy = gy - y0;
    return (
      (field[y0 * t.cols + x0] * (1 - fx) + field[y0 * t.cols + x1] * fx) * (1 - fy) + (field[y1 * t.cols + x0] * (1 - fx) + field[y1 * t.cols + x1] * fx) * fy
    );
  }
  // Builds one closed pad shell per design. Returns {positions,indices,walls,owner,counts} (owner: j+1 per vertex of design j) where counts[j] is the
  // number of pad-top grid points of design j (0 = the design is not on a usable part of the surface).
  function buildTexturePads(prepared, designs, { spacing = 0.24, maxHeight = 0.4 } = {}) {
    const t = prepared.texture,
      chart = prepared.chart,
      S = globalThis.SharpSleeve,
      T = globalThis.SleeveTemplate;
    const positions = [],
      indices = [],
      walls = [],
      counts = [],
      owner = [];
    for (let di = 0; di < designs.length; di++) {
      const source = designs[di];
      const w = Math.max(2, Math.min(chart.perimeter, source.designWidth || 30)),
        h = Math.max(2, Math.min(prepared.height, source.designHeight || 30)),
        depth = Math.max(0, Math.min(3, source.maxHeight ?? maxHeight));
      const d = {
        ...source,
        designWidth: w,
        designHeight: h,
        contour: S.contourField(
          source.sharp === false
            ? { ...source, designWidth: w, designHeight: h, smoothContours: false, heightmap: Float32Array.from(source.heightmap, (v) => Math.min(1, v * 500)) }
            : { ...source, designWidth: w, designHeight: h }
        ),
      };
      const rot = ((source.designRotation || 0) * Math.PI) / 180,
        c = Math.cos(rot),
        s = Math.sin(rot),
        centerS = T.arcAt(chart, ((source.designAngle || 0) * Math.PI) / 180 + Math.PI / 2),
        centerY = source.designY ?? prepared.height / 2;
      const g = Math.max(spacing, Math.sqrt((w * h) / PAD_MAX_POINTS)),
        nx = Math.max(2, Math.ceil(w / g)) + 1,
        ny = Math.max(2, Math.ceil(h / g)) + 1,
        gx = w / (nx - 1),
        gy = h / (ny - 1);
      // Grid point (i,j) -> sleeve coordinates; x runs against arc length (the artwork's left is at larger arc).
      const where = (x, y) => {
        const dx = x * c - y * s,
          dy = x * s + y * c;
        return [centerS - dx, centerY + dy];
      };
      const strength = (u, v) => {
        if (source.sharp !== false) return 1;
        const hm = source.heightmap,
          X = Math.max(0, Math.min(1, u)) * (source.cols - 1),
          Y = Math.max(0, Math.min(1, v)) * (source.rows - 1),
          a = Math.floor(X),
          b = Math.floor(Y),
          a1 = Math.min(a + 1, source.cols - 1),
          b1 = Math.min(b + 1, source.rows - 1),
          fx = X - a,
          fy = Y - b;
        return (
          (hm[b * source.cols + a] * (1 - fx) + hm[b * source.cols + a1] * fx) * (1 - fy) +
          (hm[b1 * source.cols + a] * (1 - fx) + hm[b1 * source.cols + a1] * fx) * fy
        );
      };
      const field = new Float32Array(nx * ny);
      let inside = 0;
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const x = -w / 2 + i * gx,
            y = -h / 2 + j * gy,
            [sa, yy] = where(x, y);
          // Signed distance (mm, positive inside) to the artwork contour, limited by the keep-out around rims and openings.
          let f = S.sampleDistance(d, x / w + 0.5, 0.5 - y / h);
          const keep = yy < 0 || yy > prepared.height ? -1 : sampleGrid(t, t.valid, sa, yy) - PAD_KEEP_OUT;
          f = Math.min(f, keep);
          if (Math.abs(f) < 1e-7) f = 1e-7;
          field[j * nx + i] = f;
          if (f > 0) inside++;
        }
      counts.push(inside);
      if (!inside) continue;
      // Marching triangles over the grid: inside points and edge crossings become pad-top vertices.
      const px = [],
        py = [],
        ph = [],
        gridTop = new Int32Array(nx * ny).fill(-1),
        cut = new Map();
      const addPoint = (x, y) => {
        px.push(x);
        py.push(y);
        const u = x / w + 0.5,
          v = 0.5 - y / h;
        ph.push(depth * strength(u, v));
        return px.length - 1;
      };
      const topOf = (k) => {
        if (gridTop[k] < 0) gridTop[k] = addPoint(-w / 2 + (k % nx) * gx, -h / 2 + Math.floor(k / nx) * gy);
        return gridTop[k];
      };
      const cutOf = (a, b) => {
        const key = a < b ? a * nx * ny + b : b * nx * ny + a;
        let id = cut.get(key);
        if (id === undefined) {
          const fa = field[a],
            fb = field[b],
            q = Math.max(0.05, Math.min(0.95, fa / (fa - fb)));
          id = addPoint(
            -w / 2 + ((a % nx) + ((b % nx) - (a % nx)) * q) * gx,
            -h / 2 + (Math.floor(a / nx) + (Math.floor(b / nx) - Math.floor(a / nx)) * q) * gy
          );
          cut.set(key, id);
        }
        return id;
      };
      const faces = [],
        segs = [];
      const tri = (a, b, e) => {
        const ids = [a, b, e],
          inn = ids.map((k) => field[k] > 0);
        if (!inn[0] && !inn[1] && !inn[2]) return;
        const poly = [];
        for (let q = 0; q < 3; q++) {
          const p = ids[q],
            r = ids[(q + 1) % 3];
          if (inn[q]) poly.push({ id: topOf(p), cut: false });
          if (inn[q] !== inn[(q + 1) % 3]) poly.push({ id: cutOf(p, r), cut: true });
        }
        for (let q = 1; q < poly.length - 1; q++) faces.push(poly[0].id, poly[q].id, poly[q + 1].id);
        for (let q = 0; q < poly.length; q++) {
          const A = poly[q],
            B = poly[(q + 1) % poly.length];
          if (A.cut && B.cut) segs.push(A.id, B.id);
        }
      };
      for (let j = 0; j < ny - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
          const k = j * nx + i;
          tri(k, k + 1, k + nx + 1);
          tri(k, k + nx + 1, k + nx);
        }
      // Emit top and bottom vertices in sleeve space.
      const base = positions.length / 3,
        count = px.length;
      for (let pass = 0; pass < 2; pass++)
        for (let q = 0; q < count; q++) {
          const [sa, yy] = where(px[q], py[q]),
            angle = T.angleAt(chart, sa),
            r = pass ? sampleGrid(t, t.bottom, sa, yy) : sampleGrid(t, t.top, sa, yy) + ph[q];
          positions.push(r * Math.cos(angle), yy, r * Math.sin(angle));
        }
      // Orientation: the design grid is mirrored relative to the sleeve, so choose the winding whose top faces point outward.
      const shell = [];
      for (let q = 0; q < faces.length; q += 3)
        shell.push(
          base + faces[q],
          base + faces[q + 1],
          base + faces[q + 2],
          base + count + faces[q],
          base + count + faces[q + 2],
          base + count + faces[q + 1]
        );
      const wallStart = [];
      for (let q = 0; q < segs.length; q += 2) {
        const A = base + segs[q],
          B = base + segs[q + 1];
        wallStart.push(shell.length / 3);
        shell.push(B, A, A + count, B, A + count, B + count);
      }
      const a = shell[0] * 3,
        b = shell[1] * 3,
        e = shell[2] * 3,
        ux = positions[b] - positions[a],
        uy = positions[b + 1] - positions[a + 1],
        uz = positions[b + 2] - positions[a + 2],
        vx = positions[e] - positions[a],
        vy = positions[e + 1] - positions[a + 1],
        vz = positions[e + 2] - positions[a + 2];
      const outward = (uy * vz - uz * vy) * positions[a] + (ux * vy - uy * vx) * positions[a + 2] > 0;
      if (!outward)
        for (let q = 0; q < shell.length; q += 3) {
          const x = shell[q + 1];
          shell[q + 1] = shell[q + 2];
          shell[q + 2] = x;
        }
      const first = indices.length / 3;
      for (const f of wallStart) walls.push(first + f, first + f + 1);
      for (const v of shell) indices.push(v);
      for (let q = 0; q < count * 2; q++) owner.push(di + 1);
    }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices), walls: new Uint32Array(walls), owner: Uint8Array.from(owner), counts };
  }
  function SleeveTemplateArc(chart, angle) {
    const tau = Math.PI * 2,
      t = ((((angle % tau) + tau) % tau) / tau) * (chart.arc.length - 1),
      i = Math.floor(t);
    return chart.arc[i] + (chart.arc[Math.min(i + 1, chart.arc.length - 1)] - chart.arc[i]) * (t - i);
  }

  // ---------- Serialization for project files ----------
  function toBinarySTL(positions, indices, header = 'Caviot custom template') {
    const count = indices.length / 3,
      buf = new ArrayBuffer(84 + count * 50),
      view = new DataView(buf),
      bytes = new Uint8Array(buf);
    for (let i = 0; i < Math.min(80, header.length); i++) bytes[i] = header.charCodeAt(i) & 127;
    view.setUint32(80, count, true);
    for (let f = 0; f < count; f++) {
      const o = 84 + f * 50;
      for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) view.setFloat32(o + 12 + v * 12 + a * 4, positions[indices[f * 3 + v] * 3 + a], true);
    }
    return buf;
  }
  function describeProblems(r) {
    const issues = [];
    if (r.boundary) issues.push(r.boundary.toLocaleString() + ' open edge' + (r.boundary === 1 ? '' : 's') + ' (holes)');
    if (r.nonManifold) issues.push(r.nonManifold.toLocaleString() + ' non-manifold edge' + (r.nonManifold === 1 ? '' : 's'));
    if (r.windingConflicts) issues.push(r.windingConflicts.toLocaleString() + ' faces with conflicting orientation');
    if (r.zeroArea) issues.push(r.zeroArea.toLocaleString() + ' collapsed faces');
    return issues;
  }
  return {
    // For thickness-rays-tests.mjs only: pins the thickness rays and texture filters to the earlier code.
    _internal: { buildBVH, rayNearest, rayGroups, gridFilter },
    MAX_BYTES,
    MAX_TRIANGLES,
    DISPLAY_TRIANGLES,
    UP_AXES,
    TURNS,
    UNITS,
    parseSTL,
    remeshUnderside,
    weld,
    edgeTable,
    fixOrientation,
    analyze,
    load,
    orient,
    profile,
    decimate,
    chooseSpacing,
    prepare,
    keepSmallFolds,
    bounds,
    normalizeOrientation,
    guessUnits,
    quickSize,
    toBinarySTL,
    describeProblems,
    signedVolume,
    textureMap,
    buildTexturePads,
    TEXTURE_MIN_DEPTH,
  };
})();
