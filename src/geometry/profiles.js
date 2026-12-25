import * as THREE from 'three';

/**
 * Single source of truth for ITER-faithful tokamak dimensions (1 unit = 1 meter).
 * Coordinate convention: Three.js Y-up.
 * Toroidal azimuth phi: x = R * cos(phi), y = Z, z = R * sin(phi).
 */

export const CUT_CENTER = 0.84; // ~48.1 deg (front-right quadrant facing default camera)
export const FLOOR_Y = -8.72; // Blueprint floor plane directly beneath Cryostat pedestal

export function normalizeAngleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function isAngleInCutaway(phi, cutHalf, center = CUT_CENTER) {
  if (cutHalf <= 0.002) return false;
  return Math.abs(normalizeAngleDiff(phi, center)) < cutHalf;
}

/**
 * Single-null D-shaped plasma core equilibrium profile with pointed lower X-point.
 * Returns { R, Z } in meters.
 */
export function plasmaPoint(t, scale = 1.0) {
  const R0 = 6.20;
  const Z0 = 0.42;
  const a = 1.58 * scale;
  const s = Math.sin(t);
  const c = Math.cos(t);

  if (s >= 0) {
    const kappa = 1.62;
    const delta = 0.34;
    return {
      R: R0 + a * Math.cos(t + delta * s),
      Z: Z0 + kappa * a * s,
    };
  }
  const u = -s; // 0..1 downward toward X-point
  const Rx = 5.25 + (R0 - 5.25) * (1 - scale) * 0.55;
  const Zx = -2.62 * scale + Z0 * (1 - scale);
  const R_base = R0 + a * c;
  const pull = Math.pow(u, 1.35);
  const bulge = (c > 0 ? 0.25 : -0.18) * scale * u * (1 - u);
  return {
    R: R_base * (1 - pull) + Rx * pull + bulge,
    Z: Z0 + (Zx - Z0) * (0.85 * u + 0.15 * Math.pow(u, 2.2)),
  };
}

export function samplePlasmaProfile(segments = 96, scale = 1.0) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    pts.push(plasmaPoint(t, scale));
  }
  return pts;
}

/**
 * Open magnetic separatrix legs descending cleanly from X-point (5.25, -2.62)
 * onto the inner and outer vertical tungsten strike points of the W-divertor.
 */
export const X_POINT = { R: 5.25, Z: -2.62 };
export const INNER_STRIKE = { R: 4.58, Z: -3.44 };
export const OUTER_STRIKE = { R: 5.96, Z: -3.44 };

export function getSeparatrixLegPoints(side = 'inner', samples = 24) {
  const isInner = side === 'inner';
  const p0 = new THREE.Vector2(X_POINT.R, X_POINT.Z);
  const p1 = new THREE.Vector2(isInner ? 4.92 : 5.56, -2.98);
  const p2 = new THREE.Vector2(isInner ? INNER_STRIKE.R : OUTER_STRIKE.R, isInner ? INNER_STRIKE.Z : OUTER_STRIKE.Z);
  const curve = new THREE.QuadraticBezierCurve(p0, p1, p2);
  return curve.getPoints(samples);
}

/**
 * Vacuum Vessel inner-skin profile (D-shape with straight inboard leg).
 */
export function vesselInnerPoint(t) {
  const R0 = 6.20;
  const Z0 = 0.20;
  const a = 2.48;
  const s = Math.sin(t);
  const c = Math.cos(t);
  const delta = 0.36;
  const kappa = s >= 0 ? 1.58 : 1.72;
  let R = R0 + a * Math.cos(t + delta * s);
  const Z = Z0 + kappa * a * s;
  if (R < 3.85) R = 3.85 + (R - 3.85) * 0.15;
  return { R, Z };
}

export function computeOutwardNormal(pts, i) {
  const prev = pts[(i - 1 + pts.length) % pts.length];
  const next = pts[(i + 1) % pts.length];
  const dR = next.R - prev.R;
  const dZ = next.Z - prev.Z;
  const len = Math.hypot(dR, dZ) || 1;
  // Counter-clockwise in (R, Z) -> outward normal is (dZ, -dR)
  return { nR: dZ / len, nZ: -dR / len };
}

export function sampleVesselProfiles(segments = 96, wallThickness = 0.42) {
  const inner = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    inner.push(vesselInnerPoint(t));
  }
  const outer = inner.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(inner, i);
    return { R: p.R + nR * wallThickness, Z: p.Z + nZ * wallThickness };
  });
  const midInner = inner.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(inner, i);
    return { R: p.R + nR * 0.075, Z: p.Z + nZ * 0.075 };
  });
  const midOuter = inner.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(inner, i);
    return { R: p.R + nR * (wallThickness - 0.075), Z: p.Z + nZ * (wallThickness - 0.075) };
  });
  return { inner, outer, midInner, midOuter };
}

/**
 * Heavy W-shaped Tungsten Divertor cassette cross-section profile (closed polygon).
 * Sits right inside the bottom pocket of the Vacuum Vessel below the X-point.
 */
