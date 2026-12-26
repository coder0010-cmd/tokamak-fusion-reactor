import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { COMPONENT_BY_ID, REACTOR_COMPONENTS } from './data/components.js';
import { buildTokamakReactor } from './components/reactorBuilder.js';
import { shouldAcceptIntersection } from './geometry/cutaway.js';
import { mountAxiomWidget } from './axiomWidget.js';

const DEFAULT_CAM_POS = new THREE.Vector3(28.5, 12.2, 31.0);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.4, 0.0, -0.4);

const isMobileDevice = () =>
  window.matchMedia('(pointer: coarse)').matches ||
  window.innerWidth <= 780 ||
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function getPortraitPullback(aspect) {
  // On portrait phones vertical FOV stays 40° while horizontal FOV shrinks sharply — pull back smoothly!
  if (aspect >= 1.15) return 1.0;
  return Math.min(2.18, Math.max(1.0, 1.12 / Math.max(aspect, 0.42)));
}

function computeResponsivePos(basePos, target, aspect = window.innerWidth / window.innerHeight) {
  const pull = getPortraitPullback(aspect);
  const offset = basePos.clone().sub(target).multiplyScalar(pull);
  return target.clone().add(offset);
}

function getResponsiveDefaultTarget(aspect = window.innerWidth / window.innerHeight) {
  const tgt = DEFAULT_CAM_TARGET.clone();
  if (aspect < 0.85) tgt.y += 2.6; // Lifts reactor cleanly into vertical center between header strip and bottom dock
  return tgt;
}

// =========================================================================
// RENDERER, SCENE, CAMERA & HDR SELECTIVE BLOOM
// =========================================================================
const canvas = document.getElementById('reactor-canvas');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

// Detect software WebGL (e.g. SwiftShader) or mobile GPU to optimize float MSAA & bloom fill-rate
const gl = renderer.getContext();
const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
const gpuStr = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : '';
const isSoftwareGL = /swiftshader|llvmpipe|software/i.test(gpuStr);
const isMobile = isMobileDevice();
const useHalfResBloom = isSoftwareGL || isMobile;

renderer.setPixelRatio(
  isSoftwareGL ? 1 : Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2)
);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#04060a');
scene.fog = new THREE.FogExp2('#04060a', 0.006);

// Rich metallic studio reflections — makes Sobel normal-mapped copper, titanium & steel gleam sharply
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
scene.environmentIntensity = 0.56;

const initAspect = window.innerWidth / Math.max(window.innerHeight, 1);
const initTarget = getResponsiveDefaultTarget(initAspect);
const camera = new THREE.PerspectiveCamera(40, initAspect, 0.3, 240);
camera.position.copy(computeResponsivePos(DEFAULT_CAM_POS, initTarget, initAspect));

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = isMobile ? 0.08 : 0.065;
controls.rotateSpeed = isMobile ? 0.65 : 0.85;
controls.minDistance = 6.5;
controls.maxDistance = initAspect < 1.0 ? 105 : 68;
controls.maxPolarAngle = Math.PI * 0.56;
controls.touches = {
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN,
};
controls.target.copy(initTarget);
controls.autoRotate = true;
controls.autoRotateSpeed = 0.38;
controls.update();

// HDR HalfFloat render target so ONLY emissive plasma aurora/field lines trigger silky selective bloom
const renderTarget = new THREE.WebGLRenderTarget(
  window.innerWidth,
  window.innerHeight,
  {
    type: THREE.HalfFloatType,
    samples: useHalfResBloom ? 0 : 2,
  }
);
const composer = new EffectComposer(renderer, renderTarget);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(
    useHalfResBloom ? Math.max(256, Math.floor(window.innerWidth * 0.5)) : window.innerWidth,
    useHalfResBloom ? Math.max(256, Math.floor(window.innerHeight * 0.5)) : window.innerHeight
  ),
  0.36, // silky atmospheric glow for aurora plasma
  0.46, // crisp controlled spread
  1.12  // keeps machined silver/steel speculars flare-free!
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// =========================================================================
// LIGHTING RIG (Dramatic Museum Lab Contrast + Plasma Bounce)
// =========================================================================
const hemi = new THREE.HemisphereLight('#94bfff', '#090e18', 0.30);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight('#e6f2ff', 2.05);
keyLight.position.set(22, 26, 20);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight('#38bdf8', 1.45);
rimLight.position.set(-24, 16, -20);
scene.add(rimLight);

