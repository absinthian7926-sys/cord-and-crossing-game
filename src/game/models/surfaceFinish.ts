import type { MeshStandardMaterial } from 'three'
import type { ModelId } from '../../data/models'
import { VISUALS } from '../../data/visuals'
import { withCoastalFog } from '../world/coastalFog'
import { coastalField } from '../world/coastalSurface'

type Finish = 'timber' | 'stone' | 'cloth'
const finishes: Partial<Record<ModelId, Finish>> = {
  waystationShelter: 'timber',
  waterBarrel: 'timber',
  cart: 'timber',
  lookout: 'timber',
  tent: 'cloth',
  ruinFramePost: 'stone',
  ruinLintel: 'stone',
  porticoPillar: 'stone',
  practiceRail: 'timber',
  targetPost: 'timber',
}

// Static meshes have no UV maps. Project two scales of the same generated
// field across their faces, stretching the grain on the wooden uprights.
const patina = /* glsl */ `
  vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec3 axis = abs(normal * mat3(viewMatrix));
  vec2 face = axis.y > max(axis.x, axis.z) ? p.xz :
    (axis.x > axis.z ? p.zy : p.xy);
  vec2 grain = face;
  #ifdef SALT_TIMBER
    grain *= axis.y < 0.5 ? vec2(3.9, 0.32) : vec2(0.35, 2.6);
  #endif
  vec3 streak = texture2D(uPigment, grain * 0.56).rgb;
  float wash = texture2D(uPigment, face * 0.19).r;
  float patina = 0.56 * (wash - 0.5) + 0.9 * (streak.r - 0.5) +
    0.19 * (streak.g - 0.5);
  diffuseColor.rgb *= 1.0 + uWear * patina;
  #ifdef SALT_STONE
    // Mineral flecks and the cool gray of old limestone in the shade.
    diffuseColor.rgb *= vec3(0.78, 0.86, 0.96);
    diffuseColor.rgb += uWear * 0.034 * smoothstep(0.66, 0.82, wash + streak.b * 0.22);
  #endif
`

export function weatherMaterial(
  material: MeshStandardMaterial,
  finish: Finish,
) {
  material.customProgramCacheKey = () => `coastal-${finish}`
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPigment = { value: coastalField }
    shader.uniforms.uWear = { value: VISUALS.materials[`${finish}Wear`] }
    shader.fragmentShader =
      `#define SALT_${finish.toUpperCase()}
       uniform sampler2D uPigment;
       uniform float uWear;
      ` +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n' + patina,
      )
  }
  return material
}

export function finishProp(model: ModelId, source: MeshStandardMaterial) {
  const finish = finishes[model]
  if (!finish) return source
  const material = weatherMaterial(source.clone(), finish)
  // The Hollow shares the pillars, but only outdoor props need sea mist.
  if (
    model === 'porticoPillar' ||
    model === 'practiceRail' ||
    model === 'targetPost'
  )
    return material
  return withCoastalFog(material)
}

// The low sun catches the edges of the coat and hair. Use the scene's
// directional light in view space so a turn of the camera moves the rim.
export function lightSilhouette(material: MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      #if NUM_DIR_LIGHTS > 0
        vec3 viewDir = normalize(vViewPosition);
        vec3 sunDir = directionalLights[0].direction;
        float grazing = 1.0 - clamp(dot(normal, viewDir), 0.0, 1.0);
        float rim = grazing * grazing * smoothstep(-0.22, 0.72, dot(sunDir, normal));
        outgoingLight += directionalLights[0].color * rim * ${VISUALS.materials.rimStrength} *
          (1.0 - smoothstep(-0.4, 0.45, dot(viewDir, sunDir)));
      #endif
      #include <opaque_fragment>`,
    )
  }
  return material
}
