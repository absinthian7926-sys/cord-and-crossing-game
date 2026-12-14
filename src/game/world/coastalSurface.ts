import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
} from 'three'
import { VISUALS } from '../../data/visuals'
import { playerStore } from '../player/playerStore'

// One small repeating field shared by the headland, road, cloud wisps and sea.
// Bake smooth, periodic noise into the red channel and finer grain into green
// and blue. Mipmaps keep the small strokes from shimmering on distant slopes.
function buildField(): DataTexture {
  const size = VISUALS.terrain.fieldResolution
  const samples = new Uint8Array(size * size * 4)
  let seed = 187
  for (let i = 0; i < samples.length; i += 4) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    samples[i + 1] = seed >>> 16
    samples[i + 2] = seed >>> 24
    samples[i + 3] = 255
  }
  const lattice = (x: number, z: number, step: number) =>
    samples[((z % size) * size + (x % size)) * 4 + 1 + (step % 3 === 1 ? 1 : 0)]
  const smooth = (v: number) => v * v * (3 - 2 * v)
  for (let step = 32, weight = 0.48; step >= 1; step /= 2, weight *= 0.52) {
    for (let z = 0; z < size; z += 1) {
      const top = z - (z % step)
      const t = smooth((z - top) / step)
      for (let x = 0; x < size; x += 1) {
        const left = x - (x % step)
        const s = smooth((x - left) / step)
        const north =
          lattice(left, top, step) * (1 - s) +
          lattice(left + step, top, step) * s
        const south =
          lattice(left, top + step, step) * (1 - s) +
          lattice(left + step, top + step, step) * s
        samples[(z * size + x) * 4] += (north * (1 - t) + south * t) * weight
      }
    }
  }
  const texture = new DataTexture(samples, size, size)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

export const coastalField = buildField()

const roadGrain = /* glsl */ `
  // The road UV follows the bends, including the two weathered wheel ruts.
  float shoulder = abs(vTrack.x - 0.5) + max(0.0, 0.55 - 0.24 * vTrack.y);
  float brokenEdge = (broad - 0.5) * 0.09 + (flecks.r - 0.5) * 0.11;
  if (shoulder > 0.455 + brokenEdge) discard;
  float rut = abs(shoulder - 0.156 + (broad - 0.5) * 0.035);
  float worn = 1.0 - smoothstep(0.008, 0.043, rut);
  diffuseColor.rgb *= 1.0 - 0.23 * worn;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.59, 0.74, 0.49),
    smoothstep(0.25, 0.48, shoulder - brokenEdge));
`

const turfGrain = /* glsl */ `
  float dryPatch = smoothstep(0.44, 0.68, broad + 0.28 * (flecks.r - 0.5));
  vec3 washed = mix(vec3(0.84, 0.98, 0.97), vec3(1.19, 1.02, 0.91), dryPatch);
  diffuseColor.rgb *= mix(washed, vec3(1.0), smoothstep(37.0, 58.0, vCoast.y));
  // Drier tussocks give way to pale sand and wet shingle at the waterline.
  float lowBank = 1.0 - smoothstep(1.0, 3.7, vCoast.y + broad);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.48, 0.39, 0.26), lowBank);
  diffuseColor.rgb *= 0.55 + 0.45 * smoothstep(0.0, 0.58, vCoast.y);
`

export function groundMaterial(kind: 'road' | 'terrain'): MeshStandardMaterial {
  const road = kind === 'road'
  const material = new MeshStandardMaterial({
    color: road ? VISUALS.terrain.roadColor : 0xffffff,
    roughness: 1,
    vertexColors: true,
  })
  material.customProgramCacheKey = () => `coastal-surface-${kind}`
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uField = { value: coastalField }
    shader.uniforms.uFoot = { value: playerStore.getState().position }
    const varyings = 'varying vec3 vCoast; varying vec2 vTrack;\n'
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       vCoast = (modelMatrix * vec4(position, 1.0)).xyz;
       vTrack = uv;`,
      )
    shader.fragmentShader =
      varyings +
      'uniform sampler2D uField; uniform vec3 uFoot;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
       vec2 p = vCoast.xz;
       float broad = texture2D(uField, p / 32.0).r;
       vec3 flecks = texture2D(uField, mat2(0.8, -0.6, 0.6, 0.8) * p / vec2(5.0, 2.9)).rgb;
       vec3 strokes = texture2D(uField, p / vec2(1.3, 0.65)).rgb;
       ${road ? roadGrain : turfGrain}
       float pigment = 0.50 * broad + 0.39 * flecks.r + 0.28 * strokes.r +
         0.2 * flecks.g + 0.10 * strokes.b;
       diffuseColor.rgb *= 0.27 + pigment;
       vec2 contact = p - uFoot.xz;
       diffuseColor.rgb *= 1.0 - 0.46 * (1.0 - smoothstep(0.0, 0.29, dot(contact, contact))) *
         (1.0 - smoothstep(0.95, 1.55, uFoot.y - vCoast.y));
       diffuseColor.rgb *= 1.0 + 0.3 * smoothstep(0.79, 0.95, flecks.b);`,
      )
  }
  return material
}
