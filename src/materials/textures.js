import * as THREE from 'three';

function createCanvas(w = 512, h = 512) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Converts a grayscale heightfield canvas into a genuine tangent-space NormalMap texture
 * via 3x3 Sobel gradients, giving razor-sharp metallic edge highlights under studio lighting.
 */
function heightToNormalTexture(heightCanvas, strength = 2.6, repeatX = 1, repeatY = 1) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = createCanvas(w, h);
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

function finalizeTex(canvas, isColor = true, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Silky radial Gaussian glow sprite for plasma ions & 14.1 MeV neutrons (no square dots!).
 */
export function createGlowSpriteTexture() {
  const size = 128;
  const c = createCanvas(size, size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.18, 'rgba(255, 255, 255, 0.85)');
  g.addColorStop(0.45, 'rgba(255, 255, 255, 0.24)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Precision machined dark copper winding PBR set (Central Solenoid).
 */
export function createCopperTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const hgt = createCanvas(w, h);
  const rgh = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const hCtx = hgt.getContext('2d');
  const rCtx = rgh.getContext('2d');
  const rand = seededRand(101);

  for (let y = 0; y < h; y++) {
    const turn = Math.pow(Math.sin((y / h) * Math.PI * 64) * 0.5 + 0.5, 0.65);
    const fine = Math.sin((y / h) * Math.PI * 192) * 0.5 + 0.5;
    const streak = (rand() - 0.5) * 14;
    const r = Math.min(255, Math.max(0, 108 + turn * 68 + fine * 14 + streak));
    const g = Math.min(255, Math.max(0, 52 + turn * 38 + fine * 6 + streak * 0.6));
    const b = Math.min(255, Math.max(0, 26 + turn * 18 + streak * 0.4));
    cCtx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    cCtx.fillRect(0, y, w, 1);

    const hv = Math.min(255, Math.max(0, 65 + turn * 165 + fine * 20));
    hCtx.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
    hCtx.fillRect(0, y, w, 1);

    // Recessed grooves are rougher/darker; crests gleam machined copper
    const rv = Math.min(255, Math.max(0, 165 - turn * 92 + streak));
    rCtx.fillStyle = `rgb(${rv | 0},${rv | 0},${rv | 0})`;
    rCtx.fillRect(0, y, w, 1);
  }

  // Deep vertical conductor segmentation seams
  for (let x = 0; x < w; x += 64) {
    cCtx.fillStyle = 'rgba(18, 10, 8, 0.52)';
    cCtx.fillRect(x, 0, 3, h);
    hCtx.fillStyle = 'rgb(20,20,20)';
    hCtx.fillRect(x, 0, 3, h);
    rCtx.fillStyle = 'rgb(215,215,215)';
    rCtx.fillRect(x, 0, 3, h);
  }

  return {
    map: finalizeTex(col, true, 1, 1),
    normalMap: heightToNormalTexture(hgt, 3.2, 1, 1),
    roughnessMap: finalizeTex(rgh, false, 1, 1),
  };
}

/**
 * Brushed gunmetal titanium panel PBR set with rivets & seams (TF Coils).
 */
export function createTitaniumTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const hgt = createCanvas(w, h);
  const rgh = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const hCtx = hgt.getContext('2d');
  const rCtx = rgh.getContext('2d');
  const rand = seededRand(202);

  cCtx.fillStyle = '#2d3948';
  cCtx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#8a8a8a';
  hCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#707070';
  rCtx.fillRect(0, 0, w, h);

  // Subtle tonal plate variation
  for (let py = 0; py < 4; py++) {
    for (let px = 0; px < 4; px++) {
      const sh = 42 + (rand() - 0.5) * 14;
      cCtx.fillStyle = `rgb(${sh | 0},${(sh + 11) | 0},${(sh + 24) | 0})`;
      cCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
      const rg = 96 + (rand() - 0.5) * 32;
      rCtx.fillStyle = `rgb(${rg | 0},${rg | 0},${rg | 0})`;
      rCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
    }
  }

  // Fine anisotropic machining streaks
  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 35 + rand() * 140;
    const v = (rand() - 0.5) * 28;
    cCtx.fillStyle = `rgba(${160 + v},${178 + v},${198 + v},0.075)`;
    cCtx.fillRect(x, y, len, 1);
    hCtx.fillStyle = `rgba(${138 + v * 1.8},${138 + v * 1.8},${138 + v * 1.8},0.22)`;
    hCtx.fillRect(x, y, len, 1);
  }

  // Welded seams & bolt rows
  for (let i = 0; i < w; i += 128) {
    cCtx.fillStyle = 'rgba(10, 14, 22, 0.72)';
    cCtx.fillRect(0, i, w, 3);
    cCtx.fillRect(i, 0, 3, h);
    hCtx.fillStyle = 'rgb(28,28,28)';
    hCtx.fillRect(0, i, w, 3);
    hCtx.fillRect(i, 0, 3, h);
    rCtx.fillStyle = 'rgb(200,200,200)';
    rCtx.fillRect(0, i, w, 3);
    rCtx.fillRect(i, 0, 3, h);

    for (let x = 16; x < w; x += 28) {
      cCtx.fillStyle = 'rgba(8, 12, 18, 0.65)';
      cCtx.beginPath(); cCtx.arc(x, i + 11, 2.5, 0, Math.PI * 2); cCtx.fill();
      hCtx.fillStyle = 'rgb(215,215,215)';
      hCtx.beginPath(); hCtx.arc(x, i + 11, 2.5, 0, Math.PI * 2); hCtx.fill();
    }
  }

  return {
    map: finalizeTex(col, true, 2, 2),
    normalMap: heightToNormalTexture(hgt, 2.8, 2, 2),
    roughnessMap: finalizeTex(rgh, false, 2, 2),
  };
}