const warmCopperFill = new THREE.DirectionalLight('#f4b886', 0.38);
warmCopperFill.position.set(-14, 5, 22);
scene.add(warmCopperFill);

// Interior plasma bounce lights kissing the normal-mapped blanket tiles & dark tungsten divertor
const plasmaLightA = new THREE.PointLight('#38bdf8', 10.5, 22.0, 1.45);
plasmaLightA.position.set(4.5, 0.5, 4.5);
const plasmaLightB = new THREE.PointLight('#d946ef', 10.0, 22.0, 1.45);
plasmaLightB.position.set(-4.5, 0.2, -4.5);
scene.add(plasmaLightA, plasmaLightB);

// =========================================================================
// BUILD PROCEDURAL 9-COMPONENT TOKAMAK
// =========================================================================
const reactor = buildTokamakReactor(scene);

// =========================================================================
// UI STATE & ELEMENT BINDINGS
// =========================================================================
const state = {
  cutawayDeg: 115,
  explodePct: 0,
  targetExplode: 0,
  currentExplode: 0,
  cryostatMode: 'glass', // 'glass' | 'wireframe' | 'hidden'
  fields: { bt: true, bp: false, bnet: true },
  bpExplicitlyOff: false,
  selectedId: null,
  isolatedId: null,
  layerVisible: Object.fromEntries(REACTOR_COMPONENTS.map((c) => [c.id, true])),
  autoRotate: true,
};

// Camera easing target
let cameraTween = null;

function easeCameraTo(posArr, targetArr, duration = 0.85) {
  controls.autoRotate = false;
  updateRotateBtn();
  const tgt = new THREE.Vector3(...targetArr);
  const rawPos = new THREE.Vector3(...posArr);
  const finalPos = computeResponsivePos(rawPos, tgt);
  cameraTween = {
    elapsed: 0,
    duration,
    startPos: camera.position.clone(),
    endPos: finalPos,
    startTarget: controls.target.clone(),
    endTarget: tgt,
  };
}

// Cancel tween if user starts dragging
controls.addEventListener('start', () => {
  cameraTween = null;
});

// Populate Left Layer Rail
const layersListEl = document.getElementById('layers-list');
const eyeOpenSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const eyeOffSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.1 4.2"/><path d="M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;

function renderLayersList() {
  layersListEl.innerHTML = '';
  REACTOR_COMPONENTS.forEach((comp) => {
    const li = document.createElement('li');
    li.className = 'layer-row';
    if (state.selectedId === comp.id) li.classList.add('is-selected');
    if (!state.layerVisible[comp.id]) li.classList.add('is-hidden');

    const selBtn = document.createElement('button');
    selBtn.type = 'button';
    selBtn.className = 'layer-select';
    selBtn.innerHTML = `
      <span class="layer-index">${comp.index}</span>
      <span class="layer-swatch" style="background:${comp.color}"></span>
      <span class="layer-name">${comp.shortName}</span>
    `;
    selBtn.addEventListener('click', () => {
      if (!state.layerVisible[comp.id]) {
        state.layerVisible[comp.id] = true;
        applyLayerVisibility();
      }
      selectComponent(comp.id, true);
      document.getElementById('layers-panel').classList.remove('is-open');
    });

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = `layer-eye ${state.layerVisible[comp.id] ? '' : 'is-off'}`;
    eyeBtn.title = state.layerVisible[comp.id] ? `Hide ${comp.shortName}` : `Show ${comp.shortName}`;
    eyeBtn.setAttribute('aria-label', eyeBtn.title);
    eyeBtn.innerHTML = state.layerVisible[comp.id] ? eyeOpenSvg : eyeOffSvg;
    eyeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.isolatedId = null;
      state.layerVisible[comp.id] = !state.layerVisible[comp.id];
      applyLayerVisibility();
      renderLayersList();
      syncIsolateBtn();
    });

    li.append(selBtn, eyeBtn);
    layersListEl.appendChild(li);
  });
}

function applyLayerVisibility() {
  REACTOR_COMPONENTS.forEach((c) => {
    if (c.id === 'cryostat' && state.layerVisible.cryostat) {
      reactor.setCryostatMode(state.cryostatMode);
    } else {
      reactor.layers[c.id].visible = state.layerVisible[c.id];
    }
  });
  updateFieldWarnings();
}

