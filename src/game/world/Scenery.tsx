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
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { VISUALS } from '../../data/visuals'
import { ZONE, type QualityLevel } from '../../data/zone'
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
  const bladeCount = variant === 0 ? 7 : 9
  const height = variant === 0 ? 0.84 : 0.63
  const width = variant === 0 ? 0.09 : 0.17
  const positions = new Float32Array(bladeCount * 9)
  for (let blade = 0; blade < bladeCount; blade += 1) {
    const angle = (blade / bladeCount) * Math.PI * 2
    const perpendicularX = Math.cos(angle) * width
    const perpendicularZ = Math.sin(angle) * width
    const lean = 0.12 + variation(blade, 15) * (variant === 0 ? 0.52 : 0.79)
    const offset = blade * 9
    positions[offset] = -perpendicularX
    positions[offset + 1] = 0
    positions[offset + 2] = -perpendicularZ
    positions[offset + 3] = perpendicularX
    positions[offset + 4] = 0
    positions[offset + 5] = perpendicularZ
    positions[offset + 6] = Math.sin(angle) * lean
    positions[offset + 7] = height * (0.48 + variation(blade, 12) * 0.72)
    positions[offset + 8] = Math.cos(angle) * lean
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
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
    vertexColors: kind === 'rocks',
    side: kind === 'scrub' ? DoubleSide : undefined,
  })
  if (kind !== 'scrub') return material

  material.onBeforeCompile = (shader) => {
    const time: WindUniform = { value: 0 }
    shader.uniforms.uWindTime = time
    shader.uniforms.uWindSpeed = { value: VISUALS.scenery.windSpeed }
    shader.uniforms.uWindStrength = { value: VISUALS.scenery.windStrength }
    material.userData.windTime = time
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;
      uniform float uWindSpeed;
      uniform float uWindStrength;`,
    )
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float windPhase = instanceMatrix[3].x * 0.071 +
          instanceMatrix[3].z * 0.043 + ${variant.toFixed(1)};
        float windMask = smoothstep(0.0, 1.0, position.y);
        transformed.x += sin(uWindTime * uWindSpeed + windPhase) *
          uWindStrength * windMask;
        transformed.z += cos(uWindTime * uWindSpeed * 0.73 + windPhase) *
          uWindStrength * 0.55 * windMask;
      #endif`,
    )
  }
  material.customProgramCacheKey = () => `coastal-wind-${variant}`
  return material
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
    const material = createScatterMaterial(kind, colors[variant], variant)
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
      position.set(
        buffer.positions[sourceOffset],
        buffer.positions[sourceOffset + 1],
        buffer.positions[sourceOffset + 2],
      )
      rotation.setFromAxisAngle(up, buffer.rotations[index])
      scale.set(
        baseScale * (0.65 + variation(index, 7) * 0.5),
        baseScale * (0.82 + variation(index, 8) * 0.38),
        baseScale * (0.65 + variation(index, 9) * 0.5),
      )
    }
    matrix.compose(position, rotation, scale)
    mesh.setColorAt(
      instanceOffsets[variant],
      tint.setScalar(0.8 + 0.54 * variation(index, 18)),
    )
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

  useFrame(({ clock }) => {
    const elapsed = clock.elapsedTime
    for (const material of scrub.materials) {
      const time = material.userData.windTime as WindUniform | undefined
      if (time) time.value = elapsed
    }
  })

  useEffect(
    () => () => {
      for (const collection of [rocks, scrub]) {
        for (const mesh of collection.meshes) mesh.dispose()
        for (const geometry of collection.geometries) geometry.dispose()
        for (const material of collection.materials) material.dispose()
      }
    },
    [rocks, scrub],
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