export function getDivertorProfile() {
  return [
    { R: 4.18, Z: -3.02 }, // inner baffle top
    { R: 4.38, Z: -2.98 },
    { R: 4.56, Z: -3.38 }, // inner vertical target upper
    { R: 4.66, Z: -3.66 }, // inner strike slot
    { R: 4.92, Z: -3.62 }, // inner dome channel
    { R: 5.06, Z: -3.30 }, // central dome left shoulder
    { R: 5.25, Z: -3.22 }, // central dome crest (under X-point!)
    { R: 5.44, Z: -3.30 }, // central dome right shoulder
    { R: 5.60, Z: -3.62 }, // outer dome channel
    { R: 5.88, Z: -3.66 }, // outer strike slot
    { R: 6.00, Z: -3.36 }, // outer vertical target upper
    { R: 6.22, Z: -2.96 }, // outer baffle top
    { R: 6.46, Z: -3.08 },
    { R: 6.22, Z: -3.86 }, // base outer
    { R: 5.25, Z: -4.02 }, // base center resting on VV rails
    { R: 4.34, Z: -3.86 }, // base inner
  ];
}

/**
 * Constant-tension Princeton D-shape TF coil centerline.
 */
export function tfCoilCenterPoint(t) {
  const R_in = 2.75;
  const R_out = 10.30;
  const R_mid = (R_in + R_out) / 2;
  const rx = (R_out - R_in) / 2;
  const Z_max = 5.68;
  const k = 0.56;
  const R = R_mid + rx * Math.cos(t + k * Math.sin(t));
  const zFactor = 1.0 - 0.12 * Math.cos(t);
  const Z = Z_max * Math.sin(t) * zFactor;
  return { R, Z };
}

export function sampleTFCoilCenter(segments = 88) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    pts.push(tfCoilCenterPoint((i / segments) * Math.PI * 2));
  }
  return pts;
}

/**
 * 6 Staggered Poloidal Field (PF) coil rings mounted strictly outside the TF cage.
 */
export const PF_COILS_SPEC = [
  { name: 'PF1', R: 3.95, Z: 7.12, width: 0.92, height: 0.88 },
  { name: 'PF2', R: 8.65, Z: 6.58, width: 0.98, height: 0.86 },
  { name: 'PF3', R: 11.98, Z: 3.22, width: 1.08, height: 1.12 },
  { name: 'PF4', R: 11.98, Z: -3.22, width: 1.08, height: 1.12 },
  { name: 'PF5', R: 8.65, Z: -6.58, width: 0.98, height: 0.86 },
  { name: 'PF6', R: 3.95, Z: -7.12, width: 0.92, height: 0.88 },
];

/**
 * Neutral Beam Injector (NBI) tangential equatorial port coordinates.
 * Port sits clearly outside the cutaway window on the left side of the hero camera,
 * aiming tangentially into the exposed plasma core!
 */
export const NBI_SPEC = {
  portPhi: (310 * Math.PI) / 180, // Dead-center in Equatorial Port #15 (between TF 300° & 320°), cleanly visible on right side!
  tangentR: 6.00, // Aimed tangentially right through the exposed plasma core inside the cutaway!
  beamZ: 0.42, // Plasma magnetic axis elevation
  portR: 8.95, // Outer face of VV at midplane
  cryostatR: 14.20,
};

/**
 * Builds a smooth 360-degree toroidal BufferGeometry in our exact phi coordinate system:
 * x = R * cos(phi), y = Z, z = R * sin(phi).
 * Supports both outward normals (flipNormals = false) and inward normals (flipNormals = true).
 */
export function buildToroidalSurface(profilePts, segsPhi = 128, closedProfile = true, flipNormals = false) {
  const nP = closedProfile ? profilePts.length : profilePts.length - 1;
  const ringCount = profilePts.length + (closedProfile ? 1 : 0);

  // Arc length parameter v along profile for clean brushed textures
  const arc = [0];
  let totalArc = 0;
  for (let i = 1; i < ringCount; i++) {
    const a = profilePts[(i - 1) % profilePts.length];
    const b = profilePts[i % profilePts.length];
    totalArc += Math.hypot(b.R - a.R, b.Z - a.Z);
    arc.push(totalArc);
  }
  const safeArc = totalArc || 1;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let ip = 0; ip <= segsPhi; ip++) {
    const u = ip / segsPhi;
    const phi = u * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);

    for (let ir = 0; ir < ringCount; ir++) {
      const pt = profilePts[ir % profilePts.length];
      positions.push(pt.R * cp, pt.Z, pt.R * sp);
      uvs.push(u * 6, arc[ir] / safeArc);
    }
  }

  for (let ip = 0; ip < segsPhi; ip++) {
    for (let ir = 0; ir < nP; ir++) {
      const a = ip * ringCount + ir;
      const b = (ip + 1) * ringCount + ir;
      const c = (ip + 1) * ringCount + ir + 1;
      const d = ip * ringCount + ir + 1;
      if (!flipNormals) {
        indices.push(a, d, b);
        indices.push(b, d, c);
      } else {
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a flat 2D annular cross-section Shape in the XY plane
 * where Shape X maps to radial R and Shape Y maps to vertical Z.
 */
export function buildRingShape(outerPts, innerPts = null) {
  const shape = new THREE.Shape();
  outerPts.forEach((p, i) => {
    if (i === 0) shape.moveTo(p.R, p.Z);
    else shape.lineTo(p.R, p.Z);
  });
  shape.closePath();

  if (innerPts) {
    const hole = new THREE.Path();
    innerPts.forEach((p, i) => {
      if (i === 0) hole.moveTo(p.R, p.Z);
      else hole.lineTo(p.R, p.Z);
    });
    hole.closePath();
    shape.holes.push(hole);
  }
  return shape;
}