// Technical Inspector Card
const inspectorEl = document.getElementById('inspector-card');
const inspIsolateBtn = document.getElementById('insp-isolate-btn');

function syncIsolateBtn() {
  if (!state.selectedId) return;
  const isIso = state.isolatedId === state.selectedId;
  inspIsolateBtn.textContent = isIso ? 'Show All Layers' : 'Isolate Layer';
}

function selectComponent(id, focusCamera = true) {
  const comp = COMPONENT_BY_ID[id];
  if (!comp) return;
  state.selectedId = id;

  document.getElementById('insp-badge').textContent = `${comp.index} / 09 · TECHNICAL SPEC`;
  document.getElementById('insp-name').textContent = comp.name;
  document.getElementById('insp-subtitle').textContent = comp.subtitle;
  document.getElementById('insp-temp').textContent = comp.temp;
  document.getElementById('insp-material').textContent = comp.material;
  document.getElementById('insp-equation').textContent = comp.equation;
  document.getElementById('insp-description').textContent = comp.description;
  inspectorEl.hidden = false;

  syncIsolateBtn();
  renderLayersList();

  if (focusCamera) {
    easeCameraTo(comp.cameraPos, comp.cameraTarget, 0.9);
  }
}

function closeInspector() {
  state.selectedId = null;
  inspectorEl.hidden = true;
  renderLayersList();
}

document.getElementById('insp-close').addEventListener('click', closeInspector);
document.getElementById('insp-focus-btn').addEventListener('click', () => {
  if (state.selectedId) selectComponent(state.selectedId, true);
});
inspIsolateBtn.addEventListener('click', () => {
  if (!state.selectedId) return;
  if (state.isolatedId === state.selectedId) {
    state.isolatedId = null;
    REACTOR_COMPONENTS.forEach((c) => (state.layerVisible[c.id] = true));
  } else {
    state.isolatedId = state.selectedId;
    REACTOR_COMPONENTS.forEach((c) => {
      state.layerVisible[c.id] = c.id === state.selectedId;
    });
    if (state.selectedId === 'cryostat' && state.cryostatMode === 'hidden') {
      state.cryostatMode = 'glass';
      updateCryostatBtn();
    }
  }
  applyLayerVisibility();
  renderLayersList();
  syncIsolateBtn();
});

document.getElementById('show-all-btn').addEventListener('click', () => {
  state.isolatedId = null;
  REACTOR_COMPONENTS.forEach((c) => (state.layerVisible[c.id] = true));
  if (state.cryostatMode === 'hidden') {
    state.cryostatMode = 'glass';
    updateCryostatBtn();
  }
  applyLayerVisibility();
  renderLayersList();
  syncIsolateBtn();
});

// Physics Consequence Status Badges (B_T / B_P loss while plasma is visible)
const fieldWarningsEl = document.getElementById('field-warnings');
const warnBtEl = document.getElementById('warn-bt');
const warnBpEl = document.getElementById('warn-bp');

function updateFieldWarnings() {
  const plasmaVisible = Boolean(state.layerVisible.plasma);
  const showBt = plasmaVisible && !state.fields.bt;
  const showBp =
    plasmaVisible &&
    ((state.bpExplicitlyOff && !state.fields.bp) || (!state.fields.bp && !state.fields.bnet));

  warnBtEl.hidden = !showBt;
  warnBpEl.hidden = !showBp;
  const count = (showBt ? 1 : 0) + (showBp ? 1 : 0);
  fieldWarningsEl.hidden = count === 0;
  document.body.classList.toggle('has-field-warning', count === 1);
  document.body.classList.toggle('has-two-field-warnings', count === 2);
}

// Bottom Control Dock Bindings
function bindFieldToggle(btnId, key) {
  const btn = document.getElementById(btnId);
  btn.addEventListener('click', () => {
    state.fields[key] = !state.fields[key];
    if (key === 'bp') {
      state.bpExplicitlyOff = !state.fields.bp;
    }
    btn.classList.toggle('is-active', state.fields[key]);
    btn.setAttribute('aria-pressed', String(state.fields[key]));
    reactor.setFieldVisibility(key, state.fields[key]);
    updateFieldWarnings();
  });
}
bindFieldToggle('btn-bt', 'bt');
bindFieldToggle('btn-bp', 'bp');
bindFieldToggle('btn-bnet', 'bnet');
updateFieldWarnings();

