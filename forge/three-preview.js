let renderer, scene, camera, controls, meshObj = null;
let gridHelper = null, axesHelper = null;
let previewMesh = null; // pure {positions, indices}

function eachMaterial(material, fn) {
  if (Array.isArray(material)) material.forEach((item) => item && fn(item));
  else if (material) fn(material);
}

function styleGridMaterial(grid) {
  eachMaterial(grid && grid.material, (material) => {
    material.transparent = true;
    material.opacity = 0.72;
  });
}

// Filament grey with a soft highlight, shared by the sleeve and the flat plate.
function previewMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xd8d4cc,
    metalness: 0.04,
    roughness: 0.36,
    side: THREE.DoubleSide,
  });
}

// Preview-only. Raised tops are warm, the base stays grey, side walls are darker so the rim reads.
function tintFlatRelief(geo, mat) {
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  if (!pos || !nrm || pos.count < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = maxY - minY;
  if (!(span > 0.15)) return;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const raised = (pos.getY(i) - minY) / span > 0.62;
    const wall = Math.abs(nrm.getY(i)) < 0.62;
    const color = wall ? [0.46, 0.32, 0.20] : raised ? [1, 0.56, 0.24] : [0.80, 0.78, 0.74];
    colors[i * 3] = color[0];
    colors[i * 3 + 1] = color[1];
    colors[i * 3 + 2] = color[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  mat.vertexColors = true;
  mat.color.setHex(0xffffff);
}

// Disposing a material frees its shader program once nothing else uses it. A replacement material is only compiled at
// the next render, so disposing right away made every preview update compile the same shaders again (about a second on
// a phone). Disposing after the next drawn frame lets the replacement reuse the cached program.
const retiredMaterials = [];
function disposeMaterial(material) {
  if (!renderer) return eachMaterial(material, (item) => item.dispose());
  retiredMaterials.push(material);
}
function disposeRetiredMaterials() {
  for (const material of retiredMaterials.splice(0)) eachMaterial(material, (item) => item.dispose());
}

// SwiftShader and llvmpipe spend most of a frame on multisampling. The preview is created without it,
// then rebuilt with multisampling only when the context is a real GPU, so startup does not pay for a second context.
function softwareGL(gl) {
  try {
    const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || '') : '';
    return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
  } catch {
    return false;
  }
}

function initThree() {
  const container = els.threeContainer;
  if (!container || typeof THREE === 'undefined') return;
  const w = container.clientWidth || 600;
  const h = container.clientHeight || 500;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    // No WebGL (blocked, or the GPU process is exhausted): keep the editor and exports usable without the 3D view.
    console.warn('WebGL unavailable', error);
    renderer = null;
    container.classList.add('webgl-unavailable');
    container.setAttribute('data-webgl-note', '3D preview is unavailable in this browser. You can still edit and export.');
    return;
  }
  if (!softwareGL(renderer.getContext())) {
    const plain = renderer;
    try {
      const sharp = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      plain.forceContextLoss();
      plain.dispose();
      renderer = sharp;
    } catch (error) {
      renderer = plain;
      console.warn('Antialiased preview unavailable', error);
    }
  }
  // Phones cap the drawing buffer lower (CaviotDevice.limits.pixelRatio); desktop keeps 2.
  const maxRatio = typeof CaviotDevice !== 'undefined' ? CaviotDevice.limits.pixelRatio : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxRatio));
  renderer.setSize(w, h);
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 2000);
  camera.position.set(60, 50, 90);
  // The camera has to be in the scene so the view-relative lights below are rendered.
  scene.add(camera);
  // Slicer-style preview: a soft sky/ground fill, plus a key that sits up and to the side of the
  // camera so a raised wall catches light and the top face does not. No shadow maps (phones).
  const sky = new THREE.HemisphereLight(0xf4f7fb, 0x8a93a0, 0.42);
  scene.add(sky);
  const key = new THREE.DirectionalLight(0xfff6ee, 1.35);
  // A large camera-space offset, so the key stays a rake when the camera pulls back.
  key.position.set(240, 110, 30);
  camera.add(key);
  const fill = new THREE.DirectionalLight(0xd7e3f4, 0.28);
  fill.position.set(-180, 40, 70);
  camera.add(fill);

  gridHelper = new THREE.GridHelper(200, 40, 0x55545c, 0x292930);
  gridHelper.position.y = 0;
  styleGridMaterial(gridHelper);
  scene.add(gridHelper);

  axesHelper = new THREE.AxesHelper(28);
  axesHelper.position.set(0, 0.03, 0);
  scene.add(axesHelper);

  if (THREE.OrbitControls) {
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 30, 0);
    // Blender-style mouse navigation: MMB orbit, Shift+MMB pan, wheel zoom.
    controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    renderer.domElement.addEventListener('mousedown', (e) => {
      if (e.button !== 1 || !e.shiftKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      renderer.domElement.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        clientX: e.clientX,
        clientY: e.clientY,
        screenX: e.screenX,
        screenY: e.screenY,
        button: 2,
        buttons: 2,
      }));
    }, true);
  }

  // Mobile browsers reclaim WebGL contexts under memory pressure or when backgrounded. Keep the page alive,
  // tell the user, and let three.js rebuild its GPU state when the context comes back.
  const canvasEl = renderer.domElement;
  canvasEl.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    document.body.classList.add('webgl-lost');
    container.setAttribute('data-webgl-note', '3D preview paused while the browser frees graphics memory. Restoring…');
  }, false);
  canvasEl.addEventListener('webglcontextrestored', () => {
    document.body.classList.remove('webgl-lost');
    container.removeAttribute('data-webgl-note');
    onResize();
    if (typeof toast === 'function') toast('3D preview restored', 'success');
  }, false);

  window.addEventListener('resize', onResize);
  // The canvas also changes size without a window resize (phone toolbars, rotation, split screen).
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => onResize()).observe(container);
  animate();
}

