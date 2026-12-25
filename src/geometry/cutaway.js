import { CUT_CENTER, isAngleInCutaway } from './profiles.js';

/**
 * Shared shader uniforms for O(1) GPU angular cutaway across all continuous shells
 * (Vacuum Vessel, PF Coils, Cryostat glass & wireframe ribs).
 * Zero geometry rebuild lag while gliding the Cutaway slider from 0° to 220°!
 */
export const cutawayUniforms = {
  uCutCenter: { value: CUT_CENTER },
  uCutHalf: { value: THREE_DEG_TO_RAD(115) * 0.5 },
};

function THREE_DEG_TO_RAD(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Injects world-space toroidal angle discard into any standard/physical/basic Three.js material.
 * Preserves all PBR lighting, shadows, roughness, and metalness while slicing a clean wedge.
 */
export function applyCutawayShader(material, cacheKeySuffix = 'std') {
  material.customProgramCacheKey = () => `tokamak-cutaway-${cacheKeySuffix}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCutCenter = cutawayUniforms.uCutCenter;
    shader.uniforms.uCutHalf = cutawayUniforms.uCutHalf;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTokamakWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTokamakWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCutCenter;
        uniform float uCutHalf;
        varying vec3 vTokamakWorldPos;`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (uCutHalf > 0.002) {
          float tokPhi = atan(vTokamakWorldPos.z, vTokamakWorldPos.x);
          float tokDiff = mod(tokPhi - uCutCenter + 3.14159265359, 6.28318530718) - 3.14159265359;
          if (abs(tokDiff) < uCutHalf) discard;
        }`
      );
  };
  material.needsUpdate = true;
  return material;
}

/**
 * Raycast filter so clicking through the open cutaway skips discarded pixels
 * and selects interior components (Plasma, Blanket, Divertor, CS) accurately.
 */
export function shouldAcceptIntersection(hit) {
  const obj = hit.object;
  if (!obj.visible) return false;
  if (obj.userData && obj.userData.cutawayAware) {
    const phi = Math.atan2(hit.point.z, hit.point.x);
    if (isAngleInCutaway(phi, cutawayUniforms.uCutHalf.value, cutawayUniforms.uCutCenter.value)) {
      return false;
    }
  }
  return true;
}