const cutawaySlider = document.getElementById('slider-cutaway');
const cutawayVal = document.getElementById('val-cutaway');
cutawaySlider.addEventListener('input', () => {
  state.cutawayDeg = Number(cutawaySlider.value);
  cutawayVal.textContent = `${state.cutawayDeg}°`;
  reactor.setCutawayDegrees(state.cutawayDeg);
});

const explodeSlider = document.getElementById('slider-explode');
const explodeVal = document.getElementById('val-explode');
explodeSlider.addEventListener('input', () => {
  state.explodePct = Number(explodeSlider.value);
  state.targetExplode = state.explodePct / 100;
  explodeVal.textContent = `${state.explodePct}%`;
});

const cryostatBtn = document.getElementById('btn-cryostat');
const cryoModes = ['glass', 'wireframe', 'hidden'];
const cryoLabels = { glass: 'Cryostat: Glass', wireframe: 'Cryostat: Ribs', hidden: 'Cryostat: Off' };
function updateCryostatBtn() {
  cryostatBtn.textContent = cryoLabels[state.cryostatMode];
  cryostatBtn.classList.toggle('is-active', state.cryostatMode !== 'hidden');
}
cryostatBtn.addEventListener('click', () => {
  const next = cryoModes[(cryoModes.indexOf(state.cryostatMode) + 1) % cryoModes.length];
  state.cryostatMode = next;
  state.layerVisible.cryostat = next !== 'hidden';
  reactor.setCryostatMode(next);
  updateCryostatBtn();
  renderLayersList();
});

const rotateBtn = document.getElementById('btn-rotate');
function updateRotateBtn() {
  rotateBtn.setAttribute('aria-pressed', String(controls.autoRotate));
}
rotateBtn.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  state.autoRotate = controls.autoRotate;
  updateRotateBtn();
});

function resetView() {
  state.isolatedId = null;
  REACTOR_COMPONENTS.forEach((c) => (state.layerVisible[c.id] = true));
  state.cutawayDeg = 115;
  cutawaySlider.value = '115';
  cutawayVal.textContent = '115°';
  reactor.setCutawayDegrees(115);

  state.explodePct = 0;
  state.targetExplode = 0;
  explodeSlider.value = '0';
  explodeVal.textContent = '0%';

  state.cryostatMode = 'glass';
  reactor.setCryostatMode('glass');
  updateCryostatBtn();

  applyLayerVisibility();
  closeInspector();
  const rt = getResponsiveDefaultTarget();
  easeCameraTo([DEFAULT_CAM_POS.x, DEFAULT_CAM_POS.y, DEFAULT_CAM_POS.z], [rt.x, rt.y, rt.z], 0.85);
}
document.getElementById('btn-reset').addEventListener('click', resetView);

// Mobile drawers & slide-up sliders sheet
const toggleLayersBtn = document.getElementById('toggle-layers-btn');
const layersPanel = document.getElementById('layers-panel');
const hudDock = document.getElementById('hud-dock');
const dockExpandBtn = document.getElementById('btn-dock-expand');
const drawerBackdrop = document.getElementById('drawer-backdrop');

function syncBackdrop() {
  const layersOpen = layersPanel.classList.contains('is-open');
  drawerBackdrop.hidden = !layersOpen;
}

function closeMobileDrawers() {
  layersPanel.classList.remove('is-open');
  toggleLayersBtn.setAttribute('aria-expanded', 'false');
  hudDock.classList.remove('is-expanded');
  dockExpandBtn.setAttribute('aria-expanded', 'false');
  dockExpandBtn.classList.remove('is-active');
  syncBackdrop();
}

toggleLayersBtn.addEventListener('click', () => {
  const willOpen = !layersPanel.classList.contains('is-open');
  closeMobileDrawers();
  if (willOpen) {
    layersPanel.classList.add('is-open');
    toggleLayersBtn.setAttribute('aria-expanded', 'true');
  }
  syncBackdrop();
});

dockExpandBtn.addEventListener('click', () => {
  const willOpen = !hudDock.classList.contains('is-expanded');
  closeMobileDrawers();
  if (willOpen) {
    hudDock.classList.add('is-expanded');
    dockExpandBtn.setAttribute('aria-expanded', 'true');
    dockExpandBtn.classList.add('is-active');
  }
  syncBackdrop();
});

drawerBackdrop.addEventListener('click', closeMobileDrawers);