/**
 * Satin 316L(N) stainless steel welded panel PBR set (Vacuum Vessel).
 */
export function createSteelVesselTextures() {
  const w = 512;
  const h = 512;
  const col = createCanvas(w, h);
  const hgt = createCanvas(w, h);
  const rgh = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const hCtx = hgt.getContext('2d');
  const rCtx = rgh.getContext('2d');
  const rand = seededRand(303);

  cCtx.fillStyle = '#607085';
  cCtx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#888888';
  hCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#6c6c6c';
  rCtx.fillRect(0, 0, w, h);

  for (let py = 0; py < 4; py++) {
    for (let px = 0; px < 4; px++) {
      const sh = 86 + (rand() - 0.5) * 20;
      cCtx.fillStyle = `rgb(${sh | 0},${(sh + 13) | 0},${(sh + 28) | 0})`;
      cCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
      const rg = 95 + (rand() - 0.5) * 35;
      rCtx.fillStyle = `rgb(${rg | 0},${rg | 0},${rg | 0})`;
      rCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
    }
  }

  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 25 + rand() * 85;
    const alpha = 0.04 + rand() * 0.055;
    cCtx.fillStyle = rand() > 0.5 ? `rgba(215,228,246,${alpha})` : `rgba(24,34,48,${alpha})`;
    cCtx.fillRect(x, y, len, 1);
    hCtx.fillStyle = rand() > 0.5 ? 'rgba(180,180,180,0.16)' : 'rgba(90,90,90,0.16)';
    hCtx.fillRect(x, y, len, 1);
  }

  for (let i = 0; i < w; i += 128) {
    cCtx.fillStyle = 'rgba(16, 22, 32, 0.72)';
    cCtx.fillRect(i, 0, 3, h);
    cCtx.fillRect(0, i, w, 3);
    hCtx.fillStyle = 'rgb(22,22,22)';
    hCtx.fillRect(i, 0, 3, h);
    hCtx.fillRect(0, i, w, 3);
    rCtx.fillStyle = 'rgb(205,205,205)';
    rCtx.fillRect(i, 0, 3, h);
    rCtx.fillRect(0, i, w, 3);
  }

  return {
    map: finalizeTex(col, true, 2, 3),
    normalMap: heightToNormalTexture(hgt, 2.5, 2, 3),
    roughnessMap: finalizeTex(rgh, false, 2, 3),
  };
}

/**
 * Castellated Tungsten/Beryllium First Wall Armor Tile PBR set.
 */
export function createBlanketTileTextures() {
  const w = 256;
  const h = 256;
  const col = createCanvas(w, h);
  const hgt = createCanvas(w, h);
  const rgh = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const hCtx = hgt.getContext('2d');
  const rCtx = rgh.getContext('2d');
  const rand = seededRand(404);

  cCtx.fillStyle = '#18202c';
  cCtx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#141414';
  hCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, w, h);

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const tone = 82 + (rand() - 0.5) * 20;
      cCtx.fillStyle = `rgb(${tone | 0},${(tone + 10) | 0},${(tone + 23) | 0})`;
      cCtx.fillRect(c * 64 + 4, r * 64 + 4, 56, 56);

      // Subtle beveled crest height
      hCtx.fillStyle = '#c8c8c8';
      hCtx.fillRect(c * 64 + 5, r * 64 + 5, 54, 54);
      hCtx.fillStyle = '#ececec';
      hCtx.fillRect(c * 64 + 8, r * 64 + 8, 48, 48);

      rCtx.fillStyle = `rgb(${115 + ((rand() * 25) | 0)},${115 + ((rand() * 25) | 0)},${115 + ((rand() * 25) | 0)})`;
      rCtx.fillRect(c * 64 + 5, r * 64 + 5, 54, 54);

      // Center coolant bolt recess
      cCtx.fillStyle = '#101722';
      cCtx.beginPath(); cCtx.arc(c * 64 + 32, r * 64 + 32, 4.5, 0, Math.PI * 2); cCtx.fill();
      hCtx.fillStyle = '#202020';
      hCtx.beginPath(); hCtx.arc(c * 64 + 32, r * 64 + 32, 5.2, 0, Math.PI * 2); hCtx.fill();
      rCtx.fillStyle = '#d0d0d0';
      rCtx.beginPath(); rCtx.arc(c * 64 + 32, r * 64 + 32, 5.2, 0, Math.PI * 2); rCtx.fill();
    }
  }

  return {
    map: finalizeTex(col, true, 1, 1),
    normalMap: heightToNormalTexture(hgt, 3.6, 1, 1),
    roughnessMap: finalizeTex(rgh, false, 1, 1),
  };
}