function onResize() {
  if (!renderer || !camera || !els.threeContainer) return;
  const w = els.threeContainer.clientWidth;
  const h = els.threeContainer.clientHeight;
  if (w < 2 || h < 2) return;
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x === w && size.y === h && Math.abs(camera.aspect - w / h) < 1e-9) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

// Render on demand. The loop still ticks every frame, but only draws when something could have
// changed: the camera moved (orbit/damping), the canvas resized, any object, geometry, material or
// transform in the scene changed, the user is interacting, or a slow heartbeat (catches uniform or
// colour edits). Idle frames cost a cheap signature walk instead of a full WebGL draw, which keeps
// phones cool and leaves the GPU free for slider rebuilds. Exports never touch this path.
let previewFrameSig = '';
let previewActiveUntil = 0;
let previewLastDraw = 0;
const PREVIEW_HEARTBEAT_MS = 500;
function requestPreviewRender(ms = 0) {
  previewFrameSig = '';
  if (ms) previewActiveUntil = Math.max(previewActiveUntil, performance.now() + ms);
}
if (typeof window !== 'undefined') {
  window.requestPreviewRender = requestPreviewRender;
  const wake = () => requestPreviewRender(1200);
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'input', 'change', 'touchmove']) {
    window.addEventListener(type, wake, { capture: true, passive: true });
  }
}
function previewSignature() {
  const parts = [renderer.getSize(new THREE.Vector2()).toArray().join('x'), camera.matrixWorld.elements.join(','), camera.projectionMatrix.elements[0]];
  scene.traverse((o) => {
    parts.push(o.id, o.visible ? 1 : 0, o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14],
      o.matrixWorld.elements[0], o.matrixWorld.elements[5], o.matrixWorld.elements[10], o.matrixWorld.elements[1]);
    if (o.geometry) {
      const pos = o.geometry.attributes && o.geometry.attributes.position;
      parts.push(o.geometry.id, pos ? pos.version + ':' + pos.count : '', o.geometry.drawRange ? o.geometry.drawRange.count : '');
    }
    if (o.material) eachMaterial(o.material, (m) => parts.push(m.id, m.version, m.opacity, m.visible ? 1 : 0));
  });
  return parts.join('|');
}
function animate() {
  requestAnimationFrame(animate);
  if (!renderer || !scene || !camera) return;
  // Export runs on a worker. A software-GL frame on the main thread is long enough to hold the whole step up.
  if (typeof exportBusy !== 'undefined' && exportBusy) return;
  if (controls) controls.update();
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const now = performance.now();
  const sig = previewSignature();
  if (sig === previewFrameSig && now > previewActiveUntil && now - previewLastDraw < PREVIEW_HEARTBEAT_MS) return;
  previewFrameSig = sig;
  previewLastDraw = now;
  renderer.render(scene, camera);
  if (retiredMaterials.length) disposeRetiredMaterials();
}

// Blank editor: look down at the build-plate grid instead of the tall default model view.
function frameBuildPlate() {
  if (!camera || !controls) return;
  camera.up.set(0, 1, 0);
  camera.position.set(0, 130, 170);
  controls.target.set(0, 0, 0);
  camera.lookAt(controls.target);
  controls.update();
}