// Physics & Credits Modal
const aboutModal = document.getElementById('about-modal');
document.getElementById('open-about-btn').addEventListener('click', () => {
  closeMobileDrawers();
  aboutModal.hidden = false;
});
document.getElementById('about-close').addEventListener('click', () => {
  aboutModal.hidden = true;
});
aboutModal.addEventListener('click', (e) => {
  if (e.target === aboutModal) aboutModal.hidden = true;
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!aboutModal.hidden) aboutModal.hidden = true;
    else {
      closeMobileDrawers();
      closeInspector();
    }
  } else if (e.key === 'r' || e.key === 'R') {
    resetView();
  } else if (e.key >= '1' && e.key <= '9') {
    const comp = REACTOR_COMPONENTS[Number(e.key) - 1];
    if (comp) selectComponent(comp.id, true);
  }
});

// =========================================================================
// RAYCASTING (Hover Tooltip & Tap/Click-to-Inspect respecting Cutaway!)
// =========================================================================
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const tooltip = document.getElementById('hover-tooltip');
const tooltipIdx = document.getElementById('hover-tooltip-index');
const tooltipName = document.getElementById('hover-tooltip-name');

let pointerDownPos = { x: 0, y: 0 };
const activePointers = new Set();
let wasMultiTouch = false;

function pickComponent(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);

  const targets = [];
  REACTOR_COMPONENTS.forEach((c) => {
    const grp = reactor.layers[c.id];
    if (!grp.visible) return;
    if (c.id === 'cryostat' && state.cryostatMode === 'glass') return;
    targets.push(grp);
  });

  const hits = raycaster.intersectObjects(targets, true);
  for (const hit of hits) {
    if (!hit.object.visible) continue;
    if (hit.object.isPoints) continue;
    if (!shouldAcceptIntersection(hit)) continue;
    const id = hit.object.userData.componentId;
    if (id && COMPONENT_BY_ID[id]) return id;
  }
  return null;
}

canvas.addEventListener('pointerdown', (e) => {
  activePointers.add(e.pointerId);
  if (activePointers.size > 1) {
    wasMultiTouch = true;
  } else {
    wasMultiTouch = false;
    pointerDownPos = { x: e.clientX, y: e.clientY };
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return; // Never leave stuck hover tooltips on touchscreens
  const id = pickComponent(e.clientX, e.clientY);
  if (id) {
    const comp = COMPONENT_BY_ID[id];
    tooltipIdx.textContent = comp.index;
    tooltipName.textContent = comp.shortName;
    tooltip.style.left = `${e.clientX}px`;
    tooltip.style.top = `${e.clientY}px`;
    tooltip.hidden = false;
    canvas.style.cursor = 'pointer';
  } else {
    tooltip.hidden = true;
    canvas.style.cursor = 'grab';
  }
});

canvas.addEventListener('pointerleave', () => {
  tooltip.hidden = true;
});

function handlePointerEnd(e) {
  activePointers.delete(e.pointerId);
  if (e.type === 'pointercancel') {
    if (activePointers.size === 0) wasMultiTouch = false;
    return;
  }
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  const tapTol = e.pointerType === 'touch' ? 12 : 6;
  if (!wasMultiTouch && dist <= tapTol) {
    const id = pickComponent(e.clientX, e.clientY);
    if (id) {
      closeMobileDrawers();
      selectComponent(id, true);
    }
  }
  if (activePointers.size === 0) wasMultiTouch = false;
}
canvas.addEventListener('pointerup', handlePointerEnd);
canvas.addEventListener('pointercancel', handlePointerEnd);

// =========================================================================
// RESIZE HANDLER, CONTEXT RECOVERY & TELEMETRY MICRO-UPDATE
// =========================================================================
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = Math.max(window.innerHeight, 1);
  const aspect = w / h;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  controls.maxDistance = aspect < 1.0 ? 105 : 68;
  const useHalf = isSoftwareGL || isMobileDevice();
  renderer.setPixelRatio(isSoftwareGL ? 1 : Math.min(window.devicePixelRatio, isMobileDevice() ? 1.5 : 2));
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.resolution.set(
    useHalf ? Math.max(256, Math.floor(w * 0.5)) : w,
    useHalf ? Math.max(256, Math.floor(h * 0.5)) : h
  );
  if (w > 780) closeMobileDrawers();
});

let isContextLost = false;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  isContextLost = true;
});
canvas.addEventListener('webglcontextrestored', () => {
  isContextLost = false;
});

