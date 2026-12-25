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
  createGlowSpriteTexture,
  createSteelVesselTextures,
  createTitaniumTextures,
  createTungstenTextures,
} from '../materials/textures.js';
import {
  createCryostatGlassMaterial,
  createFieldLineMaterial,
  createNeutralBeamMaterial,
  createPlasmaLayerMaterial,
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

function buildCutCapGroup(vvProfiles, matSteel, matDarkCavity, matRib, matCoolPipe) {
  const group = new THREE.Group();
  const faceShape = buildRingShape(vvProfiles.outer, vvProfiles.inner);
  const faceGeo = new THREE.ShapeGeometry(faceShape, 1);
  const cavityShape = buildRingShape(vvProfiles.midOuter, vvProfiles.midInner);
  const cavityGeo = new THREE.ShapeGeometry(cavityShape, 1);

  const skinFront = new THREE.Mesh(faceGeo, matSteel);
  const cavityFront = new THREE.Mesh(cavityGeo, matDarkCavity);
  cavityFront.position.z = 0.008;
  const cavityBack = new THREE.Mesh(cavityGeo, matDarkCavity);
  cavityBack.position.z = -0.008;
  group.add(skinFront, cavityFront, cavityBack);

  const ribGeo = new THREE.BoxGeometry(0.28, 0.052, 0.032);
  const pipeGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.04, 8);
  pipeGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < vvProfiles.inner.length; i += 3) {
    const pIn = vvProfiles.midInner[i];
    const pOut = vvProfiles.midOuter[i];
    const mx = (pIn.R + pOut.R) * 0.5;
    const my = (pIn.Z + pOut.Z) * 0.5;
    const angle = Math.atan2(pOut.Z - pIn.Z, pOut.R - pIn.R);
    if (i % 6 === 0) {
      const rib = new THREE.Mesh(ribGeo, matRib);
      rib.position.set(mx, my, 0);
      rib.rotation.z = angle;
      group.add(rib);
    } else {
      // Inter-wall cooling-water channel pipe cross-section
      const pipe = new THREE.Mesh(pipeGeo, matCoolPipe);
      pipe.position.set(mx, my, 0);
      group.add(pipe);
    }
  }
  return group;
}

