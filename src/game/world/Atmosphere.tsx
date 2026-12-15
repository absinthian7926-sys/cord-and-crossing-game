import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { coastalField } from './coastalSurface'
import {
  getSettingsRuntimeSnapshot,
  subscribeSettingsRuntime,
} from '../settings/settingsRuntime'

type Seeds = {
  angles: Float32Array
  primary: Float32Array
  secondary: Float32Array
  tertiary: Float32Array
}

function seededValue(index: number, salt: number): number {
  const value = Math.sin((index + 1) * 78.233 + salt * 37.719) * 43_758.5453
  return value - Math.floor(value)
}

function buildSeeds(count: number, salt: number): Seeds {
  const angles = new Float32Array(count)
  const primary = new Float32Array(count)
  const secondary = new Float32Array(count)
  const tertiary = new Float32Array(count)
  for (let index = 0; index < count; index += 1) {
    angles[index] = seededValue(index, salt) * Math.PI * 2
    primary[index] = seededValue(index, salt + 1)
    secondary[index] = seededValue(index, salt + 2)
    tertiary[index] = seededValue(index, salt + 3)
  }
  return { angles, primary, secondary, tertiary }
}

function PhysicalSky({
  quality,
}: {
  readonly quality: keyof typeof VISUALS.sky.distanceByQuality
}) {
  const sky = useMemo(() => {
    const dome = new Sky()
    const { uniforms } = dome.material
    uniforms.sunPosition.value.set(...ZONE.lighting.sunDirection)
    uniforms.turbidity.value = VISUALS.sky.turbidity
    uniforms.rayleigh.value = VISUALS.sky.rayleigh
    uniforms.mieCoefficient.value = VISUALS.sky.mieCoefficient
    uniforms.mieDirectionalG.value = VISUALS.sky.mieDirectionalG
    uniforms.uField = { value: coastalField }
    uniforms.uDrift = { value: 0 }
    uniforms.uRadiance = { value: VISUALS.sky.radianceScale }
    uniforms.uCloudColor = { value: new Color(VISUALS.clouds.color) }
    uniforms.uCloudOpacity = { value: VISUALS.clouds.opacity }
    // Keep the analytic scattering model and solar disk. Project windblown
    // cloud wisps onto the sky itself so they never clip the horizon or
    // require translucent geometry in front of the landscape.
    dome.material.fragmentShader =
      /* glsl */ `
      uniform sampler2D uField;
      uniform float uDrift;
      uniform float uRadiance;
      uniform vec3 uCloudColor;
      uniform float uCloudOpacity;
    ` +
      dome.material.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        /* glsl */ `
        float altitude = max(0.0, direction.y);
        float horizon = 1.0 - smoothstep(0.0, 0.34, altitude);
        float sunward = smoothstep(0.18, 1.0, cosTheta);
        vec3 light = gl_FragColor.rgb * uRadiance;
        light *= mix(vec3(0.48, 0.81, 1.0), vec3(1.35, 0.78, 0.41),
                     horizon * (0.48 + sunward * 0.52));
        light /= 1.0 + light * (0.26 + 0.32 * sunward);
        vec2 layer = direction.xz / max(altitude, 0.045);
        vec2 p = layer * vec2(0.033, 0.083) + vec2(uDrift, uDrift * 0.45);
        float veil = texture2D(uField, p).r +
          texture2D(uField, p * 3.45 - vec2(uDrift * 0.74, 0.0)).r * 0.29;
        float cloud = smoothstep(0.61, 0.86, veil) *
          smoothstep(0.04, 0.19, altitude) * uCloudOpacity;
        vec3 vapor = uCloudColor * (0.55 + sunward * 0.65 + 0.2 * veil);
        light = mix(light, vapor, cloud);
        light += vec3(1.0, 0.44, 0.09) * (pow(max(cosTheta, 0.0), 67.0) *
          0.48 + sundisk * 6.0) * (1.0 - cloud);
        // Let the pale marine layer wrap over the far edge of the ocean.
        float marine = (1.0 - smoothstep(-0.022, 0.055, direction.y)) *
          smoothstep(0.0, 0.65, -direction.x);
        light = mix(light, vec3(0.44, 0.50, 0.51) + vec3(0.08, 0.032, 0.0) * sunward, marine);
        gl_FragColor.rgb = light;
        #include <tonemapping_fragment>
      `,
      )
    return dome
  }, [])

  useEffect(
    () => () => {
      sky.geometry.dispose()
      sky.material.dispose()
    },
    [sky],
  )
  useFrame(({ camera, clock }) => {
    sky.position.copy(camera.position)
    sky.material.uniforms.uDrift.value =
      clock.elapsedTime * VISUALS.clouds.drift
  })

  return (
    <primitive
      object={sky}
      name="physical-sky"
      scale={VISUALS.sky.distanceByQuality[quality]}
    />
  )
}

