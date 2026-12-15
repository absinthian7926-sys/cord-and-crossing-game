import { BallCollider, RigidBody } from '@react-three/rapier'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  DynamicDrawUsage,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { VISUALS } from '../../data/visuals'
import { VEGETATION as grass } from '../../data/vegetation'
import { ZONE, type QualityLevel } from '../../data/zone'
import { playerStore } from '../player/playerStore'
import { weatherMaterial } from '../models/surfaceFinish'
import { terrainSurfaceHeight } from './coastalSurface'
import { withCoastalFog } from './coastalFog'
import {
  getSettingsRuntimeSnapshot,
  subscribeSettingsRuntime,
} from '../settings/settingsRuntime'
import { collectLargeRockColliders } from './rockColliders'
import { distanceToCliffPath, distanceToRoad } from './road'
import {
  generateScatter,
  type ScatterBuffer,
  type ScatterKind,
} from './scatter'

type ScatterMeshes = {
  buffer: ScatterBuffer
  meshes: InstancedMesh[]
  geometries: BufferGeometry[]
  materials: MeshStandardMaterial[]
}

const matrix = new Matrix4()
const position = new Vector3()
const scale = new Vector3()
const rotation = new Quaternion()
const euler = new Euler()
const up = new Vector3(0, 1, 0)

type WindUniform = { value: number }

function variation(index: number, salt: number): number {
  const value = Math.sin((index + 1) * 63.726 + salt * 17.173) * 41_437.312
  return value - Math.floor(value)
}

