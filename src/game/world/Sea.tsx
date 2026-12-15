import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  Color,
  DataTexture,
  LinearFilter,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
} from 'three'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { coastalField } from './coastalSurface'
import { withCoastalFog } from './coastalFog'
import {
  heightAt,
  TERRAIN_CELL_SIZE,
  worldXForGridIndex,
  worldZForGridIndex,
} from './terrain'
import {
  getSettingsRuntimeSnapshot,
  subscribeSettingsRuntime,
} from '../settings/settingsRuntime'

// The generated land continues underwater for dozens of metres east of the
// west boundary. Sample the same grid as TerrainView so the breakers follow
// the actual shore, including the coves between heightmap samples.
const coastalWidth = ZONE.sea.plateauStartX - ZONE.sea.coastX
const columns = Math.ceil(coastalWidth / TERRAIN_CELL_SIZE) + 1
const rows = ZONE.heightmap.resolution

function buildSeabed() {
  const values = new Uint8Array(columns * rows)
  for (let z = 0; z < rows; z++) {
    const worldZ = worldZForGridIndex(z)
    for (let x = 0; x < columns; x++) {
      const height = heightAt(worldXForGridIndex(x), worldZ) - ZONE.sea.level
      values[z * columns + x] = Math.min(255, Math.max(0, 128 + height * 15))
    }
  }
  const map = new DataTexture(values, columns, rows, RedFormat)
  map.magFilter = map.minFilter = LinearFilter
  map.needsUpdate = true
  return map
}

const seaVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uWaveAmplitude;
  uniform float uSecondaryWaveAmplitude;
  uniform float uWaveSpeed;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying float vWave;
  #include <fog_pars_vertex>

  void main() {
    vec3 transformed = position;
    float primaryPhase = position.x * 0.055 - position.y * 0.032 +
      uTime * uWaveSpeed;
    float secondaryPhase = position.x * 0.023 + position.y * 0.071 -
      uTime * uWaveSpeed * 0.73;
    float primaryWave = sin(primaryPhase) * uWaveAmplitude;
    float secondaryWave = sin(secondaryPhase) * uSecondaryWaveAmplitude;
    transformed.z += primaryWave + secondaryWave;

    float slopeX = cos(primaryPhase) * 0.055 * uWaveAmplitude +
      cos(secondaryPhase) * 0.023 * uSecondaryWaveAmplitude;
    float slopeY = cos(primaryPhase) * -0.032 * uWaveAmplitude +
      cos(secondaryPhase) * 0.071 * uSecondaryWaveAmplitude;
    vec3 localNormal = normalize(vec3(-slopeX, -slopeY, 1.0));
    vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
    vWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vWave = primaryWave + secondaryWave;

    vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const seaFragmentShader = /* glsl */ `
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDirection;
  uniform float uTime;
  uniform sampler2D uSeabed;
  uniform sampler2D uField;
  uniform vec2 uGridSize;
  uniform vec2 uGridOrigin;
  uniform float uCellSize;
  uniform float uFoamWidth;
  uniform float uGlintPower;
  uniform float uGlintStrength;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying float vWave;
  #include <fog_pars_fragment>

  void main() {
    vec2 surface = vWorldPosition.xz;
    vec2 waves = texture2D(uField, surface * vec2(0.17, 0.039) -
      vec2(0.042, 0.019) * uTime).rg - 0.5;
    float chop = texture2D(uField, surface * vec2(0.31, 0.095) +
      vec2(0.05, 0.025) * uTime).r - 0.5;
    // Broad strokes carry the swell beyond the fine ripple mip levels.
    vec2 swell = texture2D(uField, surface * vec2(0.041, 0.014) -
      vec2(0.012, -0.005) * uTime).ra - 0.5;
    vec3 normal = normalize(vWorldNormal +
      vec3(waves.x * 0.55 + swell.x * 0.52, 0.0, chop * 0.42));
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    vec3 sunDirection = normalize(uSunDirection);
    float fresnel = pow(1.0 - max(dot(normal, viewDirection), 0.0), 3.0);
    float sunlight = 0.36 + max(dot(normal, sunDirection), 0.0) * 0.64;
    vec3 halfDirection = normalize(viewDirection + sunDirection);
    float glint = pow(max(dot(normal, halfDirection), 0.0), uGlintPower) *
      uGlintStrength * (0.40 + 0.60 * smoothstep(-0.1, 0.21, swell.y + waves.x));

    vec2 grid = ((surface - uGridOrigin) / uCellSize + 0.5) / uGridSize;
    float bed = (texture2D(uSeabed, grid).r * 255.0 - 128.0) / 15.0;
    float shoreDistance = max(0.0, vWave - bed) * 4.0 + max(0.0, uGridOrigin.x - surface.x);
    float shoreBand = 1.0 - smoothstep(0.5, uFoamWidth, shoreDistance);
    float foamRipple = 0.5 + 0.5 * sin(shoreDistance * 2.8 + uTime * 1.7 +
      waves.x * 5.0 + chop * 7.0 + swell.x * 6.0);
    float crest = smoothstep(0.08, 0.21, vWave);
    float foam = shoreBand * (0.10 + 0.83 * smoothstep(0.47, 0.95,
      foamRipple + waves.y * 0.65 + swell.y * 0.36 - chop));
    foam = clamp(foam + crest * shoreBand * 0.32, 0.0, 0.9);

    float shallows = 1.0 - smoothstep(8.0, 75.0, shoreDistance);
    vec3 water = mix(uDeepColor, uShallowColor, shallows * 0.72 + fresnel * 0.18);
    water *= (sunlight + 0.18 + waves.x * 0.42 + chop * 0.38 + swell.x * 0.73);
    water += uSunColor * glint;
    water = mix(water, uFoamColor, foam);

    gl_FragColor = vec4(water, 1.0);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

export function Sea() {
  const quality = useSyncExternalStore(
    subscribeSettingsRuntime,
    getSettingsRuntimeSnapshot,
    getSettingsRuntimeSnapshot,
  ).quality
  const centerX = ZONE.sea.coastX - (ZONE.sea.width - coastalWidth) / 2
  const segments = VISUALS.sea.segmentsByQuality[quality]
  const geometry = useMemo(
    () =>
      new PlaneGeometry(
        ZONE.sea.width + coastalWidth,
        ZONE.sea.depth,
        segments[0],
        segments[1],
      ),
    [segments],
  )
  const material = useMemo(
    () =>
      withCoastalFog(
        new ShaderMaterial({
          uniforms: {
            ...UniformsUtils.clone(UniformsLib.fog),
            uTime: { value: 0 },
            uWaveAmplitude: { value: VISUALS.sea.waveAmplitude },
            uSecondaryWaveAmplitude: {
              value: VISUALS.sea.secondaryWaveAmplitude,
            },
            uWaveSpeed: { value: VISUALS.sea.waveSpeed },
            uDeepColor: { value: new Color(VISUALS.sea.deepColor) },
            uShallowColor: { value: new Color(VISUALS.sea.shallowColor) },
            uFoamColor: { value: new Color(VISUALS.sea.foamColor) },
            uSunColor: { value: new Color(ZONE.lighting.sunColor) },
            uSunDirection: {
              value: new Vector3(...ZONE.lighting.sunDirection).normalize(),
            },
            uSeabed: { value: buildSeabed() },
            uField: { value: coastalField },
            uCellSize: { value: TERRAIN_CELL_SIZE },
            uGridSize: { value: new Vector2(columns, rows) },
            uGridOrigin: {
              value: new Vector2(ZONE.bounds.minimumX, ZONE.bounds.minimumZ),
            },
            uFoamWidth: { value: VISUALS.sea.foamWidth },
            uGlintPower: { value: VISUALS.sea.glintPower },
            uGlintStrength: { value: VISUALS.sea.glintStrength },
          },
          vertexShader: seaVertexShader,
          fragmentShader: seaFragmentShader,
          fog: true,
          toneMapped: true,
        }),
      ),
    [],
  )

  useEffect(
    () => () => {
      geometry.dispose()
    },
    [geometry],
  )
  useEffect(
    () => () => {
      material.uniforms.uSeabed.value.dispose()
      material.dispose()
    },
    [material],
  )

  useFrame((_, deltaSeconds) => {
    material.uniforms.uTime.value += Math.min(deltaSeconds, 0.05)
  })

  return (
    <mesh
      name="west-sea"
      position={[centerX, ZONE.sea.level, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      geometry={geometry}
      material={material}
      frustumCulled
      receiveShadow
    />
  )
}
