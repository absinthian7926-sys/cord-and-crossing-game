import {
  CuboidCollider,
  RigidBody,
  type RapierCollider,
} from '@react-three/rapier'
import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  Line as ThreeLine,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Group,
  type PointLight,
} from 'three'
import { MODEL_ASSETS } from '../../data/models'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { useModelAvailability } from '../models/modelAvailability'
import { ModelSlot } from '../models/ModelSlot'
import {
  registerCameraFadeCollider,
  unregisterCameraFadeCollider,
} from '../player/cameraCollisionRegistry'
import {
  getSettingsRuntimeSnapshot,
  subscribeSettingsRuntime,
} from '../settings/settingsRuntime'
import { ROAD_LENGTH, roadPointAt } from './road'
import { coastalField, terrainSurfaceHeight } from './coastalSurface'
import { heightAt } from './terrain'

const matrix = new Matrix4()
const position = new Vector3()
const rotation = new Quaternion()
const scale = new Vector3()

type Point = { x: number; y: number; z: number }

type FirePresentationProps = {
  readonly position: readonly [number, number, number]
  readonly radius: number
  readonly glowRange: number
}

function fireVariation(index: number, salt: number): number {
  const value = Math.sin((index + 1) * 51.117 + salt * 23.731) * 29_817.513
  return value - Math.floor(value)
}

