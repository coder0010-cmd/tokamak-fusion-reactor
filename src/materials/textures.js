import * as THREE from 'three';

function createCanvas(w = 512, h = 512) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Deterministic fast hash for repeatable procedural grain.
 */
function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Anisotropic brushed dark copper texture set for the Central Solenoid.
 */
export function createCopperTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const bump = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rand = seededRand(101);

  cCtx.fillStyle = '#8b4b2a';
  cCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Horizontal superconducting turn windings
  for (let y = 0; y < h; y++) {
    const turn = Math.sin((y / h) * Math.PI * 56) * 0.5 + 0.5;
    const streak = (rand() - 0.5) * 18;
    const r = Math.min(255, Math.max(0, 128 + turn * 46 + streak));
    const g = Math.min(255, Math.max(0, 68 + turn * 26 + streak * 0.6));
    const b = Math.min(255, Math.max(0, 38 + turn * 15 + streak * 0.4));
    cCtx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    cCtx.fillRect(0, y, w, 1);

    const bv = Math.min(255, Math.max(0, 100 + turn * 110 + streak));
    bCtx.fillStyle = `rgb(${bv | 0},${bv | 0},${bv | 0})`;
    bCtx.fillRect(0, y, w, 1);
  }

  // Subtle vertical insulation seams
  cCtx.fillStyle = 'rgba(20, 14, 12, 0.32)';
  bCtx.fillStyle = 'rgb(40,40,40)';
  for (let x = 0; x < w; x += 64) {
    cCtx.fillRect(x, 0, 2, h);
    bCtx.fillRect(x, 0, 2, h);
  }

  const map = new THREE.CanvasTexture(col);
  const bumpMap = new THREE.CanvasTexture(bump);
  map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return { map, bumpMap };
}

/**
 * Brushed gunmetal titanium texture for TF Coils.
 */
export function createTitaniumTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const bump = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rand = seededRand(202);

  cCtx.fillStyle = '#334152';
  cCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Fine directional brushing
  for (let i = 0; i < 1600; i++) {
    const y = rand() * h;
    const x = rand() * w;
    const len = 40 + rand() * 140;
    const v = (rand() - 0.5) * 26;
    cCtx.fillStyle = `rgba(${180 + v}, ${196 + v}, ${216 + v}, 0.08)`;
    cCtx.fillRect(x, y, len, 1.2);
    bCtx.fillStyle = `rgba(${128 + v * 2.5}, ${128 + v * 2.5}, ${128 + v * 2.5}, 0.2)`;
    bCtx.fillRect(x, y, len, 1.2);
  }

  // Welded structural plate seams & subtle rivet row
  cCtx.strokeStyle = 'rgba(12, 18, 28, 0.55)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = 'rgb(30,30,30)';
  bCtx.lineWidth = 2;
  for (let y = 0; y < h; y += 128) {
    cCtx.beginPath(); cCtx.moveTo(0, y); cCtx.lineTo(w, y); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(0, y); bCtx.lineTo(w, y); bCtx.stroke();
    for (let x = 16; x < w; x += 32) {
      cCtx.fillStyle = 'rgba(15, 22, 32, 0.45)';
      cCtx.beginPath(); cCtx.arc(x, y + 10, 2.2, 0, Math.PI * 2); cCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(col);
  const bumpMap = new THREE.CanvasTexture(bump);
  map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  bumpMap.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return { map, bumpMap };
}

/**
 * Satin industrial stainless steel with panel seams for Vacuum Vessel.
 */
export function createSteelVesselTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const bump = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rand = seededRand(303);

  cCtx.fillStyle = '#6c7c92';
  cCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Panel shade variations
  for (let py = 0; py < 4; py++) {
    for (let px = 0; px < 4; px++) {
      const shade = 96 + (rand() - 0.5) * 18;
      cCtx.fillStyle = `rgb(${shade | 0}, ${(shade + 14) | 0}, ${(shade + 32) | 0})`;
      cCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
    }
  }

  // Brushed noise
  for (let i = 0; i < 1800; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 25 + rand() * 80;
    const alpha = 0.04 + rand() * 0.06;
    cCtx.fillStyle = rand() > 0.5 ? `rgba(220,232,248,${alpha})` : `rgba(30,40,56,${alpha})`;
    cCtx.fillRect(x, y, len, 1);
  }

  // Weld seams
  cCtx.strokeStyle = 'rgba(20, 28, 40, 0.55)';
  cCtx.lineWidth = 3;
  bCtx.strokeStyle = 'rgb(24,24,24)';
  bCtx.lineWidth = 3;
  for (let i = 0; i <= 512; i += 128) {
    cCtx.beginPath(); cCtx.moveTo(i, 0); cCtx.lineTo(i, h); cCtx.stroke();
    cCtx.beginPath(); cCtx.moveTo(0, i); cCtx.lineTo(w, i); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(i, 0); bCtx.lineTo(i, h); bCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(0, i); bCtx.lineTo(w, i); bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(col);
  const bumpMap = new THREE.CanvasTexture(bump);
  map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 3);
  bumpMap.repeat.set(2, 3);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return { map, bumpMap };
}

