'use strict';
// 3D view navigation, on top of OrbitControls (three-preview.js):
// - Scroll zooms toward the point under the mouse, not the middle of the screen.
// - Whatever is on the plate is framed when it first appears (and when another STL is imported), sized to fit the view.
//   While you have not moved the camera yourself, the view keeps following the design as it changes size.
// - Spinning always goes around the model (or the point you double-clicked); the camera never rolls or flips over.
// - Double-click a spot on the model to spin and zoom around that spot. Double-click empty space to fit the model.
// - Quick views on buttons and keys: F fit, 1 front, 2 back, 3 left, 4 right, 5 top, 6 bottom, 0 angled.
// The older helpers (resetView, setBlenderView, templateView) are routed through here, so every caller gets the same
// framing instead of fixed distances.
const CaviotView = (() => {
  const api = { fit() {}, view() {}, focusAt() {}, subjectBounds: () => null };
  if (typeof document === 'undefined' || typeof THREE === 'undefined') return api;

  const DIRS = {
    front: [0, 0, 1],
    back: [0, 0, -1],
    left: [-1, 0, 0],
    right: [1, 0, 0],
    // A hair off vertical keeps the screen orientation stable (front edge at the bottom) instead of spinning at the pole.
    top: [0, 1, 0.002],
    bottom: [0, -1, 0.002],
    iso: [0.62, 0.48, 0.78],
  };
  const LABELS = [
    ['fit', 'Fit', 'F'],
    ['front', 'Front', '1'],
    ['back', 'Back', '2'],
    ['left', 'Left', '3'],
    ['right', 'Right', '4'],
    ['top', 'Top', '5'],
    ['bottom', 'Bottom', '6'],
  ];
  const ready = () =>
    typeof camera !== 'undefined' && !!camera && typeof controls !== 'undefined' && !!controls && typeof renderer !== 'undefined' && !!renderer;
  const render = () => {
    if (typeof requestPreviewRender === 'function') requestPreviewRender(400);
  };
  const reduceMotion = () => {
    try {
      return matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  let anim = null;
  let userMoved = false;

  // The model, also while it is hidden behind the placement overlay during a design drag.
  function subject() {
    return typeof meshObj !== 'undefined' && meshObj && meshObj.geometry ? meshObj : null;
  }
  function bounds() {
    const o = subject();
    if (!o) return null;
    const box = new THREE.Box3().setFromObject(o);
    if (box.isEmpty() || !Number.isFinite(box.min.x)) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    return { box, center: sphere.center, radius: Math.max(sphere.radius, 0.5) };
  }
  function fitDistance(radius) {
    const vfov = (camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (camera.aspect || 1));
    return (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.06;
  }
  // Zoom range follows the model: close enough to inspect a letter edge, never so far that it vanishes.
  function limits() {
    const b = bounds();
    const r = b ? b.radius : 60;
    return { min: Math.max(0.4, r * 0.04), max: Math.max(300, fitDistance(r) * 6) };
  }
  // Near/far planes follow the zoom so close-ups are not cut off and far views are not clipped.
  function clipPlanes() {
    const d = camera.position.distanceTo(controls.target);
    const near = Math.min(1, Math.max(0.01, d / 400));
    const far = Math.max(2000, d * 20);
    if (Math.abs(camera.near - near) > near * 0.25 || camera.far !== far) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }

  // Animate the camera around the target: direction turns along the sphere, distance and target ease, so a move from
  // front to back swings around the model instead of passing through it.
  function moveTo(target, dir, dist, ms = 360) {
    if (!ready()) return;
    camera.up.set(0, 1, 0);
    const t1 = target.clone();
    const d1 = new THREE.Vector3().fromArray(dir).normalize();
    const p0 = camera.position.clone();
    const t0 = controls.target.clone();
    const off0 = p0.clone().sub(t0);
    const dist0 = Math.max(1e-6, off0.length());
    const d0 = off0.divideScalar(dist0);
    const turn = new THREE.Quaternion().setFromUnitVectors(d0, d1);
    if (ms <= 0 || reduceMotion()) {
      anim = null;
      controls.target.copy(t1);
      camera.position.copy(t1).addScaledVector(d1, dist);
      finishMove();
      return;
    }
    anim = { t0, t1, d0, turn, dist0, dist1: dist, start: performance.now(), ms };
    requestAnimationFrame(step);
  }
  function step() {
    if (!anim || !ready()) return;
    const k = Math.min(1, (performance.now() - anim.start) / anim.ms);
    const e = 1 - Math.pow(1 - k, 3);
    const q = new THREE.Quaternion().slerp(anim.turn, e);
    const d = anim.d0.clone().applyQuaternion(q);
    const dist = anim.dist0 * Math.pow(anim.dist1 / anim.dist0, e);
    controls.target.lerpVectors(anim.t0, anim.t1, e);
    camera.position.copy(controls.target).addScaledVector(d, dist);
    if (k < 1) {
      controls.update();
      clipPlanes();
      render();
      requestAnimationFrame(step);
    } else {
      anim = null;
      finishMove();
    }
  }
  function finishMove() {
    camera.lookAt(controls.target);
    controls.update();
    clipPlanes();
    render();
  }

  function currentDir() {
    const off = camera.position.clone().sub(controls.target);
    return off.lengthSq() > 1e-9 ? off.normalize().toArray() : DIRS.iso;
  }
  // Fit the model in view. Without a direction, keep the current angle (pressing F never spins you around).
  function fit(which, ms) {
    if (!ready()) return;
    const b = bounds();
    if (!b) {
      if (typeof frameBuildPlate === 'function') frameBuildPlate();
      return;
    }
    const dir = which && DIRS[which] ? DIRS[which] : currentDir();
    moveTo(b.center, dir, fitDistance(b.radius), ms);
  }
  function view(which) {
    if (which === 'fit') return fit();
    userMoved = true;
    fit(which in DIRS ? which : 'iso');
  }

  // ---- What is under the mouse ----
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pointAt(clientX, clientY, needHit) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const o = subject();
    if (o) {
      // Cheap test first: a ray that misses the bounding box cannot hit the mesh.
      const b = bounds();
      if (b && ray.ray.intersectsBox(b.box)) {
        const hit = ray.intersectObject(o, false)[0];
        if (hit) return { point: hit.point.clone(), hit: true };
      }
    }
    if (needHit) return null;
    // Nothing under the mouse: zoom toward the matching spot on the plane through the orbit centre.
    const normal = camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, controls.target);
    const p = ray.ray.intersectPlane(plane, new THREE.Vector3());
    return { point: p || controls.target.clone(), hit: false };
  }

  // ---- Scroll: zoom toward the mouse ----
  let anchor = null;
  function onWheel(e) {
    if (!ready() || !controls.enabled || controls.enableZoom === false) return;
    e.preventDefault();
    // OrbitControls would zoom toward the screen centre instead.
    e.stopPropagation();
    anim = null;
    userMoved = true;
    let dy = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1);
    dy = Math.max(-240, Math.min(240, dy));
    // Trackpad pinch arrives as ctrl+wheel with small deltas; give it the same feel as a mouse wheel notch.
    const factor = Math.exp(dy * (e.ctrlKey ? 0.012 : 0.0014));
    const now = performance.now();
    // One hit test per scroll gesture: the spot stays put while the wheel keeps turning.
    if (!anchor || now - anchor.time > 220 || Math.hypot(e.clientX - anchor.x, e.clientY - anchor.y) > 4) {
      anchor = { ...pointAt(e.clientX, e.clientY, false), x: e.clientX, y: e.clientY };
    }
    anchor.time = now;
    const lim = limits();
    const dist = camera.position.distanceTo(controls.target);
    let f = factor;
    if (dist * f < lim.min) f = lim.min / dist;
    if (dist * f > lim.max) f = lim.max / dist;
    const P = anchor.point;
    camera.position.sub(P).multiplyScalar(f).add(P);
    controls.target.sub(P).multiplyScalar(f).add(P);
    controls.update();
    clipPlanes();
    render();
  }

  // ---- Double-click: spin and zoom around that spot ----
  function focusAt(clientX, clientY) {
    if (!ready()) return;
    const found = pointAt(clientX, clientY, true);
    if (!found) return fit();
    userMoved = true;
    const b = bounds();
    const dist = Math.max(limits().min * 2, Math.min(camera.position.distanceTo(controls.target) * 0.6, b ? fitDistance(b.radius) * 0.5 : 80));
    moveTo(found.point, currentDir(), dist, 320);
  }

  // ---- Follow new things on the plate ----
  let lastObj = null;
  let lastBase = null;
  let lastRadius = 0;
  let emptySince = 0;
  function inView(b) {
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    return frustum.containsPoint(b.box.min) && frustum.containsPoint(b.box.max);
  }
  function watch() {
    const bar = document.getElementById('viewBar');
    if (bar) bar.hidden = !subject();
    if (!ready() || anim) return;
    const o = subject();
    if (!o) {
      if (lastObj) emptySince = performance.now();
      lastObj = null;
      return;
    }
    if (o === lastObj) return;
    const b = bounds();
    if (!b) return;
    const base = (o.userData && o.userData.templateBase) || null;
    // New: the plate was empty for a moment (not just a rebuild swapping the mesh), or another STL was imported.
    const wasEmpty = !lastRadius || (!lastObj && performance.now() - emptySince > 600);
    const fresh = wasEmpty || base !== lastBase;
    const resized = lastRadius > 0 && (b.radius > lastRadius * 1.25 || b.radius < lastRadius * 0.6);
    lastObj = o;
    lastBase = base;
    lastRadius = b.radius;
    if (fresh) {
      // Something new on the plate: show all of it from an angle, and follow it until the camera is moved by hand.
      userMoved = false;
      fit('iso');
    } else if (!userMoved && (resized || !inView(b))) {
      fit();
    }
  }

  function install() {
    if (!ready() || api.installed) return !!api.installed;
    api.installed = true;
    const canvas = renderer.domElement;
    const host = canvas.parentElement || canvas;
    // Capture on the parent runs before OrbitControls' own wheel listener on the canvas.
    host.addEventListener(
      'wheel',
      (e) => {
        if (e.target === canvas) onWheel(e);
      },
      { capture: true, passive: false }
    );
    canvas.addEventListener('pointerdown', () => {
      anim = null;
      userMoved = true;
    });
    canvas.addEventListener('dblclick', (e) => {
      if (typeof templateMove !== 'undefined' && templateMove) return;
      e.preventDefault();
      focusAt(e.clientX, e.clientY);
    });
    // Steadier spinning: a little slower, with a short glide.
    controls.rotateSpeed = 0.85;
    controls.panSpeed = 0.9;
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.screenSpacePanning = true;
    setInterval(watch, 150);
    return true;
  }

  // ---- Buttons and keys ----
  function toolbar() {
    const host = document.querySelector('.canvas');
    if (!host || document.getElementById('viewBar')) return;
    const style = document.createElement('style');
    style.textContent =
      '#viewBar{position:absolute;top:196px;right:16px;z-index:7;display:flex;flex-direction:column;gap:4px}' +
      '#viewBar button{min-width:64px;min-height:30px;padding:4px 10px;border-radius:9px;border:1px solid rgba(255,255,255,.16);background:rgba(16,17,20,.82);color:var(--text,#e8eaf0);font:600 12px/1.1 inherit;cursor:pointer;text-align:left;display:flex;justify-content:space-between;gap:8px}' +
      '#viewBar button:hover{background:rgba(255,255,255,.12)}#viewBar button:focus-visible{outline:2px solid #fff;outline-offset:1px}' +
      '#viewBar kbd{opacity:.55;font:inherit;font-weight:500}' +
      '#viewBar button[data-view=fit]{border-color:var(--accent,#ff6a1a)}' +
      // Old per-model Front/Back/Left/Right buttons: the bar covers them.
      'body:not(.personal-studio) #templateToolbar [data-template-view]{display:none}' +
      // Nothing on the plate: nothing to look at. The phone start card (and the empty-plate invite) sit where the bar would.
      '#viewBar[hidden],body:has(#phoneStart:not([hidden])) #viewBar{display:none}' +
      // Phones: a slim column at the middle of the right edge, clear of the start card, the quick tools and the bottom bar.
      '@media (max-width:760px),(max-height:520px) and (pointer:coarse){#viewBar{top:50%;bottom:auto;right:max(6px,env(safe-area-inset-right));transform:translateY(-50%);gap:3px}' +
      '#viewBar button{min-width:48px;min-height:36px;padding:4px 7px;justify-content:center}#viewBar kbd{display:none}}';
    document.head.appendChild(style);
    const bar = document.createElement('div');
    bar.id = 'viewBar';
    bar.hidden = !subject();
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Camera views');
    bar.innerHTML = LABELS.map(
      ([id, label, key]) =>
        '<button type="button" data-view="' +
        id +
        '" title="' +
        (id === 'fit' ? 'Fit the model in view' : label + ' view') +
        ' (' +
        key +
        ')">' +
        label +
        ' <kbd>' +
        key +
        '</kbd></button>'
    ).join('');
    bar.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('button[data-view]');
      if (b) view(b.dataset.view);
    });
    host.appendChild(bar);
    const hint = document.getElementById('threeInfo');
    if (hint) hint.textContent = 'Drag to spin · Right-drag to pan · Scroll to zoom · Double-click to focus';
    const reset = document.getElementById('resetViewBtn');
    if (reset) reset.title = 'Fit the model in view (F)';
  }
  const KEYS = { f: 'fit', F: 'fit', 1: 'front', 2: 'back', 3: 'left', 4: 'right', 5: 'top', 6: 'bottom', 0: 'iso' };
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('dialog[open]')) return;
      // Number keys on the main row only; the numpad keeps its own Blender-style bindings in app.js.
      if (/^Numpad/.test(e.code)) return;
      const which = KEYS[e.key];
      if (!which) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      view(which);
    },
    true
  );

  // The older camera helpers go through the same framing.
  if (typeof resetView === 'function')
    resetView = function () {
      if (subject()) fit('iso');
    };
  if (typeof setBlenderView === 'function')
    setBlenderView = function (which) {
      view(which);
    };
  if (typeof templateView === 'function')
    templateView = function (which) {
      userMoved = true;
      fit(which in DIRS ? which : 'front', 0);
    };

  api.fit = fit;
  api.view = view;
  api.focusAt = focusAt;
  api.subjectBounds = bounds;
  api.isUserMoved = () => userMoved;
  toolbar();
  if (!install()) {
    const retry = setInterval(() => {
      if (install()) clearInterval(retry);
    }, 200);
  }
  return api;
})();
if (typeof window !== 'undefined') window.CaviotView = CaviotView;