export function buildTokamakReactor(scene) {
  const root = new THREE.Group();
  root.name = 'TokamakRoot';
  scene.add(root);

  // High-detail procedural PBR texture sets with Sobel normal maps
  const copperTex = createCopperTextures();
  const titaniumTex = createTitaniumTextures();
  const steelTex = createSteelVesselTextures();
  const blanketTex = createBlanketTileTextures();
  const tungstenTex = createTungstenTextures();
  const glowSprite = createGlowSpriteTexture();
  const floorTex = createBlueprintFloorTexture();

  // Floor polar blueprint lab disc
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 64),
    new THREE.MeshBasicMaterial({ map: floorTex, transparent: true, depthWrite: false, opacity: 0.96 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  scene.add(floor);

  // Subtle dark obsidian floor disc directly beneath Cryostat pedestal
  const pedestalDisc = new THREE.Mesh(
    new THREE.CircleGeometry(15.7, 72),
    new THREE.MeshStandardMaterial({ color: '#05080f', roughness: 0.58, metalness: 0.45 })
  );
  pedestalDisc.rotation.x = -Math.PI / 2;
  pedestalDisc.position.y = FLOOR_Y - 0.02;
  scene.add(pedestalDisc);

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

  const animatedMaterials = [];
  const csPulseMats = [];
  const tfEntries = [];
  const shearBraces = [];
  const divertorEntries = [];
  const portEntries = [];
  const pfSupportEntries = [];
  const pfCutCaps = { start: [], end: [] };
  const cryostatWallGroup = new THREE.Group();
  const cryostatLidGroup = new THREE.Group();
  const cryostatBaseGroup = new THREE.Group();
  const cryostatGlassMeshes = [];
  const cryostatWireMeshes = [];
  const cryostatRibs = [];

  // Shared industrial hardware materials
  const matDarkTrim = new THREE.MeshStandardMaterial({ color: '#1b2432', metalness: 0.82, roughness: 0.42 });
  const matMachinedSilver = new THREE.MeshStandardMaterial({ color: '#94a7be', metalness: 0.85, roughness: 0.36 });
  const matBoltSteel = new THREE.MeshStandardMaterial({ color: '#aabccf', metalness: 0.88, roughness: 0.34 });
  const matCopperAccent = new THREE.MeshStandardMaterial({ color: '#d18e4a', metalness: 0.92, roughness: 0.26 });

  // =========================================================================
  // 1. CENTRAL SOLENOID (CS) — 6 Bolted Superconducting Copper Modules
  // =========================================================================
  const csCopperMat = new THREE.MeshStandardMaterial({
    map: copperTex.map,
    normalMap: copperTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: copperTex.roughnessMap,
    color: '#e08e59',
    metalness: 0.88,
    roughness: 0.58,
  });

  const csModuleProfile = [
    new THREE.Vector2(1.24, -0.95),
    new THREE.Vector2(1.96, -0.95),
    new THREE.Vector2(2.02, -0.88),
    new THREE.Vector2(2.02, 0.88),
    new THREE.Vector2(1.96, 0.95),
    new THREE.Vector2(1.24, 0.95),
    new THREE.Vector2(1.19, 0.88),
    new THREE.Vector2(1.19, -0.88),
    new THREE.Vector2(1.24, -0.95),
  ];
  const csModGeo = new THREE.LatheGeometry(csModuleProfile, 64);
  const csRingGeo = new THREE.TorusGeometry(2.045, 0.048, 12, 64);
  const csPulseRingGeo = new THREE.TorusGeometry(2.038, 0.015, 8, 64);
  const csBoltGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.08, 6);
  csBoltGeo.rotateZ(Math.PI / 2);

  const moduleSpacing = 2.04;
  for (let i = 0; i < 6; i++) {
    const y = (i - 2.5) * moduleSpacing;
    const mod = new THREE.Mesh(csModGeo, csCopperMat);
    mod.position.y = y;
    layers.cs.add(mod);

    // Subtle pulsing Faraday current indicator strips
    const pulseMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8').multiplyScalar(1.05),
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
    });
    csPulseMats.push({ mat: pulseMat, phase: i * 0.55 });
    for (const dy of [-0.52, 0.52]) {
      const pRing = new THREE.Mesh(csPulseRingGeo, pulseMat);
      pRing.rotation.x = Math.PI / 2;
      pRing.position.y = y + dy;
      layers.cs.add(pRing);
    }

    if (i < 5) {
      const fy = y + moduleSpacing * 0.5;
      const flange = new THREE.Mesh(csRingGeo, matMachinedSilver);
      flange.rotation.x = Math.PI / 2;
      flange.position.y = fy;
      layers.cs.add(flange);

      const spacer = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.12, 48, 1, true), matDarkTrim);
      spacer.position.y = fy;
      layers.cs.add(spacer);

      // 18 radial hex bolts around each inter-module flange
      for (let b = 0; b < 18; b++) {
        const phi = (b / 18) * Math.PI * 2;
        const bolt = new THREE.Mesh(csBoltGeo, matBoltSteel);
        bolt.position.set(Math.cos(phi) * 2.08, fy, Math.sin(phi) * 2.08);
        bolt.rotation.y = -phi;
        layers.cs.add(bolt);
      }
    }
  }

  // Heavy top/bottom pre-compression flange caps + cryogenic helium jumper arches
  const capGeo = new THREE.CylinderGeometry(2.26, 2.26, 0.32, 48);
  const topCap = new THREE.Mesh(capGeo, matMachinedSilver);
  topCap.position.y = 6.30;
  const botCap = new THREE.Mesh(capGeo, matMachinedSilver);
  botCap.position.y = -6.30;
  layers.cs.add(topCap, botCap);

  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 1.38, 1.72, 36), matDarkTrim);
  chimney.position.y = 7.30;
  const crownRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.09, 10, 36), matMachinedSilver);
  crownRing.rotation.x = Math.PI / 2;
  crownRing.position.y = 8.12;
  const csSupport = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 2.02, 2.40, 36), matDarkTrim);
  csSupport.position.y = -7.56;
  layers.cs.add(chimney, crownRing, csSupport);

  // 6 cryogenic jumper pipes arcing out of top chimney
  for (let i = 0; i < 6; i++) {
    const phi = (i / 6) * Math.PI * 2 + 0.25;
    const pipeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(phi) * 0.95, 8.05, Math.sin(phi) * 0.95),
      new THREE.Vector3(Math.cos(phi) * 1.48, 8.48, Math.sin(phi) * 1.48),
      new THREE.Vector3(Math.cos(phi) * 1.85, 7.65, Math.sin(phi) * 1.85),
      new THREE.Vector3(Math.cos(phi) * 1.92, 6.45, Math.sin(phi) * 1.92),
    ]);
    layers.cs.add(new THREE.Mesh(new THREE.TubeGeometry(pipeCurve, 24, 0.055, 8, false), matCopperAccent));
  }

  // 12 vertical pre-compression tie-plates
  const tiePlateGeo = new THREE.BoxGeometry(0.10, 12.6, 0.14);
  for (let i = 0; i < 12; i++) {
    const phi = (i / 12) * Math.PI * 2;
    const plate = new THREE.Mesh(tiePlateGeo, matMachinedSilver);
    plate.position.set(Math.cos(phi) * 2.06, 0, Math.sin(phi) * 2.06);
    plate.rotation.y = -phi;
    layers.cs.add(plate);
  }
  tagComponent(layers.cs, 'cs', false);

  // =========================================================================
  // 2. PLASMA CORE — 3-Tier Volumetric Aurora + Circular Bokeh Ions (360°!)
  // =========================================================================
  const coreMesh = new THREE.Mesh(
    buildToroidalSurface(samplePlasmaProfile(96, 0.50), 144, true, false),
    createPlasmaLayerMaterial('core')
  );
  const midMesh = new THREE.Mesh(
    buildToroidalSurface(samplePlasmaProfile(96, 0.78), 144, true, false),
    createPlasmaLayerMaterial('mid')
  );
  const edgeMesh = new THREE.Mesh(
    buildToroidalSurface(samplePlasmaProfile(104, 1.0), 160, true, false),
    createPlasmaLayerMaterial('edge')
  );
  coreMesh.renderOrder = 4;
  midMesh.renderOrder = 5;
  edgeMesh.renderOrder = 6;
  animatedMaterials.push(coreMesh.material, midMesh.material, edgeMesh.material);
  layers.plasma.add(coreMesh, midMesh, edgeMesh);

  // Cutaway-aware wispy open separatrix exhaust curtains (never float in cutaway!)
  const matLeg = createSeparatrixLegMaterial();
  animatedMaterials.push(matLeg);
  ['inner', 'outer'].forEach((side) => {
    const legPts = getSeparatrixLegPoints(side, 22).map((p) => ({ R: p.x, Z: p.y }));
    const legMesh = new THREE.Mesh(buildToroidalSurface(legPts, 144, false, false), matLeg);
    legMesh.renderOrder = 5;
    layers.plasma.add(legMesh);
  });

  // Confined glowing helical D-T ion swarm using soft circular Gaussian sprite!
  const ionCount = 1200;
  const ionPhi0 = new Float32Array(ionCount);
  const ionTheta0 = new Float32Array(ionCount);
  const ionRadScale = new Float32Array(ionCount);
  const ionSpeed = new Float32Array(ionCount);
  const ionPos = new Float32Array(ionCount * 3);
  const ionCol = new Float32Array(ionCount * 3);

  const colCore = new THREE.Color('#e0f2fe');
  const colMid = new THREE.Color('#7dd3fc');
  const colEdge = new THREE.Color('#d946ef');
  const colTmp = new THREE.Color();

  for (let i = 0; i < ionCount; i++) {
    ionPhi0[i] = Math.random() * Math.PI * 2;
    ionTheta0[i] = Math.random() * Math.PI * 2;
    const rs = 0.18 + Math.pow(Math.random(), 0.78) * 0.79;
    ionRadScale[i] = rs;
    ionSpeed[i] = 0.50 + Math.random() * 0.70;
    if (rs < 0.52) colTmp.lerpColors(colCore, colMid, rs / 0.52);
    else colTmp.lerpColors(colMid, colEdge, (rs - 0.52) / 0.48);
    ionCol[i * 3] = colTmp.r * 0.95;
    ionCol[i * 3 + 1] = colTmp.g * 0.95;
    ionCol[i * 3 + 2] = colTmp.b * 0.95;
  }

  const ionGeo = new THREE.BufferGeometry();
  ionGeo.setAttribute('position', new THREE.BufferAttribute(ionPos, 3));
  ionGeo.setAttribute('color', new THREE.BufferAttribute(ionCol, 3));
  const ionPoints = new THREE.Points(
    ionGeo,
    new THREE.PointsMaterial({
      map: glowSprite,
      size: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    })
  );
  ionPoints.renderOrder = 7;
  layers.plasma.add(ionPoints);

  // Escaping uncharged 14.1 MeV neutron spark bokeh traveling radially outward to Blanket
  const neutronCount = 42;
  const neutronData = [];
  const neutronPos = new Float32Array(neutronCount * 3);
  for (let i = 0; i < neutronCount; i++) {
    neutronData.push({
      phi: Math.random() * Math.PI * 2,
      theta: (Math.random() * 1.5 - 0.5) * Math.PI,
      phase: Math.random(),
      speed: 0.42 + Math.random() * 0.35,
    });
  }
  const neutronGeo = new THREE.BufferGeometry();
  neutronGeo.setAttribute('position', new THREE.BufferAttribute(neutronPos, 3));
  const neutronPoints = new THREE.Points(
    neutronGeo,
    new THREE.PointsMaterial({
      map: glowSprite,
      color: new THREE.Color('#bae6fd').multiplyScalar(1.4),
      size: 0.28,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  layers.plasma.add(neutronPoints);

  // --- Silky Independently Toggleable Magnetic Field Vectors ---
  const fieldGroups = {
    bt: new THREE.Group(),
    bp: new THREE.Group(),
    bnet: new THREE.Group(),
  };
  layers.plasma.add(fieldGroups.bt, fieldGroups.bp, fieldGroups.bnet);

  // B_T: Toroidal Field (6 crisp cyan loops + sleek directional arrows)
  const matBT = createFieldLineMaterial('#0ea5e9', '#bae6fd', 0.38, 4.0, 0.36);
  animatedMaterials.push(matBT);
  [0, 0.9, 1.8, 3.14, 4.0, 5.2].forEach((th) => {
    const p = plasmaPoint(th, 1.11);
    const pts = [];
    for (let k = 0; k <= 96; k++) {
      const phi = (k / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    fieldGroups.bt.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 128, 0.016, 6, true), matBT));

    for (let a = 0; a < 4; a++) {
      const phi = (a / 4) * Math.PI * 2 + 0.42;
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.068, 0.24, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#38bdf8') })
      );
      cone.position.set(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi));
      cone.lookAt(cone.position.clone().add(new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi))));
      cone.rotateX(Math.PI / 2);
      fieldGroups.bt.add(cone);
    }
  });

  // B_P: Poloidal Field (12 amber-gold D-loops + arrows)
  const matBP = createFieldLineMaterial('#d97706', '#fde68a', 0.48, 2.0, 0.48);
  animatedMaterials.push(matBP);
  for (let i = 0; i < 12; i++) {
    const phi = (i / 12) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const loopPts = samplePlasmaProfile(72, 1.16).map((p) => new THREE.Vector3(p.R * cp, p.Z, p.R * sp));
    const curve = new THREE.CatmullRomCurve3(loopPts, true);
    fieldGroups.bp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 84, 0.018, 6, true), matBP));

    const pTop = plasmaPoint(Math.PI * 0.48, 1.16);
    const pNext = plasmaPoint(Math.PI * 0.54, 1.16);
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.072, 0.25, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#f59e0b') })
    );
    cone.position.set(pTop.R * cp, pTop.Z, pTop.R * sp);
    cone.lookAt(new THREE.Vector3(pNext.R * cp, pNext.Z, pNext.R * sp));
    cone.rotateX(Math.PI / 2);
    fieldGroups.bp.add(cone);
  }
  fieldGroups.bp.visible = false;

  // B_net: 12 Silky Helical Flux Curves (q = 3.0 safety factor, NO straight rings!)
  const matBNetA = createFieldLineMaterial('#a855f7', '#e0f2fe', 0.26, 9.0, 0.46);
  const matBNetB = createFieldLineMaterial('#0ea5e9', '#f0abfc', 0.29, 9.0, 0.42);
  animatedMaterials.push(matBNetA, matBNetB);

  for (let s = 0; s < 12; s++) {
    const startPhi = (s / 12) * Math.PI * 2;
    const pts = [];
    for (let k = 0; k <= 240; k++) {
      const frac = k / 240;
      const phi = startPhi + frac * Math.PI * 2 * 3;
      const theta = frac * Math.PI * 2;
      const p = plasmaPoint(theta, 1.07 + (s % 2) * 0.045);
      pts.push(new THREE.Vector3(p.R * Math.cos(phi), p.Z, p.R * Math.sin(phi)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const mesh = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 260, 0.014, 5, true),
      s % 2 === 0 ? matBNetA : matBNetB
    );
    mesh.renderOrder = 7;
    fieldGroups.bnet.add(mesh);
  }
  tagComponent(layers.plasma, 'plasma', false);

  // =========================================================================
  // 3. FIRST WALL & TRITIUM BREEDING BLANKET (Castellated Normal-Mapped Tiles)
  // =========================================================================
  const vvProfiles = sampleVesselProfiles(96, 0.42);
  const blanketMat = new THREE.MeshStandardMaterial({
    map: blanketTex.map,
    normalMap: blanketTex.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: blanketTex.roughnessMap,
    metalness: 0.78,
    roughness: 0.72,
  });

  const tileData = [];
  const poloidalTileSamples = 22;
  const toroidalTiles = 36;
  const dummy = new THREE.Object3D();

  for (let ip = 0; ip < toroidalTiles; ip++) {
    const phi = ((ip + 0.5) / toroidalTiles) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    for (let it = 0; it < poloidalTileSamples; it++) {
      const idx = Math.floor((it / poloidalTileSamples) * vvProfiles.inner.length);
      const pt = vvProfiles.inner[idx];
      if (pt.Z < -2.62 && pt.R > 4.02 && pt.R < 6.55) continue;
      const { nR, nZ } = computeOutwardNormal(vvProfiles.inner, idx);
      const rTile = pt.R - nR * 0.095;
      const zTile = pt.Z - nZ * 0.095;
      const normalVec = new THREE.Vector3(-nR * cp, -nZ, -nR * sp).normalize();
      const tangentPhi = new THREE.Vector3(-sp, 0, cp).normalize();
      const tangentPol = new THREE.Vector3().crossVectors(normalVec, tangentPhi).normalize();
      const quat = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(tangentPhi, tangentPol, normalVec)
      );
      const arcW = ((2 * Math.PI * rTile) / toroidalTiles) * 0.89;
      tileData.push({ phi, pos: new THREE.Vector3(rTile * cp, zTile, rTile * sp), quat, scale: new THREE.Vector3(arcW, 0.70, 0.16) });
    }
  }

  const blanketInstanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), blanketMat, tileData.length);
  const tileCol = new THREE.Color();
  tileData.forEach((td, i) => {
    dummy.position.copy(td.pos);
    dummy.quaternion.copy(td.quat);
    dummy.scale.copy(td.scale);
    dummy.updateMatrix();
    blanketInstanced.setMatrixAt(i, dummy.matrix);
    const v = 0.76 + ((i * 37) % 21) * 0.015;
    tileCol.setRGB(v * 0.90, v * 0.95, v * 1.05);
    blanketInstanced.setColorAt(i, tileCol);
  });
  blanketInstanced.instanceMatrix.needsUpdate = true;
  if (blanketInstanced.instanceColor) blanketInstanced.instanceColor.needsUpdate = true;
  layers.blanket.add(blanketInstanced);
  tagComponent(layers.blanket, 'blanket', true);

  // =========================================================================
  // 4. DIVERTOR — 54 Dark Sintered Tungsten W-Shaped Monoblock Cassettes
  // =========================================================================
  const divShape = buildRingShape(getDivertorProfile());
  const divCassetteGeo = new THREE.ExtrudeGeometry(divShape, {
    depth: 0.48,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 1,
  });
  divCassetteGeo.translate(0, 0, -0.24);

  const divMat = new THREE.MeshStandardMaterial({
    map: tungstenTex.map,
    normalMap: tungstenTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    color: '#2c394c',
    metalness: 0.72,
    roughness: 0.68,
  });

  // Subtle localized rose-magenta thermal glow strictly inside the two strike slots
  const strikeGeo = new THREE.BoxGeometry(0.045, 0.14, 0.40);
  const strikeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#db2777'),
    transparent: true,
    opacity: 0.68,
  });

  for (let i = 0; i < 54; i++) {
    const phi = (i / 54) * Math.PI * 2;
    const grp = new THREE.Group();
    grp.rotation.y = -phi;
    grp.add(new THREE.Mesh(divCassetteGeo, divMat));

    const sIn = new THREE.Mesh(strikeGeo, strikeMat);
    sIn.position.set(INNER_STRIKE.R + 0.025, INNER_STRIKE.Z + 0.01, 0);
    sIn.rotation.z = 0.28;
    const sOut = new THREE.Mesh(strikeGeo, strikeMat);
    sOut.position.set(OUTER_STRIKE.R - 0.025, OUTER_STRIKE.Z + 0.01, 0);
    sOut.rotation.z = -0.28;
    grp.add(sIn, sOut);

    layers.divertor.add(grp);
    divertorEntries.push({ phi, obj: grp });
  }
  tagComponent(layers.divertor, 'divertor', false);

  // =========================================================================
  // 5. DOUBLE-WALLED VACUUM VESSEL + Bolted Diagnostic Ports + Cryo Manifold
  // =========================================================================
  const vvOuterMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: steelTex.map,
      normalMap: steelTex.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: steelTex.roughnessMap,
      color: '#9db1c9',
      metalness: 0.84,
      roughness: 0.56,
      side: THREE.DoubleSide,
    }),
    'vv-out'
  );
  const vvInnerMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: steelTex.map,
      normalMap: steelTex.normalMap,
      color: '#4e5f76',
      metalness: 0.78,
      roughness: 0.52,
      side: THREE.DoubleSide,
    }),
    'vv-in'
  );

  layers.vessel.add(
    new THREE.Mesh(buildToroidalSurface(vvProfiles.outer, 128, true, false), vvOuterMat),
    new THREE.Mesh(buildToroidalSurface(vvProfiles.inner, 128, true, true), vvInnerMat)
  );

  const vvCapStart = buildCutCapGroup(
    vvProfiles,
    new THREE.MeshStandardMaterial({ color: '#a5b9d1', metalness: 0.88, roughness: 0.30, side: THREE.DoubleSide }),
    new THREE.MeshStandardMaterial({ color: '#0a121f', metalness: 0.55, roughness: 0.78, side: THREE.DoubleSide }),
    new THREE.MeshStandardMaterial({ color: '#64748b', metalness: 0.86, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', metalness: 0.45, roughness: 0.38 })
  );
  const vvCapEnd = vvCapStart.clone();
  layers.vessel.add(vvCapStart, vvCapEnd);

  // Aerospace bolted Equatorial & Upper Diagnostic Ports (NO plain LEGO boxes!)
  const portBodyMat = new THREE.MeshStandardMaterial({
    map: steelTex.map,
    normalMap: steelTex.normalMap,
    color: '#6b809a',
    metalness: 0.82,
    roughness: 0.44,
  });
  const portGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#0c233a',
    metalness: 0.25,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const portGlowRingMat = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.42,
  });

  const eqPortOuterGeo = new THREE.BoxGeometry(2.38, 1.54, 1.26);
  const eqCollarGeo = new THREE.BoxGeometry(0.28, 1.72, 1.44);
  const eqFlangeGeo = new THREE.BoxGeometry(0.18, 1.88, 1.58);
  const eqRecessGeo = new THREE.BoxGeometry(0.10, 1.26, 1.00);
  const eqWindowGeo = new THREE.BoxGeometry(0.05, 0.96, 0.72);
  const eqRibGeo = new THREE.BoxGeometry(2.2, 0.09, 1.42);
  const boltGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.08, 6);
  boltGeo.rotateZ(Math.PI / 2);

  const upPortGeo = new THREE.BoxGeometry(1.66, 0.96, 0.96);
  const upFlangeGeo = new THREE.BoxGeometry(0.16, 1.20, 1.20);
  const upWindowGeo = new THREE.BoxGeometry(0.06, 0.70, 0.68);

  for (let i = 0; i < 18; i++) {
    const phi = ((i + 0.5) / 18) * Math.PI * 2;
    const pGroup = new THREE.Group();
    pGroup.rotation.y = -phi;

    // Equatorial port with collar ribs, flange, diagnostic viewport & 12 hex bolts
    const eqBox = new THREE.Mesh(eqPortOuterGeo, portBodyMat);
    eqBox.position.set(9.98, 0.22, 0);
    const eqCollar = new THREE.Mesh(eqCollarGeo, matDarkTrim);
    eqCollar.position.set(9.45, 0.22, 0);
    const eqRibT = new THREE.Mesh(eqRibGeo, matDarkTrim);
    eqRibT.position.set(10.0, 0.98, 0);
    const eqRibB = eqRibT.clone();
    eqRibB.position.y = -0.54;
    const eqFlange = new THREE.Mesh(eqFlangeGeo, matMachinedSilver);
    eqFlange.position.set(11.16, 0.22, 0);
    const eqRecess = new THREE.Mesh(eqRecessGeo, matDarkTrim);
    eqRecess.position.set(11.24, 0.22, 0);
    const eqWindow = new THREE.Mesh(eqWindowGeo, portGlassMat);
    eqWindow.position.set(11.29, 0.22, 0);
    const eqFrame = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.02, 0.78), portGlowRingMat);
    eqFrame.position.set(11.27, 0.22, 0);
    pGroup.add(eqBox, eqCollar, eqRibT, eqRibB, eqFlange, eqRecess, eqFrame, eqWindow);

    // 12 machined flange hex bolts
    for (const dy of [-0.82, 0.82]) {
      for (const dz of [-0.64, -0.22, 0.22, 0.64]) {
        const bolt = new THREE.Mesh(boltGeo, matBoltSteel);
        bolt.position.set(11.28, 0.22 + dy, dz);
        pGroup.add(bolt);
      }
    }
    for (const dy of [-0.30, 0.30]) {
      for (const dz of [-0.68, 0.68]) {
        const bolt = new THREE.Mesh(boltGeo, matBoltSteel);
        bolt.position.set(11.28, 0.22 + dy, dz);
        pGroup.add(bolt);
      }
    }

    // Upper diagnostic port angled outward-up with bolts & viewport
    const upPivot = new THREE.Group();
    upPivot.position.set(8.05, 3.35, 0);
    upPivot.rotation.z = 0.62;
    const upBox = new THREE.Mesh(upPortGeo, portBodyMat);
    upBox.position.set(0.82, 0, 0);
    const upCollar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.12, 1.10), matDarkTrim);
    upCollar.position.set(0.45, 0, 0);
    const upFlange = new THREE.Mesh(upFlangeGeo, matMachinedSilver);
    upFlange.position.set(1.64, 0, 0);
    const upWin = new THREE.Mesh(upWindowGeo, portGlassMat);
    upWin.position.set(1.72, 0, 0);
    upPivot.add(upBox, upCollar, upFlange, upWin);
    pGroup.add(upPivot);

    layers.vessel.add(pGroup);
    portEntries.push({ phi, obj: pGroup });
  }

  // Twin external cryogenic coolant manifold rings linking ports (cutaway-aware)
  const maniMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({ color: '#64748b', metalness: 0.88, roughness: 0.32, side: THREE.DoubleSide }),
    'vv-mani'
  );
  [1.42, -0.98].forEach((my) => {
    const prof = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      prof.push({ R: 10.62 + Math.cos(a) * 0.085, Z: my + Math.sin(a) * 0.085 });
    }
    layers.vessel.add(new THREE.Mesh(buildToroidalSurface(prof, 128, true, false), maniMat));
  });
  tagComponent(layers.vessel, 'vessel', true);

  // =========================================================================
  // 6. TOROIDAL FIELD (TF) COILS — 18 Ribbed Princeton D-Shaped Coils
  // =========================================================================
  const tfCenterPts = sampleTFCoilCenter(92);
  const tfOuterPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.44, Z: p.Z + nZ * 0.44 };
  });
  const tfInnerPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R - nR * 0.36, Z: p.Z - nZ * 0.36 };
  });
  const tfEdgePts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.458, Z: p.Z + nZ * 0.458 };
  });
  const tfEdgeInnerPts = tfCenterPts.map((p, i) => {
    const { nR, nZ } = computeOutwardNormal(tfCenterPts, i);
    return { R: p.R + nR * 0.35, Z: p.Z + nZ * 0.35 };
  });

  const tfCoilGeo = new THREE.ExtrudeGeometry(buildRingShape(tfOuterPts, tfInnerPts), {
    depth: 0.50,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.032,
    bevelSegments: 2,
  });
  tfCoilGeo.translate(0, 0, -0.25);

  const tfStripeGeo = new THREE.ExtrudeGeometry(buildRingShape(tfEdgePts, tfEdgeInnerPts), {
    depth: 0.14,
    bevelEnabled: false,
  });
  tfStripeGeo.translate(0, 0, -0.07);

  const tfMat = new THREE.MeshStandardMaterial({
    map: titaniumTex.map,
    normalMap: titaniumTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: titaniumTex.roughnessMap,
    color: '#4e627a',
    metalness: 0.88,
    roughness: 0.58,
  });

  // Curved copper cryogenic feeder pipe geometry
  const feederCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(7.4, 5.25, 0),
    new THREE.Vector3(7.9, 6.25, 0),
    new THREE.Vector3(8.55, 6.65, 0),
  ]);
  const feederGeo = new THREE.TubeGeometry(feederCurve, 18, 0.095, 8, false);

  for (let i = 0; i < 18; i++) {
    const phi = (i / 18) * Math.PI * 2;
    const grp = new THREE.Group();
    grp.rotation.y = -phi;

    grp.add(new THREE.Mesh(tfCoilGeo, tfMat));
    grp.add(new THREE.Mesh(tfStripeGeo, matCopperAccent));
    grp.add(new THREE.Mesh(feederGeo, matCopperAccent));

    // Machined flange rib stiffeners along outer D curve
    [0, 12, 22, 70, 80].forEach((idx) => {
      const p = tfCenterPts[idx % tfCenterPts.length];
      const { nR, nZ } = computeOutwardNormal(tfCenterPts, idx % tfCenterPts.length);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.92, 0.64), matMachinedSilver);
      rib.position.set(p.R + nR * 0.14, p.Z + nZ * 0.14, 0);
      rib.rotation.z = Math.atan2(nZ, nR) + Math.PI / 2;
      grp.add(rib);
    });

    // Heavy gravity support leg with gusset baseplate
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.66, 3.25, 0.44), matDarkTrim);
    leg.position.set(7.45, -6.92, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.24, 0.72), matMachinedSilver);
    foot.position.set(7.45, -8.38, 0);
    grp.add(leg, foot);

    layers.tf.add(grp);
    tfEntries.push({ i, phi, dirX: Math.cos(phi), dirZ: Math.sin(phi), obj: grp });
  }

  // Inter-coil structural shear-key bridges
  const braceAnchors = [
    { R: 9.88, Z: 3.1 },
    { R: 10.18, Z: 0.0 },
    { R: 9.88, Z: -3.1 },
    { R: 6.45, Z: 5.84 },
    { R: 6.45, Z: -5.84 },
  ];
  for (let i = 0; i < 18; i++) {
    const phiA = (i / 18) * Math.PI * 2;
    const phiB = ((i + 1) / 18) * Math.PI * 2;
    const pairGroup = new THREE.Group();
    braceAnchors.forEach((anc) => {
      const pA = new THREE.Vector3(anc.R * Math.cos(phiA), anc.Z, anc.R * Math.sin(phiA));
      const pB = new THREE.Vector3(anc.R * Math.cos(phiB), anc.Z, anc.R * Math.sin(phiB));
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.36, pA.distanceTo(pB) - 0.30), matDarkTrim);
      beam.position.copy(pA).add(pB).multiplyScalar(0.5);
      beam.lookAt(pB);
      pairGroup.add(beam);
    });
    layers.tf.add(pairGroup);
    shearBraces.push({ phiA, phiB, obj: pairGroup });
  }
  tagComponent(layers.tf, 'tf', false);

  // =========================================================================
  // 7. POLOIDAL FIELD (PF) COILS — 6 External Superconducting Rings
  // =========================================================================
  const pfMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: titaniumTex.map,
      normalMap: titaniumTex.normalMap,
      color: '#3a495e',
      metalness: 0.80,
      roughness: 0.48,
      side: THREE.DoubleSide,
    }),
    'pf-main'
  );
  const pfRimMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({ color: '#8ba0b8', metalness: 0.90, roughness: 0.25, side: THREE.DoubleSide }),
    'pf-rim'
  );
  const pfCapCaseMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.86, roughness: 0.32, side: THREE.DoubleSide });
  const pfCapCoreMat = new THREE.MeshStandardMaterial({ color: '#c98544', metalness: 0.90, roughness: 0.26, side: THREE.DoubleSide });

  const pfGroups = [];
  PF_COILS_SPEC.forEach((spec, idx) => {
    const grp = new THREE.Group();
    grp.userData.pfSpec = spec;
    const profile = makeRoundedRectProfile(spec.R, spec.Z, spec.width, spec.height, 0.10);
    grp.add(new THREE.Mesh(buildToroidalSurface(profile, 128, true, false), pfMat));

    // Upper & lower machined steel trim bands
    const rimU = makeRoundedRectProfile(spec.R + spec.width * 0.495, spec.Z + spec.height * 0.22, 0.075, 0.11, 0.015);
    const rimL = makeRoundedRectProfile(spec.R + spec.width * 0.495, spec.Z - spec.height * 0.22, 0.075, 0.11, 0.015);
    grp.add(
      new THREE.Mesh(buildToroidalSurface(rimU, 128, true, false), pfRimMat),
      new THREE.Mesh(buildToroidalSurface(rimL, 128, true, false), pfRimMat)
    );

    // Cutaway cross-section caps showing steel casing + copper/NbTi conductor matrix
    const caseGeo = new THREE.ShapeGeometry(buildRingShape(profile));
    const coreGeo = new THREE.ShapeGeometry(
      buildRingShape(makeRoundedRectProfile(spec.R, spec.Z, spec.width * 0.72, spec.height * 0.72, 0.04))
    );
    const cStart = new THREE.Group();
    const csCoreF = new THREE.Mesh(coreGeo, pfCapCoreMat);
    csCoreF.position.z = 0.012;
    const csCoreB = csCoreF.clone();
    csCoreB.position.z = -0.012;
    cStart.add(new THREE.Mesh(caseGeo, pfCapCaseMat), csCoreF, csCoreB);
    const cEnd = cStart.clone();
    grp.add(cStart, cEnd);
    pfCutCaps.start.push(cStart);
    pfCutCaps.end.push(cEnd);

    // Machined clamp straps & inward support arms connecting PF rings to TF coils
    for (let i = 0; i < 18; i++) {
      const phi = (i / 18) * Math.PI * 2;
      const strap = new THREE.Mesh(new THREE.BoxGeometry(spec.width + 0.14, spec.height + 0.12, 0.16), matDarkTrim);
      strap.position.set(spec.R * Math.cos(phi), spec.Z, spec.R * Math.sin(phi));
      strap.rotation.y = -phi;
      grp.add(strap);
      pfSupportEntries.push({ phi, obj: strap });

      const clampLen = idx === 2 || idx === 3 ? 1.55 : idx === 1 || idx === 4 ? 1.15 : 0.95;
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(clampLen, 0.32, 0.28), matDarkTrim);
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
  // 8. NEUTRAL BEAM INJECTOR (NBI) — Aerospace Accelerator & Ceramic HV Stack
  // =========================================================================
  const nbiPortPt = new THREE.Vector3(
    NBI_SPEC.portR * Math.cos(NBI_SPEC.portPhi),
    NBI_SPEC.beamZ,
    NBI_SPEC.portR * Math.sin(NBI_SPEC.portPhi)
  );
  const alpha = Math.acos(NBI_SPEC.tangentR / NBI_SPEC.portR);
  const tanPhi = NBI_SPEC.portPhi + alpha;
  const nbiTanPt = new THREE.Vector3(
    NBI_SPEC.tangentR * Math.cos(tanPhi),
    NBI_SPEC.beamZ,
    NBI_SPEC.tangentR * Math.sin(tanPhi)
  );
  const beamDir = nbiTanPt.clone().sub(nbiPortPt).normalize();
  const nbiBackDir = beamDir.clone().negate();

  const boxCenter = nbiPortPt.clone().addScaledVector(nbiBackDir, 10.6);
  const nbiAssembly = new THREE.Group();
  nbiAssembly.position.copy(boxCenter);
  nbiAssembly.rotation.y = Math.atan2(beamDir.x, beamDir.z);

  const nbiBodyMat = new THREE.MeshStandardMaterial({
    map: titaniumTex.map,
    normalMap: titaniumTex.normalMap,
    color: '#34465d',
    metalness: 0.80,
    roughness: 0.48,
  });
  const ceramicMat = new THREE.MeshStandardMaterial({ color: '#1b2636', metalness: 0.35, roughness: 0.34 });

  // Main cryo-vacuum accelerator box + chamfered upper/lower shoulders
  nbiAssembly.add(new THREE.Mesh(new THREE.BoxGeometry(3.45, 3.70, 6.2), nbiBodyMat));
  const topCrown = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.45, 5.4), matDarkTrim);
  topCrown.position.y = 2.02;
  nbiAssembly.add(topCrown);

  // Heavy I-beam external stiffening ribs & bolted side access hatches
  for (let rz = -2.4; rz <= 2.4; rz += 1.2) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(3.78, 3.96, 0.24), matMachinedSilver);
    rib.position.z = rz;
    nbiAssembly.add(rib);
  }
  for (const sx of [-1.76, 1.76]) {
    const hatch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.75, 1.0), matDarkTrim);
    hatch.position.set(sx, -0.2, 0.6);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.90, 1.15), matMachinedSilver);
    frame.position.set(sx * 0.99, -0.2, 0.6);
    nbiAssembly.add(frame, hatch);
  }

  // Overhead twin cryogenic helium jumper pipes on NBI roof
  for (const ox of [-0.65, 0.65]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 4.6, 10), matCopperAccent);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ox, 2.52, -0.4);
    nbiAssembly.add(pipe);
    for (const tz of [-2.2, 1.4]) {
      const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.6, 10), matCopperAccent);
      stub.position.set(ox, 2.24, tz);
      nbiAssembly.add(stub);
    }
  }

  // Corrugated multi-disc ceramic HV insulator stack at rear (6 shed discs!)
  const hvCore = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.22, 2.4, 24), ceramicMat);
  hvCore.rotation.x = Math.PI / 2;
  hvCore.position.z = -4.25;
  nbiAssembly.add(hvCore);
  for (let d = 0; d < 6; d++) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.28, 0.14, 24), matMachinedSilver);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = -3.35 - d * 0.36;
    nbiAssembly.add(disc);
  }
  const hvRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.22, 0.042, 10, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#38bdf8') })
  );
  hvRing.position.z = -5.42;
  nbiAssembly.add(hvRing);

  // Flanged vacuum beamline duct + corrugated bellows + Cryostat penetration collar
  const duct = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.48, 7.6), nbiBodyMat);
  duct.position.z = 6.7;
  nbiAssembly.add(duct);
  for (let bz = 3.6; bz <= 9.6; bz += 1.0) {
    const bellows = new THREE.Mesh(new THREE.BoxGeometry(1.74, 1.80, 0.22), matMachinedSilver);
    bellows.position.z = bz;
    nbiAssembly.add(bellows);
  }
  // Penetration flange seated where duct exits Cryostat radius
  const cryoCollar = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.42, 0.38), matDarkTrim);
  cryoCollar.position.z = 5.45;
  nbiAssembly.add(cryoCollar);

  // Cross-braced steel gantry stanchions anchored onto floor plates
  const stanchionH = boxCenter.y - 1.85 - FLOOR_Y;
  for (const sx of [-1.25, 1.25]) {
    for (const sz of [-2.1, 2.1]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.38, stanchionH, 0.38), matDarkTrim);
      col.position.set(sx, -1.85 - stanchionH * 0.5, sz);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.76), matMachinedSilver);
      foot.position.set(sx, FLOOR_Y - boxCenter.y + 0.09, sz);
      nbiAssembly.add(col, foot);
    }
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 4.2), matMachinedSilver);
    crossBar.position.set(sx, -4.6, 0);
    nbiAssembly.add(crossBar);
  }

  // Crisp focused Neutral Deuterium Beam piercing straight into plasma core!
  const beamLen = 15.8;
  const beamMat = createNeutralBeamMaterial();
  animatedMaterials.push(beamMat);
  const beamGeo = new THREE.CylinderGeometry(0.24, 0.40, beamLen, 20, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  const buv = beamGeo.attributes.uv;
  for (let i = 0; i < buv.count; i++) {
    buv.setXY(i, buv.getY(i), buv.getX(i));
  }
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.z = 3.2 + beamLen * 0.5;
  beamMesh.renderOrder = 8;
  nbiAssembly.add(beamMesh);

  layers.nbi.add(nbiAssembly);
  tagComponent(layers.nbi, 'nbi', false);

  // =========================================================================
  // 9. CRYOSTAT — Smoked Fresnel Museum Glass + Hairline Ribs + Buttressed Plinth
  // =========================================================================
  const cryoR = 14.2;
  const cryoGlassMat = createCryostatGlassMaterial();
  const cryoWireMat = applyCutawayShader(
    new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.20, depthWrite: false }),
    'cryo-wire'
  );
  const cryoBaseMat = applyCutawayShader(
    new THREE.MeshStandardMaterial({
      map: steelTex.map,
      normalMap: steelTex.normalMap,
      color: '#1b2434',
      metalness: 0.72,
      roughness: 0.56,
      side: THREE.DoubleSide,
    }),
    'cryo-base'
  );

  const baseProfile = [
    { R: 2.2, Z: FLOOR_Y },
    { R: 15.05, Z: FLOOR_Y },
    { R: 15.05, Z: FLOOR_Y + 0.42 },
    { R: 14.65, Z: FLOOR_Y + 0.78 },
    { R: 13.85, Z: FLOOR_Y + 0.78 },
    { R: 13.85, Z: FLOOR_Y + 0.42 },
    { R: 2.2, Z: FLOOR_Y + 0.42 },
  ];
  cryostatBaseGroup.add(new THREE.Mesh(buildToroidalSurface(baseProfile, 128, true, false), cryoBaseMat));

  // 36 steel anchor buttresses around Cryostat base plinth
  const buttressGeo = new THREE.BoxGeometry(0.55, 0.72, 0.16);
  for (let i = 0; i < 36; i++) {
    const phi = (i / 36) * Math.PI * 2;
    const butt = new THREE.Mesh(buttressGeo, matMachinedSilver);
    butt.position.set(14.72 * Math.cos(phi), FLOOR_Y + 0.36, 14.72 * Math.sin(phi));
    butt.rotation.y = -phi;
    cryostatBaseGroup.add(butt);
    cryostatRibs.push({ phi, obj: butt });
  }

  const wallMesh = new THREE.Mesh(
    buildToroidalSurface([{ R: cryoR, Z: -8.0 }, { R: cryoR, Z: 7.5 }], 128, false, false),
    cryoGlassMat
  );
  cryostatWallGroup.add(wallMesh);
  cryostatGlassMeshes.push(wallMesh);

  // Razor-thin cyan hairline girth rings
  [-7.95, -5.2, -2.5, 0.2, 2.9, 5.5, 7.45].forEach((h) => {
    const gRing = new THREE.Mesh(
      buildToroidalSurface(
        [
          { R: cryoR - 0.015, Z: h - 0.018 },
          { R: cryoR + 0.022, Z: h - 0.018 },
          { R: cryoR + 0.022, Z: h + 0.018 },
          { R: cryoR - 0.015, Z: h + 0.018 },
        ],
        128,
        true,
        false
      ),
      cryoWireMat
    );
    cryostatWallGroup.add(gRing);
    cryostatWireMeshes.push(gRing);
  });

  // Slender vertical hairline structural ribs
  const vRibGeo = new THREE.BoxGeometry(0.028, 15.5, 0.036);
  for (let i = 0; i < 36; i++) {
    const phi = (i / 36) * Math.PI * 2;
    const rib = new THREE.Mesh(vRibGeo, cryoWireMat);
    rib.position.set(cryoR * Math.cos(phi), -0.25, cryoR * Math.sin(phi));
    rib.rotation.y = -phi;
    cryostatWallGroup.add(rib);
    cryostatWireMeshes.push(rib);
    cryostatRibs.push({ phi, obj: rib });
  }

  // Smooth ellipsoidal domed top lid + crown collar
  const domeProfile = [];
  for (let k = 0; k <= 28; k++) {
    const t = (k / 28) * (Math.PI / 2);
    domeProfile.push({ R: 1.65 + (cryoR - 1.65) * Math.cos(t), Z: 7.5 + 3.15 * Math.sin(t) });
  }
  const domeMesh = new THREE.Mesh(buildToroidalSurface(domeProfile, 128, false, false), cryoGlassMat);
  cryostatLidGroup.add(domeMesh);
  cryostatGlassMeshes.push(domeMesh);

  [0.25, 0.5, 0.78, 0.99].forEach((frac) => {
    const t = frac * (Math.PI / 2);
    const R = 1.65 + (cryoR - 1.65) * Math.cos(t);
    const Z = 7.5 + 3.15 * Math.sin(t);
    const dRing = new THREE.Mesh(
      buildToroidalSurface(
        [
          { R: R - 0.015, Z: Z - 0.016 },
          { R: R + 0.022, Z: Z - 0.016 },
          { R: R + 0.022, Z: Z + 0.016 },
          { R: R - 0.015, Z: Z + 0.016 },
        ],
        128,
        true,
        false
      ),
      cryoWireMat
    );
    cryostatLidGroup.add(dRing);
    cryostatWireMeshes.push(dRing);
  });

  const meridianGeo = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(domeProfile.map((p) => new THREE.Vector3(p.R, p.Z, 0))),
    28,
    0.016,
    4,
    false
  );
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
  // LIVE UPDATERS
  // =========================================================================
  const zeroScale = new THREE.Vector3(0, 0, 0);

  function setCutawayDegrees(deg) {
    const radHalf = ((deg * Math.PI) / 180) * 0.5;
    cutawayUniforms.uCutHalf.value = radHalf;
    const showCaps = deg > 1.2;
    const phiStart = CUT_CENTER - radHalf;
    const phiEnd = CUT_CENTER + radHalf;

    vvCapStart.visible = showCaps;
    vvCapEnd.visible = showCaps;
    vvCapStart.rotation.y = -phiStart;
    vvCapEnd.rotation.y = -phiEnd;

    pfCutCaps.start.forEach((c) => { c.visible = showCaps; c.rotation.y = -phiStart; });
    pfCutCaps.end.forEach((c) => { c.visible = showCaps; c.rotation.y = -phiEnd; });

    tfEntries.forEach((entry) => { entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf); });
    shearBraces.forEach((sb) => {
      sb.obj.visible = !isAngleInCutaway(sb.phiA, radHalf) && !isAngleInCutaway(sb.phiB, radHalf);
    });
    divertorEntries.forEach((entry) => { entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf); });
    portEntries.forEach((entry) => { entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf); });
    pfSupportEntries.forEach((entry) => { entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf); });
    cryostatRibs.forEach((entry) => { entry.obj.visible = !isAngleInCutaway(entry.phi, radHalf); });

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
    cryostatLidGroup.position.y = t * 7.8;
    cryostatWallGroup.scale.set(1 + t * 0.28, 1, 1 + t * 0.28);
    cryostatBaseGroup.position.y = -t * 1.4;

    pfGroups.forEach((grp, idx) => {
      grp.position.y = t * [2.8, 1.9, 0.75, -0.75, -1.9, -2.8][idx];
      grp.scale.set(1 + t * 0.16, 1, 1 + t * 0.16);
    });

    tfEntries.forEach((entry) => {
      entry.obj.position.set(entry.dirX * t * 3.8, 0, entry.dirZ * t * 3.8);
    });
    shearBraces.forEach((sb) => {
      sb.obj.visible = t < 0.08 && !isAngleInCutaway(sb.phiA, cutawayUniforms.uCutHalf.value) && !isAngleInCutaway(sb.phiB, cutawayUniforms.uCutHalf.value);
    });

    layers.divertor.position.y = -t * 1.85;
    layers.cs.position.y = t * 1.6;
    layers.nbi.position.set(nbiBackDir.x * t * 5.2, 0, nbiBackDir.z * t * 5.2);
  }

  function setCryostatMode(mode) {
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
      cryoWireMat.opacity = 0.20;
    }
  }

  function setFieldVisibility(key, visible) {
    if (fieldGroups[key]) fieldGroups[key].visible = visible;
  }

  function update(elapsed) {
    animatedMaterials.forEach((mat) => {
      if (mat.uniforms?.uTime) mat.uniforms.uTime.value = elapsed;
    });
    csPulseMats.forEach(({ mat, phase }) => {
      mat.opacity = 0.20 + 0.30 * (0.5 + 0.5 * Math.sin(elapsed * 2.4 - phase));
    });
    strikeMat.opacity = 0.56 + 0.16 * Math.sin(elapsed * 5.0);

    const pArr = ionGeo.attributes.position.array;
    for (let i = 0; i < ionCount; i++) {
      const phi = ionPhi0[i] + elapsed * ionSpeed[i];
      const theta = ionTheta0[i] + elapsed * ionSpeed[i] * 0.32;
      const pt = plasmaPoint(theta, ionRadScale[i]);
      pArr[i * 3] = pt.R * Math.cos(phi);
      pArr[i * 3 + 1] = pt.Z;
      pArr[i * 3 + 2] = pt.R * Math.sin(phi);
    }
    ionGeo.attributes.position.needsUpdate = true;

    const nArr = neutronGeo.attributes.position.array;
    for (let i = 0; i < neutronCount; i++) {
      const d = neutronData[i];
      const progress = (elapsed * d.speed + d.phase) % 1.0;
      const pStart = plasmaPoint(d.theta, 0.22);
      const pEnd = plasmaPoint(d.theta, 1.48);
      const R = pStart.R + (pEnd.R - pStart.R) * progress;
      const Z = pStart.Z + (pEnd.Z - pStart.Z) * progress;
      nArr[i * 3] = R * Math.cos(d.phi);
      nArr[i * 3 + 1] = Z;
      nArr[i * 3 + 2] = R * Math.sin(d.phi);
    }
    neutronGeo.attributes.position.needsUpdate = true;
  }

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
