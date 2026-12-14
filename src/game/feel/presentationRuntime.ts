import type { Object3D } from 'three'
import { FEEL } from '../../data/feel'
import type { QualityLevel } from '../../data/zone'
import { getSettingsRuntimeSnapshot } from '../settings/settingsRuntime'

const capacity = FEEL.presentation.particles.capacity
const positions = new Float32Array(capacity * 3)
const colors = new Float32Array(capacity * 3)
const sizes = new Float32Array(capacity)
const opacities = new Float32Array(capacity)
const glows = new Float32Array(capacity)
const velocityX = new Float32Array(capacity)
const velocityY = new Float32Array(capacity)
const velocityZ = new Float32Array(capacity)
const remainingSeconds = new Float32Array(capacity)
const lifetimeSeconds = new Float32Array(capacity)
const baseSize = new Float32Array(capacity)
const baseOpacity = new Float32Array(capacity)
const gravity = new Float32Array(capacity)
const drag = new Float32Array(capacity)
const expansion = new Float32Array(capacity)

const buffers = { positions, colors, sizes, opacities, glows, capacity }
let particleCursor = 0
let randomState = 0x7a91c3d5
let renderHitStopRemaining = 0
let runFovActive = false
export let heldPose: Object3D | undefined

export function setHeldPose(node: Object3D | undefined): void {
  heldPose = node
}
let cordTrailElapsed = 0
let cordTrailInitialized = false
let previousCordX = 0
let previousCordY = 0
let previousCordZ = 0

function randomUnit(): number {
  randomState ^= randomState << 13
  randomState ^= randomState >>> 17
  randomState ^= randomState << 5
  return (randomState >>> 0) / 4_294_967_296
}

function randomSigned(): number {
  return randomUnit() * 2 - 1
}

function qualityScale(): number {
  const settings = getSettingsRuntimeSnapshot()
  const scale = FEEL.presentation.particles.qualityScale[settings.quality]
  return settings.reduceMotion ? scale * 0.6 : scale
}

function scaledCount(base: number): number {
  return Math.max(1, Math.round(base * qualityScale()))
}

function spawnParticle(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  red: number,
  green: number,
  blue: number,
  size: number,
  opacity: number,
  glow: number,
  life: number,
  gravityPerSecond: number,
  dragPerSecond: number,
  sizeExpansion: number,
): void {
  const index = particleCursor
  particleCursor = (particleCursor + 1) % capacity
  const offset = index * 3
  positions[offset] = x
  positions[offset + 1] = y
  positions[offset + 2] = z
  colors[offset] = red
  colors[offset + 1] = green
  colors[offset + 2] = blue
  velocityX[index] = vx
  velocityY[index] = vy
  velocityZ[index] = vz
  remainingSeconds[index] = life
  lifetimeSeconds[index] = life
  baseSize[index] = size
  sizes[index] = size
  baseOpacity[index] = opacity
  opacities[index] = opacity
  glows[index] = glow
  gravity[index] = gravityPerSecond
  drag[index] = dragPerSecond
  expansion[index] = sizeExpansion
}

export function getPresentationParticleBuffers() {
  return buffers
}

export function emitFootstepDust(
  x: number,
  y: number,
  z: number,
  running: boolean,
): void {
  const count = scaledCount(
    FEEL.presentation.particles.footstepCount * (running ? 1.25 : 1),
  )
  for (let index = 0; index < count; index += 1) {
    const angle = randomUnit() * Math.PI * 2
    const speed = 0.18 + randomUnit() * (running ? 0.55 : 0.32)
    spawnParticle(
      x + randomSigned() * 0.12,
      y + 0.025 + randomUnit() * 0.035,
      z + randomSigned() * 0.12,
      Math.cos(angle) * speed,
      0.08 + randomUnit() * 0.2,
      Math.sin(angle) * speed,
      0.47 + randomUnit() * 0.08,
      0.4 + randomUnit() * 0.06,
      0.29 + randomUnit() * 0.04,
      0.055 + randomUnit() * 0.05,
      0.38,
      0,
      0.32 + randomUnit() * 0.2,
      0.12,
      2.8,
      0.65,
    )
  }
}

export function emitDodgeDust(
  x: number,
  y: number,
  z: number,
  directionX: number,
  directionZ: number,
): void {
  const count = scaledCount(FEEL.presentation.particles.dodgeCount)
  for (let index = 0; index < count; index += 1) {
    const side = randomSigned()
    const speed = 0.5 + randomUnit() * 1.05
    spawnParticle(
      x + randomSigned() * 0.24,
      y + 0.03 + randomUnit() * 0.05,
      z + randomSigned() * 0.24,
      -directionX * speed + directionZ * side * 0.55,
      0.12 + randomUnit() * 0.34,
      -directionZ * speed - directionX * side * 0.55,
      0.5 + randomUnit() * 0.08,
      0.42 + randomUnit() * 0.07,
      0.3 + randomUnit() * 0.05,
      0.07 + randomUnit() * 0.075,
      0.44,
      0,
      0.42 + randomUnit() * 0.28,
      0.15,
      2.5,
      0.8,
    )
  }
}

