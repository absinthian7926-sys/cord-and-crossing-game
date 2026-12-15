import {
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  Vector2,
} from 'three'
import { HOLLEN } from '../../data/quests'
import { ROAD_VISUALS } from '../../data/roadVisuals'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { playerStore } from '../player/playerStore'
import { withCoastalFog } from './coastalFog'
import {
  heightAt,
  TERRAIN_CELL_SIZE,
  worldXForGridIndex,
  worldZForGridIndex,
} from './terrain'

// Sample the same pair of triangles as TerrainView at close range. The
// analytic height alone can leave decorative props floating above slopes.
export function terrainSurfaceHeight(x: number, z: number): number {
  const gx = (x - ZONE.bounds.minimumX) / TERRAIN_CELL_SIZE
  const gz = (z - ZONE.bounds.minimumZ) / TERRAIN_CELL_SIZE
  const left = Math.floor(gx)
  const top = Math.floor(gz)
  const u = gx - left
  const v = gz - top
  const x0 = worldXForGridIndex(left)
  const z0 = worldZForGridIndex(top)
  const x1 = worldXForGridIndex(left + 1)
  const z1 = worldZForGridIndex(top + 1)
  const b = heightAt(x1, z0)
  const c = heightAt(x0, z1)
  return u + v < 1
    ? heightAt(x0, z0) * (1 - u - v) + b * u + c * v
    : heightAt(x1, z1) * (u + v - 1) + b * (1 - v) + c * (1 - u)
}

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
    samples[i + 3] = 128
  }
  // The spare alpha channel stores broken, wind-combed brush marks.
  // Wrap each stroke as it is stamped to keep the tile edges invisible.
  for (let z = 0; z < size; z += 4) {
    for (let x = 0; x < size; x += 4) {
      const i = (z * size + x) * 4
      const a = samples[i + 1]
      const b = samples[i + 2]
      const length = 3 + (a & 7)
      const direction = (b / 255 - 0.5) * 0.8
      const shade = (a & 8) === 0 ? 1 : -1
      for (let j = 0; j < length; j++) {
        const u = (x + (a >> 6) + j) % size
        const v = (z + (b & 3) + Math.round(j * direction) + size) % size
        samples[(v * size + u) * 4 + 3] =
          128 + shade * Math.round(122 * (1 - j / length))
      }
    }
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

// Keep the soft contact wash on the receiving terrain. Derive footprints
// from the authored plan so there are no extra shadow meshes or decals.
const point = ([x, z]: readonly number[]) =>
  `vec2(${x.toFixed(2)}, ${z.toFixed(2)})`
const { waystation, camp, ruin } = ZONE.placeholders
const footprints = /* glsl */ `
  vec2 local = p - ${point(waystation.shelterCenter)};
  float contactShade = 0.0;
  if (dot(local, local) < 100.0) {
    vec2 post = abs(local) - ${point([waystation.shelterSize[0] / 2, waystation.shelterSize[2] / 2])};
    vec2 npc = p - ${point(HOLLEN.position)};
    float foot = min(dot(post, post), dot(npc, npc));
    contactShade = 1.0 - smoothstep(0.0, 0.42, foot);
    contactShade += 0.32 * (1.0 - smoothstep(-1.0, 1.6, max(post.x, post.y)));
  }
  local = p - ${point(ZONE.locations.D.center)};
  if (dot(local, local) < 400.0) {
    vec2 edge;
    ${camp.tentOffsets
      .map(
        (offset) => `
      edge = abs(local - ${point(offset)}) - ${point([camp.tentSize[0] / 2, camp.tentSize[2] / 2])};
      contactShade = max(contactShade, 1.0 - smoothstep(-0.65, 0.8, max(edge.x, edge.y)));
    `,
      )
      .join('')}
  }
  local = p - ${point(ZONE.locations.E.center)};
  if (dot(local, local) < 100.0) {
    vec2 frame = abs(local) - ${point(ruin.frameOffsets[1])};
    vec2 back = local - ${point(ruin.frameOffsets[2])};
    vec2 pillar = abs(local) - ${point([0, ZONE.portico.pillarSpacing / 2])};
    float foot = min(min(dot(frame, frame), dot(back, back)), dot(pillar, pillar) * 2.7);
    contactShade = 1.0 - smoothstep(0.0, 2.05, foot);
  }
  diffuseColor.rgb *= 1.0 - ${VISUALS.terrain.contactStrength} * min(contactShade, 1.0);
`

const roadGrain = /* glsl */ `
  // Paint the road into the same fragments as the turf. A separate ribbon
  // can cut through the ground at terrain diagonals and LOD changes.
  float lateral = abs(vTrack.x);
  if (lateral < uHalfWidth) {
    float endDistance = min(p.x - uRoadEnds.x, uRoadEnds.y - p.x);
    float erosion = (broad - 0.5) + 0.75 * (flecks.r - 0.5) + 0.23 * (strokes.r - 0.5);
    float shoulder = smoothstep(0.0, uShoulderFeather, (uHalfWidth - lateral) * (1.0 + erosion));
    float approach = smoothstep(0.0, uEndFeather, endDistance * (1.0 + erosion));
    float rut = abs(lateral - uRutOffset + (broad - 0.5) * 0.22 + (flecks.r - 0.5) * 0.07);
    float worn = 1.0 - smoothstep(0.04, uRutHalfWidth, rut);
    vec3 dirt = uRoadColor * (1.0 - 0.29 * worn + 0.14 * (strokes.g - 0.5));
    // Keep wheel contact in the same surface pass, including on Low.
    vec2 distances = abs(vTrack.y - uCartMarks);
    vec2 contact = vec2(min(distances.x, distances.y), lateral) / vec2(1.68, 1.1);
    dirt *= 1.0 - 0.55 * exp(-dot(contact, contact));
    diffuseColor.rgb = mix(diffuseColor.rgb, dirt, shoulder * approach);
  }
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

export function groundMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    roughness: 1,
    vertexColors: true,
  })
  material.customProgramCacheKey = () => 'coastal-surface'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uField = { value: coastalField }
    shader.uniforms.uFoot = { value: playerStore.getState().position }
    const route = ZONE.road.controlPoints
    shader.uniforms.uRoadEnds = {
      value: new Vector2(route[0][0], route[route.length - 1][0]),
    }
    shader.uniforms.uHalfWidth = { value: ZONE.road.width * 0.5 }
    shader.uniforms.uCartMarks = {
      value: new Vector2(...ZONE.road.wreckDistances),
    }
    shader.uniforms.uRoadColor = { value: new Color(VISUALS.terrain.roadColor) }
    shader.uniforms.uShoulderFeather = { value: ROAD_VISUALS.shoulderFeather }
    shader.uniforms.uEndFeather = { value: ROAD_VISUALS.endFeather }
    shader.uniforms.uRutOffset = { value: ROAD_VISUALS.rutOffset }
    shader.uniforms.uRutHalfWidth = { value: ROAD_VISUALS.rutHalfWidth }
    shader.uniforms.uBrushContrast = { value: ROAD_VISUALS.brushContrast }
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
      `uniform sampler2D uField;
       uniform vec3 uFoot, uRoadColor;
       uniform vec2 uCartMarks, uRoadEnds;
       uniform float uHalfWidth, uShoulderFeather, uEndFeather;
       uniform float uRutOffset, uRutHalfWidth, uBrushContrast;
      ` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
       vec2 p = vCoast.xz;
       float broad = texture2D(uField, p / 32.0).r;
       vec4 flecks = texture2D(uField, mat2(0.8, -0.6, 0.6, 0.8) * p / vec2(5.0, 2.9));
       vec4 strokes = texture2D(uField, p / vec2(1.3, 0.65));
       ${turfGrain}
       ${roadGrain}
       ${footprints}
       float pigment = 0.35 * broad + 0.49 * flecks.r + 0.41 * strokes.r +
         0.14 * flecks.g + 0.08 * strokes.b +
         uBrushContrast * (flecks.a - 0.5 + 0.4 * (strokes.a - 0.5));
       diffuseColor.rgb *= 0.27 + pigment;
       vec2 contact = p - uFoot.xz;
       diffuseColor.rgb *= 1.0 - 0.46 * (1.0 - smoothstep(0.0, 0.29, dot(contact, contact))) *
         (1.0 - smoothstep(0.95, 1.55, uFoot.y - vCoast.y));
       diffuseColor.rgb *= 1.0 + 0.3 * smoothstep(0.79, 0.95, flecks.b);`,
      )
  }
  return withCoastalFog(material)
}
