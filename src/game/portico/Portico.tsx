import { useFrame } from '@react-three/fiber'
import {
  BallCollider,
  CuboidCollider,
  RigidBody,
  useBeforePhysicsStep,
  type RapierCollider,
} from '@react-three/rapier'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Frustum,
  Matrix4,
  ShaderMaterial,
  Vector3,
  type Group,
} from 'three'
import { FEEL } from '../../data/feel'
import { PLAYER } from '../../data/player'
import { ZONE } from '../../data/zone'
import { ModelSlot } from '../models/ModelSlot'
import { emitPorticoEdgeParticle } from '../feel/presentationRuntime'
import {
  registerCameraExcludedCollider,
  unregisterCameraExcludedCollider,
} from '../player/cameraCollisionRegistry'
import { getPausableDelta } from '../pause/pauseRuntime'
import { getSettingsRuntimeSnapshot } from '../settings/settingsRuntime'
import { playerStore } from '../player/playerStore'
import {
  createCrossingResult,
  createCrossingState,
  stepCrossing,
  type CrossingInput,
  type CrossingResult,
  type CrossingState,
} from './crossing'
import {
  dispatchPorticoCrossing,
  isKeyUsePositionNearby,
  mapPorticoCrossingDirection,
  setKeyUseNearby,
  setKeyUseNearbyTransient,
  setPorticoScreenInView,
  toRippleUvPerSecond,
  type PorticoDirection,
} from './porticoRuntime'

const vertexShader = `
  varying vec2 vUv;
  varying float vParallax;
  void main() {
    vUv = uv;
    // Project the front corner of the nearer post into screen-plane space.
    // The stone otherwise hides the bright seam when approached at an angle.
    vec3 eye = (cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz) * mat3(modelMatrix);
    vParallax = clamp(eye.x / max(0.1, abs(eye.z)), -1.5, 1.5);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uEdgeColor;
  uniform float uSoftEdge;
  uniform float uRippleSpeed;
  uniform float uVerticalFrequency;
  uniform float uHorizontalPhase;
  uniform float uBodyBase;
  uniform float uBodyAmplitude;
  uniform float uEdgeWeight;
  uniform float uEdgeBrightness;
  uniform float uFilamentBrightness;
  uniform float uPillarInset;
  varying float vParallax;
  varying vec2 vUv;

  void main() {
    // The logical screen spans pillar centers. Light the visible inner
    // faces, not the portion of the plane hidden inside the stone.
    float edgeDistance = min(vUv.x + uPillarInset * min(0.0, vParallax),
      1.0 - vUv.x - uPillarInset * max(0.0, vParallax)) - uPillarInset;
    float edge = 1.0 - smoothstep(0.0, uSoftEdge, edgeDistance);
    float ripple = 0.5 + 0.5 * sin(
      (vUv.y - uTime * uRippleSpeed) * uVerticalFrequency +
      vUv.x * uHorizontalPhase
    );
    float crossRipple = 0.5 + 0.5 * sin(
      (vUv.y + uTime * uRippleSpeed * 0.55) * uVerticalFrequency * 0.63 -
      vUv.x * uHorizontalPhase * 1.7
    );
    float filament = pow(max(0.0, sin(
      vUv.y * uVerticalFrequency * 0.23 +
      vUv.x * 19.0 + crossRipple * 1.3 -
      uTime * uRippleSpeed * 4.0
    )), 9.0);
    float body = uBodyBase +
      (ripple * 0.68 + crossRipple * 0.32) * uBodyAmplitude;
    float alpha = uOpacity * min(
      1.0,
      edge * uEdgeWeight + body + filament * 0.075
    );
    float brightness =
      1.0 + edge * uEdgeBrightness + filament * uFilamentBrightness;
    float glow = exp(-abs(edgeDistance - 0.012) * 125.0);
    vec3 tint = mix(vec3(0.40, 0.88, 1.0), uEdgeColor, edge + glow * 0.2);
    gl_FragColor = vec4(tint * (brightness + glow * 5.0), alpha);
  }
`

export type PorticoCrossingSample = CrossingInput