const telTemp = document.getElementById('tel-temp');
const telCryo = document.getElementById('tel-cryo');
const telBt = document.getElementById('tel-bt');
let lastTelemetryTime = 0;

function updateTelemetry(t) {
  if (t - lastTelemetryTime < 0.35) return;
  lastTelemetryTime = t;
  const temp = (150.0 + Math.sin(t * 1.9) * 0.3 + Math.sin(t * 4.3) * 0.1).toFixed(1);
  const cryo = (4.5 + Math.sin(t * 0.9) * 0.01).toFixed(2);
  const bt = (5.3 + Math.sin(t * 1.3) * 0.01).toFixed(2);
  telTemp.innerHTML = `${temp} <small>MK</small>`;
  telCryo.innerHTML = `${cryo} <small>K</small>`;
  telBt.innerHTML = `${bt} <small>T</small>`;
}

// =========================================================================
// MAIN 60 FPS RENDER LOOP (battery-friendly tab pause)
// =========================================================================
const clock = new THREE.Clock();
let isPageHidden = false;
document.addEventListener('visibilitychange', () => {
  isPageHidden = document.hidden;
  if (!isPageHidden) clock.getDelta();
});

function scheduleNextFrame() {
  if (isSoftwareGL) {
    setTimeout(() => requestAnimationFrame(animate), 120);
  } else {
    requestAnimationFrame(animate);
  }
}

function animate() {
  if (isPageHidden || isContextLost) {
    scheduleNextFrame();
    return;
  }
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (Math.abs(state.currentExplode - state.targetExplode) > 0.0005) {
    state.currentExplode += (state.targetExplode - state.currentExplode) * Math.min(1, dt * 8);
    reactor.setExplodeFactor(state.currentExplode);
  }

  if (cameraTween) {
    cameraTween.elapsed += dt;
    const raw = Math.min(1, cameraTween.elapsed / cameraTween.duration);
    const ease = 1 - Math.pow(1 - raw, 3);
    camera.position.lerpVectors(cameraTween.startPos, cameraTween.endPos, ease);
    controls.target.lerpVectors(cameraTween.startTarget, cameraTween.endTarget, ease);
    if (raw >= 1) cameraTween = null;
  }

  controls.update();
  reactor.update(elapsed);
  updateTelemetry(elapsed);
  composer.render();
  scheduleNextFrame();
}

renderLayersList();
animate();

// Lightweight verification hook for automated inspection
window.__TOKAMAK__ = {
  setCamera(pos, target) {
    cameraTween = null;
    controls.autoRotate = false;
    camera.position.set(...pos);
    controls.target.set(...target);
    controls.update();
  },
  setCutaway(deg) {
    cutawaySlider.value = String(deg);
    cutawaySlider.dispatchEvent(new Event('input'));
  },
  setExplode(pct) {
    explodeSlider.value = String(pct);
    explodeSlider.dispatchEvent(new Event('input'));
    state.currentExplode = pct / 100;
    reactor.setExplodeFactor(state.currentExplode);
  },
  toggleField(key) {
    const idMap = { bt: 'btn-bt', bp: 'btn-bp', bnet: 'btn-bnet' };
    document.getElementById(idMap[key]).click();
  },
  select(id) {
    selectComponent(id, false);
  },
  setCryostatMode(mode) {
    state.cryostatMode = mode;
    reactor.setCryostatMode(mode);
    updateCryostatBtn();
    renderLayersList();
  },
  resetView,
};