/**
 * Modular brushed tungsten/beryllium armor tile pattern for First Wall Blanket.
 */
export function createBlanketTileTextures() {
  const w = 256;
  const h = 256;
  const col = createCanvas(w, h);
  const bump = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rand = seededRand(404);

  cCtx.fillStyle = '#536073';
  cCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, w, h);

  // Micro castellation grooves (ITER first-wall fingers)
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const tone = 82 + (rand() - 0.5) * 18;
      cCtx.fillStyle = `rgb(${tone | 0}, ${(tone + 9) | 0}, ${(tone + 22) | 0})`;
      cCtx.fillRect(c * 64 + 3, r * 64 + 3, 58, 58);

      bCtx.fillStyle = '#b4b4b4';
      bCtx.fillRect(c * 64 + 3, r * 64 + 3, 58, 58);

      // Center coolant hole bevel
      cCtx.fillStyle = 'rgba(18, 24, 34, 0.5)';
      cCtx.beginPath(); cCtx.arc(c * 64 + 32, r * 64 + 32, 4, 0, Math.PI * 2); cCtx.fill();
      bCtx.fillStyle = '#303030';
      bCtx.beginPath(); bCtx.arc(c * 64 + 32, r * 64 + 32, 4.5, 0, Math.PI * 2); bCtx.fill();
    }
  }

  // Dark gap between fingers
  cCtx.strokeStyle = 'rgba(10, 14, 22, 0.72)';
  cCtx.lineWidth = 4;
  for (let i = 0; i <= 256; i += 64) {
    cCtx.beginPath(); cCtx.moveTo(i, 0); cCtx.lineTo(i, 256); cCtx.stroke();
    cCtx.beginPath(); cCtx.moveTo(0, i); cCtx.lineTo(256, i); cCtx.stroke();
  }

  const map = new THREE.CanvasTexture(col);
  const bumpMap = new THREE.CanvasTexture(bump);
  map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return { map, bumpMap };
}

/**
 * Polar blueprint scientific lab floor texture fading seamlessly into Deep Obsidian (#05070B).
 */
export function createBlueprintFloorTexture() {
  const size = 2048;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Subtle floor disc radial tint
  const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.49);
  grad.addColorStop(0, 'rgba(14, 24, 42, 0.58)');
  grad.addColorStop(0.55, 'rgba(8, 14, 26, 0.36)');
  grad.addColorStop(1, 'rgba(5, 7, 11, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Fine cartesian blueprint grid masked by radius
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
  ctx.clip();

  const stepMinor = size / 48; // ~1.25m
  ctx.strokeStyle = 'rgba(56, 98, 148, 0.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= size; x += stepMinor) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke();
  }
  for (let y = 0; y <= size; y += stepMinor) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }

  // Concentric radius rings (total floor diameter = 64 m -> 32 m radius)
  const pxPerMeter = size / 64;
  const rings = [2.0, 4.0, 6.2, 10.3, 12.0, 14.2, 18.0, 22.0, 27.0];
  rings.forEach((r) => {
    const rad = r * pxPerMeter;
    const isMajor = r === 6.2 || r === 14.2 || r === 22.0;
    ctx.strokeStyle = isMajor ? 'rgba(34, 211, 238, 0.28)' : 'rgba(94, 134, 178, 0.16)';
    ctx.lineWidth = isMajor ? 2 : 1.1;
    if (r === 6.2) ctx.setLineDash([10, 8]);
    else ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // Radial degree spokes every 20 deg (matching 18 TF coils!)
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(56, 189, 248, 0.20)' : 'rgba(71, 104, 142, 0.11)';
    ctx.lineWidth = i % 3 === 0 ? 1.4 : 0.9;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (2.5 * pxPerMeter), cy + Math.sin(a) * (2.5 * pxPerMeter));
    ctx.lineTo(cx + Math.cos(a) * (28 * pxPerMeter), cy + Math.sin(a) * (28 * pxPerMeter));
    ctx.stroke();
  }

  // Subtle radius labels along front edge
  ctx.font = '600 18px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(125, 211, 252, 0.42)';
  ctx.textAlign = 'center';
  const labelSpecs = [
    [6.2, 'R0 = 6.2m'],
    [14.2, 'CRYOSTAT 14.2m'],
    [22.0, '22m'],
  ];
  labelSpecs.forEach(([r, txt]) => {
    ctx.fillText(txt, cx, cy + r * pxPerMeter - 8);
  });

  ctx.restore();

  // Outer radial fade mask so zero hard square edges ever appear
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(cx, cy, size * 0.22, cx, cy, size * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.75, 'rgba(255,255,255,0.6)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