export type PorticoProps = {
  readonly kind: 'zone' | 'hollow'
  readonly center: readonly [number, number, number]
  readonly normal: readonly [number, number, number]
  readonly active: boolean
  readonly keyUseEnabled?: boolean
  readonly onValidCrossing?: (direction: PorticoDirection) => void
}

function registerSensor(collider: RapierCollider | null): (() => void) | void {
  if (!collider) return
  registerCameraExcludedCollider(collider.handle)
  return () => unregisterCameraExcludedCollider(collider.handle)
}

export function Portico({
  kind,
  center,
  normal,
  active,
  keyUseEnabled = false,
  onValidCrossing,
}: PorticoProps) {
  const root = useRef<Group>(null)
  const material = useRef<ShaderMaterial>(null)
  const keySensor = useRef<RapierCollider>(null)
  const frontSensor = useRef<RapierCollider>(null)
  const backSensor = useRef<RapierCollider>(null)
  const callback = useRef(onValidCrossing)
  const crossingState = useRef<CrossingState>(createCrossingState())
  const crossingResult = useRef<CrossingResult>(createCrossingResult())
  const crossingInput = useRef<PorticoCrossingSample>({
    minimumAlongNormal: 0,
    maximumAlongNormal: 0,
    withinOpening: false,
  })
  const fade = useRef(active ? 1 : 0)
  const edgeParticleAccumulator = useRef(0)
  const edgeParticleSequence = useRef(0)
  const keyNearby = useRef(false)
  const viewProjection = useMemo(
    () => (import.meta.env.DEV ? new Matrix4() : null),
    [],
  )
  const viewFrustum = useMemo(
    () => (import.meta.env.DEV ? new Frustum() : null),
    [],
  )
  const screenPoint = useMemo(
    () => (import.meta.env.DEV ? new Vector3() : null),
    [],
  )

  const normalLength = Math.max(
    Number.EPSILON,
    Math.hypot(normal[0], normal[2]),
  )
  const normalX = normal[0] / normalLength
  const normalZ = normal[2] / normalLength
  const lateralX = -normalZ
  const lateralZ = normalX
  const yaw = Math.atan2(normalX, normalZ)
  const pillarHalfWidth = ZONE.placeholders.ruin.pillarSize[0] / 2
  const pillarHalfHeight = ZONE.portico.pillarHeight / 2
  const pillarHalfDepth = ZONE.placeholders.ruin.pillarSize[2] / 2
  const openingHalfWidth = ZONE.portico.screenWidth / 2 - PLAYER.collider.radius

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uEdgeColor: { value: new Color(ZONE.portico.shimmer.edgeColor) },
      uSoftEdge: {
        value: ZONE.portico.shimmer.softEdgeWidth / ZONE.portico.screenWidth,
      },
      uRippleSpeed: {
        value: toRippleUvPerSecond(
          ZONE.portico.shimmer.rippleSpeed,
          ZONE.portico.screenHeight,
        ),
      },
      uVerticalFrequency: {
        value: ZONE.portico.shimmer.verticalFrequency,
      },
      uHorizontalPhase: { value: ZONE.portico.shimmer.horizontalPhase },
      uBodyBase: { value: ZONE.portico.shimmer.bodyBase },
      uBodyAmplitude: { value: ZONE.portico.shimmer.bodyAmplitude },
      uEdgeWeight: { value: ZONE.portico.shimmer.edgeWeight },
      uPillarInset: { value: pillarHalfWidth / ZONE.portico.screenWidth },
      uEdgeBrightness: {
        value: FEEL.presentation.portico.edgeBrightness,
      },
      uFilamentBrightness: {
        value: FEEL.presentation.portico.filamentBrightness,
      },
    }),
    [pillarHalfWidth],
  )

  useEffect(() => {
    callback.current = onValidCrossing
  }, [onValidCrossing])

  useEffect(() => {
    const unregisterKey = registerSensor(keySensor.current)
    const unregisterFront = registerSensor(frontSensor.current)
    const unregisterBack = registerSensor(backSensor.current)
    return () => {
      unregisterKey?.()
      unregisterFront?.()
      unregisterBack?.()
      if (kind === 'zone') {
        setKeyUseNearby(false)
        setKeyUseNearbyTransient(false)
        setPorticoScreenInView(false)
      }
    }
  }, [keyUseEnabled, kind])

  useEffect(() => {
    if (active) return
    crossingState.current = createCrossingState()
    crossingResult.current = createCrossingResult()
  }, [active])

  useBeforePhysicsStep(() => {
    if (!active) return
    const player = playerStore.getState().position
    const offsetX = player.x - center[0]
    const offsetZ = player.z - center[2]
    const alongNormal = offsetX * normalX + offsetZ * normalZ
    const lateral = Math.abs(offsetX * lateralX + offsetZ * lateralZ)
    const capsuleHalfHeight =
      PLAYER.collider.halfHeight + PLAYER.collider.radius
    const playerBottom = player.y - capsuleHalfHeight
    const playerTop = player.y + capsuleHalfHeight
    const withinHeight =
      playerBottom <= center[1] + ZONE.portico.screenHeight &&
      playerTop >= center[1]
    const input = crossingInput.current
    input.minimumAlongNormal = alongNormal - PLAYER.collider.radius
    input.maximumAlongNormal = alongNormal + PLAYER.collider.radius
    input.withinOpening = lateral <= openingHalfWidth && withinHeight
    const result = stepCrossing(
      crossingState.current,
      input,
      ZONE.portico.triggerOffset,
      crossingResult.current,
    )
    if (result.status !== 'valid' || result.direction === null) return
    const direction = mapPorticoCrossingDirection(kind, result.direction)
    if (callback.current) callback.current(direction)
    else dispatchPorticoCrossing(direction)
  })

  useFrame(({ camera }, rawDelta) => {
    const delta = getPausableDelta(rawDelta)
    const settings = getSettingsRuntimeSnapshot()
    const shader = material.current
    if (shader) {
      shader.uniforms.uRippleSpeed.value =
        toRippleUvPerSecond(
          ZONE.portico.shimmer.rippleSpeed,
          ZONE.portico.screenHeight,
        ) *
        (settings.reduceMotion ? FEEL.reduceMotion.shimmerSpeedMultiplier : 1)
      shader.uniforms.uTime.value += delta
      const target = active ? 1 : 0
      const step = delta / ZONE.portico.shimmer.fadeSeconds
      fade.current =
        target > fade.current
          ? Math.min(target, fade.current + step)
          : Math.max(target, fade.current - step)
      shader.uniforms.uOpacity.value =
        fade.current * ZONE.portico.shimmer.opacity
    }

    if (active && fade.current > 0) {
      const interval =
        FEEL.presentation.portico.edgeParticleIntervalSeconds[
          settings.quality
        ] * (settings.reduceMotion ? 2 : 1)
      edgeParticleAccumulator.current += delta
      while (edgeParticleAccumulator.current >= interval) {
        edgeParticleAccumulator.current -= interval
        edgeParticleSequence.current += 1
        const sequence = edgeParticleSequence.current
        const verticalPhase = (sequence * 0.61803398875) % 1
        const side = sequence % 2 === 0 ? -1 : 1
        const lateralOffset =
          side * (ZONE.portico.screenWidth * 0.5 - pillarHalfWidth - 0.065)
        emitPorticoEdgeParticle(
          center[0] + lateralX * lateralOffset + normalX * 0.02,
          center[1] + 0.08 + verticalPhase * (ZONE.portico.screenHeight - 0.16),
          center[2] + lateralZ * lateralOffset + normalZ * 0.02,
        )
      }
    } else edgeParticleAccumulator.current = 0

    if (
      import.meta.env.DEV &&
      kind === 'zone' &&
      viewProjection &&
      viewFrustum &&
      screenPoint
    ) {
      viewProjection.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      )
      viewFrustum.setFromProjectionMatrix(viewProjection)
      screenPoint.set(
        center[0],
        center[1] + ZONE.portico.screenHeight / 2,
        center[2],
      )
      const cameraOffsetX = camera.position.x - center[0]
      const cameraOffsetZ = camera.position.z - center[2]
      const horizontalDistance = Math.max(
        Number.EPSILON,
        Math.hypot(cameraOffsetX, cameraOffsetZ),
      )
      const normalDot = Math.abs(
        (cameraOffsetX * normalX + cameraOffsetZ * normalZ) /
          horizontalDistance,
      )
      setPorticoScreenInView(
        active &&
          normalDot >= ZONE.portico.shimmer.measuredViewNormalDot &&
          viewFrustum.containsPoint(screenPoint),
      )
    }

    if (!keyUseEnabled || kind !== 'zone') return
    const player = playerStore.getState().position
    const nearby = isKeyUsePositionNearby(
      player.x,
      player.z,
      center[0],
      center[2],
      normalX,
      normalZ,
      ZONE.portico.keyUseRadius,
    )
    if (nearby === keyNearby.current) return
    keyNearby.current = nearby
    setKeyUseNearby(nearby)
  })

  return (
    <group ref={root} name={`${kind}-portico`}>
      <RigidBody type="fixed" colliders={false}>
        {[-1, 1].map((side) => {
          const offset = (side * ZONE.portico.pillarSpacing) / 2
          return (
            <CuboidCollider
              key={side}
              args={[pillarHalfWidth, pillarHalfHeight, pillarHalfDepth]}
              position={[
                center[0] + lateralX * offset,
                center[1] + pillarHalfHeight,
                center[2] + lateralZ * offset,
              ]}
              rotation={[0, yaw, 0]}
            />
          )
        })}
      </RigidBody>
      {[-1, 1].map((side) => {
        const offset = (side * ZONE.portico.pillarSpacing) / 2
        return (
          <ModelSlot
            key={side}
            model="porticoPillar"
            position={[
              center[0] + lateralX * offset,
              center[1],
              center[2] + lateralZ * offset,
            ]}
            rotation={[0, yaw, 0]}
            fallback={
              <mesh
                castShadow
                receiveShadow
                position={[0, pillarHalfHeight, 0]}
              >
                <boxGeometry args={ZONE.placeholders.ruin.pillarSize} />
                <meshStandardMaterial
                  color={ZONE.palette.stone}
                  roughness={1}
                />
              </mesh>
            }
          />
        )
      })}

      <mesh
        visible={active || fade.current > 0}
        position={[
          center[0],
          center[1] + ZONE.portico.screenHeight / 2,
          center[2],
        ]}
        rotation={[0, yaw, 0]}
      >
        <planeGeometry
          args={[ZONE.portico.screenWidth, ZONE.portico.screenHeight]}
        />
        <shaderMaterial
          ref={material}
          uniforms={uniforms}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          transparent
          depthWrite={false}
          side={DoubleSide}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      <RigidBody type="fixed" colliders={false}>
        {keyUseEnabled && kind === 'zone' && (
          <BallCollider
            ref={keySensor}
            args={[ZONE.portico.keyUseRadius]}
            position={[
              center[0] + normalX * ZONE.portico.keyUseRadius * 0.5,
              center[1] + PLAYER.collider.halfHeight,
              center[2] + normalZ * ZONE.portico.keyUseRadius * 0.5,
            ]}
            sensor
          />
        )}
        <CuboidCollider
          ref={frontSensor}
          args={[
            ZONE.portico.screenWidth / 2,
            ZONE.portico.screenHeight / 2,
            ZONE.portico.triggerDepth / 2,
          ]}
          position={[
            center[0] - normalX * ZONE.portico.triggerOffset,
            center[1] + ZONE.portico.screenHeight / 2,
            center[2] - normalZ * ZONE.portico.triggerOffset,
          ]}
          rotation={[0, yaw, 0]}
          sensor
        />
        <CuboidCollider
          ref={backSensor}
          args={[
            ZONE.portico.screenWidth / 2,
            ZONE.portico.screenHeight / 2,
            ZONE.portico.triggerDepth / 2,
          ]}
          position={[
            center[0] + normalX * ZONE.portico.triggerOffset,
            center[1] + ZONE.portico.screenHeight / 2,
            center[2] + normalZ * ZONE.portico.triggerOffset,
          ]}
          rotation={[0, yaw, 0]}
          sensor
        />
      </RigidBody>
    </group>
  )
}
