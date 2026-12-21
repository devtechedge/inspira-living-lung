import * as THREE from 'three';

/**
 * Shared live shader uniforms updated every frame by the Stage.
 * Enables smooth crossfades between optical illumination modes and instant
 * coupling to bronchial tone and gas-exchange variables.
 */
export interface SharedUniforms {
  uAirwayFocus: { value: number };
  uBronchotonus: { value: number };
  uFluorescence: { value: number }; // 0..1
  uTransillum: { value: number }; // 0..1
  uTheatreMix: { value: number }; // 0..1
  uPulse: { value: number }; // 0..1 cardiac pleth signal
  uPAO2Norm: { value: number }; // 0..1 relative oxygen availability
  uTime: { value: number };
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uBronchotonus: { value: 0.12 },
    uFluorescence: { value: 0 },
    uTransillum: { value: 0 },
    uTheatreMix: { value: 1 },
    uPulse: { value: 0.5 },
    uPAO2Norm: { value: 1 },
    uTime: { value: 0 },
    uAirwayFocus: { value: 0 },
  };
}

type MaterialWithUserShader = THREE.MeshStandardMaterial & { __shaderPatched?: string };

/**
 * Attaches custom vertex airway constriction and fragment subsurface/optical mode effects
 * to a MeshPhysicalMaterial (or MeshStandardMaterial) via onBeforeCompile.
 */