// Uneven ledges, a split sloping crown and a buried skirt keep the stones
// grounded even where the heightmap is coarser than the placement function.
function createStone(variant: number): BufferGeometry {
  const sides = 4 + variant
  const positions: number[] = []
  const colors: number[] = []
  const rings: Vector3[][] = [[], [], []]
  for (let i = 0; i < sides; i += 1) {
    const angle = ((i + 0.26 * variation(i, 6 + variant)) * 2 * Math.PI) / sides
    const x = Math.cos(angle)
    const z = Math.sin(angle)
    const ridge = 0.74 + 0.4 * variation(i, variant)
    const shoulder = 0.35 + 0.42 * variation(i, variant + 2)
    rings[0].push(new Vector3(x * ridge, -0.76, z * ridge))
    rings[1].push(
      new Vector3(
        x * ridge * 1.05,
        0.25 + variation(i, variant + 8) * 0.76,
        z * ridge,
      ),
    )
    rings[2].push(
      new Vector3(
        x * shoulder + 0.12,
        1.48 + x * 0.26 + variation(i, variant + 3) * 0.19,
        z * shoulder,
      ),
    )
  }
  const top = new Vector3(0.12, 1.71, 0)
  const face = (a: Vector3, b: Vector3, c: Vector3) => {
    for (const p of [a, b, c]) {
      positions.push(p.x, p.y, p.z)
      const wash = 0.65 + p.y * 0.26
      colors.push(wash, wash * 1.04, wash * 1.12)
    }
  }
  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides
    for (let row = 0; row < 2; row += 1) {
      const lower = rings[row]
      const upper = rings[row + 1]
      face(lower[i], upper[i], lower[next])
      face(upper[i], upper[next], lower[next])
    }
    face(top, rings[2][next], rings[2][i])
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

function createGrassTuftGeometry(variant: number): BufferGeometry {
  const broad = variant === 1
  const bladeCount = broad ? 9 : 7
  const positions: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  // Raised tips catch the light. Vary the spread at the roots so the clump
  // still has a readable mass when seen from the road at a low angle.
  for (let blade = 0; blade < bladeCount; blade += 1) {
    const angle = (blade / bladeCount) * Math.PI * 2
    const x = Math.cos(angle)
    const z = Math.sin(angle)
    const spread = variation(blade, 15) * (broad ? 0.86 : 0.49)
    const reach = 0.13 + spread
    const h = (broad ? 0.6 : 0.85) * (0.43 + 0.82 * variation(blade, 12))
    const w = (broad ? 0.18 : 0.09) * (0.55 + variation(blade, 11))
    const root = spread * 0.58
    positions.push(
      x * root - z * w,
      -0.11,
      z * root + x * w,
      x * root + z * w,
      -0.11,
      z * root - x * w,
      x * reach + 0.14,
      h,
      z * reach,
    )
    const tip = 0.98 + variation(blade, 7) * 0.56
    colors.push(0.12, 0.19, 0.17, 0.28, 0.35, 0.23, tip, tip * 0.99, tip * 0.86)
    uvs.push(-1, 0, 1, 0, 0, 1)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function createScatterMaterial(
  kind: ScatterKind,
  color: string,
  variant: number,
): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color,
    roughness: 1,
    vertexColors: true,
    side: kind === 'scrub' ? DoubleSide : undefined,
  })
  if (kind === 'rocks')
    return withCoastalFog(weatherMaterial(material, 'stone'))

  material.onBeforeCompile = (shader) => {
    const time: WindUniform = { value: 0 }
    shader.uniforms.uWindTime = time
    shader.uniforms.uWindSpeed = { value: VISUALS.scenery.windSpeed }
    shader.uniforms.uWindStrength = { value: VISUALS.scenery.windStrength }
    shader.uniforms.uGrassCenter = { value: playerStore.getState().position }
    material.userData.windTime = time
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;
      uniform vec3 uGrassCenter;
      varying vec2 vSheaf;
      uniform float uWindSpeed;
      uniform float uWindStrength;`,
    )
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vSheaf = uv;
      #ifdef USE_INSTANCING
        float windPhase = instanceMatrix[3].x * 0.071 +
          instanceMatrix[3].z * 0.043 + ${variant.toFixed(1)};
        float windMask = smoothstep(0.0, 1.0, position.y);
        transformed.x += sin(uWindTime * uWindSpeed + windPhase) *
          uWindStrength * windMask;
        transformed.z += cos(uWindTime * uWindSpeed * 0.73 + windPhase) *
          uWindStrength * 0.55 * windMask;
        #ifdef LOCAL_GRASS
          transformed *= 1.0 - smoothstep(${grass.fadeStart.toFixed(1)},
            ${grass.fadeEnd.toFixed(1)}, distance(instanceMatrix[3].xz, uGrassCenter.xz));
        #endif
      #endif`,
    )
    // Split each nearby fan into three fine, gently bowed tips. Merge the
    // strokes again below pixel scale to avoid flicker on distant hillsides.
    shader.fragmentShader =
      'varying vec2 vSheaf;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      float t = vSheaf.y;
      float x = abs(vSheaf.x - 0.45 * t * (1.0 - t));
      float gap = min(x - 0.26 * (1.0 - t), abs(x - 0.49 + 0.22 * t) - 0.18 + 0.25 * t);
      float pixel = fwidth(vSheaf.x);
      if (gap > 0.6 * pixel) discard;
      diffuseColor.rgb *= mix(0.82, 1.0, smoothstep(-0.02, 0.08, -gap));`,
      )
    // Transmitted light keeps the reverse of sunlit tips from turning black.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `#if NUM_DIR_LIGHTS > 0
        float backlit = max(0.0, -dot(normalize(vViewPosition), directionalLights[0].direction));
        outgoingLight += diffuseColor.rgb * directionalLights[0].color *
          (${grass.transmission} * backlit * smoothstep(0.0, 0.77, vSheaf.y));
       #endif
       #include <opaque_fragment>`,
    )
  }
  material.customProgramCacheKey = () => `coastal-wind-${variant}`
  return withCoastalFog(material)
}