/**
 * Dark sintered tungsten monoblock texture for Divertor cassettes.
 */
export function createTungstenTextures() {
  const w = 256;
  const h = 256;
  const col = createCanvas(w, h);
  const hgt = createCanvas(w, h);
  const cCtx = col.getContext('2d');
  const hCtx = hgt.getContext('2d');
  const rand = seededRand(505);

  cCtx.fillStyle = '#151c27';
  cCtx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#303030';
  hCtx.fillRect(0, 0, w, h);

  // Fine tungsten monoblock finger rows
  for (let y = 0; y < h; y += 16) {
    for (let x = 0; x < w; x += 32) {
      const sh = 28 + (rand() - 0.5) * 10;
      cCtx.fillStyle = `rgb(${sh | 0},${(sh + 6) | 0},${(sh + 14) | 0})`;
      cCtx.fillRect(x + 2, y + 2, 28, 12);
      hCtx.fillStyle = '#d2d2d2';
      hCtx.fillRect(x + 2, y + 2, 28, 12);
    }
  }

  return {
    map: finalizeTex(col, true, 2, 2),
    normalMap: heightToNormalTexture(hgt, 3.0, 2, 2),
  };
}

/**
 * High-precision dark obsidian scientific lab polar blueprint floor.
 */
export function createBlueprintFloorTexture() {
  const size = 2048;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Deep radial vignette pad directly beneath reactor
  const grad = ctx.createRadialGradient(cx, cy, 30, cx, cy, size * 0.49);
  grad.addColorStop(0, 'rgba(13, 22, 38, 0.72)');
  grad.addColorStop(0.45, 'rgba(8, 14, 26, 0.42)');
  grad.addColorStop(1, 'rgba(5, 7, 11, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
  ctx.clip();

  const stepMinor = size / 56;
  ctx.strokeStyle = 'rgba(56, 108, 164, 0.11)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= size; x += stepMinor) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke();
  }
  for (let y = 0; y <= size; y += stepMinor) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }

  const pxPerMeter = size / 64;
  [2.0, 4.0, 6.2, 10.3, 12.0, 14.2, 15.6, 19.0, 23.0, 27.5].forEach((r) => {
    const rad = r * pxPerMeter;
    const isMajor = r === 6.2 || r === 14.2 || r === 23.0;
    ctx.strokeStyle = isMajor ? 'rgba(34, 211, 238, 0.25)' : 'rgba(84, 128, 174, 0.13)';
    ctx.lineWidth = isMajor ? 1.8 : 1.0;
    if (r === 6.2) ctx.setLineDash([8, 8]);
    else ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // Fine compass tick marks around Cryostat plinth ring (every 5°)
  const tickR = 15.6 * pxPerMeter;
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180;
    const major = d % 20 === 0;
    ctx.strokeStyle = major ? 'rgba(34, 211, 238, 0.34)' : 'rgba(100, 148, 196, 0.18)';
    ctx.lineWidth = major ? 1.6 : 0.9;
    const len = major ? 18 : 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * tickR, cy + Math.sin(a) * tickR);
    ctx.lineTo(cx + Math.cos(a) * (tickR + len), cy + Math.sin(a) * (tickR + len));
    ctx.stroke();
  }

  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(71, 104, 142, 0.08)';
    ctx.lineWidth = i % 3 === 0 ? 1.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (2.5 * pxPerMeter), cy + Math.sin(a) * (2.5 * pxPerMeter));
    ctx.lineTo(cx + Math.cos(a) * (28 * pxPerMeter), cy + Math.sin(a) * (28 * pxPerMeter));
    ctx.stroke();
  }

  ctx.font = '600 17px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(125, 211, 252, 0.45)';
  ctx.textAlign = 'center';
  ctx.fillText('R₀ = 6.2 m', cx, cy + 6.2 * pxPerMeter - 8);
  ctx.fillText('CRYOSTAT Ø 28.4 m', cx, cy + 14.2 * pxPerMeter + 22);
  ctx.fillText('R = 23.0 m', cx, cy + 23.0 * pxPerMeter - 8);

  ctx.restore();

  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(cx, cy, size * 0.18, cx, cy, size * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.7, 'rgba(255,255,255,0.6)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