export function patchMaterial(
  mat: THREE.Material,
  kind:
    | 'pleura'
    | 'airway_outer'
    | 'airway_inner'
    | 'cartilage'
    | 'alveolus'
    | 'capillary'
    | 'vessel'
    | 'bone'
    | 'tissue',
  uniforms: SharedUniforms,
  withAirwayAttribute = false,
): void {
  const m = mat as MaterialWithUserShader;
  if (m.__shaderPatched === kind) return;
  m.__shaderPatched = kind;
  m.customProgramCacheKey = () => `inspira-${kind}-${withAirwayAttribute ? 'attr' : 'noattr'}`;

  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    let vertexHead = `
      uniform float uBronchotonus;
      uniform float uTime;
      uniform float uAirwayFocus;
      varying vec3 vInspWorldPos;
    `;
    if (withAirwayAttribute) {
      vertexHead += `attribute vec3 airwayData;\nvarying vec3 vAirwayData;\n`;
    }

    let beginVertexCode = `vec3 transformed = vec3( position );`;
    if (kind === 'airway_outer' || kind === 'airway_inner') {
      const innerFactor = kind === 'airway_inner' ? '1.35' : '0.75';
      const fallbackWeight = withAirwayAttribute ? 'airwayData.x' : '0.25';
      beginVertexCode = `
        vec3 transformed = vec3( position );
        float wSens = ${fallbackWeight};
        float bAmp = (0.009 + 0.020 * clamp(uBronchotonus, 0.0, 1.0)) * wSens * uBronchotonus;
        ${withAirwayAttribute ? 'vAirwayData = airwayData;' : ''}
        transformed += normal * bAmp * ${innerFactor};
        // Mucosal folding corrugation increases with smooth muscle contraction
        float foldWave = sin(position.x * 230.0 + position.z * 190.0) * cos(position.y * 170.0);
        transformed += normal * foldWave * 0.0018 * uBronchotonus * wSens * ${innerFactor};
      `;
    }

    shader.vertexShader = vertexHead + '\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `${beginVertexCode}\n` +
        (kind === 'alveolus'
          ? `vInspWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
          : `vInspWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`),
    );

    // Fragment header uniforms and varyings
    shader.fragmentShader = `
      uniform float uBronchotonus;
      uniform float uFluorescence;
      uniform float uTransillum;
      uniform float uTheatreMix;
      uniform float uPulse;
      uniform float uPAO2Norm;
      uniform float uTime;
      uniform float uAirwayFocus;
      varying vec3 vInspWorldPos;
      ${withAirwayAttribute ? 'varying vec3 vAirwayData;' : ''}
    ` + shader.fragmentShader;

    // Base color tweaks (tracheal ring sheen on inner lumen during flythrough; oxygen blush on pleura/alveoli)
    let colorChunk = `#include <color_fragment>\n`;
    if (kind === 'airway_inner') {
      // Pale cartilaginous tracheal rings visible beneath mucosa inside tracheal segment (height 4.14..4.96)
      colorChunk += `
        float tracheaMask = smoothstep(4.22, 4.30, vInspWorldPos.y) * (1.0 - smoothstep(4.82, 4.90, vInspWorldPos.y));
        float ringPat = smoothstep(0.25, 0.95, 0.5 + 0.5 * sin((vInspWorldPos.y - 4.18) * 96.0));
        float ringWeight = ringPat * tracheaMask * 0.24;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.80, 0.68), ringWeight);
        // Slight hyperaemia redness under high airway tone
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.15, 0.82, 0.82), uBronchotonus * 0.5);
      `;
    } else if (kind === 'pleura') {
      colorChunk += `
        diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.82, 0.88, 1.12), diffuseColor.rgb * vec3(1.02, 0.96, 0.95), uPAO2Norm);
      `;
    } else if (kind === 'alveolus') {
      colorChunk += `
        // Hypoxaemia subtly dusks pleural/alveolar perfusion; oxygen therapy brightens it
        diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.74, 0.86, 1.18), diffuseColor.rgb * vec3(1.06, 1.0, 0.98), uPAO2Norm);
      `;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', colorChunk);

    if (kind === 'pleura') {
      // Fresnel-weighted translucency: clear optical window into the bronchial tree at face-on angles,
      // luminous pearlescent wet rim at grazing angles. Computed in alpha-map slot so vNormal is used safely.
      const alphaChunk = `
        #include <alphamap_fragment>
        {
          vec3 nV = normalize(vNormal);
          vec3 vV = normalize(vViewPosition);
          float ndv = clamp(abs(dot(nV, vV)), 0.0, 1.0);
          float fres = pow(1.0 - ndv, 2.35);
          float pBase = 0.26 * uTheatreMix + 0.20 * uTransillum + 0.24 * uFluorescence;
          diffuseColor.a = clamp(pBase + (0.88 - pBase) * fres, 0.0, 0.92);
        }
      `;
      shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', alphaChunk);
    }
    // Optical illumination modes and subsurface scattering injected into emissive/outgoingLight
    let emissiveChunk = `#include <emissivemap_fragment>\n`;
    if (kind === 'pleura') {
      emissiveChunk += `
        // Subsurface wrap-scatter approximation: warm crimson internal glow from back-scattering & inter-lobar lights
        vec3 viewDirW = normalize(vViewPosition);
        float rim = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0), 2.4);
        vec3 sssCol = vec3(0.42, 0.08, 0.10);
        totalEmissiveRadiance += sssCol * (0.10 + 0.16 * uTheatreMix + 0.38 * uTransillum) * (0.45 + 0.55 * uPAO2Norm);
        totalEmissiveRadiance += vec3(0.32, 0.38, 0.46) * rim * (0.10 + 0.14 * uTransillum);
        // Fluorescence mode: rose-magenta parenchymal autofluorescence modulated by oxygenation
        totalEmissiveRadiance += mix(vec3(0.20, 0.02, 0.48), vec3(0.48, 0.05, 0.24), uPAO2Norm) * uFluorescence * (0.62 + 0.38 * rim);
      `;
    } else if (kind === 'alveolus') {
      emissiveChunk += `
        vec3 viewDirW = normalize(vViewPosition);
        float rimA = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0), 2.0);
        totalEmissiveRadiance += vec3(0.38, 0.09, 0.09) * (0.12 + 0.22 * uTransillum) * uPAO2Norm;
        totalEmissiveRadiance += vec3(0.65, 0.22, 0.24) * rimA * 0.16;
        totalEmissiveRadiance += vec3(0.55, 0.14, 0.18) * uFluorescence * 0.85;
      `;
    } else if (kind === 'airway_outer' || kind === 'airway_inner') {
      emissiveChunk += `
        vec3 viewDirW = normalize(vViewPosition);
        float rimB = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDirW)), 0.0, 1.0), 2.2);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.62, 0.50), ${kind === 'airway_inner' ? '0.14' : '0.38 + 0.22 * uAirwayFocus'});
        totalEmissiveRadiance += vec3(0.34, 0.14, 0.11) * (${kind === 'airway_inner' ? '0.14' : '0.14 + 0.10 * uTransillum + 0.24 * uAirwayFocus'});
        totalEmissiveRadiance += vec3(0.30, 0.15, 0.10) * rimB * ${kind === 'airway_inner' ? '0.10' : '0.20'};
        totalEmissiveRadiance += vec3(0.04, 0.78, 0.88) * uFluorescence * (${kind === 'airway_inner' ? '0.72' : '0.56'});
      `;
    } else if (kind === 'cartilage') {
      emissiveChunk += `
        totalEmissiveRadiance += vec3(0.06, 0.68, 0.88) * uFluorescence * 0.85;
        totalEmissiveRadiance += vec3(0.22, 0.16, 0.10) * uTransillum * 0.25;
      `;
    } else if (kind === 'capillary') {
      emissiveChunk += `
        vec3 vCol = mix(vec3(0.42, 0.05, 0.10), vec3(0.85, 0.18, 0.14), uPAO2Norm);
        totalEmissiveRadiance += vCol * (0.45 + 0.2 * uPulse);
        totalEmissiveRadiance += vec3(0.95, 0.14, 0.22) * uFluorescence * 1.4;
      `;
    } else if (kind === 'vessel') {
      emissiveChunk += `
        diffuseColor.rgb *= mix(1.0, 0.26, uAirwayFocus * uTheatreMix);
        totalEmissiveRadiance += diffuseColor.rgb * (0.06 + 0.28 * uTransillum) * (0.85 + 0.2 * uPulse);
        totalEmissiveRadiance += vec3(0.85, 0.10, 0.22) * uFluorescence * 1.05;
      `;
    } else if (kind === 'bone') {
      emissiveChunk += `
        totalEmissiveRadiance += vec3(0.18, 0.40, 0.50) * uFluorescence * 0.18;
      `;
    } else if (kind === 'tissue') {
      emissiveChunk += `
        totalEmissiveRadiance += vec3(0.45, 0.12, 0.14) * uFluorescence * 0.55;
      `;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', emissiveChunk);

    m.userData.shader = shader;
  };
  m.needsUpdate = true;
}
