'use strict';
self.window = self;
importScripts(
  'mesh-core.js',
  'template-core.js',
  'template-render.js',
  'mesh-repair.js',
  'template-sharp.js',
  'custom-template.js',
  'vendor/earcut.js',
  'watertight.js',
  'vendor/fflate.min.js',
  'color-3mf.js'
);
const preparedCache = new Map();
// The built-in model's surface files are personal (personal/templates/, personal mode only); the page sends their address.
async function getTemplate(quality, url) {
  if (!preparedCache.has(quality))
    preparedCache.set(
      quality,
      (async () => {
        if (!url) throw Error('The built-in model is not part of this app. Import an STL to start.');
        const response = await fetch(url);
        if (!response.ok) throw Error('The model surface could not be loaded. Please reload.');
        const raw = await response.arrayBuffer();
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
        return SleeveTemplate.decode(await new Response(stream).arrayBuffer());
      })()
    );
  try {
    return await preparedCache.get(quality);
  } catch (error) {
    preparedCache.delete(quality);
    throw error;
  }
}
// Custom STL templates arrive with the job; the latest one per quality is cached here.
const customCache = new Map();
function resolveTemplate(data, quality) {
  const t = data.template;
  if (!t || t.kind !== 'custom') return getTemplate(quality, data.builtinSurface);
  const key = t.key + ':' + quality;
  if (t.prepared) {
    for (const k of customCache.keys()) if (k.endsWith(':' + quality)) customCache.delete(k);
    customCache.set(key, t.prepared);
  }
  if (customCache.has(key)) return customCache.get(key);
  if (t.base) {
    const prepared = CustomTemplate.prepare(t.base, { quality, onProgress: (message) => postMessage({ id: data.id, progress: message }) });
    customCache.set(key, prepared);
    return prepared;
  }
  throw Error('The custom template is not loaded in this preview. Change a setting to retry, or upload the STL again.');
}
const transferPrepared = (p) => [p.positions.buffer, p.normals.buffer, p.indices.buffer, p.distance.buffer, p.thickness.buffer, p.uv.buffer, p.outer.buffer];
// Every imported STL is made watertight here, the moment it is imported: holes are capped, stray faces removed and
// normals pointed outward (Watertight: pure-JS fill first, then the bundled Manifold library only if still needed).
// Closed files pass through untouched. The outcome is a neutral note on the report, never an error.
async function autoWatertight(source, report, progress) {
  if (report.closed) return { source, report };
  progress('Making it watertight');
  let w = null;
  try {
    w = await Watertight.makeAsync(source.positions, source.indices, { maxCells: 3e6 });
  } catch (error) {
    return { source, report: { ...report, autoRepair: { closed: false, error: String(error.message || error) } } };
  }
  if (!w.report.closed && w.report.boundary >= report.boundary) return { source, report: { ...report, autoRepair: w.report } };
  const r = w.report;
  return {
    source: { positions: w.positions, indices: w.indices, closed: r.closed },
    report: { ...report, ...CustomTemplate.analyze(w.positions, w.indices), repaired: true, autoRepair: r, autoRepairNote: Watertight.describe(r) },
  };
}
async function customPrepare(data) {
  const progress = (message) => postMessage({ id: data.id, progress: message });
  let source = data.source,
    report = data.report;
  if (data.buffer || data.repair) {
    progress('Reading STL');
    const loaded = CustomTemplate.load(data.buffer || CustomTemplate.toBinarySTL(source.positions, source.indices));
    ({ source, report } = await autoWatertight(loaded.source, loaded.report, progress));
  }
  progress('Orienting');
  const base = CustomTemplate.orient({ ...source, closed: !!report?.closed }, data.orientation),
    display = CustomTemplate.decimate(base, data.displayTriangles > 0 ? data.displayTriangles : undefined);
  progress('Preparing preview surface');
  const preview = CustomTemplate.prepare(display, { quality: 'preview', onProgress: progress });
  const sendSource = !!(data.buffer || data.repair),
    baseOut = {
      positions: base.positions,
      indices: base.indices,
      height: base.height,
      bounds: base.bounds,
      chart: base.chart,
      closed: base.closed,
      orientation: base.orientation,
    };
  const displayOut =
    display === base
      ? null
      : {
          positions: display.positions,
          indices: display.indices,
          height: display.height,
          bounds: display.bounds,
          chart: display.chart,
          closed: display.closed,
          orientation: display.orientation,
          decimated: true,
          sourceTriangles: display.sourceTriangles,
        };
  // Crease normals for the plain view of the model (template-render.js previewCrease), made here so the page does not
  // compute them on its main thread. Same function, so the shading is unchanged.
  const shown = displayOut || baseOut;
  shown.crease = previewCrease(shown.positions, shown.indices);
  const transfer = [...transferPrepared(preview), shown.crease.positions.buffer, shown.crease.normals.buffer, shown.crease.indices.buffer, shown.crease.src.buffer];
  if (sendSource) transfer.push(source.positions.buffer);
  // Base positions are copied (not transferred) because print preparation below still needs them.
  postMessage({ id: data.id, stage: 'ready', source: sendSource ? source : null, report, base: baseOut, display: displayOut, preview }, transfer);
  if (data.skipPrint) return;
  progress('Preparing print surface');
  const print = CustomTemplate.prepare(base, { quality: 'print', onProgress: progress });
  postMessage({ id: data.id, stage: 'print', print }, transferPrepared(print));
}
// Contour spacing: desktop defaults, or the lighter phone limits the page sends (options.exportSpacing/previewSpacing).
const jobSpacing = (data) => (data.type === 'export' ? data.options?.exportSpacing || 0.14 : data.options?.previewSpacing || 0.24);
const buildWith = (prepared, options, data) =>
  options.sharp
    ? SharpSleeve.buildAdaptive(prepared, { ...options, sharpSpacing: jobSpacing(data), weldSafe: data.template?.kind === 'custom' })
    : SleeveTemplate.build(prepared, options);