const hazeVertexShader = /* glsl */ `
  attribute float instanceStrength;
  varying vec2 vUv;
  varying float vStrength;

  void main() {
    vUv = uv;
    vStrength = instanceStrength;
    vec4 localPosition = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      localPosition = instanceMatrix * localPosition;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * localPosition;
  }
`

const hazeFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vStrength;

  void main() {
    vec2 centered = vec2((vUv.x - 0.5) * 1.35, (vUv.y - 0.42) * 2.0);
    float edge = 1.0 - smoothstep(0.18, 0.72, length(centered));
    float baseFade = smoothstep(0.0, 0.2, vUv.y) *
      (1.0 - smoothstep(0.62, 1.0, vUv.y));
    float drift = 0.82 + 0.18 * sin(vUv.x * 11.0 + uTime * 0.18 +
      sin(vUv.y * 7.0 - uTime * 0.11));
    float alpha = edge * baseFade * drift * vStrength * uOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function CoastalHaze({ count }: { readonly count: number }) {
  const mesh = useRef<InstancedMesh>(null)
  const seeds = useMemo(
    () => buildSeeds(VISUALS.coastalHaze.maximumCount, 31),
    [],
  )
  const geometry = useMemo(() => {
    const plane = new PlaneGeometry(1, 1)
    const strengths = new Float32Array(VISUALS.coastalHaze.maximumCount)
    for (let index = 0; index < strengths.length; index += 1) {
      // More sheets and denser opacity toward the western sea.
      strengths[index] = 0.55 + (1 - seeds.primary[index]) * 0.45
    }
    plane.setAttribute(
      'instanceStrength',
      new InstancedBufferAttribute(strengths, 1),
    )
    return plane
  }, [seeds])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uColor: { value: new Color(VISUALS.coastalHaze.color) },
          uOpacity: { value: VISUALS.coastalHaze.opacity },
          uTime: { value: 0 },
        },
        vertexShader: hazeVertexShader,
        fragmentShader: hazeFragmentShader,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        toneMapped: true,
      }),
    [],
  )
  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      position: new Vector3(),
      rotation: new Quaternion(),
      scale: new Vector3(),
      up: new Vector3(0, 1, 0),
    }),
    [],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(({ camera, clock }) => {
    const haze = mesh.current
    if (!haze) return
    haze.count = count
    const elapsed = clock.elapsedTime
    material.uniforms.uTime.value = elapsed
    scratch.rotation.setFromAxisAngle(scratch.up, camera.rotation.y)
    for (let index = 0; index < count; index += 1) {
      const x =
        VISUALS.coastalHaze.westX +
        seeds.primary[index] *
          (VISUALS.coastalHaze.eastX - VISUALS.coastalHaze.westX)
      const rawZ =
        (seeds.secondary[index] - 0.5) * VISUALS.coastalHaze.zSpan +
        elapsed *
          VISUALS.coastalHaze.driftMetersPerSecond *
          (0.6 + seeds.tertiary[index] * 0.8)
      const z =
        ((((rawZ + VISUALS.coastalHaze.zSpan / 2) % VISUALS.coastalHaze.zSpan) +
          VISUALS.coastalHaze.zSpan) %
          VISUALS.coastalHaze.zSpan) -
        VISUALS.coastalHaze.zSpan / 2
      scratch.position.set(
        x,
        VISUALS.coastalHaze.minimumHeight +
          seeds.tertiary[index] * VISUALS.coastalHaze.heightRange,
        z,
      )
      scratch.scale.set(
        VISUALS.coastalHaze.minimumWidth +
          seeds.secondary[index] * VISUALS.coastalHaze.widthRange,
        VISUALS.coastalHaze.minimumHeightScale +
          seeds.primary[index] * VISUALS.coastalHaze.heightScaleRange,
        1,
      )
      scratch.matrix.compose(scratch.position, scratch.rotation, scratch.scale)
      haze.setMatrixAt(index, scratch.matrix)
    }
    haze.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, material, VISUALS.coastalHaze.maximumCount]}
      count={count}
      frustumCulled={false}
      renderOrder={-3}
    />
  )
}

