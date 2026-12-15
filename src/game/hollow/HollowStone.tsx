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

const { practiceRail, targetPost, porticoCenter, presentation } = ZONE.hollow

function stonePoint([x, z]: readonly [number, number]) {
  return `vec2(${x.toFixed(2)},${z.toFixed(2)})`
}

// A soft contact patch anchors each foot of the static props. Mirroring across
// the local centre gives both posts of the rail and both pillars in one test.
const floorShade = /* glsl */ `
  vec2 rail = abs(p - ${stonePoint(practiceRail)});
  rail.x -= ${presentation.practiceRail.postOffsetX.toFixed(2)};
  vec2 pillar = abs(p - ${stonePoint(porticoCenter)});
  pillar.x -= ${(ZONE.portico.pillarSpacing / 2).toFixed(2)};
  vec2 post = p - ${stonePoint(targetPost)};
  vec2 foot = p - uFoot.xz;
  float shadow = 1.0 - smoothstep(0.0, 0.29, dot(foot, foot));
  shadow *= 1.0 - smoothstep(0.95, 1.55, uFoot.y - vStone.y);
  float props = min(min(dot(rail, rail), dot(post, post)), dot(pillar, pillar) * 0.25);
  shadow = max(shadow, 1.0 - smoothstep(0.0, 0.27, props));
  diffuseColor.rgb *= 1.0 - ${stone.contactStrength.toFixed(2)} * shadow;
  float clearance = ${(ZONE.hollow.size / 2).toFixed(1)} - max(abs(p.x), abs(p.y));
  float shade = 1.0 - smoothstep(0.0, ${stone.shadedMargin.toFixed(1)}, clearance + 3.0 * (wash - 0.5));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.32, 0.44, 0.54), shade);
`

const stoneFragment = /* glsl */ `
  #include <color_fragment>
  #ifdef HOLLOW_FLOOR
    vec2 p = vStone.xz;
  #else
    // The horizontal beds run around the sides of the Hollow. A slight tilt
    // breaks up the straight edge where the shelter walls meet the ridges.
    vec2 p = vec2(vStone.x + vStone.z, vStone.y + dot(vStone.xz, vec2(0.12, -0.05)));
  #endif
  float wash = grain(p * vec2(0.19, 0.36));
  float streak = grain(p * vec2(1.1, 3.3));
  float grit = grain(p * 25.0);
  float relief = wash * 0.59 + streak * 0.32 + grit * 0.09;
  vec2 fracture = mat2(0.7, 0.37, -0.2, 1.05) * p;
  float seam = abs(grain(fracture + 0.28 * relief) - 0.48);
  float width = max(0.012, fwidth(seam));
  float crack = 1.0 - smoothstep(0.0, width, seam);
  float lip = 1.0 - smoothstep(0.0, width, abs(seam - 0.037));
  float detail = (1.0 - smoothstep(0.015, 0.09, width)) * smoothstep(0.2, 0.65, wash);
  diffuseColor.rgb *= 0.39 + 0.96 * relief + 0.24 * grit;
  diffuseColor.rgb *= 1.0 + (lip * 0.16 - crack * 0.42) * detail;
  diffuseColor.rgb *= mix(vec3(0.7, 0.87, 0.93), vec3(1.15, 1.06, 0.92), relief);
  #ifdef HOLLOW_FLOOR
    ${floorShade}
  #else
    float bedding = grain(vec2(p.x * 0.17, p.y * 1.8 + 0.54 * wash));
    float stain = grain(vec2(p.x * 1.8, vStone.y * 0.13));
    float exposed = smoothstep(0.0, 9.0, vStone.y + 3.0 * (wash - 0.5));
    diffuseColor.rgb *= 0.54 + 0.63 * bedding + 0.32 * stain;
    diffuseColor.rgb *= mix(vec3(0.44, 0.59, 0.69), vec3(1.32, 1.18, 1.06), exposed);
  #endif
`

type StoneSurfaces = {
  floor: MeshStandardMaterial
  wall: MeshStandardMaterial
  rock: MeshStandardMaterial
}

function useHollowStone(): StoneSurfaces {
  const materials = useMemo(() => {
    const noise = createStoneNoise()
    const compile: Material['onBeforeCompile'] = (shader) => {
      shader.uniforms.stoneNoise = { value: noise }
      shader.uniforms.uFoot = { value: playerStore.getState().position }
      shader.vertexShader =
        'varying vec3 vStone;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        vec4 stonePosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          stonePosition = instanceMatrix * stonePosition;
        #endif
        vStone = (modelMatrix * stonePosition).xyz;`,
        )
      shader.fragmentShader =
        `
        varying vec3 vStone;
        uniform sampler2D stoneNoise;
        uniform vec3 uFoot;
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
    const floor = material(stone.floor)
    floor.defines.HOLLOW_FLOOR = 1
    const rock = material('#ffffff')
    rock.flatShading = true
    return { floor, wall: material(stone.wall), rock, noise }
  }, [])
  useEffect(
    () => () => {
      materials.floor.dispose()
      materials.wall.dispose()
      materials.rock.dispose()
      materials.noise.dispose()
    },
    [materials],
  )
  return materials
}

// Four rows share one stepped rock profile. Every ledge tapers inside the
// base so even the lowest row of rubble stays behind the perimeter collider.
function createRidges(material: MeshStandardMaterial) {
  const random = stoneRandom()
  const half = ZONE.hollow.size / 2
  const geometry = new CylinderGeometry(0.52, 1, 1, 7, 4)
  const vertices = geometry.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    const z = vertices.getZ(i)
    const y = vertices.getY(i) + 0.5
    const ledge = y === 0.5
    const taper = ledge ? 1.18 : 1
    const lift = ledge ? 0.64 : y
    vertices.setY(i, lift * (1 + 0.31 * x - 0.16 * z + 0.12 * x * z))
    vertices.setX(i, x * taper + y * y * 0.19)
    vertices.setZ(i, z * taper)
  }
  geometry.computeVertexNormals()
  const count = cliffs.reduce((sum, layer) => sum + layer.countPerSide * 4, 0)
  const mesh = new InstancedMesh(geometry, material, count)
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
        const across =
          sign *
          (half +
            layer.setback +
            radius -
            presentation.shelterWalls.thickness / 2)
        const height =
          layer.height *
          (0.79 +
            0.31 * Math.sin(along * 0.095 + side + layer.setback) +
            random() * 0.36)
        matrix
          .makeRotationY(random() * Math.PI * 2)
          .scale(scale.set(radius, height, radius))
        matrix.setPosition(
          side % 2 ? along : across,
          ZONE.hollow.groundHeight,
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
  const ridges = useMemo(() => createRidges(surfaces.rock), [surfaces.rock])
  useEffect(
    () => () => {
      ridges.dispose()
      ridges.geometry.dispose()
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
        onUpdate={(light) => light.shadow.camera.updateProjectionMatrix()}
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