function buildScatterMeshes(
  kind: ScatterKind,
  variantCount: number,
  colors: readonly string[],
  quality: QualityLevel,
): ScatterMeshes {
  const buffer = generateScatter(kind, quality)
  const counts = new Uint32Array(variantCount)
  for (let index = 0; index < buffer.count; index += 1)
    counts[buffer.variants[index]] += 1

  const geometries: BufferGeometry[] = []
  const materials: MeshStandardMaterial[] = []
  const meshes: InstancedMesh[] = []
  for (let variant = 0; variant < variantCount; variant += 1) {
    const geometry =
      kind === 'rocks' ? createStone(variant) : createGrassTuftGeometry(variant)
    const material = createScatterMaterial(
      kind,
      kind === 'scrub' ? '#ffffff' : colors[variant],
      variant,
    )
    const mesh = new InstancedMesh(geometry, material, counts[variant])
    mesh.castShadow = kind === 'rocks'
    mesh.receiveShadow = true
    mesh.frustumCulled = true
    geometries.push(geometry)
    materials.push(material)
    meshes.push(mesh)
  }

  const instanceOffsets = new Uint32Array(variantCount)
  const tint = new Color()
  const straw = new Color(grass.straw)
  for (let index = 0; index < buffer.count; index += 1) {
    const sourceOffset = index * 3
    const variant = buffer.variants[index]
    const mesh = meshes[variant]
    const baseScale = buffer.scales[index]
    if (kind === 'rocks') {
      const aspectX =
        VISUALS.scenery.rockMinimumAspect +
        variation(index, 1) * VISUALS.scenery.rockAspectRange
      const aspectY =
        VISUALS.scenery.rockMinimumAspect +
        variation(index, 2) * VISUALS.scenery.rockAspectRange
      const aspectZ =
        VISUALS.scenery.rockMinimumAspect +
        variation(index, 3) * VISUALS.scenery.rockAspectRange
      position.fromArray(buffer.positions, sourceOffset)
      euler.set(
        (variation(index, 4) - 0.5) *
          2 *
          VISUALS.scenery.rockMaximumTiltRadians,
        buffer.rotations[index],
        (variation(index, 5) - 0.5) *
          2 *
          VISUALS.scenery.rockMaximumTiltRadians,
      )
      rotation.setFromEuler(euler)
      const nearPath =
        baseScale >= ZONE.scatter.largeRockMinimumScale &&
        Math.min(
          distanceToRoad(position.x, position.z),
          distanceToCliffPath(position.x, position.z),
        ) <= ZONE.scatter.colliderPathDistance
      if (nearPath)
        scale.set(baseScale * 1.13, baseScale * 1.12, baseScale * 1.13)
      else
        scale.set(
          baseScale * aspectX,
          baseScale * aspectY * 0.48,
          baseScale * aspectZ,
        )
    } else {
      position.fromArray(buffer.positions, sourceOffset)
      position.y = terrainSurfaceHeight(position.x, position.z)
      rotation.setFromAxisAngle(up, buffer.rotations[index])
      scale.set(
        baseScale * (1.1 + variation(index, 7) * 0.9),
        baseScale * (0.82 + variation(index, 8) * 0.38),
        baseScale * (1.1 + variation(index, 9) * 0.9),
      )
    }
    matrix.compose(position, rotation, scale)
    if (kind === 'rocks') tint.setScalar(0.8 + 0.54 * variation(index, 18))
    else tint.set(colors[variant]).lerp(straw, variation(index, 18) * 0.68)
    mesh.setColorAt(instanceOffsets[variant], tint)
    mesh.setMatrixAt(instanceOffsets[variant], matrix)
    instanceOffsets[variant] += 1
  }
  for (const mesh of meshes) {
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
  }

  return { buffer, meshes, geometries, materials }
}

// All grass outside the original world scatter is short, decorative cover.
// Keep the travelled surfaces, fire circle, shelter floor and gateway clear.
function grassHeight(x: number, z: number): number {
  const { bounds, road, cliffPath, locations, placeholders } = ZONE
  if (
    x < bounds.minimumX ||
    x > bounds.maximumX ||
    z < bounds.minimumZ ||
    z > bounds.maximumZ ||
    distanceToRoad(x, z) < road.width / 2 + grass.vergeClearance ||
    distanceToCliffPath(x, z) < cliffPath.width / 2 + grass.vergeClearance
  )
    return 0
  const { shelterCenter, shelterSize } = placeholders.waystation
  if (
    Math.abs(x - shelterCenter[0]) < shelterSize[0] / 2 &&
    Math.abs(z - shelterCenter[1]) < shelterSize[2] / 2
  )
    return 0
  const campDistance = Math.hypot(
    x - locations.D.center[0],
    z - locations.D.center[1],
  )
  const shelfDistance = Math.hypot(
    x - locations.E.center[0],
    z - locations.E.center[1],
  )
  if (campDistance < grass.campClearing || shelfDistance < grass.portalClearing)
    return 0
  if (shelfDistance < locations.E.radius) return grass.shelfHeightScale
  if (campDistance < locations.D.radius) return grass.campHeightScale
  return 1
}