// Textured custom templates (bumps, discs, knurling): embossed side designs become raised pads above the texture
// (CustomTemplate.buildTexturePads) instead of being draped over it, which would break them into fragments.
// Everything else - deboss, bottom logos, and all jobs on the built-in model - takes the normal path unchanged.
function buildRelief(prepared, data) {
  const options = data.options,
    list = options.designs;
  if (data.template?.kind !== 'custom' || !prepared.texture?.textured || !list?.length) return buildWith(prepared, options, data);
  if (data.template.raiseOnTexture === false) return noteDeboss(buildWith(prepared, options, data), list, options);
  const raise = list.map((d) => !!d.heightmap && !d.surface && !(d.negative ?? options.negative));
  if (!raise.includes(true)) return noteDeboss(buildWith(prepared, options, data), list, options);
  const rest = list.filter((d, i) => !raise[i]),
    picked = list.filter((d, i) => raise[i]).map((d) => ({ ...d, sharp: d.sharp ?? options.sharp, maxHeight: d.maxHeight ?? options.maxHeight }));
  const base = buildWith(prepared, { ...options, designs: rest, heightmap: null }, data);
  const pads = CustomTemplate.buildTexturePads(prepared, picked, { spacing: jobSpacing(data) });
  const nb = base.positions.length / 3,
    fb = base.indices.length / 3,
    positions = new Float32Array(base.positions.length + pads.positions.length),
    indices = new Uint32Array(base.indices.length + pads.indices.length);
  positions.set(base.positions);
  positions.set(pads.positions, base.positions.length);
  indices.set(base.indices);
  for (let i = 0; i < pads.indices.length; i++) indices[base.indices.length + i] = pads.indices[i] + nb;
  // Pads carry full relief colour in the preview; their side walls are listed like sharp-edge walls.
  const amplitude = new Float32Array(positions.length / 3);
  amplitude.set(base.amplitude.subarray(0, nb));
  amplitude.fill(1, nb);
  // Colour owners (original design index + 1) so a multi-colour 3MF can give every design its own filament.
  const restIds = list.map((d, i) => i).filter((i) => !raise[i]),
    pickedIds = list.map((d, i) => i).filter((i) => raise[i]),
    owner = new Uint8Array(positions.length / 3);
  if (base.owner)
    for (let i = 0; i < nb; i++) {
      const o = base.owner[i];
      owner[i] = o ? restIds[o - 1] + 1 : 0;
    }
  for (let i = 0; i < pads.owner.length; i++) {
    const o = pads.owner[i];
    owner[nb + i] = o ? pickedIds[o - 1] + 1 : 0;
  }
  const walls = new Uint32Array((base.walls?.length || 0) + pads.walls.length);
  if (base.walls) walls.set(base.walls);
  for (let i = 0; i < pads.walls.length; i++) walls[(base.walls?.length || 0) + i] = pads.walls[i] + fb;
  const byRest = base.info.affectedByDesign || rest.map(() => (base.info.affected ? 1 : 0));
  let r = 0,
    k = 0;
  const affectedByDesign = list.map((d, i) => (raise[i] ? pads.counts[k++] : (byRest[r++] ?? 0))),
    padCount = pads.counts.reduce((a, b) => a + b, 0);
  return noteDeboss(
    {
      positions,
      indices,
      amplitude,
      owner,
      walls,
      info: {
        ...base.info,
        affected: (base.info.affected || 0) + padCount,
        affectedByDesign,
        raised: pads.counts.filter(Boolean).length,
        textureDepth: prepared.texture.depth,
      },
    },
    list,
    options
  );
}
// Deboss cannot be carved through bumps without a boolean cut, so on a textured surface it reaches only the
// smooth patches (often nothing). Count those designs so preview and export can say why.
function noteDeboss(result, list, options) {
  const n = list.filter((d) => d.heightmap && !d.surface && (d.negative ?? options.negative)).length;
  if (n) result.info.textureDeboss = n;
  return result;
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'custom-prepare') {
      await customPrepare(data);
      return;
    }
    // Project files embed the model as gzipped binary STL. Packing a 1.3M-triangle model took ~0.6 s of the page's
    // main thread on a throttled CPU, so it is done here.
    if (data.type === 'encode-stl') {
      const stl = CustomTemplate.toBinarySTL(data.positions, data.indices, data.header);
      const gz = new Uint8Array(await new Response(new Blob([stl]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
      postMessage({ id: data.id, gz }, [gz.buffer]);
      return;
    }
    if (data.type === 'custom-print') {
      const print = CustomTemplate.prepare(data.base, { quality: 'print', onProgress: (message) => postMessage({ id: data.id, progress: message }) });
      postMessage({ id: data.id, stage: 'print', print }, transferPrepared(print));
      return;
    }
    // Exports report their stage so the UI can show progress (and knows the worker is alive) on long jobs.
    const stage = data.type === 'export' ? (message) => postMessage({ id: data.id, progress: message, exportStage: true }) : () => {};
    stage('Loading template');
    const prepared = await resolveTemplate(data, data.type === 'export' && data.options?.exportSurface !== 'preview' ? 'print' : 'preview');
    stage('Forming relief');
    const result = buildRelief(prepared, data);
    if (data.type === 'export') {
      // Multi-colour 3MF: one colour label per face, carried across any repair below.
      const color = data.format === '3mf';
      let labels = color ? Color3MF.faceLabels(result.indices, result.owner, result.walls) : null;
      const carry = (repaired) => {
        if (color) labels = Color3MF.carryLabels(result.positions, result.indices, labels, repaired.positions, repaired.indices);
      };
      // Repair validates its own output, so its report doubles as the export mesh check below.
      let checked = null;
      if (data.repair) {
        stage('Making watertight');
        const repaired = MeshRepair.repair(result.positions, result.indices);
        if (repaired.report.closed) carry(repaired);
        if (!repaired.report.closed) throw Error('Repair could not close this mesh. Reduce relief depth or adjust placement.');
        result.positions = repaired.positions;
        result.indices = repaired.indices;
        const r = repaired.report;
        checked = { triCount: r.triCount, zeroArea: r.zeroArea, boundary: r.boundary, nonManifold: r.nonManifold };
      }
      if ((data.options.designs?.length || data.options.heightmap) && result.info.affected === 0)
        throw Error('The design is not on a printable surface. Move it, resize it, or check background removal.');
      const missing = result.info.affectedByDesign?.indexOf(0) ?? -1;
      if (missing >= 0) {
        // Name the bottom logo separately: its preview can succeed on the finer preview surface while a very
        // dense custom template keeps its original (unrefined) underside triangles for export.
        if (result.info.textureDeboss && (data.options.designs?.[missing]?.negative ?? data.options.negative))
          throw Error("Carved designs cannot be cut into this template's textured surface. Choose Raised for that side; raised designs sit above the texture.");
        if (data.options.designs?.[missing]?.surface !== 'underside')
          throw Error('One side has no artwork on a printable surface. Check its placement and background removal.');
        throw Error(
          data.template?.kind === 'custom'
            ? "The bottom logo does not reach a printable part of this template's underside. Move or enlarge it, or use a simpler STL so the underside keeps more detail."
            : 'The bottom logo is not on a printable surface. Check its placement.'
        );
      }
      if (!checked) stage('Checking mesh');
      let v = checked || MeshCore.validateMesh(result.positions, result.indices);
      // A flawed mesh is repaired automatically (as if Make watertight were on) instead of failing the export.
      if (!checked && (v.boundary || v.nonManifold || v.zeroArea)) {
        stage('Making watertight');
        try {
          const repaired = MeshRepair.repair(result.positions, result.indices),
            r = repaired.report;
          if (r.closed && !r.boundary && !r.nonManifold && !r.zeroArea) {
            carry(repaired);
            result.positions = repaired.positions;
            result.indices = repaired.indices;
            v = { triCount: r.triCount, zeroArea: 0, boundary: 0, nonManifold: 0 };
            result.info.autoRepaired = true;
          }
        } catch (error) {
          console.warn('Automatic repair failed:', error);
        }
      }
      if (v.boundary || v.nonManifold || v.zeroArea)
        throw Error(
          'Mesh check: ' +
            v.zeroArea +
            ' collapsed faces, ' +
            v.boundary +
            ' open edges, ' +
            v.nonManifold +
            ' non-manifold edges. Reduce depth or move the design.'
        );
      // Export Z-up for slicers, preserving the template shape and millimeter scale.
      // The imported model keeps its own base and orientation; it is only seated on the bed (Z = 0) if it floats or sinks.
      const positions = MeshCore.toBedPose(result.positions, { centre: false });
      stage('Writing ' + (data.format === 'obj' ? 'OBJ' : color ? '3MF' : 'STL'));
      if (color) {
        const c = data.color || {},
          out = Color3MF.build({ positions, indices: result.indices, labels }, { colors: c.colors, names: c.names, title: c.title });
        const buffer = out.bytes.buffer.byteLength === out.bytes.byteLength ? out.bytes.buffer : out.bytes.slice().buffer;
        postMessage({ id: data.id, validation: v, info: result.info, buffer, filaments: out.filaments }, [buffer]);
      } else if (data.format === 'obj')
        postMessage({
          id: data.id,
          validation: v,
          info: result.info,
          text: MeshCore.exportOBJ(positions, result.indices, data.template?.kind === 'custom' ? 6 : 4),
        });
      else {
        const buffer = MeshCore.exportSTL(positions, result.indices);
        postMessage({ id: data.id, validation: v, info: result.info, buffer }, [buffer]);
      }
    } else {
      const indices = new Uint32Array(result.indices),
        crease = previewCrease(result.positions, indices, result.walls);
      // Sharp previews: the final vertex, normal, index and colour arrays are built here too (template-render.js
      // sharpArrays), so the page only hands them to the GPU after each slider step.
      const built = result.walls?.length ? sharpArrays(result.positions, indices, result.walls, result.amplitude, crease) : null;
      if (built) crease.built = built;
      postMessage({ id: data.id, positions: result.positions, indices, amplitude: result.amplitude, walls: result.walls, info: result.info, crease }, [
        ...(built ? [built.p.buffer, built.n.buffer, built.out.buffer, built.colors.buffer] : []),
        result.positions.buffer,
        indices.buffer,
        result.amplitude.buffer,
        crease.positions.buffer,
        crease.normals.buffer,
        crease.indices.buffer,
        crease.src.buffer,
      ]);
    }
  } catch (error) {
    // A rare sliver can still fold over at a sharp letter edge and collapse in the written file. The app handles that
    // itself: the export is rebuilt once with smooth contours (same artwork and depth) instead of showing an error.
    const sharp = data.options && (data.options.sharp || (data.options.designs || []).some((d) => d && d.sharp));
    if (data.type === 'export' && !data.smoothRetry && sharp && /^(Repair could not|Mesh check)/.test(error.message || '')) {
      const options = { ...data.options, sharp: false, designs: data.options.designs && data.options.designs.map((d) => d && { ...d, sharp: false }) };
      return self.onmessage({ data: { ...data, options, smoothRetry: true } });
    }
    // Sharp edges adapt to the mesh budget on their own (SharpSleeve.buildAdaptive), so a budget error is not expected here.
    const message =
      error.code === 'MESH_BUDGET'
        ? 'This design could not be formed with the detail this device allows. Change a setting to retry.'
        : error.message || 'Template processing failed.';
    postMessage({ id: data.id, error: message });
  }
};
