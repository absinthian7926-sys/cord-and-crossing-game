import { Color, type Material } from 'three'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'

const mist = VISUALS.saltMist
const mistColor = new Color(mist.color)

// Integrate an exponential height profile along the view ray. Sampling the
// two ends and midpoint also accounts for rays crossing the coastal band.
// Evaluate on vertices, including instanced and wind-displaced positions.
const profile = /* glsl */ `
  varying float vSaltMist;
  float mistDensity(vec3 p) {
    float coast = 1.0 - smoothstep(${ZONE.sea.coastX.toFixed(1)},
      ${mist.inlandLimitX.toFixed(1)}, p.x);
    float altitude = max(0.0, p.y - ${ZONE.sea.level.toFixed(1)});
    return coast * exp2(-altitude / ${mist.halfHeight.toFixed(1)});
  }
`
const integrate = /* glsl */ `
  #include <fog_vertex>
  vec3 ray = mvPosition.xyz * mat3(viewMatrix);
  float density = (mistDensity(cameraPosition) +
    4.0 * mistDensity(cameraPosition + 0.5 * ray) +
    mistDensity(cameraPosition + ray)) / 6.0;
  vSaltMist = 1.0 - exp(-length(ray) * density * ${mist.extinction});
`
const blend = /* glsl */ `
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uSaltTint, vSaltMist);
  #include <tonemapping_fragment>
`

// Keep the scene's distance fog and any surface-specific material hooks.
// Apply the extra veil in linear light on both direct and composer paths.
export function withCoastalFog<T extends Material>(material: T): T {
  const previous = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `salt-mist-${key}`
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.uniforms.uSaltTint = { value: mistColor }
    shader.vertexShader =
      profile + shader.vertexShader.replace('#include <fog_vertex>', integrate)
    shader.fragmentShader =
      'varying float vSaltMist; uniform vec3 uSaltTint;\n' +
      shader.fragmentShader.replace('#include <tonemapping_fragment>', blend)
  }
  return material
}