function buildUnderstory(rocks: ScatterBuffer, quality: QualityLevel) {
  const across = grass.tilesAcross
  const patchCount = grass.patchesPerTile[quality]
  const perTile = patchCount * grass.plantsPerPatch
  const geometry = createGrassTuftGeometry(0)
  const material = createScatterMaterial('scrub', '#ffffff', 2)
  material.defines = { ...material.defines, LOCAL_GRASS: 1 }
  const meadow = new InstancedMesh(
    geometry,
    material,
    across * across * perTile,
  )
  meadow.instanceMatrix.setUsage(DynamicDrawUsage)
  meadow.frustumCulled = false
  meadow.receiveShadow = true
  const sage = new Color(grass.sage)
  const straw = new Color(grass.straw)
  const tint = new Color()
  function plant(
    mesh: InstancedMesh,
    i: number,
    x: number,
    z: number,
    size: number,
    seed: number,
    warmth: number,
  ) {
    const height = terrainSurfaceHeight(x, z)
    if (height < ZONE.sea.level + grass.shoreClearance) return false
    position.set(x, height, z)
    rotation.setFromAxisAngle(up, variation(seed, 3) * Math.PI * 2)
    scale.set(size * 1.45, size, size * 1.15)
    mesh.setMatrixAt(i, matrix.compose(position, rotation, scale))
    tint
      .copy(sage)
      .lerp(straw, warmth * warmth * 0.8 + 0.2 * variation(seed, 6))
    mesh.setColorAt(i, tint)
    return true
  }

  // Larger tussocks keep their silhouette beyond the near grass. Their
  // positions follow the seeded rock buffer without feeding back into it.
  const clusters = grass.rockPatches[quality]
  const rockyMaterial = createScatterMaterial('scrub', '#ffffff', 0)
  const rocky = new InstancedMesh(
    geometry,
    rockyMaterial,
    clusters * grass.rockPlants,
  )
  rocky.receiveShadow = true
  let count = 0
  for (let i = 0; i < clusters; i++) {
    const angle = rocks.rotations[i]
    const radius = rocks.scales[i] * 1.1
    const x = rocks.positions[i * 3] + Math.cos(angle) * radius
    const z = rocks.positions[i * 3 + 2] + Math.sin(angle) * radius
    for (let j = 0; j < grass.rockPlants; j++) {
      const id = i * grass.rockPlants + j
      const px = x + variation(id, 1) - 0.5
      const pz = z + variation(id, 2) - 0.5
      if (
        grassHeight(px, pz) &&
        plant(
          rocky,
          count,
          px,
          pz,
          0.42 + variation(id, 8) * 0.6,
          id,
          variation(i, 9),
        )
      )
        count++
    }
  }
  rocky.count = count

  // Keep a rolling square of world-aligned tiles. Only the new row or
  // column needs rebuilding on a boundary crossing. The outer edge is
  // already invisible when the tile is reused, even on diagonals.
  const tileIds = new Float64Array(across * across).fill(NaN)
  let previousX = NaN
  let previousZ = NaN
  function update() {
    const foot = playerStore.getState().position
    const size = grass.tileSize
    const left = Math.floor(foot.x / size) - Math.floor(across / 2)
    const top = Math.floor(foot.z / size) - Math.floor(across / 2)
    if (left === previousX && top === previousZ) return
    previousX = left
    previousZ = top
    for (let row = top; row < top + across; row++) {
      for (let column = left; column < left + across; column++) {
        const slot =
          (((row % across) + across) % across) * across +
          (((column % across) + across) % across)
        const key = (row << 16) | (column & 0xffff)
        if (tileIds[slot] === key) continue
        tileIds[slot] = key
        let cursor = slot * perTile
        for (let i = 0; i < patchCount; i++) {
          const seed = Math.imul(key, 7919) + i
          const cx = (column + variation(seed, 1)) * size
          const cz = (row + variation(seed, 2)) * size
          const warmth = variation(seed, 3)
          const h = 0.16 + variation(seed, 4) * 0.37
          for (let j = 0; j < grass.plantsPerPatch; j++) {
            const id = seed * grass.plantsPerPatch + j
            const angle = variation(id, 5) * Math.PI * 2
            const reach = variation(id, 7)
            const x = cx + Math.cos(angle) * reach * grass.patchRadius
            const z = cz + Math.sin(angle) * reach * grass.patchRadius * 0.54
            const height = h * grassHeight(x, z) * (1 - reach * 0.55)
            if (height && plant(meadow, cursor, x, z, height, id, warmth))
              cursor++
          }
        }
        // Collapse unused slots below ground without a singular matrix.
        matrix.makeTranslation(0, -ZONE.size, 0)
        while (cursor < (slot + 1) * perTile)
          meadow.setMatrixAt(cursor++, matrix)
      }
    }
    meadow.instanceMatrix.needsUpdate = true
    if (meadow.instanceColor) meadow.instanceColor.needsUpdate = true
  }
  update()
  meadow.instanceColor?.setUsage(DynamicDrawUsage)
  return {
    meshes: [meadow, rocky],
    materials: [material, rockyMaterial],
    geometries: [geometry],
    update,
  }
}

