import * as THREE from 'three';
import {
  CUT_CENTER,
  FLOOR_Y,
  INNER_STRIKE,
  NBI_SPEC,
  OUTER_STRIKE,
  PF_COILS_SPEC,
  buildRingShape,
  buildToroidalSurface,
  computeOutwardNormal,
  getDivertorProfile,
  getSeparatrixLegPoints,
  isAngleInCutaway,
  plasmaPoint,
  samplePlasmaProfile,
  sampleTFCoilCenter,
  sampleVesselProfiles,
} from '../geometry/profiles.js';
import { applyCutawayShader, cutawayUniforms } from '../geometry/cutaway.js';
import {
  createBlanketTileTextures,
  createBlueprintFloorTexture,
  createCopperTextures,
  createSteelVesselTextures,
  createTitaniumTextures,
} from '../materials/textures.js';
import {
  createFieldLineMaterial,
  createNeutralBeamMaterial,
  createPlasmaCoreMaterial,
  createSeparatrixLegMaterial,
} from '../shaders/plasmaShaders.js';

function tagComponent(obj, componentId, cutawayAware = false) {
  obj.traverse((child) => {
    child.userData.componentId = componentId;
    if (cutawayAware) child.userData.cutawayAware = true;
  });
}

function makeRoundedRectProfile(rCenter, zCenter, width, height, bevel = 0.08) {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const b = Math.min(bevel, hw * 0.3, hh * 0.3);
  return [
    { R: rCenter - hw + b, Z: zCenter - hh },
    { R: rCenter + hw - b, Z: zCenter - hh },
    { R: rCenter + hw, Z: zCenter - hh + b },
    { R: rCenter + hw, Z: zCenter + hh - b },
    { R: rCenter + hw - b, Z: zCenter + hh },
    { R: rCenter - hw + b, Z: zCenter + hh },
    { R: rCenter - hw, Z: zCenter + hh - b },
    { R: rCenter - hw, Z: zCenter - hh + b },
  ];
}

function buildCutCapGroup(vvProfiles, matSteel, matDarkCavity, matRib) {
  const group = new THREE.Group();

  // Outer hollow double-wall ring face
  const faceShape = buildRingShape(vvProfiles.outer, vvProfiles.inner);
  const faceGeo = new THREE.ShapeGeometry(faceShape, 1);
  // Shift slightly outward to fight z-fighting on the cut rim
  const cavityShape = buildRingShape(vvProfiles.midOuter, vvProfiles.midInner);
  const cavityGeo = new THREE.ShapeGeometry(cavityShape, 1);

  const skinFront = new THREE.Mesh(faceGeo, matSteel);
  const cavityFront = new THREE.Mesh(cavityGeo, matDarkCavity);
  cavityFront.position.z = 0.008;
  const cavityBack = new THREE.Mesh(cavityGeo, matDarkCavity);
  cavityBack.position.z = -0.008;

  group.add(skinFront, cavityFront, cavityBack);

  // Structural septum ribs spanning across the hollow double-wall water-cooling channel on both cap faces
  const ribGeo = new THREE.BoxGeometry(0.28, 0.055, 0.028);
  for (let i = 0; i < vvProfiles.inner.length; i += 4) {
    const pIn = vvProfiles.midInner[i];
    const pOut = vvProfiles.midOuter[i];
    const mx = (pIn.R + pOut.R) * 0.5;
    const my = (pIn.Z + pOut.Z) * 0.5;
    const angle = Math.atan2(pOut.Z - pIn.Z, pOut.R - pIn.R);
    const rib = new THREE.Mesh(ribGeo, matRib);
    rib.position.set(mx, my, 0);
    rib.rotation.z = angle;
    group.add(rib);
  }

  // Note: shape sits in XY plane (X=R, Y=Z), which naturally aligns with phi = 0!
  // Rotating group around Y by -phi aligns the cap cleanly to toroidal azimuth phi!
  return group;
}

