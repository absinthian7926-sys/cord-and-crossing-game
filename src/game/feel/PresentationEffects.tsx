import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  NormalBlending,
  ShaderMaterial,
} from 'three'
import { getPausableDelta } from '../pause/pauseRuntime'
import {
  getPresentationParticleBuffers,
  resetPresentationRuntime,
  stepPresentationRuntime,
} from './presentationRuntime'

const vertexShader = `
  attribute float aSize;
  attribute float aOpacity;
  attribute float aGlow;
  attribute vec3 aParticleColor;
  varying float vOpacity;
  varying float vGlow;
  varying vec3 vParticleColor;

  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = clamp(
      aSize * 240.0 / max(1.0, -viewPosition.z),
      0.0,
      24.0
    );
    vOpacity = aOpacity;
    vGlow = aGlow;
    vParticleColor = aParticleColor;
  }
`

const fragmentShader = `
  varying float vOpacity;
  varying float vGlow;
  varying vec3 vParticleColor;

  void main() {
    float distanceFromCenter = distance(gl_PointCoord, vec2(0.5));
    float softCircle = 1.0 - smoothstep(0.18, 0.5, distanceFromCenter);
    float alpha = vOpacity * softCircle;
    if (alpha <= 0.003) discard;
    vec3 color = vParticleColor * (1.0 + vGlow);
    gl_FragColor = vec4(color, alpha);
  }
`

export function PresentationEffects() {
  const particleBuffers = getPresentationParticleBuffers()
  const geometry = useMemo(() => {
    const result = new BufferGeometry()
    result.setAttribute(
      'position',
      new BufferAttribute(particleBuffers.positions, 3).setUsage(
        DynamicDrawUsage,
      ),
    )
    result.setAttribute(
      'aParticleColor',
      new BufferAttribute(particleBuffers.colors, 3).setUsage(DynamicDrawUsage),
    )
    result.setAttribute(
      'aSize',
      new BufferAttribute(particleBuffers.sizes, 1).setUsage(DynamicDrawUsage),
    )
    result.setAttribute(
      'aOpacity',
      new BufferAttribute(particleBuffers.opacities, 1).setUsage(
        DynamicDrawUsage,
      ),
    )
    result.setAttribute(
      'aGlow',
      new BufferAttribute(particleBuffers.glows, 1).setUsage(DynamicDrawUsage),
    )
    result.setDrawRange(0, particleBuffers.capacity)
    return result
  }, [particleBuffers])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: NormalBlending,
        toneMapped: false,
      }),
    [],
  )

  useEffect(
    () => () => {
      resetPresentationRuntime()
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((_, rawDeltaSeconds) => {
    stepPresentationRuntime(getPausableDelta(rawDeltaSeconds))
    geometry.getAttribute('position').needsUpdate = true
    geometry.getAttribute('aParticleColor').needsUpdate = true
    geometry.getAttribute('aSize').needsUpdate = true
    geometry.getAttribute('aOpacity').needsUpdate = true
    geometry.getAttribute('aGlow').needsUpdate = true
  })

  return (
    <points
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={20}
    />
  )
}