export function Scenery() {
  const quality = useSyncExternalStore(
    subscribeSettingsRuntime,
    getSettingsRuntimeSnapshot,
    getSettingsRuntimeSnapshot,
  ).quality
  const rocks = useMemo(
    () =>
      buildScatterMeshes(
        'rocks',
        ZONE.scatter.variants.rocks,
        ZONE.palette.rock,
        quality,
      ),
    [quality],
  )
  const scrub = useMemo(
    () =>
      buildScatterMeshes(
        'scrub',
        ZONE.scatter.variants.scrub,
        ZONE.palette.scrub,
        quality,
      ),
    [quality],
  )
  const largeRockColliders = useMemo(
    () => collectLargeRockColliders(rocks.buffer),
    [rocks],
  )
  const understory = useMemo(
    () => buildUnderstory(rocks.buffer, quality),
    [rocks, quality],
  )

  useFrame(({ clock }) => {
    const elapsed = clock.elapsedTime
    understory.update()
    for (const material of understory.materials) {
      const time = material.userData.windTime as WindUniform | undefined
      if (time) time.value = elapsed
    }
    for (const material of scrub.materials) {
      const time = material.userData.windTime as WindUniform | undefined
      if (time) time.value = elapsed
    }
  })

  useEffect(
    () => () => {
      for (const collection of [rocks, scrub, understory]) {
        for (const mesh of collection.meshes) mesh.dispose()
        for (const geometry of collection.geometries) geometry.dispose()
        for (const material of collection.materials) material.dispose()
      }
    },
    [rocks, scrub, understory],
  )

  return (
    <>
      <group name="instanced-scenery">
        {rocks.meshes.map((mesh, index) => (
          <primitive key={`rock-${index}`} object={mesh} />
        ))}
        {scrub.meshes.map((mesh, index) => (
          <primitive key={`scrub-${index}`} object={mesh} />
        ))}
        {understory.meshes.map((mesh, index) => (
          <primitive key={`understory-${index}`} object={mesh} />
        ))}
      </group>
      <RigidBody type="fixed" colliders={false} name="large-rock-colliders">
        {largeRockColliders.map((rock, index) => (
          <BallCollider
            key={index}
            args={[rock.radius]}
            position={[rock.x, rock.y, rock.z]}
          />
        ))}
      </RigidBody>
    </>
  )
}