export function buildTokamakReactor(scene) {
  const root = new THREE.Group();
  root.name = 'TokamakRoot';
  scene.add(root);

  // Shared procedural PBR textures
  const copperTex = createCopperTextures();
  const titaniumTex = createTitaniumTextures();
  const steelTex = createSteelVesselTextures();
  const blanketTex = createBlanketTileTextures();
  const floorTex = createBlueprintFloorTexture();

  // Floor polar blueprint grid
  const floorGeo = new THREE.PlaneGeometry(64, 64);
  const floorMat = new THREE.MeshBasicMaterial({
    map: floorTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.95,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  scene.add(floor);

  // Subtle dark obsidian reflection disc directly under reactor pedestal
  const discGeo = new THREE.CircleGeometry(15.6, 72);
  const discMat = new THREE.MeshStandardMaterial({
    color: '#070b12',
    roughness: 0.72,
    metalness: 0.35,
  });
  const pedestalDisc = new THREE.Mesh(discGeo, discMat);
  pedestalDisc.rotation.x = -Math.PI / 2;
  pedestalDisc.position.y = FLOOR_Y - 0.02;
  scene.add(pedestalDisc);

  // Component layer groups
  const layers = {
    cs: new THREE.Group(),
    plasma: new THREE.Group(),
    blanket: new THREE.Group(),
    divertor: new THREE.Group(),
    vessel: new THREE.Group(),
    tf: new THREE.Group(),
    pf: new THREE.Group(),
    nbi: new THREE.Group(),
    cryostat: new THREE.Group(),
  };
  Object.entries(layers).forEach(([id, grp]) => {
    grp.name = `Layer_${id}`;
    root.add(grp);
  });

  // Animated handles & cutaway-updatable lists
  const animatedMaterials = [];
  const csPulseMats = [];
  const tfEntries = [];
  const shearBraces = [];
  const divertorEntries = [];
  const strikeGlowEntries = [];
  const portEntries = [];
  const pfSupportEntries = [];
  const pfCutCaps = { start: [], end: [] };
  const cryostatWallGroup = new THREE.Group();
  const cryostatLidGroup = new THREE.Group();
  const cryostatBaseGroup = new THREE.Group();
  const cryostatGlassMeshes = [];
  const cryostatWireMeshes = [];
  const cryostatRibs = [];

  // =========================================================================
  // 1. CENTRAL SOLENOID (CS) — 6 Stacked Superconducting Transformer Modules
  // =========================================================================
  const csCopperMat = new THREE.MeshStandardMaterial({
    map: copperTex.map,
    bumpMap: copperTex.bumpMap,
    bumpScale: 0.035,
    color: '#d48d61',
    metalness: 0.88,
    roughness: 0.32,
  });
  const csSilverMat = new THREE.MeshStandardMaterial({
    color: '#a3b3c6',
    metalness: 0.9,
    roughness: 0.25,
  });
  const csDarkSteelMat = new THREE.MeshStandardMaterial({
    color: '#253141',
    metalness: 0.78,
    roughness: 0.44,
  });

  const csModuleProfile = [
    new THREE.Vector2(1.24, -0.96),
    new THREE.Vector2(1.98, -0.96),
    new THREE.Vector2(2.02, -0.91),
    new THREE.Vector2(2.02, 0.91),
    new THREE.Vector2(1.98, 0.96),
    new THREE.Vector2(1.24, 0.96),
    new THREE.Vector2(1.20, 0.91),
    new THREE.Vector2(1.20, -0.91),
    new THREE.Vector2(1.24, -0.96),
  ];
  const csModGeo = new THREE.LatheGeometry(csModuleProfile, 64);

  const csRingGeo = new THREE.TorusGeometry(2.04, 0.048, 14, 64);
  const csPulseRingGeo = new THREE.TorusGeometry(2.035, 0.019, 10, 64);

  const moduleSpacing = 2.04;
  for (let i = 0; i < 6; i++) {
    const y = (i - 2.5) * moduleSpacing;
    const mod = new THREE.Mesh(csModGeo, csCopperMat);
    mod.position.y = y;
    layers.cs.add(mod);

    // Subtle pulsing inductive current indicator rings (Faraday E = -dPhi/dt)
    const pulseMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8').multiplyScalar(1.35),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });
    csPulseMats.push({ mat: pulseMat, phase: i * 0.55 });

    for (const dy of [-0.56, 0.56]) {
      const pRing = new THREE.Mesh(csPulseRingGeo, pulseMat);
      pRing.rotation.x = Math.PI / 2;
      pRing.position.y = y + dy;
      layers.cs.add(pRing);
    }

    // Silver inter-module flange ring between adjacent modules
    if (i < 5) {
      const flange = new THREE.Mesh(csRingGeo, csSilverMat);
      flange.rotation.x = Math.PI / 2;
      flange.position.y = y + moduleSpacing * 0.5;
      layers.cs.add(flange);

      const spacerGeo = new THREE.CylinderGeometry(2.0, 2.0, 0.11, 48, 1, true);
      const spacer = new THREE.Mesh(spacerGeo, csDarkSteelMat);
      spacer.position.y = y + moduleSpacing * 0.5;
      layers.cs.add(spacer);
    }
  }

  // Top & bottom pre-compression flange caps + 12 vertical tie-plates
  const capGeo = new THREE.CylinderGeometry(2.26, 2.26, 0.34, 48);
  const topCap = new THREE.Mesh(capGeo, csSilverMat);
  topCap.position.y = 6.32;
  const botCap = new THREE.Mesh(capGeo, csSilverMat);
  botCap.position.y = -6.32;
  layers.cs.add(topCap, botCap);

  // Upper cryogenic feeder chimney & lower support pedestal
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.38, 1.75, 32), csDarkSteelMat);
  chimney.position.y = 7.35;
  const csSupport = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.98, 2.35, 32), csDarkSteelMat);
  csSupport.position.y = -7.55;
  layers.cs.add(chimney, csSupport);

  const tiePlateGeo = new THREE.BoxGeometry(0.11, 12.6, 0.14);
  for (let i = 0; i < 12; i++) {
    const phi = (i / 12) * Math.PI * 2;
    const plate = new THREE.Mesh(tiePlateGeo, csSilverMat);
    plate.position.set(Math.cos(phi) * 2.06, 0, Math.sin(phi) * 2.06);
    plate.rotation.y = -phi;
    layers.cs.add(plate);
  }
  tagComponent(layers.cs, 'cs', false);

  // =========================================================================
  // 2. PLASMA CORE & HELICAL MAGNETIC FIELD LINES (Full 360° Intact!)
  // =========================================================================
  const innerPlasmaProfile = samplePlasmaProfile(88, 0.56);
  const outerPlasmaProfile = samplePlasmaProfile(96, 1.0);

  const matPlasmaInner = createPlasmaCoreMaterial(true);
  matPlasmaInner.depthWrite = false;
  matPlasmaInner.blending = THREE.NormalBlending;
  matPlasmaInner.uniforms.uIntensity.value = 0.62;

  const matPlasmaOuter = createPlasmaCoreMaterial(false);
  matPlasmaOuter.uniforms.uIntensity.value = 0.68;
  animatedMaterials.push(matPlasmaInner, matPlasmaOuter);

  const innerPlasmaMesh = new THREE.Mesh(buildToroidalSurface(innerPlasmaProfile, 128, true, false), matPlasmaInner);
  const outerPlasmaMesh = new THREE.Mesh(buildToroidalSurface(outerPlasmaProfile, 144, true, false), matPlasmaOuter);
  innerPlasmaMesh.renderOrder = 4;
  outerPlasmaMesh.renderOrder = 6;
  layers.plasma.add(innerPlasmaMesh, outerPlasmaMesh);

  // Two Open Separatrix Exhaust Legs dropping cleanly from X-point to Divertor strike points
  const matLeg = createSeparatrixLegMaterial();
  animatedMaterials.push(matLeg);
  ['inner', 'outer'].forEach((side) => {
    const legPts = getSeparatrixLegPoints(side, 18).map((p) => ({ R: p.x, Z: p.y }));
    const legGeo = buildToroidalSurface(legPts, 128, false, false);
    const legMesh = new THREE.Mesh(legGeo, matLeg);
    legMesh.renderOrder = 5;
    layers.plasma.add(legMesh);
  });

  // Confined glowing helical D-T ion core swarm (1,100 subtle GPU points)
  const ionCount = 1100;
  const ionPhi0 = new Float32Array(ionCount);
  const ionTheta0 = new Float32Array(ionCount);
  const ionRadScale = new Float32Array(ionCount);
  const ionSpeed = new Float32Array(ionCount);
  const ionPos = new Float32Array(ionCount * 3);
  const ionCol = new Float32Array(ionCount * 3);

  const colCore = new THREE.Color('#bae6fd');
  const colEdge = new THREE.Color('#d946ef');
  const colTmp = new THREE.Color();

  for (let i = 0; i < ionCount; i++) {
    ionPhi0[i] = Math.random() * Math.PI * 2;
    ionTheta0[i] = Math.random() * Math.PI * 2;
    const rs = 0.25 + Math.pow(Math.random(), 0.72) * 0.72;
    ionRadScale[i] = rs;
    ionSpeed[i] = 0.55 + Math.random() * 0.65;
    colTmp.lerpColors(colCore, colEdge, Math.pow(rs, 1.25));
    ionCol[i * 3] = colTmp.r * 0.92;
    ionCol[i * 3 + 1] = colTmp.g * 0.92;
    ionCol[i * 3 + 2] = colTmp.b * 0.92;
  }

  const ionGeo = new THREE.BufferGeometry();
  ionGeo.setAttribute('position', new THREE.BufferAttribute(ionPos, 3));
  ionGeo.setAttribute('color', new THREE.BufferAttribute(ionCol, 3));
  const ionMat = new THREE.PointsMaterial({
    size: 0.10,
    vertexColors: true,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const ionPoints = new THREE.Points(ionGeo, ionMat);
  ionPoints.renderOrder = 7;
  layers.plasma.add(ionPoints);

  // Subtle uncharged 14.1 MeV neutron spark bursts traveling radially outward to the blanket!
  const neutronCount = 36;
  const neutronData = [];
  const neutronPos = new Float32Array(neutronCount * 3);
  for (let i = 0; i < neutronCount; i++) {
    neutronData.push({
      phi: Math.random() * Math.PI * 2,
      theta: (Math.random() * 1.55 - 0.55) * Math.PI, // favor upper/outboard blanket hits
      phase: Math.random(),
      speed: 0.45 + Math.random() * 0.35,
    });
  }
  const neutronGeo = new THREE.BufferGeometry();
  neutronGeo.setAttribute('position', new THREE.BufferAttribute(neutronPos, 3));
  const neutronMat = new THREE.PointsMaterial({
    color: new THREE.Color('#dbeafe').multiplyScalar(1.9),
    size: 0.16,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const neutronPoints = new THREE.Points(neutronGeo, neutronMat);
  layers.plasma.add(neutronPoints);

  // --- Magnetic Field Vector Sub-Groups (Independently Toggleable) ---
  const fieldGroups = {
    bt: new THREE.Group(),
    bp: new THREE.Group(),
    bnet: new THREE.Group(),
  };
  fieldGroups.bt.name = 'Field_BT';
  fieldGroups.bp.name = 'Field_BP';
  fieldGroups.bnet.name = 'Field_Bnet';
  layers.plasma.add(fieldGroups.bt, fieldGroups.bp, fieldGroups.bnet);

  // B_T: Toroidal Field (6 crisp cyan closed loops + directional arrows)
  const matBT = createFieldLineMaterial('#0891b2', '#67e8f9', 0.42, 4.0, 0.45);
  animatedMaterials.push(matBT);
  const btThetaAngles = [0, 0.9, 1.8, 3.14, 4.0, 5.2];
  btThetaAngles.forEach((th) => {
    const p = plasmaPoint(th, 1.09);
    const curvePts = [];
    for (let k = 0; k <= 96; k++) {
      const phi = (k / 96) * Math.PI * 2;
      curvePts.push(new THREE.Vector3(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi)));
    }
    const curve = new THREE.CatmullRomCurve3(curvePts, true);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 128, 0.026, 6, true), matBT);
    fieldGroups.bt.add(tube);

    // Directional cone arrows showing B_T direction
    for (let a = 0; a < 4; a++) {
      const phi = (a / 4) * Math.PI * 2 + 0.42;
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.085, 0.28, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#22d3ee').multiplyScalar(1.3) })
      );
      cone.position.set(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi));
      // Tangent along +phi is (-sin phi, 0, cos phi)
      const target = cone.position.clone().add(new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi)));
      cone.lookAt(target);
      cone.rotateX(Math.PI / 2);
      fieldGroups.bt.add(cone);
    }
  });

  // B_P: Poloidal Field (12 amber-gold closed D-loops wrapping around plasma cross-section)
  const matBP = createFieldLineMaterial('#b45309', '#fbbf24', 0.55, 2.0, 0.58);
  animatedMaterials.push(matBP);
  for (let i = 0; i < 12; i++) {
    const phi = (i / 12) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const loopPts = samplePlasmaProfile(64, 1.15).map((p) => new THREE.Vector3(p.R * cp, p.Z, p.R * sp));
    const curve = new THREE.CatmullRomCurve3(loopPts, true);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 72, 0.028, 6, true), matBP);
    fieldGroups.bp.add(tube);

    // Top tangent cone arrow
    const pTop = plasmaPoint(Math.PI * 0.48, 1.15);
    const pNext = plasmaPoint(Math.PI * 0.54, 1.15);
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.3, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#f59e0b').multiplyScalar(1.3) })
    );
    cone.position.set(pTop.R * cp, pTop.Z, pTop.R * sp);
    const nxt = new THREE.Vector3(pNext.R * cp, pNext.Z, pNext.R * sp);
    cone.lookAt(nxt);
    cone.rotateX(Math.PI / 2);
    fieldGroups.bp.add(cone);
  }
  fieldGroups.bp.visible = false; // Default cleanly off until toggled

  // B_net: Twisted Helical Magnetic Field Lines (q ≈ 3.0 safety factor, NO straight rings!)
  const matBNetA = createFieldLineMaterial('#a855f7', '#e0f2fe', 0.28, 9.0, 0.52);
  const matBNetB = createFieldLineMaterial('#0ea5e9', '#f0abfc', 0.31, 9.0, 0.46);
  animatedMaterials.push(matBNetA, matBNetB);

  const helicalStrands = 10;
  for (let s = 0; s < helicalStrands; s++) {
    const startPhi = (s / helicalStrands) * Math.PI * 2;
    const pts = [];
    const totalTurns = 3; // 3 toroidal turns closes 1 poloidal twist (q = 3.0)
    const steps = 240;
    for (let k = 0; k <= steps; k++) {
      const frac = k / steps;
      const phi = startPhi + frac * Math.PI * 2 * totalTurns;
      const theta = frac * Math.PI * 2;
      const p = plasmaPoint(theta, 1.07 + (s % 2) * 0.04);
      pts.push(new THREE.Vector3(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const geo = new THREE.TubeGeometry(curve, 260, 0.022, 5, true);
    const mat = s % 2 === 0 ? matBNetA : matBNetB;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 7;
    fieldGroups.bnet.add(mesh);
  }
  tagComponent(layers.plasma, 'plasma', false);

  // =========================================================================
  // 3. FIRST WALL & TRITIUM BREEDING BLANKET (~680 Modular Armor Tiles)
  // =========================================================================
  const vvProfiles = sampleVesselProfiles(96, 0.42);
  const blanketMat = new THREE.MeshStandardMaterial({
    map: blanketTex.map,
    bumpMap: blanketTex.bumpMap,
    bumpScale: 0.04,
    metalness: 0.72,
    roughness: 0.56,
  });

  const tileData = [];
  const poloidalTileSamples = 20;
  const toroidalTiles = 36;
  const dummy = new THREE.Object3D();

  for (let ip = 0; ip < toroidalTiles; ip++) {
    const phi = ((ip + 0.5) / toroidalTiles) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);

    for (let it = 0; it < poloidalTileSamples; it++) {
      const idx = Math.floor((it / poloidalTileSamples) * vvProfiles.inner.length);
      const pt = vvProfiles.inner[idx];
      // Leave the bottom divertor throat open!
      if (pt.Z < -2.62 && pt.R > 4.02 && pt.R < 6.55) continue;

      const { nR, nZ } = computeOutwardNormal(vvProfiles.inner, idx);
      // Offset inward by half blanket thickness (0.09m) toward plasma
      const rTile = pt.R - nR * 0.095;
      const zTile = pt.Z - nZ * 0.095;

      // Local basis: tile thickness along inward normal (-nR, -nZ)
      const normalVec = new THREE.Vector3(-nR * cp, -nZ, -nR * sp).normalize();
      const tangentPhi = new THREE.Vector3(-sp, 0, cp).normalize();
      const tangentPol = new THREE.Vector3().crossVectors(normalVec, tangentPhi).normalize();

      const rotMat = new THREE.Matrix4().makeBasis(tangentPhi, tangentPol, normalVec);
      const quat = new THREE.Quaternion().setFromRotationMatrix(rotMat);

      // Compute width proportional to radius so inner/outer armor tiles fit cleanly with small gaps
      const arcW = ((2 * Math.PI * rTile) / toroidalTiles) * 0.87;
      const arcH = 0.74;
      const pos = new THREE.Vector3(rTile * cp, zTile, rTile * sp);

      tileData.push({ phi, pos, quat, scale: new THREE.Vector3(arcW, arcH, 0.16) });
    }
  }

  const tileGeo = new THREE.BoxGeometry(1, 1, 1);
  const blanketInstanced = new THREE.InstancedMesh(tileGeo, blanketMat, tileData.length);
  const tileCol = new THREE.Color();
  tileData.forEach((td, i) => {
    dummy.position.copy(td.pos);
    dummy.quaternion.copy(td.quat);
    dummy.scale.copy(td.scale);
    dummy.updateMatrix();
    blanketInstanced.setMatrixAt(i, dummy.matrix);
    // Subtle per-tile metallic variation (tungsten/beryllium brushed matte)
    const v = 0.78 + ((i * 37) % 19) * 0.014;
    tileCol.setRGB(v * 0.92, v * 0.96, v * 1.04);
    blanketInstanced.setColorAt(i, tileCol);
  });
  blanketInstanced.instanceMatrix.needsUpdate = true;
  if (blanketInstanced.instanceColor) blanketInstanced.instanceColor.needsUpdate = true;
  layers.blanket.add(blanketInstanced);
  tagComponent(layers.blanket, 'blanket', true);

  // =========================================================================
  // 4. DIVERTOR — 54 Heavy W-Shaped Dark Matte Tungsten Cassettes
  // =========================================================================
  const divProfile = getDivertorProfile();
  const divShape = buildRingShape(divProfile);
  const divCassetteGeo = new THREE.ExtrudeGeometry(divShape, {
    depth: 0.48,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  divCassetteGeo.translate(0, 0, -0.24);

  const divMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.65,
    roughness: 0.72,
  });

  // Faint localized thermal glow strictly at the two tungsten strike points
  const strikeGeo = new THREE.BoxGeometry(0.055, 0.15, 0.42);
  const strikeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#db2777'),
    transparent: true,
    opacity: 0.72,
  });

  const numCassettes = 54;
  for (let i = 0; i < numCassettes; i++) {
    const phi = (i / numCassettes) * Math.PI * 2;
    const grp = new THREE.Group();
    grp.rotation.y = -phi;

    const cassette = new THREE.Mesh(divCassetteGeo, divMat);
    grp.add(cassette);

    const sIn = new THREE.Mesh(strikeGeo, strikeMat);
    sIn.position.set(INNER_STRIKE.R + 0.02, INNER_STRIKE.Z + 0.02, 0);
    sIn.rotation.z = 0.28;
    const sOut = new THREE.Mesh(strikeGeo, strikeMat);
    sOut.position.set(OUTER_STRIKE.R - 0.02, OUTER_STRIKE.Z + 0.02, 0);
    sOut.rotation.z = -0.28;
    grp.add(sIn, sOut);

    layers.divertor.add(grp);
    divertorEntries.push({ phi, obj: grp });
    strikeGlowEntries.push(sIn, sOut);
  }
  tagComponent(layers.divertor, 'divertor', false);

  // =========================================================================
  // 5. DOUBLE-WALLED VACUUM VESSEL + Cutaway Caps + Diagnostic Ports
  // =========================================================================
  const vvOuterMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: steelTex.map,
      bumpMap: steelTex.bumpMap,
      bumpScale: 0.03,
      color: '#9db0c7',
      metalness: 0.80,
      roughness: 0.48,
      side: THREE.DoubleSide,
    }),
    'vv-out'
  );
  const vvInnerMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: steelTex.map,
      color: '#536278',
      metalness: 0.78,
      roughness: 0.45,
      side: THREE.DoubleSide,
    }),
    'vv-in'
  );

  const vvOuterMesh = new THREE.Mesh(buildToroidalSurface(vvProfiles.outer, 128, true, false), vvOuterMat);
  const vvInnerMesh = new THREE.Mesh(buildToroidalSurface(vvProfiles.inner, 128, true, true), vvInnerMat);
  layers.vessel.add(vvOuterMesh, vvInnerMesh);

  // Solid live-rotating double-wall cross-section caps at both cutaway edges!
  const capSteelMat = new THREE.MeshStandardMaterial({
    color: '#98aec6',
    metalness: 0.85,
    roughness: 0.32,
    side: THREE.DoubleSide,
  });
  const capCavityMat = new THREE.MeshStandardMaterial({
    color: '#0e1726',
    metalness: 0.55,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  const capRibMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    metalness: 0.85,
    roughness: 0.36,
  });

  const vvCapStart = buildCutCapGroup(vvProfiles, capSteelMat, capCavityMat, capRibMat);
  const vvCapEnd = buildCutCapGroup(vvProfiles, capSteelMat, capCavityMat, capRibMat);
  layers.vessel.add(vvCapStart, vvCapEnd);

  // Rectangular Equatorial & Upper Diagnostic/Heating Ports (centered between TF coils!)
  const portSteelMat = new THREE.MeshStandardMaterial({
    color: '#6b7e96',
    metalness: 0.8,
    roughness: 0.38,
  });
  const portFlangeMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    metalness: 0.86,
    roughness: 0.28,
  });
  const portCavityMat = new THREE.MeshStandardMaterial({
    color: '#0b1220',
    metalness: 0.35,
    roughness: 0.8,
  });

  const eqPortOuterGeo = new THREE.BoxGeometry(2.35, 1.56, 1.28);
  const eqPortFlangeGeo = new THREE.BoxGeometry(0.18, 1.78, 1.48);
  const eqPortHoleGeo = new THREE.BoxGeometry(0.08, 1.18, 0.92);

  const upPortGeo = new THREE.BoxGeometry(1.65, 0.98, 0.96);
  const upPortFlangeGeo = new THREE.BoxGeometry(0.16, 1.14, 1.12);

  for (let i = 0; i < 18; i++) {
    const phi = ((i + 0.5) / 18) * Math.PI * 2;
    const pGroup = new THREE.Group();
    pGroup.rotation.y = -phi;

    // Equatorial rectangular port
    const eqBox = new THREE.Mesh(eqPortOuterGeo, portSteelMat);
    eqBox.position.set(10.0, 0.22, 0);
    const eqFlange = new THREE.Mesh(eqPortFlangeGeo, portFlangeMat);
    eqFlange.position.set(11.16, 0.22, 0);
    const eqHole = new THREE.Mesh(eqPortHoleGeo, portCavityMat);
    eqHole.position.set(11.24, 0.22, 0);
    pGroup.add(eqBox, eqFlange, eqHole);

    // Upper diagnostic port angled outward-up
    const upPivot = new THREE.Group();
    upPivot.position.set(8.05, 3.35, 0);
    upPivot.rotation.z = 0.62;
    const upBox = new THREE.Mesh(upPortGeo, portSteelMat);
    upBox.position.set(0.82, 0, 0);
    const upFlange = new THREE.Mesh(upPortFlangeGeo, portFlangeMat);
    upFlange.position.set(1.64, 0, 0);
    upPivot.add(upBox, upFlange);
    pGroup.add(upPivot);

    layers.vessel.add(pGroup);
    portEntries.push({ phi, obj: pGroup });
  }
  tagComponent(layers.vessel, 'vessel', true);

  // =========================================================================
  // 6. TOROIDAL FIELD (TF) COILS — 18 Massive Princeton D-Shaped Coils
  // =========================================================================
  const tfCenterPts = sampleTFCoilCenter(88);
  const tfOuterPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.42, Z: p.Z + nZ * 0.42 };
  });
  const tfInnerPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R - nR * 0.36, Z: p.Z - nZ * 0.36 };
  });
  // Slight copper/gold cryogenic winding edge strip inside casing
  const tfEdgePts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.435, Z: p.Z + nZ * 0.435 };
  });
  const tfEdgeInnerPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.34, Z: p.Z + nZ * 0.34 };
  });

  const tfShape = buildRingShape(tfOuterPts, tfInnerPts);
  const tfCoilGeo = new THREE.ExtrudeGeometry(tfShape, {
    depth: 0.50,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  tfCoilGeo.translate(0, 0, -0.25);

  const tfStripeShape = buildRingShape(tfEdgePts, tfEdgeInnerPts);
  const tfStripeGeo = new THREE.ExtrudeGeometry(tfStripeShape, {
    depth: 0.14,
    bevelEnabled: false,
  });
  tfStripeGeo.translate(0, 0, -0.07);

  const tfMat = new THREE.MeshStandardMaterial({
    map: titaniumTex.map,
    bumpMap: titaniumTex.bumpMap,
    bumpScale: 0.03,
    color: '#46586e',
    metalness: 0.85,
    roughness: 0.38,
  });
  const busbarMat = new THREE.MeshStandardMaterial({
    color: '#c98e4c',
    metalness: 0.9,
    roughness: 0.28,
  });
  const braceMat = new THREE.MeshStandardMaterial({
    color: '#2c394b',
    metalness: 0.78,
    roughness: 0.46,
  });

  for (let i = 0; i < 18; i++) {
    const phi = (i / 18) * Math.PI * 2;
    const grp = new THREE.Group();
    grp.rotation.y = -phi;

    const coil = new THREE.Mesh(tfCoilGeo, tfMat);
    const busStripe = new THREE.Mesh(tfStripeGeo, busbarMat);
    grp.add(coil, busStripe);

    // Copper cryogenic feeder stub at upper shoulder
    const feeder = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.35, 10), busbarMat);
    feeder.position.set(7.6, 5.75, 0);
    feeder.rotation.z = -0.35;
    grp.add(feeder);

    // Gravity support column down to cryostat base pedestal
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.62, 3.3, 0.44), braceMat);
    leg.position.set(7.45, -6.92, 0);
    grp.add(leg);

    layers.tf.add(grp);
    tfEntries.push({
      i,
      phi,
      dirX: Math.cos(phi),
      dirZ: Math.sin(phi),
      obj: grp,
    });
  }

  // Inter-coil structural shear-key braces linking adjacent coils
  const braceAnchors = [
    { R: 9.85, Z: 3.1 },
    { R: 10.15, Z: 0.0 },
    { R: 9.85, Z: -3.1 },
    { R: 6.45, Z: 5.82 },
    { R: 6.45, Z: -5.82 },
  ];
  for (let i = 0; i < 18; i++) {
    const phiA = (i / 18) * Math.PI * 2;
    const phiB = ((i + 1) / 18) * Math.PI * 2;
    const pairGroup = new THREE.Group();
    braceAnchors.forEach((anc) => {
      const pA = new THREE.Vector3(anc.R * Math.cos(phiA), anc.Z, anc.R * Math.sin(phiA));
      const pB = new THREE.Vector3(anc.R * Math.cos(phiB), anc.Z, anc.R * Math.sin(phiB));
      const dist = pA.distanceTo(pB);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, dist - 0.32), braceMat);
      beam.position.copy(pA).add(pB).multiplyScalar(0.5);
      beam.lookAt(pB);
      pairGroup.add(beam);
    });
    layers.tf.add(pairGroup);
    shearBraces.push({ phiA, phiB, obj: pairGroup });
  }
  tagComponent(layers.tf, 'tf', false);

  // =========================================================================
  // 7. POLOIDAL FIELD (PF) COILS — 6 External Horizontal Superconducting Rings
  // =========================================================================
  const pfMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      color: '#334155',
      metalness: 0.78,
      roughness: 0.42,
      side: THREE.DoubleSide,
    }),
    'pf-main'
  );
  const pfRimMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      color: '#6e819a',
      metalness: 0.88,
      roughness: 0.28,
      side: THREE.DoubleSide,
    }),
    'pf-rim'
  );
  const pfCapCaseMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    metalness: 0.82,
    roughness: 0.36,
    side: THREE.DoubleSide,
  });
  const pfCapCoreMat = new THREE.MeshStandardMaterial({
    color: '#b8773f',
    metalness: 0.88,
    roughness: 0.3,
    side: THREE.DoubleSide,
  });

  const pfGroups = [];
  PF_COILS_SPEC.forEach((spec, idx) => {
    const grp = new THREE.Group();
    grp.userData.pfSpec = spec;
    const profile = makeRoundedRectProfile(spec.R, spec.Z, spec.width, spec.height, 0.1);
    const mesh = new THREE.Mesh(buildToroidalSurface(profile, 128, true, false), pfMat);
    grp.add(mesh);

    // Subtle machined rim highlight strip on outer edge
    const rimProfile = makeRoundedRectProfile(spec.R + spec.width * 0.49, spec.Z, 0.08, spec.height * 0.22, 0.015);
    const rim = new THREE.Mesh(buildToroidalSurface(rimProfile, 128, true, false), pfRimMat);
    grp.add(rim);

    // Cutaway cross-section caps showing dark steel casing + copper/NbTi pack
    const capShape = buildRingShape(profile);
    const innerCoreProfile = makeRoundedRectProfile(spec.R, spec.Z, spec.width * 0.72, spec.height * 0.72, 0.04);
    const coreGeo = new THREE.ShapeGeometry(buildRingShape(innerCoreProfile));
    const caseGeo = new THREE.ShapeGeometry(capShape);

    const cStart = new THREE.Group();
    const csCase = new THREE.Mesh(caseGeo, pfCapCaseMat);
    const csCoreFront = new THREE.Mesh(coreGeo, pfCapCoreMat);
    csCoreFront.position.z = 0.012;
    const csCoreBack = new THREE.Mesh(coreGeo, pfCapCoreMat);
    csCoreBack.position.z = -0.012;
    cStart.add(csCase, csCoreFront, csCoreBack);

    const cEnd = cStart.clone();
    grp.add(cStart, cEnd);
    pfCutCaps.start.push(cStart);
    pfCutCaps.end.push(cEnd);

    // Clamps attaching PF rings to TF outer curve
    for (let i = 0; i < 18; i++) {
      const phi = (i / 18) * Math.PI * 2;
      const clampLen = idx === 2 || idx === 3 ? 1.55 : idx === 1 || idx === 4 ? 1.15 : 0.95;
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(clampLen, 0.34, 0.28), braceMat);
      clamp.position.set(
        (spec.R - spec.width * 0.5 - clampLen * 0.42) * Math.cos(phi),
        spec.Z,
        (spec.R - spec.width * 0.5 - clampLen * 0.42) * Math.sin(phi)
      );
      clamp.rotation.y = -phi;
      if (idx === 0 || idx === 5) {
        clamp.position.set(spec.R * Math.cos(phi), spec.Z + (idx === 0 ? -0.9 : 0.9), spec.R * Math.sin(phi));
        clamp.rotation.z = Math.PI / 2;
      }
      grp.add(clamp);
      pfSupportEntries.push({ phi, obj: clamp });
    }

    layers.pf.add(grp);
    pfGroups.push(grp);
  });
  tagComponent(layers.pf, 'pf', true);

  // =========================================================================
  // 8. NEUTRAL BEAM INJECTOR (NBI) — Tangential Auxiliary Heating Duct
  // =========================================================================
  const nbiPortPt = new THREE.Vector3(
    NBI_SPEC.portR * Math.cos(NBI_SPEC.portPhi),
    NBI_SPEC.beamZ,
    NBI_SPEC.portR * Math.sin(NBI_SPEC.portPhi)
  );
  // Compute exact tangential direction so beam hits closest approach at R = tangentR inside exposed cutaway plasma!
  const alpha = Math.acos(NBI_SPEC.tangentR / NBI_SPEC.portR);
  const tanPhi = NBI_SPEC.portPhi + alpha; // 310° + 47.9° = 357.9° -> straight across the front-right cutaway core!
  const nbiTanPt = new THREE.Vector3(
    NBI_SPEC.tangentR * Math.cos(tanPhi),
    NBI_SPEC.beamZ,
    NBI_SPEC.tangentR * Math.sin(tanPhi)
  );
  const beamDir = nbiTanPt.clone().sub(nbiPortPt).normalize();
  const nbiBackDir = beamDir.clone().negate();

  // Origin of the huge rectangular accelerator vessel
  const boxCenter = nbiPortPt.clone().addScaledVector(nbiBackDir, 10.6);
  const nbiRotY = Math.atan2(beamDir.x, beamDir.z); // local +Z points along beamDir!

  const nbiAssembly = new THREE.Group();
  nbiAssembly.position.copy(boxCenter);
  nbiAssembly.rotation.y = nbiRotY;

  const nbiBodyMat = new THREE.MeshStandardMaterial({
    color: '#2d3b4f',
    metalness: 0.78,
    roughness: 0.42,
  });
  const nbiRibMat = new THREE.MeshStandardMaterial({
    color: '#5a6e87',
    metalness: 0.85,
    roughness: 0.34,
  });

  // Main cryo-vacuum accelerator box
  const mainBox = new THREE.Mesh(new THREE.BoxGeometry(3.45, 3.85, 6.2), nbiBodyMat);
  nbiAssembly.add(mainBox);

  // Structural stiffening ribs along box sides
  for (let rz = -2.4; rz <= 2.4; rz += 1.2) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(3.7, 4.05, 0.22), nbiRibMat);
    rib.position.z = rz;
    nbiAssembly.add(rib);
  }

  // High-voltage negative ion source bushing at rear
  const hvBushing = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.35, 1.85, 24),
    new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.45, roughness: 0.55 })
  );
  hvBushing.rotation.x = Math.PI / 2;
  hvBushing.position.z = -3.95;
  nbiAssembly.add(hvBushing);

  // Rear cyan HV ring indicator
  const hvRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.22, 0.045, 10, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#38bdf8').multiplyScalar(1.3) })
  );
  hvRing.position.z = -4.25;
  nbiAssembly.add(hvRing);

  // Tapered vacuum duct leading straight into the equatorial port
  const duct = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.48, 7.6), nbiRibMat);
  duct.position.z = 6.7;
  nbiAssembly.add(duct);

  // Corrugated bellows rings
  for (let bz = 3.6; bz <= 9.2; bz += 1.4) {
    const bellows = new THREE.Mesh(new THREE.BoxGeometry(1.68, 1.74, 0.22), csDarkSteelMat);
    bellows.position.z = bz;
    nbiAssembly.add(bellows);
  }

  // Heavy floor stanchions down to FLOOR_Y
  const stanchionH = boxCenter.y - 1.92 - FLOOR_Y;
  for (const sx of [-1.25, 1.25]) {
    for (const sz of [-2.1, 2.1]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.42, stanchionH, 0.42), braceMat);
      col.position.set(sx, -1.92 - stanchionH * 0.5, sz);
      nbiAssembly.add(col);
    }
  }

  // Focused Neutral Deuterium Beam piercing tangentially into the plasma core!
  const beamLen = 15.8;
  const beamMat = createNeutralBeamMaterial();
  animatedMaterials.push(beamMat);
  const beamGeo = new THREE.CylinderGeometry(0.28, 0.44, beamLen, 20, 1, true);
  // Rotate so cylinder axis aligns with +Z, UV.y -> UV.x maps 0 at source -> 1 deep in core
  beamGeo.rotateX(-Math.PI / 2);
  // Swap UV mapping in place for shader vUv.x along length
  const buv = beamGeo.attributes.uv;
  for (let i = 0; i < buv.count; i++) {
    const u = buv.getX(i);
    const v = buv.getY(i);
    buv.setXY(i, v, u);
  }
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.z = 3.2 + beamLen * 0.5;
  beamMesh.renderOrder = 8;
  nbiAssembly.add(beamMesh);

  layers.nbi.add(nbiAssembly);
  tagComponent(layers.nbi, 'nbi', false);

  // =========================================================================
  // 9. CRYOSTAT — Giant Outer Thermal Vacuum Chamber (Glass + Cyan Ribs)
  // =========================================================================
  const cryoR = 14.2;
  const cryoGlassMat = applyCutawayShader(
    new THREE.MeshPhysicalMaterial({
      color: '#1e3a5f',
      metalness: 0.1,
      roughness: 0.25,
      transmission: 0.0,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    'cryo-glass'
  );
  const cryoWireMat = applyCutawayShader(
    new THREE.MeshBasicMaterial({
      color: '#22d3ee',
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    }),
    'cryo-wire'
  );
  const cryoBaseMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      color: '#1b2434',
      metalness: 0.72,
      roughness: 0.56,
      side: THREE.DoubleSide,
    }),
    'cryo-base'
  );

  // Base pedestal ring resting flush on blueprint floor (y = FLOOR_Y)
  const baseProfile = [
    { R: 2.2, Z: FLOOR_Y },
    { R: 14.85, Z: FLOOR_Y },
    { R: 14.85, Z: FLOOR_Y + 0.52 },
    { R: 14.35, Z: FLOOR_Y + 0.74 },
    { R: 13.85, Z: FLOOR_Y + 0.74 },
    { R: 13.85, Z: FLOOR_Y + 0.44 },
    { R: 2.2, Z: FLOOR_Y + 0.44 },
  ];
  const baseMesh = new THREE.Mesh(buildToroidalSurface(baseProfile, 128, true, false), cryoBaseMat);
  cryostatBaseGroup.add(baseMesh);

  // Vertical ribbed cylindrical wall (y: -8.0 -> +7.5)
  const wallProfile = [
    { R: cryoR, Z: -8.0 },
    { R: cryoR, Z: 7.5 },
  ];
  const wallMesh = new THREE.Mesh(buildToroidalSurface(wallProfile, 128, false, false), cryoGlassMat);
  cryostatWallGroup.add(wallMesh);
  cryostatGlassMeshes.push(wallMesh);

  // Horizontal cyan wireframe girth rings on cylindrical wall
  const girthHeights = [-7.95, -5.2, -2.5, 0.2, 2.9, 5.5, 7.45];
  girthHeights.forEach((h) => {
    const ringProfile = [
      { R: cryoR - 0.03, Z: h - 0.035 },
      { R: cryoR + 0.04, Z: h - 0.035 },
      { R: cryoR + 0.04, Z: h + 0.035 },
      { R: cryoR - 0.03, Z: h + 0.035 },
    ];
    const gRing = new THREE.Mesh(buildToroidalSurface(ringProfile, 128, true, false), cryoWireMat);
    cryostatWallGroup.add(gRing);
    cryostatWireMeshes.push(gRing);
  });

  // Vertical structural cyan ribs every 10° (hidden inside cutaway)
  const vRibGeo = new THREE.BoxGeometry(0.055, 15.5, 0.08);
  for (let i = 0; i < 36; i++) {
    const phi = (i / 36) * Math.PI * 2;
    const rib = new THREE.Mesh(vRibGeo, cryoWireMat);
    rib.position.set(cryoR * Math.cos(phi), -0.25, cryoR * Math.sin(phi));
    rib.rotation.y = -phi;
    cryostatWallGroup.add(rib);
    cryostatWireMeshes.push(rib);
    cryostatRibs.push({ phi, obj: rib });
  }

  // Ellipsoidal domed top lid (y: +7.5 -> +10.65)
  const domeProfile = [];
  for (let k = 0; k <= 24; k++) {
    const t = (k / 24) * (Math.PI / 2);
    const R = 1.65 + (cryoR - 1.65) * Math.cos(t);
    const Z = 7.5 + 3.15 * Math.sin(t);
    domeProfile.push({ R, Z });
  }
  const domeMesh = new THREE.Mesh(buildToroidalSurface(domeProfile, 128, false, false), cryoGlassMat);
  cryostatLidGroup.add(domeMesh);
  cryostatGlassMeshes.push(domeMesh);

  // Latitude cyan wireframe rings on domed lid
  [0.25, 0.5, 0.78, 0.99].forEach((frac) => {
    const t = frac * (Math.PI / 2);
    const R = 1.65 + (cryoR - 1.65) * Math.cos(t);
    const Z = 7.5 + 3.15 * Math.sin(t);
    const rProf = [
      { R: R - 0.03, Z: Z - 0.03 },
      { R: R + 0.04, Z: Z - 0.03 },
      { R: R + 0.04, Z: Z + 0.03 },
      { R: R - 0.03, Z: Z + 0.03 },
    ];
    const dRing = new THREE.Mesh(buildToroidalSurface(rProf, 128, true, false), cryoWireMat);
    cryostatLidGroup.add(dRing);
    cryostatWireMeshes.push(dRing);
  });

  // Radial meridian cyan wireframe ribs on dome
  const domeCurvePts = domeProfile.map((p) => new THREE.Vector3(p.R, p.Z, 0));
  const domeCurve = new THREE.CatmullRomCurve3(domeCurvePts);
  const meridianGeo = new THREE.TubeGeometry(domeCurve, 28, 0.026, 4, false);
  for (let i = 0; i < 18; i++) {
    const phi = (i / 18) * Math.PI * 2;
    const mRib = new THREE.Mesh(meridianGeo, cryoWireMat);
    mRib.rotation.y = -phi;
    cryostatLidGroup.add(mRib);
    cryostatWireMeshes.push(mRib);
    cryostatRibs.push({ phi, obj: mRib });
  }

  layers.cryostat.add(cryostatBaseGroup, cryostatWallGroup, cryostatLidGroup);
  tagComponent(layers.cryostat, 'cryostat', true);

  // =========================================================================
  // LIVE STATE UPDATERS (Cutaway, Exploded View, Field Toggles, Cryostat Mode)
  // =========================================================================
  function setCutawayDegrees(deg) {
    const radHalf = ((deg * Math.PI) / 180) * 0.5;
    cutawayUniforms.uCutHalf.value = radHalf;
    const showCaps = deg > 1.2;
    const phiStart = CUT_CENTER - radHalf;
    const phiEnd = CUT_CENTER + radHalf;

    // Live-rotate Vacuum Vessel solid double-wall cross-section caps
    vvCapStart.visible = showCaps;
    vvCapEnd.visible = showCaps;
    vvCapStart.rotation.y = -phiStart;
    vvCapEnd.rotation.y = -phiEnd;

    // Live-rotate PF coil cross-section caps
    pfCutCaps.start.forEach((c) => {
      c.visible = showCaps;
      c.rotation.y = -phiStart;
    });
    pfCutCaps.end.forEach((c) => {
      c.visible = showCaps;
      c.rotation.y = -phiEnd;
    });

    // Discrete TF Coils (hide 4–6 coils inside cutaway wedge)
    tfEntries.forEach((entry) => {
      entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf);
    });
    shearBraces.forEach((sb) => {
      const aCut = isAngleInCutaway(sb.phiA, radHalf);
      const bCut = isAngleInCutaway(sb.phiB, radHalf);
      sb.obj.visible = !aCut && !bCut;
    });

    // Discrete Divertor cassettes
    divertorEntries.forEach((entry) => {
      entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf);
    });

    // Discrete Vacuum Vessel Ports
    portEntries.forEach((entry) => {
      entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf);
    });

    // Discrete PF support clamps
    pfSupportEntries.forEach((entry) => {
      entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf);
    });

    // Discrete Cryostat ribs (shader also cuts, hiding avoids invisible raycast/draw overhead)
    cryostatRibs.forEach((entry) => {
      entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf);
    });

    // Discrete Blanket armor tiles (InstancedMesh zero-scale hide)
    const zeroScale = new THREE.Vector3(0, 0, 0);
    tileData.forEach((td, i) => {
      const hidden = isAngleInCutaway(td.phi, radHalf);
      dummy.position.copy(td.pos);
      dummy.quaternion.copy(td.quat);
      dummy.scale.copy(hidden ? zeroScale : td.scale);
      dummy.updateMatrix();
      blanketInstanced.setMatrixAt(i, dummy.matrix);
    });
    blanketInstanced.instanceMatrix.needsUpdate = true;
  }

  function setExplodeFactor(t) {
    // t in [0, 1]: smoothly separates assemblies vertically & radially
    cryostatLidGroup.position.y = t * 7.8;
    cryostatWallGroup.scale.set(1 + t * 0.28, 1, 1 + t * 0.28);
    cryostatBaseGroup.position.y = -t * 1.4;

    pfGroups.forEach((grp, idx) => {
      const spreadY = [2.8, 1.9, 0.75, -0.75, -1.9, -2.8][idx];
      grp.position.y = t * spreadY;
      grp.scale.set(1 + t * 0.16, 1, 1 + t * 0.16);
    });

    tfEntries.forEach((entry) => {
      entry.obj.position.set(entry.dirX * t * 3.8, 0, entry.dirZ * t * 3.8);
    });
    shearBraces.forEach((sb) => {
      sb.obj.scale.setScalar(1 + t * 0.0);
      sb.obj.visible = t < 0.08 && !isAngleInCutaway(sb.phiA, cutawayUniforms.uCutHalf.value) && !isAngleInCutaway(sb.phiB, cutawayUniforms.uCutHalf.value);
    });

    layers.divertor.position.y = -t * 1.85;
    layers.cs.position.y = t * 1.6;
    layers.nbi.position.set(nbiBackDir.x * t * 5.2, 0, nbiBackDir.z * t * 5.2);
  }

  function setCryostatMode(mode) {
    // 'glass' | 'wireframe' | 'hidden'
    if (mode === 'hidden') {
      layers.cryostat.visible = false;
    } else if (mode === 'wireframe') {
      layers.cryostat.visible = true;
      cryostatGlassMeshes.forEach((m) => (m.visible = false));
      cryostatWireMeshes.forEach((m) => (m.visible = true));
      cryostatBaseGroup.visible = true;
      cryoWireMat.opacity = 0.42;
    } else {
      layers.cryostat.visible = true;
      cryostatGlassMeshes.forEach((m) => (m.visible = true));
      cryostatWireMeshes.forEach((m) => (m.visible = true));
      cryostatBaseGroup.visible = true;
      cryoWireMat.opacity = 0.18;
    }
  }

  function setFieldVisibility(key, visible) {
    if (fieldGroups[key]) fieldGroups[key].visible = visible;
  }

  // Per-frame physics animation
  function update(elapsed) {
    animatedMaterials.forEach((mat) => {
      if (mat.uniforms && mat.uniforms.uTime) {
        mat.uniforms.uTime.value = elapsed;
      }
    });

    // Central Solenoid subtle inductive pulse (Faraday ramping indicator)
    csPulseMats.forEach(({ mat, phase }) => {
      mat.opacity = 0.26 + 0.34 * (0.5 + 0.5 * Math.sin(elapsed * 2.4 - phase));
    });

    // Divertor strike point subtle thermal shimmer
    strikeMat.opacity = 0.72 + 0.16 * Math.sin(elapsed * 5.2);

    // Animate helical D-T ions along single-null D flux surfaces
    const pArr = ionGeo.attributes.position.array;
    for (let i = 0; i < ionCount; i++) {
      const phi = ionPhi0[i] + elapsed * ionSpeed[i];
      const theta = ionTheta0[i] + elapsed * ionSpeed[i] * 0.32; // q ≈ 3.1
      const pt = plasmaPoint(theta, ionRadScale[i]);
      pArr[i * 3] = pt.R * Math.cos(phi);
      pArr[i * 3 + 1] = pt.Z;
      pArr[i * 3 + 2] = pt.R * Math.sin(phi);
    }
    ionGeo.attributes.position.needsUpdate = true;

    // Animate escaping 14.1 MeV neutrons flying straight out to Blanket armor tiles
    const nArr = neutronGeo.attributes.position.array;
    for (let i = 0; i < neutronCount; i++) {
      const d = neutronData[i];
      const progress = (elapsed * d.speed + d.phase) % 1.0;
      const pStart = plasmaPoint(d.theta, 0.25);
      const pEnd = plasmaPoint(d.theta, 1.48); // straight toward blanket wall
      const R = pStart.R + (pEnd.R - pStart.R) * progress;
      const Z = pStart.Z + (pEnd.Z - pStart.Z) * progress;
      nArr[i * 3] = R * Math.cos(d.phi);
      nArr[i * 3 + 1] = Z;
      nArr[i * 3 + 2] = R * Math.sin(d.phi);
    }
    neutronGeo.attributes.position.needsUpdate = true;
  }

  // Initialize default cutaway (115°) and cryostat mode
  setCutawayDegrees(115);
  setCryostatMode('glass');

  return {
    root,
    layers,
    setCutawayDegrees,
    setExplodeFactor,
    setCryostatMode,
    setFieldVisibility,
    update,
  };
}
