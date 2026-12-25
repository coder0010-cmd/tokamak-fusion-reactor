import * as THREE from 'three';
import { cutawayUniforms } from '../geometry/cutaway.js';

/**
 * Custom GLSL shaders for authentic, gossamer, museum-grade D-T fusion plasma:
 * - Zero hard chalky white band! Volumetric aurora tendrils dissolve smoothly.
 * - Ultra-hot core: deep sapphire-cyan (#38BDF8) → pale ice-white (#E0F2FE)
 * - Outer edge / separatrix: iris-violet (#8B5CF6) → Balmer-alpha magenta (#D946EF)
 * - NO green and NO fire-orange plasma!
 */

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p *= 2.07;
    a *= 0.5;
  }
  return v;
}
`;

/**
 * 3-tier volumetric plasma shader ('core' | 'mid' | 'edge').
 * Every tier feathers gracefully to ZERO alpha at silhouettes — pure silky energy cloud!
 */
export function createPlasmaLayerMaterial(tier = 'core') {
  const isCore = tier === 'core';
  const isMid = tier === 'mid';

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uTier: { value: isCore ? 0 : isMid ? 1 : 2 },
      uIceCore: { value: new THREE.Color('#e0f2fe') },
      uSapphire: { value: new THREE.Color('#38bdf8') },
      uViolet: { value: new THREE.Color('#8b5cf6') },
      uMagenta: { value: new THREE.Color('#d946ef') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uTier;
      uniform vec3 uIceCore;
      uniform vec3 uSapphire;
      uniform vec3 uViolet;
      uniform vec3 uMagenta;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${NOISE_GLSL}

      void main() {
        float ndotv = abs(dot(normalize(vNormalWorld), normalize(vViewDir)));
        float phi = atan(vWorldPos.z, vWorldPos.x);

        // Two counter-drifting helical aurora layers aligned with safety factor q ~ 3.1
        vec2 uvA = vec2(phi * 2.2 - uTime * 0.55 + vUv.y * 12.566, vUv.y * 4.5);
        vec2 uvB = vec2(phi * 4.8 - uTime * 1.10 + vUv.y * 18.849, vUv.y * 7.2 - uTime * 0.25);
        float cloud = fbm(uvA * 1.15);
        float filaments = smoothstep(0.28, 0.88, fbm(uvB));

        // Lower X-point soft emission peak
        float xBoost = smoothstep(-1.5, -2.62, vWorldPos.y) * 0.35;
        float breathe = 0.94 + 0.06 * sin(uTime * 2.6 + phi * 2.0);

        if (uTier < 0.5) {
          // CORE: Feathered volumetric cyan-white X-ray core (zero flat stripe!)
          float softCenter = pow(ndotv, 2.35);
          float wisp = 0.45 + 0.55 * cloud;
          vec3 col = mix(uSapphire * 0.72, uIceCore * 1.08, smoothstep(0.35, 0.92, ndotv) * (0.65 + 0.35 * filaments));
          float alpha = softCenter * wisp * (0.28 + 0.16 * filaments) * breathe;
          gl_FragColor = vec4(col * alpha * 2.2, clamp(alpha, 0.0, 0.65));
        } else if (uTier < 1.5) {
          // MID: Swirling iris-violet & sapphire helical plasma current
          float body = pow(ndotv, 0.9) * (1.0 - pow(ndotv, 3.2)) + 0.12 * filaments;
          float band = smoothstep(0.0, 0.35, ndotv);
          vec3 col = mix(uViolet * 0.82, uSapphire * 0.95, cloud * 0.65);
          col = mix(col, uMagenta * 0.95, filaments * 0.48);
          float alpha = clamp(band * (0.07 + 0.16 * filaments + 0.10 * body) * breathe, 0.0, 0.42);
          gl_FragColor = vec4(col * alpha * 2.4, alpha);
        } else {
          // EDGE (Balmer-alpha D-alpha): Transparent center revealing core, electric magenta-violet Fresnel rim
          float limb = pow(1.0 - ndotv, 2.2) * smoothstep(0.0, 0.14, 1.0 - ndotv);
          float rimWisps = smoothstep(0.32, 0.9, fbm(uvB * 1.25)) * pow(1.0 - ndotv, 1.1);
          vec3 col = mix(uViolet * 0.78, uMagenta * 1.15, smoothstep(0.15, 0.85, 1.0 - ndotv));
          col += uIceCore * rimWisps * 0.22;
          float alpha = clamp((limb * 0.56 + rimWisps * 0.16 + xBoost * 0.14 * (1.0 - ndotv * 0.5)) * breathe, 0.0, 0.68);
          gl_FragColor = vec4(col * alpha * 2.1, alpha);
        }
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Silky traveling photon pulse shader for helical (B_net), toroidal (B_T), and poloidal (B_P) lines.
 */
export function createFieldLineMaterial(colorHex, pulseHex, speed = 0.45, pulseFreq = 6.0, baseAlpha = 0.42) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(colorHex) },
      uPulseColor: { value: new THREE.Color(pulseHex) },
      uSpeed: { value: speed },
      uFreq: { value: pulseFreq },
      uBaseAlpha: { value: baseAlpha },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uPulseColor;
      uniform float uSpeed;
      uniform float uFreq;
      uniform float uBaseAlpha;
      varying vec2 vUv;
      void main() {
        float phase = fract(vUv.x * uFreq - uTime * uSpeed);
        float packet = smoothstep(0.72, 0.96, phase) * smoothstep(1.0, 0.97, phase);
        vec3 col = mix(uBaseColor * 0.85, uPulseColor * 1.45, packet);
        float alpha = clamp(uBaseAlpha + packet * 0.48, 0.0, 0.95);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Focused Neutral Beam Injector stream shader (high-energy neutral Deuterium atoms).
 */
export function createNeutralBeamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      ${NOISE_GLSL}
      void main() {
        float core = pow(abs(dot(normalize(vNormalView), normalize(vViewPos))), 2.1);
        float along = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.58, 1.0, vUv.x));
        float streaks = 0.6 + 0.55 * vnoise(vec2(vUv.x * 18.0 - uTime * 8.5, vUv.y * 6.0));
        vec3 col = mix(vec3(0.28, 0.58, 1.0), vec3(0.88, 0.96, 1.0) * 1.55, core);
        float alpha = core * along * streaks * 0.85;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Cutaway-aware wispy separatrix exhaust curtains dropping from the X-point
 * strictly onto the visible tungsten Divertor cassettes (never floating in the cutaway gap!).
 */
export function createSeparatrixLegMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCutCenter: cutawayUniforms.uCutCenter,
      uCutHalf: cutawayUniforms.uCutHalf,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uCutCenter;
      uniform float uCutHalf;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}
      void main() {
        if (uCutHalf > 0.002) {
          float phi = atan(vWorldPos.z, vWorldPos.x);
          float diff = mod(phi - uCutCenter + 3.14159265359, 6.28318530718) - 3.14159265359;
          if (abs(diff) < uCutHalf) discard;
        }
        float wisp = vnoise(vec2(vUv.y * 42.0, vUv.x * 6.0 - uTime * 2.2));
        float endFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
        // Balmer-alpha magenta-violet fading gently to deep rose at the tungsten strike slot
        vec3 col = mix(vec3(0.82, 0.25, 0.92), vec3(0.88, 0.14, 0.44), vUv.x);
        float alpha = (0.10 + 0.26 * wisp) * (0.35 + 0.65 * endFade);
        gl_FragColor = vec4(col * alpha * 1.4, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Architectural smoked museum-glass shader with razor-sharp cyan Fresnel silhouette rim
 * for the outer Cryostat vessel (crystal-clear center view, crisp outer volume definition).
 */
export function createCryostatGlassMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCutCenter: cutawayUniforms.uCutCenter,
      uCutHalf: cutawayUniforms.uCutHalf,
      uTint: { value: new THREE.Color('#0c1e34') },
      uRim: { value: new THREE.Color('#38bdf8') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCutCenter;
      uniform float uCutHalf;
      uniform vec3 uTint;
      uniform vec3 uRim;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        if (uCutHalf > 0.002) {
          float phi = atan(vWorldPos.z, vWorldPos.x);
          float diff = mod(phi - uCutCenter + 3.14159265359, 6.28318530718) - 3.14159265359;
          if (abs(diff) < uCutHalf) discard;
        }
        float ndotv = abs(dot(normalize(vNormalWorld), normalize(vViewDir)));
        float fresnel = pow(1.0 - ndotv, 2.8);
        vec3 col = mix(uTint, uRim * 0.85, fresnel);
        float alpha = 0.035 + fresnel * 0.24;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
