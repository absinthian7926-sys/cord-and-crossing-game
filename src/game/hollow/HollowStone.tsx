import { useFrame } from '@react-three/fiber'
import {
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  BackSide,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  RedFormat,
  RepeatWrapping,
  Vector3,
  type Material,
} from 'three'
import { HOLLOW_VISUALS } from '../../data/hollowVisuals'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { playerStore } from '../player/playerStore'
import {
  getSettingsRuntimeSnapshot,
  subscribeSettingsRuntime,
} from '../settings/settingsRuntime'

const { light, fog, sky, stone, cliffs } = HOLLOW_VISUALS

function stoneRandom() {
  let state: number = stone.seed
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// A single local noise tile supplies both the broad veins and the fine grain.
// Project in metres so the narrow gate shoulders and long walls share a scale.
function createStoneNoise() {
  const random = stoneRandom()
  const data = new Uint8Array(stone.noiseSize ** 2)
  for (let i = 0; i < data.length; i++) data[i] = random() * 256
  const noise = new DataTexture(
    data,
    stone.noiseSize,
    stone.noiseSize,
    RedFormat,
  )
  noise.wrapS = noise.wrapT = RepeatWrapping
  noise.magFilter = LinearFilter
  noise.minFilter = LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.needsUpdate = true
  return noise
}

const stoneFragment = /* glsl */ `
  vec2 p = vStone.xy;
  float wash = grain(p * vec2(0.19, 0.36));
  float streak = grain(p * vec2(1.1, 3.3));
  float grit = grain(p * 25.0);
  float relief = wash * 0.72 + streak * 0.21 + grit * 0.07;
  vec2 fracture = mat2(0.7, 0.37, -0.2, 1.05) * p;
  float seam = abs(grain(fracture + 0.28 * relief) - 0.48);
  float width = max(0.012, fwidth(seam));
  float crack = 1.0 - smoothstep(0.0, width, seam);
  float lip = 1.0 - smoothstep(0.0, width, abs(seam - 0.037));
  float detail = (1.0 - smoothstep(0.015, 0.09, width)) * smoothstep(0.2, 0.65, wash);
  diffuseColor.rgb *= 0.58 + 0.69 * relief + 0.19 * grit;
  diffuseColor.rgb *= 1.0 + (lip * 0.2 - crack * 0.59) * detail;
  diffuseColor.rgb *= mix(vec3(0.7, 0.87, 0.93), vec3(1.15, 1.06, 0.92), relief);
  diffuseColor.rgb *= 0.67 + 0.33 * smoothstep(0.0, 1.25, vStone.z);
`

type StoneSurfaces = {
  floor: MeshStandardMaterial
  wall: MeshStandardMaterial
}

function useHollowStone(): StoneSurfaces {
  const materials = useMemo(() => {
    const noise = createStoneNoise()
    const compile: Material['onBeforeCompile'] = (shader) => {
      shader.uniforms.stoneNoise = { value: noise }
      shader.vertexShader =
        'varying vec3 vStone;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        vec3 p = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vStone = abs((mat3(modelMatrix) * normal).y) > 0.5
          ? vec3(p.xz, 2.0) : vec3(p.x + p.z, p.y, p.y);`,
        )
      shader.fragmentShader =
        `
        varying vec3 vStone;
        uniform sampler2D stoneNoise;
        float grain(vec2 p) { return texture2D(stoneNoise, p / ${stone.noiseSize.toFixed(1)}).r; }
        ` +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          stoneFragment,
        )
    }
    const material = (color: string) => {
      const result = new MeshStandardMaterial({
        color,
        roughness: ZONE.hollow.presentation.roughness,
      })
      result.onBeforeCompile = compile
      return result
    }
    return { floor: material(stone.floor), wall: material(stone.wall), noise }
  }, [])
  useEffect(
    () => () => {
      materials.floor.dispose()
      materials.wall.dispose()
      materials.noise.dispose()
    },
    [materials],
  )
  return materials
}

// All three receding ridges use the same broken, sloping rock profile.
// Only the tops change height. The base stays behind the perimeter collider.
function createRidges() {
  const random = stoneRandom()
  const half = ZONE.hollow.size / 2
  const geometry = new CylinderGeometry(0.68, 1, 1, 7, 2)
  const vertices = geometry.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    const z = vertices.getZ(i)
    const y = vertices.getY(i) + 0.5
    vertices.setY(i, y * (1 + 0.24 * x - 0.1 * z + 0.12 * x * z))
    vertices.setX(i, x + y * y * 0.19)
  }
  geometry.computeVertexNormals()
  const count = cliffs.reduce((sum, layer) => sum + layer.countPerSide * 4, 0)
  const mesh = new InstancedMesh(
    geometry,
    new MeshStandardMaterial({ flatShading: true, roughness: 1 }),
    count,
  )
  const matrix = new Matrix4()
  const scale = new Vector3()
  const color = new Color()
  let index = 0
  for (const layer of cliffs) {
    const span = ZONE.hollow.size + 2 * (layer.setback + layer.radius)
    for (let side = 0; side < 4; side++) {
      const sign = side < 2 ? 1 : -1
      for (let i = 0; i < layer.countPerSide; i++) {
        const along = ((i + random() * 0.5) / layer.countPerSide - 0.5) * span
        const radius = layer.radius * (0.8 + random() * 0.5)
        const across = sign * (half + layer.setback + radius - 0.5)
        const height =
          layer.height *
          (0.88 + 0.25 * Math.sin(along * 0.19 + side) + random() * 0.6)
        matrix
          .makeRotationY(random() * Math.PI * 2)
          .scale(scale.set(radius, height, radius))
        matrix.setPosition(
          side % 2 ? along : across,
          -1,
          side % 2 ? across : along,
        )
        mesh.setMatrixAt(index, matrix)
        mesh.setColorAt(
          index,
          color.set(layer.color).multiplyScalar(0.68 + random() * 0.58),
        )
        index++
      }
    }
  }
  mesh.computeBoundingSphere()
  return mesh
}

export function HollowSurroundings({
  children,
}: {
  readonly children: (surfaces: StoneSurfaces) => ReactNode
}) {
  const surfaces = useHollowStone()
  const ridges = useMemo(createRidges, [])
  useEffect(
    () => () => {
      ridges.dispose()
      ridges.geometry.dispose()
      ridges.material.dispose()
    },
    [ridges],
  )
  const skyColor = useMemo(
    () => ({
      horizon: { value: new Color(sky.horizon) },
      zenith: { value: new Color(sky.zenith) },
    }),
    [],
  )
  return (
    <>
      <color attach="background" args={[fog.color]} />
      <fog attach="fog" args={[fog.color, fog.start, fog.end]} />
      <mesh renderOrder={-10}>
        <sphereGeometry args={[sky.radius, 24, 12]} />
        <shaderMaterial
          side={BackSide}
          depthWrite={false}
          uniforms={skyColor}
          vertexShader={`
            varying vec3 direction;
            void main() {
              direction = position;
              gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            }
          `}
          fragmentShader={`
            varying vec3 direction;
            uniform vec3 horizon;
            uniform vec3 zenith;
            void main() {
              float h = smoothstep(0.0, 0.5, normalize(direction).y);
              gl_FragColor = vec4(mix(horizon, zenith, h), 1.0);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }
          `}
        />
      </mesh>
      <primitive object={ridges} />
      <HollowSun />
      {children(surfaces)}
    </>
  )
}

function HollowSun() {
  const sun = useRef<DirectionalLight>(null)
  const target = useMemo(() => new Object3D(), [])
  const quality = useSyncExternalStore(
    subscribeSettingsRuntime,
    getSettingsRuntimeSnapshot,
    getSettingsRuntimeSnapshot,
  ).quality
  const shadowSize = ZONE.lighting.shadowMapByQuality[quality]
  useFrame(() => {
    const { x, z } = playerStore.getState().position
    const [dx, dy, dz] = ZONE.hollow.presentation.sunPosition
    target.position.set(x, ZONE.hollow.groundHeight, z)
    target.updateMatrixWorld()
    sun.current?.position.set(x + dx, dy, z + dz)
  })
  return (
    <>
      <hemisphereLight args={[light.sky, light.bounce, light.fillIntensity]} />
      <directionalLight
        key={shadowSize}
        ref={sun}
        target={target}
        color={ZONE.lighting.sunColor}
        intensity={light.sunIntensity}
        castShadow
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-camera-left={-light.shadowExtent}
        shadow-camera-right={light.shadowExtent}
        shadow-camera-top={light.shadowExtent}
        shadow-camera-bottom={-light.shadowExtent}
        shadow-bias={ZONE.lighting.shadowBias}
        shadow-radius={VISUALS.lighting.shadowRadius}
      />
    </>
  )
}
