import * as THREE from 'three';

/**
 * Custom GLSL shaders strictly honoring authentic D-T plasma physics:
 * - Ultra-hot core: pale cyan-white (#E0F2FE, bremsstrahlung / X-ray proxy)
 * - Outer edge / separatrix: glowing magenta / pink-violet (#D946EF, Hydrogen Balmer-alpha)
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
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p *= 2.05;
    a *= 0.5;
  }
  return v;
}
`;

export function createPlasmaCoreMaterial(isInnerCore = true) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: isInnerCore ? 1.0 : 0.72 },
      uCoreColor: { value: new THREE.Color('#e0f2fe') },
      uMidColor: { value: new THREE.Color('#c084fc') },
      uEdgeColor: { value: new THREE.Color('#d946ef') },
      uIsInner: { value: isInnerCore ? 1.0 : 0.0 },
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
      uniform float uIntensity;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uEdgeColor;
      uniform float uIsInner;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${NOISE_GLSL}

      void main() {
        float ndotv = abs(dot(normalize(vNormalWorld), normalize(vViewDir)));
        float edge = pow(1.0 - ndotv, 1.65);

        // Helical plasma filament flow along safety factor q ~ 3.1
        float phi = atan(vWorldPos.z, vWorldPos.x);
        vec2 helicalUv = vec2(phi * 2.5 - uTime * 0.85 + vUv.y * 12.566, vUv.y * 5.0 - uTime * 0.3);
        float swirl = fbm(helicalUv * 1.4);
        float streaks = smoothstep(0.32, 0.85, fbm(vec2(phi * 4.2 + vUv.y * 19.0 - uTime * 1.35, vUv.y * 3.0)));

        // Lower X-point slight extra emission near y ~ -2.6
        float xPointBoost = smoothstep(-1.6, -2.65, vWorldPos.y) * 0.42;

        if (uIsInner > 0.5) {
          // Volumetric soft X-ray core: cyan-white center smoothly dissolving into magenta-violet envelope (zero hard edge!)
          float coreFade = pow(smoothstep(0.0, 0.85, ndotv), 1.45);
          vec3 col = mix(uEdgeColor * 0.9, uMidColor * 1.0, smoothstep(0.10, 0.52, ndotv));
          col = mix(col, uCoreColor * 1.18, smoothstep(0.45, 0.92, ndotv));
          float pulse = 0.95 + 0.05 * sin(uTime * 3.1 + phi * 3.0);
          float alpha = coreFade * (0.72 + 0.14 * swirl) * uIntensity;
          gl_FragColor = vec4(col * (0.9 + 0.16 * swirl) * pulse, clamp(alpha, 0.0, 0.78));
        } else {
          // Outer Balmer-alpha glowing shell: sheer center revealing cyan core, vivid magenta/pink-violet limb
          float limb = pow(1.0 - ndotv, 1.75);
          vec3 col = mix(uMidColor * 0.82, uEdgeColor * 1.18, smoothstep(0.12, 0.88, limb));
          col += uCoreColor * streaks * 0.16;
          float alpha = (0.04 + limb * 0.44 + streaks * 0.12 + xPointBoost * 0.16) * uIntensity;
          gl_FragColor = vec4(col * (0.88 + streaks * 0.24 + xPointBoost * 0.5), clamp(alpha, 0.0, 0.62));
        }
      }
    `,
    transparent: true,
    depthWrite: isInnerCore,
    blending: isInnerCore ? THREE.NormalBlending : THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Traveling photon pulse shader for helical (B_net), toroidal (B_T), and poloidal (B_P) lines.
 */
export function createFieldLineMaterial(colorHex, pulseHex, speed = 0.45, pulseFreq = 6.0, baseAlpha = 0.48) {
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
        float packet = smoothstep(0.76, 0.96, phase) * smoothstep(1.0, 0.965, phase);
        vec3 col = mix(uBaseColor * 0.95, uPulseColor * 1.95, packet);
        float alpha = clamp(uBaseAlpha + packet * 0.55, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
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
        float core = pow(abs(dot(normalize(vNormalView), normalize(vViewPos))), 1.4);
        // Smooth fade along beam entry (vUv.x = 0 source -> 1 deep plasma absorption)
        float along = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.62, 1.0, vUv.x));
        float streaks = 0.65 + 0.55 * vnoise(vec2(vUv.x * 16.0 - uTime * 7.5, vUv.y * 8.0));
        vec3 col = mix(vec3(0.45, 0.65, 1.0), vec3(0.92, 0.97, 1.0) * 1.9, core);
        float alpha = core * along * streaks * 0.92;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Faint localized exhaust glow shader for the two open separatrix legs hitting the tungsten divertor.
 */
export function createSeparatrixLegMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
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
      varying vec2 vUv;
      void main() {
        float downFlow = fract(vUv.x * 3.0 - uTime * 1.2);
        float streak = 0.5 + 0.5 * smoothstep(0.0, 0.7, downFlow);
        float endFade = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
        // Balmer-alpha magenta-violet at X-point transitioning to subtle deep rose at tungsten strike targets
        vec3 col = mix(vec3(0.85, 0.26, 0.92), vec3(0.88, 0.16, 0.45), vUv.x) * (0.78 + 0.28 * streak);
        float alpha = (0.20 + 0.20 * streak) * (0.45 + 0.55 * endFade);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