mountAxiomWidget({
  projectName: 'Tokamak Fusion Reactor (ITER-Grade)',
  accentHex: '#38bdf8',
  bottomOffsetPx: 82,
  welcomeMessage:
    'Welcome! Main **AXIOM** hoon — **ITER-Grade 3D Tokamak Fusion Reactor** (**Idea by Harsh · Built by Abhishek**) ka fusion physics guide.\n\nMujhse **Plasma Core**, **18 Princeton D-coils**, **Helical field lines (`B_T`, `B_P`, `B_net`)**, **Divertor**, **NBI Port #15**, ya **D–T fusion reaction** ke baare me pooch sakte ho!',
  suggestedPrompts: [
    'Why do we need helical magnetic twist (B_T + B_P)?',
    'What happens at the 54 tungsten Divertor cassettes?',
    'Explain D–T fusion & Tritium Breeding Blanket',
    'Who conceived and built this Tokamak?',
  ],
  contextDossier: JSON.stringify({
    project: 'ITER-Grade 3D Tokamak Nuclear Fusion Reactor',
    credits: 'Concept & Idea by Harsh; Engineering & Build by Abhishek (coder0010-cmd).',
    telemetryRefs: 'Core Plasma ~150 MK (150M C), Superconductor Cryo 4.5 K (-268.65 C LHe), Toroidal Field B_T 5.3 T on axis (11.8 T peak), Target Fusion Gain Q=10 (500 MW / 50 MW).',
    subsystems9: [
      '1. Central Solenoid (CS): 6 stacked machined dark copper superconducting modules inducing plasma current via Faraday law E = -dPhi/dt.',
      '2. Plasma Core & Helical Field Lines: 360-deg single-null D-shaped plasma (#E0F2FE X-ray core -> #D946EF Balmer-alpha edge), lower X-point, separatrix exhaust legs, helical ion swarm, escaping 14.1 MeV neutron bursts, toggleable B_T, B_P, and B_net curves.',
      '3. First Wall & Tritium Breeding Blanket: Modular matte tungsten/beryllium armor tiles; reaction 6Li + 1n -> 4He + 3H breeds tritium fuel.',
      '4. Divertor: 54 dark matte tungsten W-shaped cassettes beneath the X-point handling intense exhaust heat at two strike points.',
      '5. Double-Walled Vacuum Vessel: Satin stainless-steel torus with Equatorial/Upper diagnostic ports & live-rotating cutaway end-caps.',
      '6. Toroidal Field (TF) Coils: 18 constant-tension Princeton D-shaped gunmetal titanium coils with cryogenic busbars.',
      '7. Poloidal Field (PF) Coils: 6 staggered external superconducting rings shaping plasma position & vertical stability.',
      '8. Neutral Beam Injector (NBI): Tangential accelerator duct into Equatorial Port #15 (310 deg) firing neutral Deuterium into plasma core.',
      '9. Cryostat: Toggleable frosted-glass outer vacuum chamber with cyan structural ribs & domed top lid.',
    ],
    physicsWarnings: 'Turning off B_T triggers UNCONFINED plasma warning; turning off B_P triggers DRIFT INSTABILITY (ExB outward drift needs helical twist!).',
    controls: 'Cutaway slider, Explode slider, B_T / B_P / B_net toggles, Cryostat mode toggle, click any layer to inspect, mobile Layers FAB & orbit/pinch touch.',
  }),
  faqs: [
    {
      keywords: ['helical', 'twist', 'bt', 'bp', 'bnet', 'drift', 'confinement', 'magnetic'],
      answer:
        'A purely toroidal field (`B_T`) lets charged ions drift outward (`E × B` / `∇B` drift)! Adding a poloidal field (`B_P`, driven by the **Central Solenoid** & plasma current) twists field lines into a **helix (`B_net`)**, canceling outward drift and keeping **150 MK plasma** trapped inside the vessel. Try toggling `B_P` off to see the instability warning live!',
    },
    {
      keywords: ['divertor', 'x-point', 'tungsten', 'exhaust', 'cassette', '54'],
      answer:
        'The **Divertor** sits at the bottom beneath the plasma **X-point** with **54 dark matte tungsten W-shaped cassettes**. It acts like the reactor’s exhaust pipe — channeling helium ash and extreme thermal load onto two reinforced **strike points** where tungsten resists melting.',
    },
    {
      keywords: ['fusion', 'tritium', 'blanket', 'reaction', 'd-t', 'neutron', 'lithium'],
      answer:
        'ITER-class **D–T fusion**: Deuterium + Tritium → **Helium-4 (`3.5 MeV`)** + fast **Neutron (`14.1 MeV`)**.\n• Inside the **Breeding Blanket**, escaping neutrons strike Lithium-6: **`⁶Li + ¹n → ⁴He + ³H`**, breeding fresh Tritium fuel!\n• Target gain: **`Q = 10`** (`500 MW` fusion out / `50 MW` heating in).',
    },
    {
      keywords: ['who', 'harsh', 'abhishek', 'idea', 'built', 'creator'],
      answer:
        'This **ITER-Grade 3D Tokamak Fusion Reactor** is **Concept & Idea by Harsh** and **Engineering & Build by Abhishek Jha** (`coder0010-cmd`).',
    },
  ],
});