export function emitHitSparks(
  x: number,
  y: number,
  z: number,
  blocked: boolean,
  heavy: boolean,
): void {
  const baseCount =
    FEEL.presentation.particles.hitSparkCount * (heavy ? 1.25 : 1)
  const count = scaledCount(baseCount)
  for (let index = 0; index < count; index += 1) {
    const angle = randomUnit() * Math.PI * 2
    const horizontalSpeed = 0.7 + randomUnit() * 2.2
    const warmth = blocked ? 1 : randomUnit()
    spawnParticle(
      x + randomSigned() * 0.08,
      y + randomSigned() * 0.1,
      z + randomSigned() * 0.08,
      Math.cos(angle) * horizontalSpeed,
      0.35 + randomUnit() * 2.4,
      Math.sin(angle) * horizontalSpeed,
      1.8 + warmth * 0.8,
      blocked ? 1.15 : 0.72 + warmth * 0.32,
      blocked ? 0.3 : 0.22,
      0.024 + randomUnit() * 0.026,
      0.9,
      1.5,
      0.14 + randomUnit() * 0.16,
      5.5,
      0.7,
      -0.1,
    )
  }
}

export function emitCordTrail(
  x: number,
  y: number,
  z: number,
  deltaSeconds: number,
  energized: boolean,
): void {
  const delta = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0
  if (!cordTrailInitialized) {
    cordTrailInitialized = true
    previousCordX = x
    previousCordY = y
    previousCordZ = z
    cordTrailElapsed = 0
    return
  }
  cordTrailElapsed += delta
  const quality = getSettingsRuntimeSnapshot().quality as QualityLevel
  const interval = FEEL.presentation.particles.cordTrailIntervalSeconds[quality]
  const movedSquared =
    (x - previousCordX) ** 2 +
    (y - previousCordY) ** 2 +
    (z - previousCordZ) ** 2
  if (cordTrailElapsed < interval || movedSquared < 0.0025) return
  cordTrailElapsed %= interval
  previousCordX = x
  previousCordY = y
  previousCordZ = z
  spawnParticle(
    x + randomSigned() * 0.025,
    y + randomSigned() * 0.025,
    z + randomSigned() * 0.025,
    randomSigned() * 0.08,
    0.04 + randomUnit() * 0.08,
    randomSigned() * 0.08,
    energized ? 2.2 : 0.82,
    energized ? 1.25 : 0.58,
    energized ? 0.42 : 0.28,
    energized ? 0.055 : 0.04,
    energized ? 0.8 : 0.55,
    energized ? 1.3 : 0.35,
    0.18 + randomUnit() * 0.14,
    0.08,
    2.2,
    0.15,
  )
}

export function resetCordTrail(): void {
  cordTrailInitialized = false
  cordTrailElapsed = 0
}

export function emitPorticoEdgeParticle(x: number, y: number, z: number): void {
  spawnParticle(
    x + randomSigned() * 0.035,
    y,
    z + randomSigned() * 0.035,
    randomSigned() * 0.035,
    0.12 + randomUnit() * 0.16,
    randomSigned() * 0.035,
    1.9,
    2.15,
    1.82,
    0.035 + randomUnit() * 0.035,
    0.68,
    1.45,
    0.45 + randomUnit() * 0.35,
    -0.02,
    0.8,
    0.1,
  )
}

export function triggerRenderPoseHitStop(heavy: boolean): void {
  if (getSettingsRuntimeSnapshot().reduceMotion) return
  const duration = heavy
    ? FEEL.presentation.hitStop.heavySeconds
    : FEEL.presentation.hitStop.lightSeconds
  renderHitStopRemaining = Math.max(renderHitStopRemaining, duration)
}

export function visualAnimationDelta(deltaSeconds: number): number {
  return renderHitStopRemaining > 0 ? 0 : deltaSeconds
}

export function setRunFovActive(active: boolean): void {
  runFovActive = active
}

export function isRunFovActive(): boolean {
  return runFovActive
}

export function stepPresentationRuntime(deltaSeconds: number): void {
  const delta = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0
  renderHitStopRemaining = Math.max(0, renderHitStopRemaining - delta)
  if (delta === 0) return
  for (let index = 0; index < capacity; index += 1) {
    const remaining = remainingSeconds[index]
    if (remaining <= 0) continue
    const nextRemaining = Math.max(0, remaining - delta)
    remainingSeconds[index] = nextRemaining
    if (nextRemaining === 0) {
      sizes[index] = 0
      opacities[index] = 0
      continue
    }
    const damping = Math.exp(-drag[index] * delta)
    velocityX[index] *= damping
    velocityY[index] = velocityY[index] * damping - gravity[index] * delta
    velocityZ[index] *= damping
    const offset = index * 3
    positions[offset] += velocityX[index] * delta
    positions[offset + 1] += velocityY[index] * delta
    positions[offset + 2] += velocityZ[index] * delta
    const progress = 1 - nextRemaining / lifetimeSeconds[index]
    sizes[index] = baseSize[index] * (1 + expansion[index] * progress)
    const fade = Math.min(1, (nextRemaining / lifetimeSeconds[index]) * 3)
    opacities[index] = baseOpacity[index] * fade
  }
}

export function resetPresentationRuntime(): void {
  remainingSeconds.fill(0)
  sizes.fill(0)
  opacities.fill(0)
  glows.fill(0)
  renderHitStopRemaining = 0
  runFovActive = false
  resetCordTrail()
}