function createGullGeometry(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      [
        0, 0, 0.18, -1, 0.12, 0, -0.12, 0.02, -0.18, 0, 0, 0.18, 0.12, 0.02,
        -0.18, 1, 0.12, 0,
      ],
      3,
    ),
  )
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

function CirclingGulls({ count }: { readonly count: number }) {
  const mesh = useRef<InstancedMesh>(null)
  const seeds = useMemo(() => buildSeeds(VISUALS.gulls.maximumCount, 47), [])
  const geometry = useMemo(createGullGeometry, [])
  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      position: new Vector3(),
      rotation: new Quaternion(),
      euler: new Euler(),
      scale: new Vector3(),
    }),
    [],
  )

  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame(({ clock }) => {
    const gulls = mesh.current
    if (!gulls) return
    gulls.count = count
    const elapsed = clock.elapsedTime
    for (let index = 0; index < count; index += 1) {
      const radius =
        VISUALS.gulls.minimumRadius +
        seeds.primary[index] * VISUALS.gulls.radiusRange
      const angularSpeed =
        VISUALS.gulls.minimumAngularSpeed +
        seeds.secondary[index] * VISUALS.gulls.angularSpeedRange
      const direction = index % 2 === 0 ? 1 : -1
      const angle = seeds.angles[index] + elapsed * angularSpeed * direction
      scratch.position.set(
        VISUALS.gulls.center[0] + Math.cos(angle) * radius,
        VISUALS.gulls.minimumAltitude +
          seeds.tertiary[index] * VISUALS.gulls.altitudeRange +
          Math.sin(elapsed * 0.4 + index) * 1.4,
        VISUALS.gulls.center[1] + Math.sin(angle) * radius,
      )
      scratch.euler.set(
        0.12 * Math.sin(elapsed * 0.7 + index),
        -angle + (direction > 0 ? Math.PI / 2 : -Math.PI / 2),
        direction * 0.18,
      )
      scratch.rotation.setFromEuler(scratch.euler)
      const flap = 0.78 + Math.abs(Math.sin(elapsed * 2.8 + index)) * 0.28
      scratch.scale.setScalar(0.85 + seeds.primary[index] * 0.55)
      scratch.scale.y *= flap
      scratch.matrix.compose(scratch.position, scratch.rotation, scratch.scale)
      gulls.setMatrixAt(index, scratch.matrix)
    }
    gulls.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, VISUALS.gulls.maximumCount]}
      count={count}
      geometry={geometry}
      frustumCulled={false}
    >
      <meshBasicMaterial color={VISUALS.gulls.color} side={DoubleSide} />
    </instancedMesh>
  )
}

export function Atmosphere() {
  const quality = useSyncExternalStore(
    subscribeSettingsRuntime,
    getSettingsRuntimeSnapshot,
    getSettingsRuntimeSnapshot,
  ).quality

  return (
    <group name="coastal-atmosphere">
      <PhysicalSky quality={quality} />
      <CoastalHaze count={VISUALS.coastalHaze.countByQuality[quality]} />
      <CirclingGulls count={VISUALS.gulls.countByQuality[quality]} />
    </group>
  )
}
