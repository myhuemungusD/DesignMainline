'use strict';
/* Combine STLs: a full-screen editor to import several STL/OBJ/3MF files, move, turn and size them, cut them
   with a plane, and combine them into a watertight result that can become the template or be exported.
   Geometry work runs in pieces-worker.js (piece-ops.js + the bundled Manifold library). Every piece is made
   watertight the moment it is imported, every cut face is capped, and bonded parts become one closed solid.
   Coordinates are the files' own: millimetres, Z up (shown Y-up on screen). */
const PiecesEditor = (() => {
  if (typeof document === 'undefined' || typeof THREE === 'undefined') return { open() {} };
  const D = typeof CaviotDevice !== 'undefined' ? CaviotDevice : null,
    light = !!D && D.device.displayTriangles < 300000;
  const LIMITS = { piece: D ? D.device.displayTriangles : 300000, merged: light ? 250000 : 1000000, fileMax: D ? D.device.customMaxTriangles : 2000000 };
  const AX = ['x', 'y', 'z'],
    SIDE = { x: ['right', 'left'], y: ['back', 'front'], z: ['top', 'bottom'] };
  const fmt = (n) => (Math.round(n * 10) / 10).toString();
  // ---------- Markup and styles ----------
  const style = document.createElement('style');
  style.textContent = `
#piecesEditor{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:var(--s0,#08080a);color:var(--t1,#f4f2ee);font-family:var(--sans,system-ui);z-index:960}
#piecesEditor[open]{display:flex;flex-direction:column}#piecesEditor::backdrop{background:#000}
.pe-top{display:flex;align-items:center;gap:8px;padding:max(8px,env(safe-area-inset-top)) 12px 8px;border-bottom:1px solid var(--b1,#222)}
.pe-top h2{flex:1;margin:0;font-size:17px;font-weight:650}
.pe-btn{min-height:44px;min-width:44px;padding:0 14px;border-radius:10px;border:1px solid var(--b2,#333);background:var(--s2,#15151a);color:var(--t1,#fff);font:inherit;font-size:14px;cursor:pointer;touch-action:manipulation}
.pe-btn:disabled{opacity:.4;cursor:not-allowed}.pe-btn.pe-primary{background:var(--accent,#ff6b00);border-color:transparent;color:#000;font-weight:650}
.pe-btn[aria-pressed="true"]{background:var(--accent-soft,rgba(255,107,0,.14));border-color:var(--accent,#ff6b00);color:var(--accent,#ff6b00)}
.pe-view{position:relative;flex:1;min-height:160px;touch-action:none}.pe-view canvas{display:block;width:100%;height:100%}
.pe-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:20px;color:var(--t2,#aaa);pointer-events:none}
.pe-busy{position:absolute;left:50%;top:12px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;max-width:calc(100% - 24px);padding:4px 4px 4px 14px;border-radius:999px;background:rgba(0,0,0,.7);font-size:13px}
.pe-busy span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pe-busy[hidden]{display:none}
.pe-stop{flex:none;min-height:36px;min-width:60px;border-radius:999px;border:1px solid var(--b2,#333);background:var(--s2,#15151a);color:inherit;font:inherit;font-size:13px;cursor:pointer}
.pe-panel{padding:10px 12px max(12px,env(safe-area-inset-bottom));border-top:1px solid var(--b1,#222);background:var(--s1,#0e0e11);max-height:52vh;overflow:auto}
.pe-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:8px}
.pe-chip{flex:none;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pe-tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:4px 0 10px}
.pe-row{display:grid;grid-template-columns:44px 1fr 84px;gap:8px;align-items:center;margin:6px 0}
.pe-row label{font-size:13px;color:var(--t2,#aaa)}
.pe-row input[type=number]{min-height:40px;width:100%;box-sizing:border-box;border-radius:8px;border:1px solid var(--b2,#333);background:var(--s2,#15151a);color:inherit;font:inherit;padding:0 6px}
.pe-row input[type=range]{width:100%;height:36px;accent-color:var(--accent,#ff6b00)}
.pe-seg{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.pe-seg .pe-btn{flex:1}
.pe-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.pe-actions .pe-btn{flex:1}
.pe-btn[hidden]{display:none!important}
.pe-h{margin:10px 0 2px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--t3,#777)}
.pe-status{min-height:1.3em;margin:8px 0 0;font-size:13px;color:var(--t2,#aaa)}
@media (min-width:900px){#piecesEditor[open]{flex-direction:row;flex-wrap:wrap;align-content:flex-start}.pe-top{flex:0 0 100%;box-sizing:border-box}.pe-view{flex:1 1 320px;min-width:0;height:calc(100% - 62px)}.pe-panel{width:380px;max-height:none;height:calc(100% - 62px);box-sizing:border-box;border-top:0;border-left:1px solid var(--b1,#222)}}`;
  document.head.appendChild(style);
  const root = document.createElement('dialog');
  root.id = 'piecesEditor';
  root.setAttribute('aria-labelledby', 'piecesTitle');
  root.innerHTML = `<div class="pe-top"><h2 id="piecesTitle">Combine STLs</h2><button type="button" class="pe-btn" id="piecesUndo" disabled>Undo</button><button type="button" class="pe-btn" id="piecesClose" aria-label="Close">✕</button></div>
<div class="pe-view" id="piecesView"><p class="pe-empty" id="piecesEmpty">Add two or more STL, OBJ or 3MF files.<br>Each one is made watertight as it is imported.</p><div class="pe-busy" id="piecesBusy" hidden><span id="piecesBusyText"></span><button type="button" class="pe-stop" id="piecesStop">Stop</button></div></div>
<div class="pe-panel">
 <div class="pe-chips" id="piecesChips"></div>
 <div class="pe-tabs" role="tablist"><button type="button" class="pe-btn" data-mode="move">Move</button><button type="button" class="pe-btn" data-mode="cut">Cut</button><button type="button" class="pe-btn" data-mode="combine">Combine</button></div>
 <div id="piecesMove"></div><div id="piecesCut" hidden></div><div id="piecesCombine" hidden></div>
 <p class="pe-status" id="piecesStatus" role="status"></p>
</div>
<input type="file" id="piecesInput" multiple hidden>`;
  document.body.appendChild(root);
  const $ = (id) => root.querySelector('#' + id),
    input = $('piecesInput');
  // iOS greys out files without a known type, so it gets any file and TemplateFormats checks the content.
  input.accept = D && D.iOS ? '' : typeof TemplateFormats !== 'undefined' ? TemplateFormats.ACCEPT : '.stl';
  const row = (id, label, min, max, step, unit) =>
    `<div class="pe-row"><label for="${id}">${label}</label><input type="range" data-slider-ready="1" id="${id}" min="${min}" max="${max}" step="${step}"><input type="number" id="${id}N" min="${min}" max="${max}" step="${step}" aria-label="${label} ${unit}"></div>`;
  $('piecesMove').innerHTML =
    '<p class="pe-h">Position (mm)</p>' +
    AX.map((a) => row('pePos' + a, a.toUpperCase(), -200, 200, 0.5, 'mm')).join('') +
    '<p class="pe-h">Turn (°)</p>' +
    AX.map((a) => row('peRot' + a, a.toUpperCase(), -180, 180, 1, 'degrees')).join('') +
    '<p class="pe-h">Size</p>' +
    row('peScale', '%', 10, 400, 1, 'percent') +
    '<div class="pe-actions"><button type="button" class="pe-btn" id="peFloor">Drop to floor</button><button type="button" class="pe-btn" id="peTurn">Turn 90°</button><button type="button" class="pe-btn" id="peDelete">Delete</button></div>';
  $('piecesCut').innerHTML =
    '<p class="pe-h">Cut across</p><div class="pe-seg" id="peAxis"><button type="button" class="pe-btn" data-axis="x">X</button><button type="button" class="pe-btn" data-axis="y">Y</button><button type="button" class="pe-btn" data-axis="z">Z</button></div>' +
    row('peCutAt', 'At', 0, 1, 0.1, 'mm') +
    '<p class="pe-h">Keep</p><div class="pe-seg" id="peKeep"><button type="button" class="pe-btn" data-keep="above"></button><button type="button" class="pe-btn" data-keep="below"></button><button type="button" class="pe-btn" data-keep="both">Both</button></div>' +
    '<div class="pe-actions"><button type="button" class="pe-btn pe-primary" id="peCut">Cut</button></div>';
  $('piecesCombine').innerHTML =
    '<p class="pe-h" id="peCombineInfo"></p><div class="pe-actions"><button type="button" class="pe-btn pe-primary" id="peMerge">Combine into one</button></div>' +
    '<div class="pe-actions"><button type="button" class="pe-btn pe-primary" id="peUse">Use as template</button><button type="button" class="pe-btn" id="peExport">Export STL</button></div>';
  // Each slider has its own number box (the shared slider code would add a second one, so it is linked here instead).
  for (const r of root.querySelectorAll('.pe-row input[type=range]')) r._sliderNum = $(r.id + 'N');
  // ---------- State ----------
  let pieces = [],
    selected = null,
    mode = 'move',
    cut = { axis: 'z', at: 0, keep: 'both' },
    busy = false,
    history = [],
    nextId = 1,
    merged = false;
  const snapshot = () => {
    history.push({ pieces: pieces.map((p) => ({ ...p, pos: [...p.pos], rot: [...p.rot] })), selected, merged });
    if (history.length > 20) history.shift();
    $('piecesUndo').disabled = false;
  };
  const current = () => pieces.find((p) => p.id === selected) || null;
  const status = (text) => {
    $('piecesStatus').textContent = text || '';
  };
  // ---------- Worker ----------
  let worker = null,
    jobId = 0;
  const jobs = new Map();
  function run(message, transfer = []) {
    if (!worker) {
      // A worker that cannot start (blocked script, out of memory) rejects the job, so the busy line ends with a message.
      if (typeof Worker !== 'function') return Promise.reject(Error('The geometry worker could not start. Reload and try again.'));
      try {
        worker = new Worker('pieces-worker.js');
      } catch (error) {
        worker = null;
        return Promise.reject(Error('The geometry worker could not start. Reload and try again.'));
      }
      const w = worker;
      worker.onmessage = ({ data }) => {
        if (!data || typeof data !== 'object') return;
        const j = jobs.get(data.id);
        if (!j) return;
        if (data.progress) {
          $('piecesBusyText').textContent = data.progress + '…';
          return;
        }
        jobs.delete(data.id);
        data.error ? j.reject(Error(data.error)) : j.resolve(data);
      };
      worker.onerror = (e) => {
        e.preventDefault?.();
        // Stop may already have ended this worker (and cleared worker) before its error event arrives.
        w.terminate();
        if (worker !== w) return;
        for (const j of jobs.values()) j.reject(Error('The geometry worker stopped. Try again.'));
        jobs.clear();
        worker = null;
      };
      // A result that cannot be received (messageerror) ends every waiting job now instead of leaving the busy line up.
      worker.onmessageerror = () => {
        w.terminate();
        if (worker !== w) return;
        for (const j of jobs.values()) j.reject(Error('The geometry worker result could not be read. Try again.'));
        jobs.clear();
        worker = null;
      };
    }
    const id = ++jobId;
    return new Promise((resolve, reject) => {
      jobs.set(id, { resolve, reject });
      worker.postMessage({ ...message, id }, transfer);
    });
  }
  // Stop: end the worker mid-job. Whatever finished before stays; nothing half-done is kept.
  let stopped = false;
  function stop() {
    if (!busy) return;
    stopped = true;
    worker?.terminate();
    worker = null;
    for (const j of jobs.values()) j.reject(Object.assign(Error('Stopped.'), { stopped: true }));
    jobs.clear();
  }
  async function job(label, fn) {
    if (busy) return;
    busy = true;
    stopped = false;
    sync();
    $('piecesBusy').hidden = false;
    $('piecesBusyText').textContent = label + '…';
    try {
      await fn();
    } catch (error) {
      status(error.stopped ? 'Stopped. Nothing was changed by that step.' : error.message || String(error));
    } finally {
      busy = false;
      $('piecesBusy').hidden = true;
      sync();
    }
  }
  const worldPiece = (p) => ({ positions: p.positions, indices: p.indices, matrix: PieceOps.composeMatrix(p.pos, p.rot, p.scale) });
  // ---------- 3D view ----------
  let renderer = null,
    scene,
    camera,
    controls,
    group,
    plane,
    grid,
    raf = 0;
  const meshes = new Map();
  const MAT = {
    piece: new THREE.MeshStandardMaterial({ color: 0x9a9890, roughness: 0.55, metalness: 0.05 }),
    sel: new THREE.MeshStandardMaterial({ color: 0xff8a3d, roughness: 0.5, metalness: 0.05 }),
    plane: new THREE.MeshBasicMaterial({ color: 0xff6b00, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
  };
  function initView() {
    if (renderer) return;
    const view = $('piecesView');
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, D ? D.limits.pixelRatio : 2));
    renderer.setClearColor(0x0e0e11);
    view.prepend(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000);
    camera.position.set(140, 120, 180);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x303038, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    group = new THREE.Group();
    group.rotation.x = -Math.PI / 2;
    scene.add(group); // Z-up file coordinates shown Y-up
    grid = new THREE.GridHelper(400, 40, 0x444450, 0x26262c);
    scene.add(grid);
    plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), MAT.plane);
    plane.visible = false;
    group.add(plane);
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 20, 0);
    let down = null;
    renderer.domElement.addEventListener('pointerdown', (e) => {
      down = [e.clientX, e.clientY];
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      pick(e);
    });
    new ResizeObserver(resize).observe(view);
    resize();
  }
  function resize() {
    if (!renderer) return;
    const v = $('piecesView'),
      w = v.clientWidth || 1,
      h = v.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function loop() {
    raf = requestAnimationFrame(loop);
    controls.update();
    renderer.render(scene, camera);
  }
  function pick(e) {
    const r = renderer.domElement.getBoundingClientRect(),
      ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, (-(e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects([...meshes.values()], false)[0];
    if (hit) {
      selected = hit.object.userData.id;
      sync();
    }
  }
  function meshFor(p) {
    let m = meshes.get(p.id);
    if (!m || m.userData.positions !== p.positions) {
      if (m) {
        group.remove(m);
        m.geometry.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(p.indices, 1));
      geo.computeVertexNormals();
      m = new THREE.Mesh(geo, MAT.piece);
      m.matrixAutoUpdate = false;
      m.userData = { id: p.id, positions: p.positions };
      meshes.set(p.id, m);
      group.add(m);
    }
    m.matrix.fromArray(PieceOps.composeMatrix(p.pos, p.rot, p.scale));
    m.matrixWorldNeedsUpdate = true;
    m.material = p.id === selected ? MAT.sel : MAT.piece;
    return m;
  }
  function worldBox(list = pieces) {
    const b = new THREE.Box3();
    for (const p of list) {
      const m = meshFor(p);
      m.geometry.computeBoundingBox();
      b.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrix));
    }
    return b;
  }
  function frame() {
    if (!pieces.length) return;
    const b = worldBox(),
      c = b.getCenter(new THREE.Vector3()),
      s = b.getSize(new THREE.Vector3()),
      r = Math.max(s.x, s.y, s.z, 20);
    controls.target.set(c.x, c.z, -c.y);
    camera.position.set(c.x + r * 1.2, c.z + r * 0.9, -c.y + r * 1.6);
    controls.update();
  }
  // ---------- Panel sync ----------
  function setPair(id, v) {
    const r = $(id),
      n = $(id + 'N');
    r.value = v;
    if (document.activeElement !== n) n.value = fmt(v);
  }
  function sync() {
    for (const [id, m] of meshes)
      if (!pieces.some((p) => p.id === id)) {
        group.remove(m);
        m.geometry.dispose();
        meshes.delete(id);
      }
    pieces.forEach(meshFor);
    $('piecesEmpty').hidden = pieces.length > 0;
    const chips = $('piecesChips');
    chips.innerHTML = '';
    for (const p of pieces) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pe-btn pe-chip';
      b.textContent = p.name;
      b.setAttribute('aria-pressed', String(p.id === selected));
      b.onclick = () => {
        selected = p.id;
        sync();
      };
      chips.append(b);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'pe-btn';
    add.id = 'piecesAdd';
    add.textContent = '＋ Add STL';
    add.disabled = busy;
    add.onclick = () => {
      input.value = '';
      input.click();
    };
    chips.append(add);
    for (const b of root.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    $('piecesMove').hidden = mode !== 'move';
    $('piecesCut').hidden = mode !== 'cut';
    $('piecesCombine').hidden = mode !== 'combine';
    const p = current();
    for (const el of root.querySelectorAll('#piecesMove input,#piecesMove button,#piecesCut input,#piecesCut button')) el.disabled = busy || !p;
    if (p) {
      AX.forEach((a, i) => {
        setPair('pePos' + a, p.pos[i]);
        setPair('peRot' + a, p.rot[i]);
      });
      setPair('peScale', Math.round(p.scale * 100));
    }
    // Cut range follows the selected piece's world box along the chosen axis.
    const ai = AX.indexOf(cut.axis);
    if (p) {
      const b = worldBox([p]),
        lo = [b.min.x, b.min.y, b.min.z][ai],
        hi = [b.max.x, b.max.y, b.max.z][ai];
      const r = $('peCutAt'),
        n = $('peCutAtN');
      r.min = n.min = fmt(lo);
      r.max = n.max = fmt(hi);
      if (!(cut.at > lo && cut.at < hi)) cut.at = (lo + hi) / 2;
      setPair('peCutAt', cut.at);
      const s = b.getSize(new THREE.Vector3()),
        size = Math.max(s.x, s.y, s.z) * 1.4 + 10,
        c = b.getCenter(new THREE.Vector3());
      plane.visible = mode === 'cut';
      plane.scale.set(size, size, 1);
      plane.position.set(c.x, c.y, c.z);
      plane.position.setComponent(ai, cut.at);
      plane.rotation.set(cut.axis === 'y' ? Math.PI / 2 : 0, cut.axis === 'x' ? Math.PI / 2 : 0, 0);
    } else plane.visible = false;
    for (const b of root.querySelectorAll('[data-axis]')) b.setAttribute('aria-pressed', String(b.dataset.axis === cut.axis));
    const [up, down] = SIDE[cut.axis];
    root.querySelector('[data-keep="above"]').textContent = 'Keep ' + up;
    root.querySelector('[data-keep="below"]').textContent = 'Keep ' + down;
    for (const b of root.querySelectorAll('[data-keep]')) b.setAttribute('aria-pressed', String(b.dataset.keep === cut.keep));
    $('peCombineInfo').textContent =
      pieces.length > 1
        ? pieces.length + ' pieces will be combined. Overlap or touch parts to bond them; separate parts stay as closed shells.'
        : pieces.length
          ? 'One piece, ready to use.'
          : 'Add pieces first.';
    $('peMerge').disabled = busy || pieces.length < 2;
    $('peMerge').hidden = pieces.length < 2;
    $('peUse').disabled = $('peExport').disabled = busy || !pieces.length;
    $('piecesUndo').disabled = busy || !history.length;
  }
  // ---------- Actions ----------
  async function addFiles(files) {
    await job('Importing', async () => {
      const notes = [];
      for (const file of files) {
        if (stopped) break;
        $('piecesBusyText').textContent = 'Importing ' + file.name + '…';
        let conv;
        try {
          conv = TemplateFormats.toSTL(await file.arrayBuffer(), file.name);
        } catch (error) {
          notes.push(file.name + ': ' + error.message);
          continue;
        }
        if (D) {
          const info = D.stlTriangles(new Uint8Array(conv.buffer, 0, Math.min(84, conv.buffer.byteLength)), conv.buffer.byteLength);
          if (info.count > LIMITS.fileMax) {
            notes.push(file.name + ' has about ' + Math.round(info.count / 1000) + 'k triangles, more than this device can open. Simplify it first.');
            continue;
          }
        }
        if (stopped) {
          notes.push('Stopped before ' + file.name + '.');
          break;
        }
        let res;
        try {
          res = await run({ type: 'import', buffer: conv.buffer, maxTriangles: LIMITS.piece }, [conv.buffer]);
        } catch (error) {
          if (error.stopped) {
            notes.push('Stopped before ' + file.name + '.');
            break;
          }
          notes.push(file.name + ': ' + error.message);
          continue;
        }
        if (!pieces.length) history = [];
        snapshot();
        const piece = res.piece,
          b = pieces.length ? worldBox() : null,
          pos = [...piece.origin];
        // Place each new piece beside the others so it is easy to see and pick; move it into place afterwards.
        if (b) {
          pos[0] = b.max.x + 5 + piece.size[0] / 2;
          pos[1] = (b.min.y + b.max.y) / 2;
          pos[2] = 0;
        } else pos[2] = 0;
        const p = { id: nextId++, name: conv.name.slice(0, 40) || 'Piece', positions: piece.positions, indices: piece.indices, pos, rot: [0, 0, 0], scale: 1 };
        pieces.push(p);
        selected = p.id;
        merged = false;
        const t = piece.report.triangles.toLocaleString();
        notes.push(
          p.name +
            ': ' +
            (piece.report.note || 'already watertight.') +
            (piece.report.simplifiedFrom ? ' Simplified to ' + t + ' triangles for this device.' : '')
        );
        sync();
      }
      status(notes.join(' '));
      frame();
    });
  }
  function edit(fn) {
    const p = current();
    if (!p || busy) return;
    fn(p);
    merged = false;
    sync();
  }
  let editSnap = 0;
  const beginEdit = () => {
    if (Date.now() - editSnap > 800) snapshot();
    editSnap = Date.now();
  };
  AX.forEach((a, i) => {
    for (const [id, apply] of [
      [
        'pePos' + a,
        (p, v) => {
          p.pos[i] = v;
        },
      ],
      [
        'peRot' + a,
        (p, v) => {
          p.rot[i] = v;
        },
      ],
    ]) {
      const on = (e) => {
        const v = parseFloat(e.target.value);
        if (!Number.isFinite(v)) return;
        beginEdit();
        edit((p) => apply(p, v));
      };
      $(id).addEventListener('input', on);
      $(id + 'N').addEventListener('change', on);
    }
  });
  {
    const on = (e) => {
      const v = parseFloat(e.target.value);
      if (!(v > 0)) return;
      beginEdit();
      edit((p) => {
        p.scale = Math.min(4, Math.max(0.1, v / 100));
      });
    };
    $('peScale').addEventListener('input', on);
    $('peScaleN').addEventListener('change', on);
  }
  $('peFloor').onclick = () => {
    snapshot();
    edit((p) => {
      const b = worldBox([p]);
      p.pos[2] -= b.min.z;
    });
  };
  $('peTurn').onclick = () => {
    snapshot();
    edit((p) => {
      p.rot[2] = ((((p.rot[2] + 90 + 180) % 360) + 360) % 360) - 180;
    });
  };
  $('peDelete').onclick = () => {
    const p = current();
    if (!p || busy) return;
    snapshot();
    pieces = pieces.filter((q) => q !== p);
    selected = pieces[0]?.id ?? null;
    merged = false;
    sync();
    status(p.name + ' removed.');
  };
  for (const b of root.querySelectorAll('[data-mode]'))
    b.onclick = () => {
      mode = b.dataset.mode;
      sync();
    };
  for (const b of root.querySelectorAll('[data-axis]'))
    b.onclick = () => {
      cut.axis = b.dataset.axis;
      cut.at = NaN;
      sync();
    };
  for (const b of root.querySelectorAll('[data-keep]'))
    b.onclick = () => {
      cut.keep = b.dataset.keep;
      sync();
    };
  {
    const on = (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) {
        cut.at = v;
        sync();
      }
    };
    $('peCutAt').addEventListener('input', on);
    $('peCutAtN').addEventListener('change', on);
  }
  $('peCut').onclick = () => {
    const p = current();
    if (!p) return;
    job('Cutting', async () => {
      const res = await run({ type: 'cut', piece: worldPiece(p), axis: cut.axis, offset: cut.at, keep: cut.keep, maxTriangles: LIMITS.piece });
      if (res.missed || !res.pieces.length) {
        status('The plane is outside this piece, so there is nothing to cut. Move the slider onto it.');
        return;
      }
      snapshot();
      const at = pieces.indexOf(p),
        names = SIDE[cut.axis];
      const made = res.pieces.map((r) => ({
        id: nextId++,
        name: (p.name + ' (' + (r.side === 'above' ? names[0] : names[1]) + ')').slice(0, 48),
        positions: r.positions,
        indices: r.indices,
        pos: r.origin,
        rot: [0, 0, 0],
        scale: 1,
      }));
      pieces.splice(at, 1, ...made);
      selected = made[0].id;
      merged = false;
      status('Cut into ' + made.length + (made.length === 1 ? ' piece' : ' pieces') + '. The cut face is capped, so each piece is watertight.');
    });
  };
  async function combine() {
    if (pieces.length < 2) return pieces[0];
    const res = await run({ type: 'merge', pieces: pieces.map(worldPiece), maxTriangles: LIMITS.merged });
    snapshot();
    const r = res.piece.report,
      p = { id: nextId++, name: 'Combined', positions: res.piece.positions, indices: res.piece.indices, pos: res.piece.origin, rot: [0, 0, 0], scale: 1 };
    pieces = [p];
    selected = p.id;
    merged = true;
    status(
      !r.bonded
        ? 'Combined as ' + r.components + ' separate closed shells. Still watertight; overlap or touch the parts before combining to bond them.'
        : 'Combined into one watertight solid (' + (res.piece.indices.length / 3).toLocaleString() + ' triangles).'
    );
    return p;
  }
  $('peMerge').onclick = () => job('Combining', combine);
  // The result in file coordinates (Z up, mm) as a binary STL.
  function resultSTL(p, { seat = false } = {}) {
    const w = PieceOps.worldMesh(worldPiece(p));
    // A file for the slicer sits on the bed: a piece left floating (or sunk) is moved to Z = 0, never rotated or recentred.
    if (seat && w.positions.length) {
      let low = Infinity;
      for (let i = 2; i < w.positions.length; i += 3) if (w.positions[i] < low) low = w.positions[i];
      if (Math.abs(low) > 1e-4) {
        w.positions = Float32Array.from(w.positions); // never edit the piece's own coordinates
        for (let i = 2; i < w.positions.length; i += 3) w.positions[i] -= low;
      }
    }
    return CustomTemplate.toBinarySTL(w.positions, w.indices, 'Caviot combined STL');
  }
  $('peExport').onclick = () =>
    job('Preparing STL', async () => {
      const p = await combine();
      const bytes = resultSTL(p, { seat: true });
      const blob = new Blob([bytes], { type: 'model/stl' });
      if (typeof downloadBlob === 'function') downloadBlob(blob, (pieces.length === 1 && !merged ? p.name : 'combined') + '.stl');
      else saveBlobWithAnchor(blob, 'combined.stl');
    });
  $('peUse').onclick = () =>
    job('Making the template', async () => {
      const p = await combine(),
        bytes = resultSTL(p);
      if (typeof useCustomTemplateBuffer !== 'function') throw Error('Templates are not available here.');
      close(); // The template is prepared (and its note shown) in the normal template panel.
      await useCustomTemplateBuffer(
        bytes,
        merged ? 'Combined STL' : p.name,
        { ...(typeof customDefaults !== 'undefined' ? customDefaults : {}), up: '+z', autoAlign: false },
        { activate: true }
      );
    });
  $('piecesUndo').onclick = () => {
    if (busy || !history.length) return;
    const s = history.pop();
    pieces = s.pieces;
    selected = s.selected;
    merged = s.merged;
    sync();
    status('Undone.');
  };
  input.onchange = () => {
    const files = [...(input.files || [])];
    if (files.length) addFiles(files);
  };
  function close() {
    if (root.open) root.close();
  }
  $('piecesStop').onclick = stop;
  $('piecesClose').onclick = () => {
    stop();
    close();
  };
  root.addEventListener('close', () => {
    cancelAnimationFrame(raf);
    raf = 0;
  });
  // Escape while working stops the job first; a second Escape closes.
  root.addEventListener('cancel', (e) => {
    if (busy) {
      e.preventDefault();
      stop();
    }
  });
  function open({ pick = true, mode: startMode } = {}) {
    if (startMode === 'move' || startMode === 'cut' || startMode === 'combine') mode = startMode;
    if (!root.open) root.showModal();
    initView();
    resize();
    if (!raf) loop();
    sync();
    if (pieces.length) frame();
    if (pick && !pieces.length) {
      input.value = '';
      try {
        input.click();
      } catch {}
    }
  }
  // ---------- Entry points: phone start screen and the template panel ----------
  function entry() {
    // Start screen Tools row (#emptyStartCombine / #emptyStartCut) is built by empty-start.js; wire clicks here
    // so the editor opens even if that file's handlers ran before PiecesEditor existed.
    const combine = document.getElementById('emptyStartCombine');
    if (combine) combine.onclick = () => open({ pick: true });
    const cut = document.getElementById('emptyStartCut');
    if (cut) cut.onclick = () => open({ pick: true, mode: 'cut' });
    // The phone Model section's Combine STLs / Cut buttons are created by phone-ui.js.
    const phoneCombine = document.getElementById('phoneCombineStl');
    if (phoneCombine) phoneCombine.onclick = () => open({ pick: true });
    const phoneCut = document.getElementById('phoneCutStl');
    if (phoneCut) phoneCut.onclick = () => open({ pick: true, mode: 'cut' });
    const up = document.querySelector('#customTemplateTools .custom-template-uploads');
    if (up && !document.getElementById('combineStlBtn')) {
      const d = document.createElement('div');
      d.className = 'custom-template-choice';
      d.innerHTML =
        '<button class="btn btn-ghost btn-sm" id="combineStlBtn" type="button">Combine STLs…</button><p class="muted-tip">Several files: move, cut, join.</p>';
      d.querySelector('button').onclick = () => open();
      // Next to Upload STL template, since both set the model shape.
      const upload = document.getElementById('uploadTemplateBtn')?.closest('.custom-template-choice');
      if (upload) upload.after(d);
      else up.append(d);
    }
  }
  entry();
  return {
    open,
    close,
    entry,
    addFiles,
    get pieces() {
      return pieces;
    },
    get busy() {
      return busy;
    },
    limits: LIMITS,
  };
})();
if (typeof window !== 'undefined') window.PiecesEditor = PiecesEditor;
