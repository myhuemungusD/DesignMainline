'use strict';
/* Multi-colour 3MF writer. One watertight object whose triangles carry a colour each:
   - 3MF core <basematerials> with pid/p1 per triangle (Windows 3D Viewer, 3D Builder, Cura, any core reader),
   - paint_color (Bambu Studio, OrcaSlicer) and slic3rpe:mmu_segmentation (PrusaSlicer) per painted triangle,
     so slicers open it with each colour already on its own filament.
   Colours that are the same share a filament; colours nobody uses are left out. Units are millimetres.
   Needs fflate (vendor/fflate.min.js) for the zip. Works in a worker, a page or node. */
globalThis.Color3MF = (() => {
  const MAX_FILAMENTS = 16;
  const NAMES = ['Body', 'Layer'];
  // PrusaSlicer/Bambu triangle-selector string for an unsplit triangle painted with filament `state` (1-based).
  // 1 -> "4", 2 -> "8", 3.. -> hex(state-3)+"C" (3 -> "0C", 15 -> "CC").
  function paintCode(state) {
    if (state <= 0) return '';
    if (state === 1) return '4';
    if (state === 2) return '8';
    return (state - 3).toString(16).toUpperCase() + 'C';
  }
  function normalizeColor(value, fallback = '#808080') {
    let s = String(value ?? '').trim();
    if (/^#?[0-9a-f]{3}$/i.test(s)) s = s.replace(/^#?(.)(.)(.)$/, '#$1$1$2$2$3$3');
    if (/^#?[0-9a-f]{8}$/i.test(s)) s = s.replace(/^#?(.{6}).{2}$/, '$1'); // #RRGGBBAA: the alpha is dropped
    if (/^[0-9a-f]{6}$/i.test(s)) s = '#' + s;
    return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : fallback === null ? null : normalizeColor(fallback, '#808080');
  }
  const xml = (s) =>
    String(s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  // Lone surrogates are dropped so the XML is always valid UTF-8.
  const clean = (s) => String(s ?? '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1');
  // Per-face colour label from per-vertex owners (0 = body, j+1 = design j). A wall face takes the owner of any of
  // its vertices; any other face takes an owner shared by at least two of its corners, otherwise the body.
  function faceLabels(indices, owner, walls) {
    const faces = indices.length / 3,
      labels = new Uint8Array(faces);
    if (!owner) return labels;
    const wall = new Uint8Array(faces);
    if (walls) for (const w of walls) if (w < faces) wall[w] = 1;
    for (let f = 0; f < faces; f++) {
      const a = owner[indices[f * 3]],
        b = owner[indices[f * 3 + 1]],
        c = owner[indices[f * 3 + 2]];
      if (a && (a === b || a === c)) labels[f] = a;
      else if (b && b === c) labels[f] = b;
      else if (wall[f]) labels[f] = a || b || c;
    }
    return labels;
  }
  // Carries face labels across a mesh rewrite (repair, welding): faces are matched by their quantized corner
  // positions; faces that changed take the label most of their corners had, which keeps colour edges in place.
  function carryLabels(oldPositions, oldIndices, labels, newPositions, newIndices) {
    const q = (v) => Math.round(v * 1e4);
    const key = (P, i) => q(P[i * 3]) + ',' + q(P[i * 3 + 1]) + ',' + q(P[i * 3 + 2]);
    const faceKey = (P, I, f) => [key(P, I[f * 3]), key(P, I[f * 3 + 1]), key(P, I[f * 3 + 2])].sort().join('|');
    const faces = new Map(),
      corner = new Map();
    for (let f = 0; f < oldIndices.length / 3; f++) {
      const l = labels[f];
      faces.set(faceKey(oldPositions, oldIndices, f), l);
      for (let k = 0; k < 3; k++) {
        const ck = key(oldPositions, oldIndices[f * 3 + k]);
        let c = corner.get(ck);
        if (!c) corner.set(ck, (c = new Map()));
        c.set(l, (c.get(l) || 0) + 1);
      }
    }
    const out = new Uint8Array(newIndices.length / 3);
    for (let f = 0; f < out.length; f++) {
      const l = faces.get(faceKey(newPositions, newIndices, f));
      if (l !== undefined) {
        out[f] = l;
        continue;
      }
      const votes = new Map();
      for (let k = 0; k < 3; k++) {
        const c = corner.get(key(newPositions, newIndices[f * 3 + k]));
        if (c) for (const [x, n] of c) votes.set(x, (votes.get(x) || 0) + n / (c.size > 1 ? 2 : 1));
      }
      let best = 0,
        score = -1;
      for (const [x, n] of votes)
        if (n > score || (n === score && x < best)) {
          best = x;
          score = n;
        }
      out[f] = best;
    }
    return out;
  }
  // colors[0] is the body, colors[j+1] design j. Returns which filament each label prints with and the filament list.
  // Fallback colours for designs that were not given one (the same order as the export dialog's palette).
  const DEFAULTS = [
    '#F2F2F2',
    '#1A1A1A',
    '#D62828',
    '#1D4ED8',
    '#F4C430',
    '#2A9D8F',
    '#F77F00',
    '#7B2CBF',
    '#FF6FB5',
    '#8D99AE',
    '#8B5E3C',
    '#00B4D8',
    '#80B918',
  ];
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  // Label -> filament slot. Labels with the same colour share a filament, labels with no faces are dropped, and past
  // 16 filaments (the most a slicer takes) a colour joins the nearest one already used instead of failing.
  function filaments(labels, colors, names) {
    const used = new Set([0]);
    let top = 0;
    for (let i = 0; i < labels.length; i++) {
      used.add(labels[i]);
      if (labels[i] > top) top = labels[i];
    }
    const count = Math.max(colors?.length || 0, top + 1),
      list = [],
      byColor = new Map(),
      slot = new Int32Array(count + 1);
    for (let l = 0; l < count; l++) {
      if (!used.has(l)) continue;
      const c = normalizeColor(colors?.[l], DEFAULTS[l % DEFAULTS.length]);
      let k = byColor.get(c);
      if (k === undefined) {
        if (list.length >= MAX_FILAMENTS) {
          const [r, g, b] = rgb(c);
          let best = Infinity;
          list.forEach((f, i) => {
            const [R, G, B] = rgb(f.color),
              d = (R - r) ** 2 + (G - g) ** 2 + (B - b) ** 2;
            if (d < best) ((best = d), (k = i));
          });
        } else {
          k = list.length;
          byColor.set(c, k);
          list.push({ color: c, name: '', labels: [] });
        }
      }
      slot[l] = k;
      list[k].labels.push(l);
    }
    for (const f of list) f.name = f.labels.map((l) => clean(names?.[l]).trim() || (l ? 'Layer ' + l : 'Body')).join(' + ');
    return { slot, list };
  }
  function sanitizeFilename(name, fallback = 'design') {
    let s = clean(name).normalize?.('NFC') ?? clean(name);
    s = s
      .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')
      .replace(/^\.+/, '');
    if (!s) s = fallback;
    if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i.test(s)) s = '_' + s;
    if (s.length > 80) s = s.slice(0, 80).trim();
    return s || fallback;
  }
  // The shortest decimal that reads back as exactly the same 32-bit float (what the STL stores), so tiny triangles in
  // dense scans never collapse to zero area when a slicer reads the file. Usually 5 to 7 digits.
  const num = (v) => {
    if (!Number.isFinite(v)) return '0';
    const f = Math.fround(v);
    if (f === 0) return '0';
    for (let p = 5; p < 9; p++) {
      const s = f.toPrecision(p);
      if (Math.fround(+s) === f) return String(+s);
    }
    return String(+f.toPrecision(9));
  };
  // Builds the 3MF zip. mesh: {positions (mm, Z up), indices, labels}; colors[label] = '#RRGGBB'; names[label] = text.
  function build(mesh, { colors = ['#F2F2F2'], names = [], title = 'Design', application = 'Caviot Studio' } = {}) {
    const fflate = globalThis.fflate;
    if (!fflate?.Zip || !fflate?.ZipDeflate) throw Error('The 3MF writer did not load. Reload the page and try again.');
    const P = mesh.positions,
      I = mesh.indices,
      faces = I.length / 3,
      labels = mesh.labels || new Uint8Array(faces);
    if (!faces) throw Error('There is nothing to export yet.');
    const { slot, list } = filaments(labels, colors, names),
      objectName = xml(
        clean(title)
          .replace(/[\u0000-\u001F\u007F]+/g, ' ')
          .trim()
          .slice(0, 120) || 'Design'
      );
    const encoder = new TextEncoder(),
      enc = {
        encode: (s) => {
          const b = encoder.encode(s);
          return new Uint8Array(b.buffer, b.byteOffset, b.length);
        },
      };
    // Streamed: the XML is encoded and compressed in 64 KB pieces as it is written, so a phone only ever holds the
    // compressed file, never the whole model as one giant string or buffer.
    const out = [];
    let zipError = null;
    const zip = new fflate.Zip((err, data) => {
      if (err) zipError = err;
      else if (data?.length) out.push(data);
    });
    const mtime = new Date(2026, 0, 1, 12); // fixed date, so the same design always gives the same bytes
    const entry = (name, level) => {
      const f = new fflate.ZipDeflate(name, { level });
      f.mtime = mtime;
      zip.add(f);
      return f;
    };
    const small = (name, text) => entry(name, 6).push(enc.encode(text), true);
    small(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="config" ContentType="text/xml"/>\n</Types>\n'
    );
    small(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n'
    );
    const modelEntry = entry('3D/3dmodel.model', faces > 600000 ? 1 : 6);
    let chunk = '';
    const flush = (last = false) => {
      if (chunk || last) {
        modelEntry.push(enc.encode(chunk), last);
        chunk = '';
      }
      if (zipError) throw zipError;
    };
    const put = (s) => {
      chunk += s;
      if (chunk.length > 1 << 16) flush();
    };
    put(
      '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n'
    );
    put(
      ' <metadata name="Title">' +
        objectName +
        '</metadata>\n <metadata name="Application">' +
        xml(application) +
        '</metadata>\n <metadata name="slic3rpe:Version3mf">1</metadata>\n'
    );
    put(' <resources>\n  <basematerials id="1">\n');
    for (const f of list) put('   <base name="' + xml(clean(f.name)) + '" displaycolor="' + f.color + 'FF"/>\n');
    put('  </basematerials>\n  <object id="2" type="model" name="' + objectName + '" pid="1" pindex="0">\n   <mesh>\n    <vertices>\n');
    for (let i = 0; i < P.length; i += 3) put('     <vertex x="' + num(P[i]) + '" y="' + num(P[i + 1]) + '" z="' + num(P[i + 2]) + '"/>\n');
    put('    </vertices>\n    <triangles>\n');
    for (let f = 0; f < faces; f++) {
      const k = slot[labels[f]] || 0,
        base = '     <triangle v1="' + I[f * 3] + '" v2="' + I[f * 3 + 1] + '" v3="' + I[f * 3 + 2] + '"';
      if (!k) {
        put(base + '/>\n');
        continue;
      }
      const code = paintCode(k + 1);
      put(base + ' pid="1" p1="' + k + '" paint_color="' + code + '" slic3rpe:mmu_segmentation="' + code + '"/>\n');
    }
    put('    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build>\n  <item objectid="2"/>\n </build>\n</model>\n');
    flush(true);
    // PrusaSlicer object/volume names: body on extruder 1, painted regions set per triangle above.
    const prusa =
      '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n <object id="2" instances_count="1">\n  <metadata type="object" key="name" value="' +
      objectName +
      '"/>\n  <metadata type="object" key="extruder" value="1"/>\n  <volume firstid="0" lastid="' +
      (faces - 1) +
      '">\n   <metadata type="volume" key="name" value="' +
      objectName +
      '"/>\n   <metadata type="volume" key="volume_type" value="ModelPart"/>\n   <metadata type="volume" key="extruder" value="0"/>\n  </volume>\n </object>\n</config>\n';
    small('Metadata/Slic3r_PE_model.config', prusa);
    zip.end();
    if (zipError) throw zipError;
    const bytes = concat(out);
    out.length = 0;
    return {
      bytes,
      filaments: list.map((f, i) => ({ slot: i + 1, color: f.color, name: f.name, labels: f.labels })),
      triangles: faces,
      vertices: P.length / 3,
    };
  }
  function concat(arrays) {
    let n = 0;
    for (const a of arrays) n += a.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const a of arrays) {
      out.set(a, o);
      o += a.length;
    }
    return out;
  }
  return { MAX_FILAMENTS, NAMES, paintCode, normalizeColor, faceLabels, carryLabels, filaments, sanitizeFilename, build };
})();