function resetView() {
  if (!meshObj || !camera || !controls) return;
  const box = new THREE.Box3().setFromObject(meshObj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z) || 50;
  const dist = maxDim * 2.2;
  camera.up.set(0, 1, 0);
  camera.position.set(center.x + dist * 0.55, center.y + dist * 0.35, center.z + dist * 0.75);
  controls.target.copy(center);
  controls.update();
}

function setBlenderView(view) {
  if (!meshObj || !camera || !controls) return;
  const box = new THREE.Box3().setFromObject(meshObj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const dist = (Math.max(size.x, size.y, size.z) || 50) * 2.4;
  camera.up.set(0, 1, 0);
  if (view === 'front') camera.position.set(center.x, center.y, center.z + dist);
  if (view === 'right') camera.position.set(center.x + dist, center.y, center.z);
  if (view === 'top') {
    camera.up.set(0, 0, -1);
    camera.position.set(center.x, center.y + dist, center.z);
  }
  controls.target.copy(center);
  camera.lookAt(center);
  controls.update();
}

function setEmptyState(empty) {
  if (els.generateBtn) els.generateBtn.disabled = empty;
  if (els.downloadObjBtn) els.downloadObjBtn.disabled = empty;
  const tools = document.getElementById('imgTools');
  if (tools) {
    tools.querySelectorAll('button').forEach((b) => { b.disabled = empty; });
  }
}

// Sharp lettering renders with creased normals so letter edges look as crisp as they print.
function textReliefGeometry(mesh) {
  const { position, normal } = TextRelief.creasedNormals(mesh.positions, mesh.indices, 35);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  return geo;
}

function buildThreePreview() {
  if (templateActive()) { requestTemplatePreview(); return; }
  if (!scene || !AppState.heightmap) return;
  const opts = meshOptionsFromState(AppState.heightmap, AppState.hmRows, AppState.hmCols, AppState.mask);
  let mesh;
  try {
    mesh = MC.buildMesh(opts);
  } catch (e) {
    console.error(e);
    previewMesh = null;
    AppState.lastValidation = null;
    AppState.lastTextRelief = null;
    if (meshObj) {
      scene.remove(meshObj);
      meshObj.geometry.dispose();
      meshObj.material.dispose();
      meshObj = null;
    }
    setEmptyState(true);
    updateStats();
    quietNote('bar', e.message || 'The 3D preview could not be built. Try a smaller image or lower detail.');
    return;
  }
  previewMesh = mesh;
  // The grid is a working fallback, so there is no popup: the status bar says "grid lettering" (reason in its tooltip).
  if (mesh.textReliefError && mesh.textReliefError !== AppState.lastTextReliefError) {
    console.warn('Sharp lettering unavailable, using the grid:', mesh.textReliefError);
  }
  AppState.lastTextReliefError = mesh.textReliefError || null;
  AppState.lastTextRelief = mesh.textRelief ? (mesh.info || {}) : null;
  const geo = mesh.textRelief ? textReliefGeometry(mesh) : MC.toThreeGeometry(mesh, THREE);
  const mat = previewMaterial();
  // Flat plates displace along Y. A shallow step is invisible under even light, so the raised top,
  // the base, and the side wall get three preview colours. Export does not read these.
  if (AppState.mode === 'flat') tintFlatRelief(geo, mat);
  if (meshObj) {
    scene.remove(meshObj);
    meshObj.geometry.dispose();
    meshObj.material.dispose();
  }
  meshObj = new THREE.Mesh(geo, mat);
  // Center roughly
  geo.computeBoundingBox();
  const c = new THREE.Vector3();
  geo.boundingBox.getCenter(c);
  meshObj.position.sub(c);
  meshObj.position.y += c.y; // keep base near origin visually for sleeve
  scene.add(meshObj);

  // Keep the grid useful for both small lighter sleeves and larger custom parts.
  if (gridHelper) {
    const boxSize = new THREE.Vector3();
    geo.boundingBox.getSize(boxSize);
    const desired = Math.max(100, Math.ceil(Math.max(boxSize.x, boxSize.z) * 2.5 / 10) * 10);
    scene.remove(gridHelper);
    gridHelper.geometry.dispose();
    disposeMaterial(gridHelper.material);
    gridHelper = new THREE.GridHelper(desired, 40, 0x55545c, 0x292930);
    styleGridMaterial(gridHelper);
    scene.add(gridHelper);
  }

  const v = MC.validateMesh(mesh.positions, mesh.indices);
  AppState.lastValidation = v;
  updateStats();
  setEmptyState(false);
}

// ---------- Rebuild ----------