function FirePresentation({
  position: firePosition,
  radius,
  glowRange,
}: FirePresentationProps) {
  const light = useRef<PointLight>(null)
  const flame = useRef<Mesh>(null)
  const fireUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uField: { value: coastalField },
      uOpacity: { value: VISUALS.fire.flameOpacity },
    }),
    [],
  )
  const embers = useRef<InstancedMesh>(null)
  const quality = useSyncExternalStore(
    subscribeSettingsRuntime,
    getSettingsRuntimeSnapshot,
    getSettingsRuntimeSnapshot,
  ).quality
  const emberCount = VISUALS.fire.emberCountByQuality[quality]
  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      position: new Vector3(),
      rotation: new Quaternion(),
      scale: new Vector3(),
    }),
    [],
  )

  useFrame(({ clock, camera }) => {
    const elapsed = clock.elapsedTime
    const flicker =
      0.55 +
      Math.sin(elapsed * VISUALS.fire.flickerSpeed) * 0.22 +
      Math.sin(elapsed * VISUALS.fire.flickerSpeed * 1.73) * 0.13
    if (light.current)
      light.current.intensity =
        VISUALS.fire.minimumLightIntensity +
        Math.max(0, flicker) * VISUALS.fire.lightIntensityRange
    if (flame.current) {
      flame.current.scale.set(
        0.92 + flicker * 0.12,
        0.88 + flicker * 0.24,
        0.92 + flicker * 0.12,
      )
      fireUniforms.uTime.value = elapsed
      flame.current.rotation.y = Math.atan2(
        camera.position.x - firePosition[0],
        camera.position.z - firePosition[2],
      )
    }

    const emberMesh = embers.current
    if (!emberMesh) return
    emberMesh.count = emberCount
    scratch.rotation.identity()
    for (let index = 0; index < emberCount; index += 1) {
      const speed = 0.35 + fireVariation(index, 1) * 0.55
      const cycle = (elapsed * speed + fireVariation(index, 2) * 4.7) % 1
      const angle = fireVariation(index, 3) * Math.PI * 2 + elapsed * 0.25
      const spread = radius * (0.12 + cycle * 0.34)
      scratch.position.set(
        Math.cos(angle) * spread,
        radius * 0.45 + cycle * VISUALS.fire.emberRiseMeters,
        Math.sin(angle) * spread,
      )
      const emberScale =
        (0.35 + fireVariation(index, 4) * 0.75) * (1 - cycle * 0.72)
      scratch.scale.setScalar(emberScale)
      scratch.matrix.compose(scratch.position, scratch.rotation, scratch.scale)
      emberMesh.setMatrixAt(index, scratch.matrix)
    }
    emberMesh.instanceMatrix.needsUpdate = true
  })

  return (
    <group position={[firePosition[0], firePosition[1], firePosition[2]]}>
      <pointLight
        ref={light}
        position={[0, radius, 0]}
        color={ZONE.palette.fire}
        intensity={1}
        distance={glowRange}
      />
      <mesh ref={flame} position={[0, radius * 1.2, 0]} renderOrder={4}>
        <planeGeometry args={[radius * 2, radius * 2.1]} />
        <shaderMaterial
          uniforms={fireUniforms}
          vertexShader={`
            varying vec2 coords;
            void main(){
              coords = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={`
            uniform float uTime;
            uniform sampler2D uField;
            uniform float uOpacity;
            varying vec2 coords;
            void main(){
              float lift = texture2D(uField, coords * vec2(0.72, 0.23) -
                vec2(0.038, 0.41) * uTime).r;
              float height = coords.y;
              float axis = abs(coords.x - 0.5 + height *
                (0.08 * sin(uTime * 5.7 - height * 6.9) - 0.09));
              float heat = 0.81 + 1.25 * (lift - 0.5) - height - axis * 1.92;
              float alpha = smoothstep(0.0, 0.26, heat) *
                smoothstep(0.0, 0.09, height) * (1.0 - smoothstep(0.77, 1.0, height));
              vec3 flame = mix(vec3(1.95, 0.16, 0.01), vec3(3.8, 1.25, 0.15),
                smoothstep(0.12, 0.78, heat));
              gl_FragColor = vec4(flame, alpha * uOpacity);
            }
          `}
          transparent
          blending={AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <instancedMesh
        ref={embers}
        args={[undefined, undefined, VISUALS.fire.maximumEmbers]}
        count={emberCount}
        frustumCulled={false}
        renderOrder={5}
      >
        <dodecahedronGeometry args={[VISUALS.fire.emberRadius, 0]} />
        <meshBasicMaterial
          color="#ffd08a"
          blending={AdditiveBlending}
          transparent
          opacity={0.9}
          depthWrite={false}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  )
}

type CameraFadingCampBlockerProps = {
  readonly halfExtents: readonly [number, number, number]
  readonly position: readonly [number, number, number]
  readonly children: ReactNode
}

function CameraFadingCampBlocker({
  halfExtents,
  position: blockerPosition,
  children,
}: CameraFadingCampBlockerProps) {
  const collider = useRef<RapierCollider>(null)
  const visual = useRef<Group>(null)
  const setFaded = useCallback((faded: boolean) => {
    if (visual.current) visual.current.visible = !faded
  }, [])

  useEffect(() => {
    const handle = collider.current?.handle
    if (handle === undefined) return
    registerCameraFadeCollider(handle, setFaded)
    return () => unregisterCameraFadeCollider(handle)
  }, [setFaded])

  return (
    <RigidBody type="fixed" colliders={false}>
      <CuboidCollider
        ref={collider}
        args={[halfExtents[0], halfExtents[1], halfExtents[2]]}
        position={[blockerPosition[0], blockerPosition[1], blockerPosition[2]]}
      />
      <group ref={visual}>{children}</group>
    </RigidBody>
  )
}

function sampleCliffRail(): Point[] {
  const samples: Point[] = []
  const points = ZONE.cliffPath.points
  for (let segment = 0; segment < points.length - 1; segment += 1) {
    const start = points[segment]
    const end = points[segment + 1]
    const dx = end[0] - start[0]
    const dz = end[1] - start[1]
    const length = Math.hypot(dx, dz)
    const count = Math.max(
      1,
      Math.ceil(length / ZONE.cliffPath.ropeRailPostSpacing),
    )
    for (let index = segment === 0 ? 0 : 1; index <= count; index += 1) {
      const progress = index / count
      const x = start[0] + dx * progress
      const z = start[1] + dz * progress
      samples.push({ x, y: heightAt(x, z), z })
    }
  }
  return samples
}

function buildRail(samples: Point[]): {
  posts: InstancedMesh
  rope: ThreeLine
  ropeBasePositions: Float32Array
} {
  const geometry = new CylinderGeometry(1, 1, 1, 6)
  const material = new MeshStandardMaterial({
    color: ZONE.palette.wood,
    roughness: 1,
  })
  const posts = new InstancedMesh(geometry, material, samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]
    position.set(
      sample.x,
      sample.y + ZONE.placeholders.cliffRail.postHeight / 2,
      sample.z,
    )
    rotation.identity()
    scale.set(
      ZONE.placeholders.cliffRail.postRadius,
      ZONE.placeholders.cliffRail.postHeight,
      ZONE.placeholders.cliffRail.postRadius,
    )
    matrix.compose(position, rotation, scale)
    posts.setMatrixAt(index, matrix)
  }
  posts.instanceMatrix.needsUpdate = true
  posts.computeBoundingBox()
  posts.computeBoundingSphere()
  posts.castShadow = true

  const subdivisions = VISUALS.rail.segmentsPerSpan
  const ropePointCount = (samples.length - 1) * subdivisions + 1
  const ropePositions = new Float32Array(ropePointCount * 3)
  let ropePoint = 0
  for (let span = 0; span < samples.length - 1; span += 1) {
    const start = samples[span]
    const end = samples[span + 1]
    const finalStep =
      span === samples.length - 2 ? subdivisions : subdivisions - 1
    for (let step = 0; step <= finalStep; step += 1) {
      const progress = step / subdivisions
      const sag = -4 * progress * (1 - progress) * VISUALS.rail.sagMeters
      const offset = ropePoint * 3
      ropePositions[offset] = start.x + (end.x - start.x) * progress
      ropePositions[offset + 1] =
        start.y +
        (end.y - start.y) * progress +
        ZONE.placeholders.cliffRail.ropeHeight +
        sag
      ropePositions[offset + 2] = start.z + (end.z - start.z) * progress
      ropePoint += 1
    }
  }
  const ropeGeometry = new BufferGeometry()
  const ropeAttribute = new BufferAttribute(ropePositions, 3)
  ropeAttribute.setUsage(DynamicDrawUsage)
  ropeGeometry.setAttribute('position', ropeAttribute)
  ropeGeometry.computeBoundingSphere()
  const rope = new ThreeLine(
    ropeGeometry,
    new LineBasicMaterial({ color: ZONE.palette.rope }),
  )
  return { posts, rope, ropeBasePositions: ropePositions.slice() }
}

function LoadedRopeRailPosts({ samples }: { readonly samples: Point[] }) {
  const definition = MODEL_ASSETS.ropeRailPost
  const { scene } = useGLTF(definition.path, false, true)
  const parts = useMemo(() => {
    scene.updateMatrixWorld(true)
    const instances: InstancedMesh[] = []
    scene.traverse((child) => {
      if (!(child instanceof Mesh)) return
      const instance = new InstancedMesh(
        child.geometry,
        child.material,
        samples.length,
      )
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index]
        matrix
          .makeTranslation(sample.x, sample.y, sample.z)
          .multiply(child.matrixWorld)
        instance.setMatrixAt(index, matrix)
      }
      instance.instanceMatrix.needsUpdate = true
      instance.computeBoundingBox()
      instance.computeBoundingSphere()
      instance.castShadow = true
      instance.receiveShadow = true
      instances.push(instance)
    })
    return instances
  }, [samples, scene])

  return (
    <>
      {parts.map((part, index) => (
        <primitive key={`${part.uuid}-${index}`} object={part} />
      ))}
    </>
  )
}

function RopeRailPosts({
  samples,
  fallback,
}: {
  readonly samples: Point[]
  readonly fallback: ReactNode
}) {
  const availability = useModelAvailability('ropeRailPost')
  if (availability !== 'ready') return fallback
  return (
    <Suspense fallback={fallback}>
      <LoadedRopeRailPosts samples={samples} />
    </Suspense>
  )
}

function Waystation() {
  const data = ZONE.placeholders.waystation
  const centerX = ZONE.locations.A.center[0] + data.shelterCenter[0]
  const centerZ = ZONE.locations.A.center[1] + data.shelterCenter[1]
  const ground = heightAt(centerX, centerZ)
  const halfX = data.shelterSize[0] / 2
  const halfY = data.shelterSize[1] / 2
  const halfZ = data.shelterSize[2] / 2
  const barrelX = ZONE.locations.A.center[0] + data.barrelOffset[0]
  const barrelZ = ZONE.locations.A.center[1] + data.barrelOffset[1]

  return (
    <group name="location-a-waystation">
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider
          args={[halfX, data.postRadius, halfZ]}
          position={[centerX, ground + data.shelterSize[1], centerZ]}
        />
        {[-1, 1].flatMap((xSign) =>
          [-1, 1].map((zSign) => (
            <CuboidCollider
              key={`${xSign}-${zSign}`}
              args={[data.postRadius, halfY, data.postRadius]}
              position={[
                centerX + xSign * halfX,
                ground + halfY,
                centerZ + zSign * halfZ,
              ]}
            />
          )),
        )}
      </RigidBody>
      <ModelSlot
        model="waystationShelter"
        position={[centerX, ground, centerZ]}
        fallback={
          <>
            <mesh
              castShadow
              receiveShadow
              position={[0, data.shelterSize[1], 0]}
            >
              <boxGeometry
                args={[
                  data.shelterSize[0],
                  data.postRadius * 2,
                  data.shelterSize[2],
                ]}
              />
              <meshStandardMaterial color={ZONE.palette.wood} roughness={1} />
            </mesh>
            {[-1, 1].flatMap((xSign) =>
              [-1, 1].map((zSign) => (
                <mesh
                  key={`${xSign}-${zSign}`}
                  castShadow
                  position={[xSign * halfX, halfY, zSign * halfZ]}
                >
                  <cylinderGeometry
                    args={[
                      data.postRadius,
                      data.postRadius,
                      data.shelterSize[1],
                      6,
                    ]}
                  />
                  <meshStandardMaterial
                    color={ZONE.palette.wood}
                    roughness={1}
                  />
                </mesh>
              )),
            )}
          </>
        }
      />
      <ModelSlot
        model="waterBarrel"
        position={[barrelX, heightAt(barrelX, barrelZ), barrelZ]}
        fallback={
          <mesh castShadow position={[0, data.barrelHeight / 2, 0]}>
            <cylinderGeometry
              args={[
                data.barrelRadius,
                data.barrelRadius,
                data.barrelHeight,
                10,
              ]}
            />
            <meshStandardMaterial color={ZONE.palette.wood} roughness={1} />
          </mesh>
        }
      />
    </group>
  )
}

function WreckedCart({ distance }: { distance: number }) {
  const cart = ZONE.placeholders.cart
  const point = roadPointAt(distance / ROAD_LENGTH, { x: 0, z: 0 })
  const next = roadPointAt((distance + ZONE.road.sampleSpacing) / ROAD_LENGTH, {
    x: 0,
    z: 0,
  })
  const yaw = -Math.atan2(next.z - point.z, next.x - point.x)
  const ground = heightAt(point.x, point.z)
  const half = cart.bodySize.map((value) => value / 2) as [
    number,
    number,
    number,
  ]
  const wheelX = cart.bodySize[0] / 3
  // Only the artwork follows the two local gradients. Keep the original
  // fixed collider and the outer group's placement exactly as authored.
  const surface = (x: number, z: number) =>
    terrainSurfaceHeight(
      point.x + Math.cos(yaw) * x + Math.sin(yaw) * z,
      point.z - Math.sin(yaw) * x + Math.cos(yaw) * z,
    )
  const bank = Math.atan2(
    surface(0, -half[2]) - surface(0, half[2]),
    half[2] * 2,
  )
  const incline = Math.atan2(
    surface(wheelX, 0) - surface(-wheelX, 0),
    wheelX * 2,
  )

  return (
    <group
      name="wrecked-cart"
      position={[point.x, ground, point.z]}
      rotation={[0, yaw, 0]}
    >
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={half} position={[0, half[1], 0]} />
      </RigidBody>
      <group
        rotation={[bank, 0, incline]}
        position={[0, surface(0, 0) - ground, 0]}
      >
        <ModelSlot
          model="cart"
          fallback={
            <>
              <mesh castShadow receiveShadow position={[0, half[1], 0]}>
                <boxGeometry args={cart.bodySize} />
                <meshStandardMaterial color={ZONE.palette.wood} roughness={1} />
              </mesh>
              {[-1, 1].flatMap((xSign) =>
                [-1, 1].map((zSign) => (
                  <mesh
                    key={`${xSign}-${zSign}`}
                    castShadow
                    position={[
                      xSign * wheelX,
                      cart.wheelRadius,
                      zSign * half[2],
                    ]}
                    rotation={[Math.PI / 2, 0, 0]}
                  >
                    <cylinderGeometry
                      args={[
                        cart.wheelRadius,
                        cart.wheelRadius,
                        cart.wheelWidth,
                        10,
                      ]}
                    />
                    <meshStandardMaterial
                      color={ZONE.palette.wood}
                      roughness={1}
                    />
                  </mesh>
                )),
              )}
            </>
          }
        />
      </group>
    </group>
  )
}

function BrigandCamp() {
  const center = ZONE.locations.D.center
  const camp = ZONE.placeholders.camp
  const halfTent = camp.tentSize.map((value) => value / 2) as [
    number,
    number,
    number,
  ]
  const lookoutX = center[0] + camp.lookoutOffset[0]
  const lookoutZ = center[1] + camp.lookoutOffset[1]
  const lookoutGround = heightAt(lookoutX, lookoutZ)
  const fireX = center[0] + camp.fireOffset[0]
  const fireZ = center[1] + camp.fireOffset[1]
  const fireGround = heightAt(fireX, fireZ)

  return (
    <group name="location-d-brigand-camp">
      {camp.tentOffsets.map((offset, index) => {
        const x = center[0] + offset[0]
        const z = center[1] + offset[1]
        const y = heightAt(x, z)
        return (
          <CameraFadingCampBlocker
            key={index}
            halfExtents={halfTent}
            position={[x, y + halfTent[1], z]}
          >
            <ModelSlot
              model="tent"
              position={[x, y, z]}
              fallback={
                <mesh castShadow position={[0, halfTent[1], 0]}>
                  <boxGeometry args={camp.tentSize} />
                  <meshStandardMaterial
                    color={ZONE.palette.tent}
                    roughness={1}
                  />
                </mesh>
              }
            />
          </CameraFadingCampBlocker>
        )
      })}
      <ModelSlot
        model="campFire"
        position={[fireX, fireGround, fireZ]}
        fallback={
          <mesh position={[0, camp.fireRadius, 0]}>
            <coneGeometry args={[camp.fireRadius, camp.fireRadius * 2, 6]} />
            <meshStandardMaterial
              color={ZONE.palette.fire}
              emissive={ZONE.palette.fire}
              emissiveIntensity={1}
            />
          </mesh>
        }
      />
      <FirePresentation
        position={[fireX, fireGround, fireZ]}
        radius={camp.fireRadius}
        glowRange={camp.glowRange}
      />
      <CameraFadingCampBlocker
        halfExtents={[
          camp.lookoutSize[0] / 2,
          camp.lookoutSize[1] / 2,
          camp.lookoutSize[2] / 2,
        ]}
        position={[lookoutX, lookoutGround + camp.lookoutSize[1] / 2, lookoutZ]}
      >
        <ModelSlot
          model="lookout"
          position={[lookoutX, lookoutGround, lookoutZ]}
          fallback={
            <mesh castShadow position={[0, camp.lookoutSize[1] / 2, 0]}>
              <boxGeometry args={camp.lookoutSize} />
              <meshStandardMaterial color={ZONE.palette.wood} roughness={1} />
            </mesh>
          }
        />
      </CameraFadingCampBlocker>
    </group>
  )
}

function RuinShelf() {
  const ruin = ZONE.placeholders.ruin
  const center = ZONE.locations.E.center
  const ground = heightAt(center[0], center[1])

  return (
    <group name="location-e-ruin-shelf">
      {ruin.frameOffsets.map((offset, index) => {
        const framePosition: [number, number, number] = [
          center[0] + offset[0],
          ground + ruin.frameSize[1] / 2,
          center[1] + offset[1],
        ]
        return (
          <RigidBody key={index} type="fixed" colliders={false}>
            <CuboidCollider
              args={[
                ruin.frameSize[0] / 2,
                ruin.frameSize[1] / 2,
                ruin.frameSize[2] / 2,
              ]}
              position={framePosition}
            />
            <ModelSlot
              model="ruinFramePost"
              position={[
                framePosition[0],
                framePosition[1] - ruin.frameSize[1] / 2,
                framePosition[2],
              ]}
              fallback={
                <mesh castShadow position={[0, ruin.frameSize[1] / 2, 0]}>
                  <boxGeometry args={ruin.frameSize} />
                  <meshStandardMaterial
                    color={ZONE.palette.stone}
                    roughness={1}
                  />
                </mesh>
              }
            />
          </RigidBody>
        )
      })}
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider
          args={[
            ruin.lintelSize[0] / 2,
            ruin.lintelSize[1] / 2,
            ruin.lintelSize[2] / 2,
          ]}
          position={[
            center[0],
            ground + ruin.frameSize[1],
            center[1] + ruin.frameOffsets[2][1],
          ]}
        />
        <ModelSlot
          model="ruinLintel"
          position={[
            center[0],
            ground + ruin.frameSize[1],
            center[1] + ruin.frameOffsets[2][1],
          ]}
          fallback={
            <mesh castShadow>
              <boxGeometry args={ruin.lintelSize} />
              <meshStandardMaterial color={ZONE.palette.stone} roughness={1} />
            </mesh>
          }
        />
      </RigidBody>
    </group>
  )
}

export function Locations() {
  const railSamples = useMemo(sampleCliffRail, [])
  const rail = useMemo(() => buildRail(railSamples), [railSamples])

  useFrame(({ clock }) => {
    const ropeAttribute = rail.rope.geometry.getAttribute(
      'position',
    ) as BufferAttribute
    const ropePositions = ropeAttribute.array as Float32Array
    const basePositions = rail.ropeBasePositions
    const elapsed = clock.elapsedTime
    for (let offset = 0; offset < ropePositions.length; offset += 3) {
      const phase =
        basePositions[offset] * 0.061 + basePositions[offset + 2] * 0.047
      const sway =
        Math.sin(elapsed * VISUALS.rail.swaySpeed + phase) *
        VISUALS.rail.swayMeters
      ropePositions[offset] = basePositions[offset] + sway * 0.35
      ropePositions[offset + 1] = basePositions[offset + 1] + sway
      ropePositions[offset + 2] = basePositions[offset + 2] - sway * 0.22
    }
    ropeAttribute.needsUpdate = true
  })

  useEffect(
    () => () => {
      rail.posts.geometry.dispose()
      ;(rail.posts.material as MeshStandardMaterial).dispose()
      rail.rope.geometry.dispose()
      ;(rail.rope.material as LineBasicMaterial).dispose()
    },
    [rail],
  )

  return (
    <>
      <Waystation />
      {ZONE.road.wreckDistances.map((distance) => (
        <WreckedCart key={distance} distance={distance} />
      ))}
      <group name="location-c-cliff-path-rail">
        <RopeRailPosts
          samples={railSamples}
          fallback={<primitive object={rail.posts} />}
        />
        <primitive object={rail.rope} />
        <RigidBody type="fixed" colliders={false}>
          {railSamples.map((sample, index) => (
            <CuboidCollider
              key={`post-${index}`}
              args={[
                ZONE.placeholders.cliffRail.postRadius,
                ZONE.placeholders.cliffRail.postHeight / 2,
                ZONE.placeholders.cliffRail.postRadius,
              ]}
              position={[
                sample.x,
                sample.y + ZONE.placeholders.cliffRail.postHeight / 2,
                sample.z,
              ]}
            />
          ))}
          {railSamples.slice(0, -1).map((sample, index) => {
            const next = railSamples[index + 1]
            const dx = next.x - sample.x
            const dz = next.z - sample.z
            const length = Math.hypot(dx, dz)
            return (
              <CuboidCollider
                key={`rope-${index}`}
                args={[
                  length / 2,
                  ZONE.placeholders.cliffRail.postRadius,
                  ZONE.placeholders.cliffRail.postRadius,
                ]}
                position={[
                  (sample.x + next.x) / 2,
                  (sample.y + next.y) / 2 +
                    ZONE.placeholders.cliffRail.ropeHeight,
                  (sample.z + next.z) / 2,
                ]}
                rotation={[0, -Math.atan2(dz, dx), 0]}
              />
            )
          })}
        </RigidBody>
      </group>
      <BrigandCamp />
      <RuinShelf />
    </>
  )
}
