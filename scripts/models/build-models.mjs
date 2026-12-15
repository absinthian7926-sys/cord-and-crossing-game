import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import {
  dedup,
  flatten,
  join,
  meshopt,
  prune,
  quantize,
  weld,
} from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { Color, TorusGeometry, Vector3 } from 'three'
import { box, capsule, cone, cylinder, extrudedLeaf, torus } from './shapes.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const OUTPUT = resolve(ROOT, 'public/models')

const PALETTE = {
  painted: '#ffffff',
  cloth: '#6f665a',
  linen: '#b8aa82',
  skin: '#b99071',
  iron: '#45494a',
  wood: '#806b4d',
  saltWood: '#9a896f',
  darkWood: '#5f503e',
  stone: '#777873',
  stoneShadow: '#60635f',
  rope: '#a48a5e',
  accent: '#9f493e',
  fire: '#d98245',
  hound: '#625b50',
  houndLight: '#766b5c',
}

const CHARACTER_CLIPS = {
  hero: [
    ['idle', 2],
    ['run', 0.7],
    ['dodge', 0.45],
    ['strike1', 0.5],
    ['strike2', 0.5],
    ['strike3', 0.64],
    ['cast', 0.5],
    ['recall', 0.55],
    ['heelstonePass', 1.2],
  ],
  roadBrigand: [
    ['idle', 2],
    ['walk', 0.8],
    ['attack', 1.1],
    ['stagger', 0.4],
    ['death', 1],
  ],
  brigandArcher: [
    ['idle', 2],
    ['walk', 0.8],
    ['draw', 0.6],
    ['death', 1],
  ],
  cliffHound: [
    ['idle', 1.6],
    ['run', 0.55],
    ['bite', 0.8],
    ['death', 1],
  ],
  hollen: [
    ['idle', 2],
    ['talk', 1.5],
  ],
}

const MODEL_NAMES = [
  'hero',
  'roadBrigand',
  'brigandArcher',
  'cliffHound',
  'hollen',
  'waystationShelter',
  'waterBarrel',
  'cart',
  'tent',
  'campFire',
  'lookout',
  'ruinFramePost',
  'ruinLintel',
  'porticoPillar',
  'ropeRailPost',
  'frameShelterKey',
  'practiceRail',
  'targetPost',
  'snagPost',
  'hollowGate',
  'tassel',
]

const SHAPES = {
  box: box(),
  capsule: capsule(),
  cone: cone(),
  cylinder: cylinder(),
  leaf: extrudedLeaf(),
  torus: torus(),
}

function hexToFactor(hex) {
  const value = Number.parseInt(hex.slice(1), 16)
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
    1,
  ]
}

function quaternionFromEuler(x = 0, y = 0, z = 0) {
  const c1 = Math.cos(x / 2)
  const c2 = Math.cos(y / 2)
  const c3 = Math.cos(z / 2)
  const s1 = Math.sin(x / 2)
  const s2 = Math.sin(y / 2)
  const s3 = Math.sin(z / 2)
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ]
}

function createBuilder(name) {
  const document = new Document()
  const buffer = document.createBuffer(`${name}-buffer`)
  const scene = document.createScene(name)
  const root = document.createNode(`${name}-root`)
  scene.addChild(root)
  const materialCache = new Map()
  const meshCache = new Map()

  function material(id) {
    if (materialCache.has(id)) return materialCache.get(id)
    const value = document
      .createMaterial(id)
      .setBaseColorFactor(hexToFactor(PALETTE[id]))
      .setRoughnessFactor(id === 'iron' ? 0.62 : 0.92)
      .setMetallicFactor(id === 'iron' ? 0.7 : 0)
    materialCache.set(id, value)
    return value
  }

  function mesh(shapeId, materialId, geometry = SHAPES[shapeId]) {
    const key = `${shapeId}:${materialId}`
    if (meshCache.has(key)) return meshCache.get(key)
    const position = document
      .createAccessor(`${key}-position`, buffer)
      .setType('VEC3')
      .setArray(geometry.positions)
    const normal = document
      .createAccessor(`${key}-normal`, buffer)
      .setType('VEC3')
      .setArray(geometry.normals)
    const indices = document
      .createAccessor(`${key}-indices`, buffer)
      .setType('SCALAR')
      .setArray(geometry.indices)
    const primitive = document
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setAttribute('NORMAL', normal)
      .setIndices(indices)
      .setMaterial(material(materialId))
    if (geometry.colors) {
      const color = document
        .createAccessor(`${key}-color`, buffer)
        .setType('VEC3')
        .setArray(geometry.colors)
      primitive.setAttribute('COLOR_0', color)
    }
    const value = document.createMesh(key).addPrimitive(primitive)
    meshCache.set(key, value)
    return value
  }

  function part(
    parent,
    partName,
    shapeId,
    materialId,
    translation,
    scale,
    rotation = [0, 0, 0],
  ) {
    const node = document
      .createNode(partName)
      .setMesh(mesh(shapeId, materialId))
      .setTranslation(translation)
      .setScale(scale)
      .setRotation(quaternionFromEuler(...rotation))
    parent.addChild(node)
    return node
  }

  function joint(parent, jointName, translation, rotation = [0, 0, 0]) {
    const node = document
      .createNode(jointName)
      .setTranslation(translation)
      .setRotation(quaternionFromEuler(...rotation))
    parent.addChild(node)
    return node
  }

  function painted(
    parent,
    partName,
    draw,
    translation = [0, 0, 0],
    rotation = [0, 0, 0],
  ) {
    const geometry = paintedGeometry(draw)
    return joint(parent, partName, translation, rotation).setMesh(
      mesh(partName, 'painted', geometry),
    )
  }

  return { document, buffer, root, part, joint, painted }
}

// Bake the colors and bevels of each articulated section into a single mesh.
// Rows run from bottom to top in local coordinates. +Z is forward.
function paintedGeometry(draw) {
  const positions = []
  const normals = []
  const indices = []
  const colors = []

  function face(vertices, color) {
    const [a, b, c] = vertices
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const first = positions.length / 3
    for (const v of vertices) {
      positions.push(v.x, v.y, v.z)
      normals.push(normal.x, normal.y, normal.z)
      colors.push(color.r, color.g, color.b)
    }
    for (let i = 2; i < vertices.length; i++)
      indices.push(first, first + i - 1, first + i)
  }

  function band(hex, rows, sides = 8, squared = false) {
    const color = new Color(hex)
    const profile = rows.map(([y, rx, rz, z = 0, x = 0, tilt = 0]) =>
      Array.from({ length: sides }, (_, i) => {
        const angle = ((i + 0.5) / sides) * Math.PI * 2
        const dx = Math.sin(angle)
        const dz = Math.cos(angle)
        // Squared profiles keep full-width faces between short corner bevels.
        const factor = squared
          ? 1 / Math.max(0.8, Math.abs(dx), Math.abs(dz))
          : 1
        return new Vector3(
          x + rx * dx * factor,
          y + tilt * dx,
          z + rz * dz * factor,
        )
      }),
    )
    face(profile[0].slice().reverse(), color)
    for (let row = 1; row < profile.length; row++) {
      const bottom = profile[row - 1]
      const top = profile[row]
      for (let i = 0; i < sides; i++) {
        const next = (i + 1) % sides
        face([bottom[i], bottom[next], top[next], top[i]], color)
      }
    }
    face(profile.at(-1), color)
  }

  function loop(hex, center, radii, tube, tilt, sides = 5, segments = 16) {
    const color = new Color(hex)
    const geometry = new TorusGeometry(1, tube / radii[0], sides, segments)
    geometry
      .scale(...radii)
      .rotateZ(tilt)
      .translate(...center)
    const offset = positions.length / 3
    positions.push(...geometry.attributes.position.array)
    normals.push(...geometry.attributes.normal.array)
    for (let i = 0; i < geometry.attributes.position.count; i++)
      colors.push(color.r, color.g, color.b)
    for (const index of geometry.index.array) indices.push(index + offset)
    geometry.dispose()
  }

  function cloth(hex, corners) {
    const panel = corners.map((point) => new Vector3(...point))
    face(panel, new Color(hex))
    face(panel.reverse(), new Color(hex).multiplyScalar(0.62))
  }

  draw(band, loop, cloth)
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  }
}

function addRotationTrack(
  document,
  buffer,
  animation,
  target,
  clipName,
  trackName,
  timesSeconds,
  rotations,
) {
  const times = document
    .createAccessor(`${clipName}-${trackName}-times`, buffer)
    .setType('SCALAR')
    .setArray(new Float32Array(timesSeconds))
  const values = document
    .createAccessor(`${clipName}-${trackName}-rotation`, buffer)
    .setType('VEC4')
    .setArray(
      new Float32Array(
        rotations.flatMap((rotation) => quaternionFromEuler(...rotation)),
      ),
    )
  const sampler = document
    .createAnimationSampler(`${clipName}-${trackName}-sampler`)
    .setInput(times)
    .setOutput(values)
    .setInterpolation('LINEAR')
  const channel = document
    .createAnimationChannel(`${clipName}-${trackName}-channel`)
    .setTargetNode(target)
    .setTargetPath('rotation')
    .setSampler(sampler)
  animation.addSampler(sampler).addChannel(channel)
}

function addHumanAnimation(builder, nodes, name, duration) {
  const animation = builder.document.createAnimation(name)
  const track = (target, trackName, times, rotations) =>
    addRotationTrack(
      builder.document,
      builder.buffer,
      animation,
      target,
      name,
      trackName,
      times,
      rotations,
    )
  const neutral = [0, 0, 0]

  if (name === 'idle') {
    track(
      nodes.pelvis,
      'pelvis',
      [0, duration / 2, duration],
      [neutral, [0, 0.035, 0.025], neutral],
    )
    track(
      nodes.torso,
      'torso',
      [0, duration / 2, duration],
      [
        [0.01, 0, -0.012],
        [-0.018, 0.018, 0.014],
        [0.01, 0, -0.012],
      ],
    )
    track(
      nodes.head,
      'head',
      [0, duration / 2, duration],
      [
        [0, -0.025, 0],
        [0.018, 0.03, 0],
        [0, -0.025, 0],
      ],
    )
    return
  }
  if (name === 'run' || name === 'walk') {
    const times = [
      0,
      duration * 0.25,
      duration * 0.5,
      duration * 0.75,
      duration,
    ]
    const swing = name === 'run' ? 0.85 : 0.48
    track(nodes.upperLegLeft, 'upper-leg-left', times, [
      [swing, 0, 0],
      neutral,
      [-swing, 0, 0],
      neutral,
      [swing, 0, 0],
    ])
    track(nodes.upperLegRight, 'upper-leg-right', times, [
      [-swing, 0, 0],
      neutral,
      [swing, 0, 0],
      neutral,
      [-swing, 0, 0],
    ])
    track(nodes.upperArmLeft, 'upper-arm-left', times, [
      [-swing * 0.7, 0, 0],
      neutral,
      [swing * 0.7, 0, 0],
      neutral,
      [-swing * 0.7, 0, 0],
    ])
    track(nodes.upperArmRight, 'upper-arm-right', times, [
      [swing * 0.7, 0, 0],
      neutral,
      [-swing * 0.7, 0, 0],
      neutral,
      [swing * 0.7, 0, 0],
    ])
    return
  }
  if (name === 'dodge') {
    track(
      nodes.pelvis,
      'pelvis',
      [0, duration * 0.32, duration * 0.7, duration],
      [neutral, [-0.55, 0, -1.18], [-0.2, 0, -0.5], neutral],
    )
    track(
      nodes.upperArmLeft,
      'upper-arm-left',
      [0, duration * 0.35, duration],
      [neutral, [-1.1, 0, -0.62], neutral],
    )
    track(
      nodes.upperArmRight,
      'upper-arm-right',
      [0, duration * 0.35, duration],
      [neutral, [-1.15, 0, 0.7], neutral],
    )
    track(
      nodes.upperLegLeft,
      'upper-leg-left',
      [0, duration * 0.35, duration],
      [neutral, [0.88, 0, 0.12], neutral],
    )
    track(
      nodes.upperLegRight,
      'upper-leg-right',
      [0, duration * 0.35, duration],
      [neutral, [-0.72, 0, -0.18], neutral],
    )
    return
  }
  if (name.startsWith('strike')) {
    const windup = name === 'strike3' ? 0.32 : 0.18
    const direction = name === 'strike2' ? -1 : 1
    const weight = name === 'strike3' ? 1.3 : 1
    track(
      nodes.upperArmRight,
      'weapon-arm',
      [0, windup, windup + 0.08, duration],
      [
        neutral,
        [-0.45 * weight, 0, direction * 1.15 * weight],
        [0.35 * weight, 0, direction * -1.25 * weight],
        neutral,
      ],
    )
    track(
      nodes.pelvis,
      'pelvis',
      [0, windup, duration],
      [neutral, [0, direction * -0.38 * weight, 0], neutral],
    )
    track(
      nodes.lowerArmRight,
      'weapon-forearm',
      [0, windup, windup + 0.08, duration],
      [neutral, [-0.45 * weight, 0, 0.3], [0.7 * weight, 0, -0.18], neutral],
    )
    return
  }
  if (name === 'cast') {
    track(
      nodes.upperArmRight,
      'cast-arm',
      [0, 0.25, duration],
      [neutral, [-1.15, 0, -0.35], [-1.15, 0, -0.35]],
    )
    track(
      nodes.lowerArmRight,
      'cast-forearm',
      [0, 0.25, duration],
      [neutral, [0, 0, -0.45], [0, 0, -0.45]],
    )
    track(
      nodes.upperArmLeft,
      'balance-arm',
      [0, 0.25, duration],
      [neutral, [-0.35, 0, 0.42], [-0.35, 0, 0.42]],
    )
    return
  }
  if (name === 'recall') {
    track(
      nodes.upperArmRight,
      'recall-arm',
      [0, duration * 0.55, duration],
      [[-1.1, 0, -0.35], [0.45, 0, 0.8], neutral],
    )
    track(
      nodes.torso,
      'torso',
      [0, duration * 0.55, duration],
      [[0, 0.12, 0], [0, -0.32, 0.08], neutral],
    )
    return
  }
  if (name === 'heelstonePass') {
    track(
      nodes.upperArmRight,
      'blade-arm',
      [0, duration],
      [
        [-0.75, 0, -0.55],
        [-0.75, 0, -0.55],
      ],
    )
    track(
      nodes.lowerArmLeft,
      'free-forearm',
      [0, 0.4, 0.8, duration],
      [
        [0, 0, 0.65],
        [0.25, 0, -0.2],
        [-0.2, 0, -0.8],
        [0, 0, 0.65],
      ],
    )
    track(
      nodes.torso,
      'torso',
      [0, duration * 0.5, duration],
      [
        [0, -0.12, 0],
        [0.08, 0.1, 0],
        [0, -0.12, 0],
      ],
    )
    return
  }
  if (name === 'attack') {
    track(
      nodes.upperArmRight,
      'weapon-arm',
      [0, 0.5, 0.58, duration],
      [neutral, [-0.5, 0, 1.15], [0.45, 0, -1.2], neutral],
    )
    track(
      nodes.lowerArmRight,
      'weapon-forearm',
      [0, 0.5, 0.58, duration],
      [neutral, [-0.55, 0, 0.3], [0.65, 0, -0.2], neutral],
    )
    track(
      nodes.upperArmLeft,
      'shield-arm',
      [0, 0.5, duration],
      [neutral, [-0.55, 0, -0.42], neutral],
    )
    return
  }
  if (name === 'stagger') {
    track(
      nodes.pelvis,
      'pelvis',
      [0, duration * 0.35, duration],
      [neutral, [0.15, 0, -0.35], neutral],
    )
    return
  }
  if (name === 'draw') {
    track(
      nodes.upperArmLeft,
      'bow-arm',
      [0, duration],
      [neutral, [-0.85, 0, 0.25]],
    )
    track(
      nodes.upperArmRight,
      'draw-arm',
      [0, duration],
      [neutral, [-0.65, 0, -1.05]],
    )
    track(
      nodes.lowerArmLeft,
      'bow-forearm',
      [0, duration],
      [neutral, [0.15, 0, 0.38]],
    )
    track(
      nodes.lowerArmRight,
      'draw-forearm',
      [0, duration],
      [neutral, [0.08, 0, -1.0]],
    )
    return
  }
  if (name === 'talk') {
    track(
      nodes.lowerArmRight,
      'talk-forearm',
      [0, duration / 2, duration],
      [neutral, [0, 0, -0.8], neutral],
    )
    return
  }
  if (name === 'death') {
    track(nodes.pelvis, 'pelvis', [0, duration], [neutral, [0, 0, Math.PI / 2]])
    return
  }

  track(nodes.pelvis, 'pelvis', [0, duration], [neutral, neutral])
}

function addHoundAnimation(builder, nodes, name, duration) {
  const animation = builder.document.createAnimation(name)
  const track = (target, trackName, times, rotations) =>
    addRotationTrack(
      builder.document,
      builder.buffer,
      animation,
      target,
      name,
      trackName,
      times,
      rotations,
    )
  const neutral = [0, 0, 0]
  if (name === 'idle') {
    track(
      nodes.head,
      'head',
      [0, duration / 2, duration],
      [neutral, [0, 0.12, 0.08], neutral],
    )
    track(
      nodes.tail,
      'tail',
      [0, duration / 2, duration],
      [
        [0, 0, 0.72],
        [0, 0.18, 0.92],
        [0, 0, 0.72],
      ],
    )
  } else if (name === 'run') {
    const times = [
      0,
      duration * 0.25,
      duration * 0.5,
      duration * 0.75,
      duration,
    ]
    track(nodes.body, 'body', times, [
      [0, 0, 0.08],
      neutral,
      [0, 0, -0.08],
      neutral,
      [0, 0, 0.08],
    ])
    for (let index = 0; index < nodes.legs.length; index += 1) {
      const direction = index % 2 === 0 ? 1 : -1
      track(nodes.legs[index], `leg-${index}`, times, [
        [direction * 0.65, 0, 0],
        neutral,
        [direction * -0.65, 0, 0],
        neutral,
        [direction * 0.65, 0, 0],
      ])
    }
    track(nodes.tail, 'tail', times, [
      [0, -0.18, 0.78],
      [0, 0.2, 0.92],
      [0, -0.12, 0.74],
      [0, 0.24, 0.9],
      [0, -0.18, 0.78],
    ])
  } else if (name === 'bite') {
    track(
      nodes.head,
      'head',
      [0, 0.35, 0.45, duration],
      [neutral, [0, 0, -0.55], [0, 0, 0.42], neutral],
    )
  } else if (name === 'death') {
    track(nodes.body, 'body', [0, duration], [neutral, [0, 0, Math.PI / 2]])
  }
}

function buildHuman(name, role) {
  const builder = createBuilder(name)
  const { root, part, joint, painted } = builder
  const coat = {
    hero: '#557880',
    hollen: '#bcac89',
    archer: '#8d826a',
    brigand: '#695e56',
  }[role]
  const yoke = {
    hero: '#72929a',
    hollen: '#998762',
    archer: '#645e51',
    brigand: '#514b47',
  }[role]
  const hair = role === 'hollen' ? '#827b6c' : '#493936'
  const leather = '#573f33'
  const soles = '#342c29'
  const trousers = '#494a47'
  const cuff = '#ddcba6'
  const skin = '#c68e6b'
  const pelvis = joint(root, 'pelvis', [0, 0.86, 0])
  painted(pelvis, 'pelvisMesh', (band) => {
    band(coat, [
      [-0.04, 0.209, 0.135],
      [0.055, 0.202, 0.137],
      [0.14, 0.175, 0.112],
    ])
    band(
      leather,
      [
        [0.084, 0.198, 0.14],
        [0.145, 0.19, 0.134],
      ],
      10,
    )
    band(
      '#b4a27f',
      [
        [0.089, 0.04, 0.009, 0.139],
        [0.14, 0.04, 0.009, 0.139],
      ],
      6,
      true,
    )
    band(
      '#855e42',
      [
        [0.005, 0.055, 0.034, -0.083, 0.17],
        [0.023, 0.069, 0.046, -0.083, 0.17],
        [0.121, 0.064, 0.04, -0.083, 0.17],
      ],
      8,
      true,
    )
    band(
      leather,
      [
        [0.072, 0.07, 0.05, -0.083, 0.17],
        [0.129, 0.066, 0.045, -0.083, 0.17],
      ],
      8,
      true,
    )
  })
  const torso = joint(pelvis, 'torso', [0, 0.39, 0])
  painted(torso, 'torsoMesh', (band) => {
    band(
      coat,
      [
        [-0.28, 0.172, 0.111],
        [-0.227, 0.189, 0.132],
        [-0.14, 0.185, 0.12],
        [0.062, 0.248, 0.149],
        [0.151, 0.235, 0.135],
        [0.217, 0.105, 0.088],
      ],
      10,
    )
    band(
      yoke,
      [
        [0.04, 0.253, 0.152, 0, 0, 0.014],
        [0.14, 0.257, 0.15],
        [0.207, 0.133, 0.098],
        [0.224, 0.086, 0.078],
      ],
      10,
    )
    band(
      role === 'hero' ? '#ab483a' : leather,
      [
        [0.195, 0.128, 0.104],
        [0.227, 0.135, 0.118, 0, 0, 0.014],
        [0.268, 0.111, 0.094, 0, 0, -0.014],
      ],
      10,
    )
    // Two seams frame the opening of the coat.
    for (const side of [-1, 1]) {
      band(
        cuff,
        [
          [0.016, 0.008, 0.007, 0.151, side * 0.012],
          [0.137, 0.015, 0.011, 0.149, side * 0.052],
          [0.196, 0.02, 0.013, 0.107, side * 0.083],
        ],
        4,
      )
    }
  })
  const head = joint(pelvis, 'head', [0, 0.8, 0])
  painted(head, 'headMesh', (band) => {
    band(skin, [
      [-0.205, 0.075, 0.076],
      [-0.076, 0.073, 0.069],
    ])
    band(
      skin,
      [
        [-0.139, 0.049, 0.066, 0.044],
        [-0.089, 0.092, 0.11, 0.015],
        [-0.011, 0.113, 0.119, 0.014],
        [0.069, 0.11, 0.116, 0.003],
        [0.111, 0.08, 0.085],
      ],
      10,
    )
    band(
      '#b67c59',
      [
        [-0.058, 0.021, 0.023, 0.127],
        [0.008, 0.011, 0.012, 0.124],
      ],
      5,
    )
    for (const s of [-1, 1]) {
      band(
        skin,
        [
          [-0.055, 0.01, 0.018, 0, s * 0.109],
          [0.005, 0.024, 0.027, 0, s * 0.109],
        ],
        5,
      )
      band(
        '#3f302b',
        [
          [-0.017, 0.019, 0.013, 0.123, s * 0.045],
          [-0.004, 0.022, 0.014, 0.123, s * 0.045],
        ],
        4,
      )
      band(
        hair,
        [
          [0.002, 0.028, 0.016, 0.121, s * 0.044],
          [0.015, 0.025, 0.014, 0.121, s * 0.044, 0.005 * s],
        ],
        4,
      )
    }
    band(
      '#834d3b',
      [
        [-0.092, 0.028, 0.007, 0.125],
        [-0.084, 0.031, 0.007, 0.125],
      ],
      4,
    )
    // Sweep the crown off-center, leaving a fuller silhouette at the nape.
    band(
      hair,
      [
        [-0.13, 0.069, 0.058, -0.065],
        [-0.048, 0.117, 0.086, -0.048],
        [0.047, 0.128, 0.129, -0.012],
        [0.105, 0.107, 0.117, -0.012, -0.012],
        [0.141, 0.064, 0.075, -0.017, -0.024],
      ],
      10,
    )
    band(
      hair,
      [
        [0.024, 0.08, 0.04, 0.09, 0.026, 0.029],
        [0.081, 0.108, 0.066, 0.061],
        [0.135, 0.068, 0.04, 0.053, -0.018],
      ],
      8,
    )
    if (role === 'hero') {
      band('#362a27', [
        [-0.077, 0.045, 0.04, -0.14],
        [-0.047, 0.063, 0.052, -0.14],
        [0.008, 0.065, 0.061, -0.14],
        [0.041, 0.044, 0.037, -0.132],
      ])
    }
    if (role === 'hollen') {
      band(hair, [
        [-0.164, 0.054, 0.058, 0.053],
        [-0.115, 0.088, 0.084, 0.052],
        [-0.074, 0.094, 0.095, 0.044],
      ])
    }
  })
  const nodes = {
    pelvis,
    torso,
    head,
    upperArmLeft: null,
    upperArmRight: null,
    lowerArmLeft: null,
    lowerArmRight: null,
    handLeft: null,
    handRight: null,
    upperLegLeft: null,
    upperLegRight: null,
  }
  for (const side of [-1, 1]) {
    const sideName = side < 0 ? 'L' : 'R'
    const upperArm = joint(
      pelvis,
      `upperArm.${sideName}`,
      [side * 0.255, 0.535, 0],
      [0, 0, side * 0.08],
    )
    painted(upperArm, `rolledCuff.${sideName}`, (band) => {
      band(coat, [
        [-0.29, 0.08, 0.076],
        [-0.221, 0.092, 0.096],
        [-0.14, 0.084, 0.089],
        [-0.044, 0.103, 0.112],
        [0.032, 0.079, 0.084],
        [0.06, 0.042, 0.046, 0, -side * 0.022],
      ])
      band(cuff, [
        [-0.309, 0.078, 0.079],
        [-0.288, 0.091, 0.093],
        [-0.25, 0.093, 0.096, 0, 0, 0.012],
        [-0.236, 0.081, 0.085],
      ])
      band('#b2a385', [
        [-0.29, 0.094, 0.095, 0, 0, 0.004],
        [-0.28, 0.093, 0.097, 0, 0, 0.007],
      ])
    })
    const lowerArm = joint(
      upperArm,
      `lowerArm.${sideName}`,
      [0, -0.31, 0],
      [-0.16, 0, 0],
    )
    painted(lowerArm, `forearm.${sideName}`, (band) => {
      band(skin, [
        [-0.288, 0.044, 0.047],
        [-0.215, 0.049, 0.052],
        [-0.085, 0.073, 0.076],
        [-0.022, 0.067, 0.063],
        [0.049, 0.055, 0.061],
      ])
      band(leather, [
        [-0.272, 0.05, 0.055],
        [-0.218, 0.056, 0.059],
      ])
    })
    const hand = joint(lowerArm, `hand.${sideName}`, [0, -0.27, 0])
    painted(hand, `handMesh.${sideName}`, (band) => {
      band(
        skin,
        [
          [-0.124, 0.035, 0.039],
          [-0.09, 0.048, 0.058],
          [-0.036, 0.049, 0.063],
          [0, 0.041, 0.046],
        ],
        7,
      )
      band(
        skin,
        [
          [-0.083, 0.02, 0.027, 0.04, -side * 0.027],
          [-0.025, 0.022, 0.025, 0.04, -side * 0.027],
        ],
        5,
      )
    })
    const upperLeg = joint(pelvis, `upperLeg.${sideName}`, [
      side * 0.111,
      -0.02,
      0,
    ])
    painted(upperLeg, `coatPanel.${sideName}`, (band) => {
      band(trousers, [
        [-0.459, 0.075, 0.08, 0.008],
        [-0.41, 0.086, 0.086, 0.009],
        [-0.337, 0.082, 0.08],
        [-0.125, 0.112, 0.113],
        [0.055, 0.098, 0.1],
      ])
      band(
        coat,
        [
          [-0.229, 0.121, 0.167, -0.019, side * 0.01, side * 0.012],
          [-0.129, 0.119, 0.154, -0.008],
          [0.06, 0.111, 0.131, 0, -side * 0.011],
        ],
        8,
        true,
      )
      band(
        yoke,
        [
          [-0.228, 0.122, 0.169, -0.019, side * 0.01, side * 0.012],
          [-0.206, 0.123, 0.168, -0.018, side * 0.01, side * 0.01],
        ],
        8,
        true,
      )
    })
    const lowerLeg = joint(upperLeg, `lowerLeg.${sideName}`, [0, -0.415, 0])
    painted(lowerLeg, `foot.${sideName}`, (band) => {
      band(trousers, [
        [-0.181, 0.066, 0.076],
        [-0.076, 0.091, 0.095],
        [0.013, 0.074, 0.072],
      ])
      band(leather, [
        [-0.371, 0.068, 0.074],
        [-0.29, 0.058, 0.065],
        [-0.202, 0.068, 0.076, -0.012],
        [-0.092, 0.089, 0.089, -0.009],
      ])
      band('#856349', [
        [-0.134, 0.092, 0.096, -0.009],
        [-0.081, 0.097, 0.098, -0.009, 0, side * 0.012],
      ])
      band(
        soles,
        [
          [-0.425, 0.081, 0.154, 0.058],
          [-0.392, 0.082, 0.158, 0.058],
        ],
        8,
        true,
      )
      band(
        leather,
        [
          [-0.399, 0.079, 0.154, 0.058],
          [-0.344, 0.074, 0.151, 0.058],
          [-0.297, 0.063, 0.079, 0.01],
        ],
        8,
        true,
      )
    })
    if (side < 0) {
      nodes.upperArmLeft = upperArm
      nodes.lowerArmLeft = lowerArm
      nodes.handLeft = hand
      nodes.upperLegLeft = upperLeg
    } else {
      nodes.upperArmRight = upperArm
      nodes.lowerArmRight = lowerArm
      nodes.handRight = hand
      nodes.upperLegRight = upperLeg
    }
  }
  if (role === 'brigand') {
    const sword = joint(nodes.handRight, 'sword', [0, -0.04, 0.02])
    part(
      sword,
      'swordBlade',
      'leaf',
      'iron',
      [0, -0.38, 0],
      [0.3, 0.72, 0.22],
      [0, 0, -0.18],
    )
    part(sword, 'swordHilt', 'box', 'iron', [0, -0.04, 0], [0.34, 0.06, 0.08])
    const buckler = joint(
      nodes.lowerArmLeft,
      'buckler',
      [0, -0.13, 0.18],
      [Math.PI / 2, 0, 0],
    )
    part(
      buckler,
      'bucklerFace',
      'cylinder',
      'iron',
      [0, 0, 0],
      [0.62, 0.1, 0.62],
    )
    part(
      buckler,
      'bucklerBoss',
      'capsule',
      'iron',
      [0, 0.03, 0],
      [0.16, 0.1, 0.16],
    )
    painted(pelvis, 'leaderSash', (band) => {
      band(
        PALETTE.accent,
        [
          [0.33, 0.231, 0.146, 0, -0.021, -0.077],
          [0.419, 0.251, 0.159, 0, -0.015, -0.077],
        ],
        10,
      )
    })
  } else if (role === 'archer') {
    const bow = joint(nodes.handLeft, 'shortBow', [0, -0.08, 0.06])
    part(
      bow,
      'bowUpper',
      'cylinder',
      'wood',
      [0.09, 0.23, 0],
      [0.055, 0.48, 0.055],
      [0, 0, -0.28],
    )
    part(
      bow,
      'bowLower',
      'cylinder',
      'wood',
      [-0.09, -0.23, 0],
      [0.055, 0.48, 0.055],
      [0, 0, -0.28],
    )
    part(bow, 'bowGrip', 'box', 'wood', [0, 0, 0], [0.08, 0.2, 0.08])
    part(
      bow,
      'bowString',
      'cylinder',
      'iron',
      [0, 0, -0.015],
      [0.018, 0.86, 0.018],
    )
  } else if (role === 'hero') {
    for (let i = 0; i < 3; i++)
      painted(
        pelvis,
        `lineCoil.${i}`,
        (_, loop) => {
          loop(
            ['#d5ad75', '#bf935a', '#f1d39c'][i],
            [0, 0, 0],
            [0.123 - i * 0.014, 0.192 - i * 0.012, 0.125],
            0.014,
            -0.365,
          )
        },
        [-0.169 - i * 0.008, 0.45 - i * 0.01, -0.14 - i * 0.024],
        [0.25, -0.3, 0],
      )
    const reachblade = joint(nodes.handRight, 'reachblade', [0, -0.08, 0.03])
    part(
      reachblade,
      'reachbladeBlade',
      'leaf',
      'iron',
      [0, -0.32, 0],
      [0.25, 0.6, 0.18],
      [0, 0, -0.12],
    )
    part(
      reachblade,
      'reachbladeRing',
      'torus',
      'iron',
      [0, 0.02, 0],
      [0.2, 0.2, 0.07],
      [Math.PI / 2, 0, 0],
    )
  } else if (role === 'hollen') {
    for (let i = 0; i < 2; i++)
      painted(
        pelvis,
        `riggerCoil.${i}`,
        (_, loop) => {
          loop(
            i === 0 ? '#855d36' : '#cca36d',
            [0, 0, 0],
            [0.11 - i * 0.018, 0.172 - i * 0.014, 0.11],
            0.013,
            0.345,
            4,
            12,
          )
        },
        [0.17, 0.451 - i * 0.011, 0.136 + i * 0.021],
        [-0.255, -0.34, 0],
      )
  }
  for (const [clip, duration] of CHARACTER_CLIPS[name])
    addHumanAnimation(builder, nodes, clip, duration)
  return builder.document
}

function buildHound() {
  const builder = createBuilder('cliffHound')
  const { root, painted, joint } = builder
  const fur = '#64554b'
  const ruff = '#99856d'
  const dark = '#433d38'
  const body = joint(root, 'body', [0, 0.36, 0])
  painted(body, 'bodyMesh', (band) => {
    band(fur, [
      [-0.126, 0.087, 0.175, 0.095],
      [-0.05, 0.139, 0.326],
      [0.077, 0.151, 0.336],
      [0.145, 0.108, 0.274],
      [0.166, 0.061, 0.133],
    ])
    band(dark, [
      [0.076, 0.124, 0.305],
      [0.117, 0.143, 0.283],
      [0.176, 0.056, 0.239],
    ])
    band(ruff, [
      [-0.132, 0.072, 0.095, 0.206],
      [-0.069, 0.14, 0.152, 0.22],
      [0.049, 0.173, 0.161, 0.215],
      [0.178, 0.127, 0.127, 0.258],
      [0.226, 0.085, 0.085, 0.292],
    ])
  })
  const head = joint(body, 'head', [0, 0.18, 0.342])
  painted(head, 'headMesh', (band) => {
    band(fur, [
      [-0.103, 0.067, 0.096, 0.016],
      [-0.042, 0.123, 0.145],
      [0.061, 0.109, 0.121],
      [0.11, 0.065, 0.063],
    ])
    band(ruff, [
      [-0.088, 0.065, 0.084, 0.131],
      [-0.033, 0.077, 0.101, 0.133],
      [0.021, 0.062, 0.054, 0.105],
    ])
    band(
      '#302d28',
      [
        [-0.046, 0.034, 0.029, 0.219],
        [-0.008, 0.041, 0.034, 0.213],
      ],
      6,
    )
    for (const side of [-1, 1])
      band(
        '#271f19',
        [
          [0, 0.016, 0.015, 0.108, side * 0.071],
          [0.028, 0.017, 0.014, 0.103, side * 0.071, side * 0.006],
        ],
        5,
      )
  })
  const tail = joint(body, 'tail', [0, 0.082, -0.286], [0, 0, 0.72])
  painted(tail, 'tailBase', (band) => {
    band(fur, [
      [0, 0.048, 0.056],
      [0.081, 0.054, 0.063, -0.111],
      [0.151, 0.038, 0.055, -0.226],
    ])
    band(dark, [
      [0.135, 0.042, 0.057, -0.207],
      [0.219, 0.003, 0.004, -0.278],
    ])
  })
  const legs = []
  for (const side of [-1, 1]) {
    painted(head, `ear.${side}`, (band) => {
      band(
        dark,
        [
          [0.043, 0.056, 0.051, -0.048, side * 0.084],
          [0.115, 0.042, 0.037, -0.051, side * 0.095],
          [0.203, 0.006, 0.008, -0.065, side * 0.125],
        ],
        6,
      )
    })
    for (const front of [true, false]) {
      const kind = front ? 'front' : 'back'
      const leg = joint(body, `${kind}Leg.${side}`, [
        side * 0.102,
        -0.024,
        front ? 0.219 : -0.204,
      ])
      const bend = front ? -0.027 : 0.049
      painted(
        leg,
        front ? `frontLegMesh.${side}` : `haunch.${side}`,
        (band) => {
          band(
            fur,
            [
              [-0.201, 0.036, 0.041, bend],
              [-0.127, 0.063, 0.066, bend],
              [0, 0.079, 0.098],
              [0.117, 0.047, 0.054],
            ],
            7,
          )
          band(
            ruff,
            [
              [-0.296, 0.03, 0.033, -bend * 0.72],
              [-0.25, 0.036, 0.044, -bend],
              [-0.177, 0.042, 0.049, bend],
            ],
            6,
          )
          band(
            dark,
            [
              [-0.336, 0.043, 0.078, 0.038 - bend],
              [-0.304, 0.05, 0.073, 0.034 - bend],
              [-0.27, 0.029, 0.039, -bend],
            ],
            6,
          )
        },
      )
      legs.push(leg)
    }
  }
  for (const [clip, duration] of CHARACTER_CLIPS.cliffHound)
    addHoundAnimation(builder, { body, head, tail, legs }, clip, duration)
  return builder.document
}

// Eroded corners and uneven bedding, with the course faces still in contact.
function stoneBlock(b, name, position, size, color, seed) {
  const [x, y, z] = size.map((d) => d * 0.5)
  const wear = Math.sin(seed * 31.7)
  const bevel = 0.033 + 0.013 * wear
  b.painted(
    b.root,
    name,
    (band) => {
      band(
        color,
        [
          [-y, x - bevel, z - bevel],
          [bevel - y, x, z, 0.009 * wear],
          [
            y - bevel,
            x - 0.012 * wear,
            z + 0.008 * wear,
            -0.008 * wear,
            0.012 * wear,
          ],
          [y, x - bevel, z - bevel, 0, 0.008 * wear],
        ],
        12,
        true,
      )
    },
    position,
    [0, wear * 0.023, 0],
  )
}

// The timber kit shares a vertex-colored material. End cuts, grain and
// lashings are baked into the prop rather than separate scene objects.
function timberKit(builder) {
  const wood = ['#87715c', '#9b856a', '#755e4b', '#b1a08b', '#958371']
  let serial = 0
  const add = (draw, position, rotation) =>
    builder.painted(
      builder.root,
      `timber-${serial++}`,
      draw,
      position,
      rotation,
    )
  function beam(
    position,
    [width, height, depth],
    rotation,
    color = wood[serial % wood.length],
  ) {
    const x = width * 0.56
    const z = depth * 0.56
    add(
      (band) =>
        band(
          color,
          [
            [-height / 2, x, z],
            [height / 2, x, z],
          ],
          4,
          true,
        ),
      position,
      rotation,
    )
  }
  function post(x, z, height, radius, lashY) {
    add(
      (band) => {
        band(
          '#77604a',
          [
            [0, radius * 1.13, radius * 1.13],
            [height * 0.62, radius, radius],
            [height, radius * 0.89, radius * 0.94],
          ],
          8,
        )
        band('#514537', [
          [0, radius * 1.18, radius * 1.18],
          [0.32, radius * 1.15, radius * 1.15],
        ])
        for (const sign of [-1, 1])
          band(
            '#a08b76',
            [
              [0.34, 0.008, 0.016, sign * radius],
              [1.61, 0.026, 0.016, sign * radius],
              [height - 0.4, 0.004, 0.01, sign * radius * 0.89],
            ],
            4,
          )
        for (let i = 0; i < 3; i++) {
          const y = lashY + i * 0.058
          band(i === 1 ? '#a57c4c' : '#d2b37e', [
            [y, radius + 0.024, radius + 0.024, 0, 0, i * 0.009],
            [y + 0.048, radius + 0.024, radius + 0.024, 0, 0, i * 0.009],
          ])
        }
      },
      [x, 0, z],
    )
  }
  return { beam, post, add }
}

// Salt-scoured grain, dark feet and crossing turns of hemp. The top of
// the taller post narrows inside the target so both faces stay legible.
function practiceTimber(add, x, target = false) {
  const radius = target ? 0.14 : 0.11
  const top = target ? 2 : 1.5
  const lash = target ? 1.1 : 1.25
  add(
    (band) => {
      band(PALETTE.wood, [
        [0, radius, radius],
        [lash, radius * 0.81, radius * 0.81],
        ...(target ? [[1.25, 0.08, 0.018]] : []),
        [top - 0.035, target ? 0.08 : 0.088, target ? 0.018 : 0.087],
        [top, target ? 0.068 : 0.072, target ? 0.018 : 0.073],
      ])
      band(PALETTE.darkWood, [
        [0, radius, radius],
        [0.17, radius, radius, 0, 0, 0.016],
      ])
      for (const sign of [-1, 1])
        band(
          PALETTE.saltWood,
          [
            [0.19, 0.007, 0.012, sign * radius * 0.94],
            [0.76, 0.028, 0.018, sign * radius * 0.83],
            [lash - 0.09, 0.008, 0.008, sign * radius * 0.82],
          ],
          4,
        )
      for (const turn of [-1, 0, 1]) {
        const y = lash + turn * 0.057
        band(turn ? '#d2b37e' : PALETTE.rope, [
          [y - 0.025, radius, radius, 0, 0, 0.012],
          [y + 0.025, radius, radius, 0, 0, 0.012],
        ])
      }
    },
    [x, 0, 0],
    [0, Math.PI / 8, 0],
  )
}

function buildProp(name) {
  const b = createBuilder(name)
  const p = b.part
  const r = b.root
  switch (name) {
    case 'waystationShelter': {
      const { beam, post, add } = timberKit(b)
      for (const x of [-3.6, 3.6])
        for (const z of [-2.1, 2.1]) {
          post(x, z, 2.88, 0.175, 2.45)
          beam(
            [x - Math.sign(x) * 0.453, 2.35, z],
            [0.156, 1.354, 0.15],
            [0, 0, Math.sign(x) * 0.814],
          )
          beam(
            [x, 2.35, z - Math.sign(z) * 0.432],
            [0.157, 1.343, 0.142],
            [-Math.sign(z) * 0.775, 0, 0],
          )
        }
      for (const z of [-2.1, 2.1])
        beam([0, 2.805, z], [7.84, 0.254, 0.29], undefined, '#5f4a3c')
      for (let i = 0; i < 8; i++)
        beam(
          [0.072 * Math.cos(i * 5), 3.036 + (i % 3) * 0.019, -2.19 + i * 0.624],
          [7.82, 0.128, 0.618],
          [0, (i - 3.5) * 0.0025, i % 2 === 0 ? 0.005 : -0.005],
        )
      for (const x of [-3.6, -1.8, 0, 1.8, 3.6])
        beam([x, 2.906, 0], [0.19, 0.188, 4.75], undefined, '#89725a')
      // A slack line between the two eastern uprights.
      for (let i = 0; i < 8; i++) {
        const height = (t) => 2.48 - 0.42 * (1 - t * t)
        const y0 = height(i / 4 - 1)
        const y1 = height((i + 1) / 4 - 1)
        const length = Math.hypot(0.525, y1 - y0) + 0.014
        add(
          (band) =>
            band(
              '#c39f65',
              [
                [-length / 2, 0.025, 0.025],
                [length / 2, 0.025, 0.025],
              ],
              5,
            ),
          [3.6, (y0 + y1) / 2, -2.1 + (i + 0.5) * 0.525],
          [Math.atan2(0.525, y1 - y0), 0, 0],
        )
      }
      break
    }
    case 'waterBarrel':
      p(r, 'barrel', 'cylinder', 'saltWood', [0, 0.6, 0], [1, 1.2, 1])
      for (let index = 0; index < 8; index += 1) {
        const angle = (index / 8) * Math.PI * 2
        p(
          r,
          `stave-${index}`,
          'box',
          'darkWood',
          [Math.cos(angle) * 0.47, 0.6, Math.sin(angle) * 0.47],
          [0.08, 1.08, 0.08],
          [0, -angle, 0],
        )
      }
      p(
        r,
        'ringTop',
        'torus',
        'iron',
        [0, 1.02, 0],
        [0.62, 0.62, 0.62],
        [Math.PI / 2, 0, 0],
      )
      p(
        r,
        'ringBottom',
        'torus',
        'iron',
        [0, 0.18, 0],
        [0.62, 0.62, 0.62],
        [Math.PI / 2, 0, 0],
      )
      break
    case 'cart': {
      const { beam, add } = timberKit(b)
      for (let i = 0; i < 6; i++)
        beam(
          [
            i % 2 === 0 ? -0.046 : 0.025,
            0.68 + (i % 3) * 0.012,
            -0.66 + i * 0.265,
          ],
          [3.12, 0.135, 0.244],
          [0, (i - 2.5) * 0.006, i % 2 === 0 ? 0.009 : -0.009],
        )
      for (const side of [-1, 1]) {
        beam([side * 1.1, 0.519, 0], [0.18, 0.21, 1.89], undefined, '#503e2e')
        const z = side * 0.74
        beam(
          [0, 0.864, z],
          [3.12, 0.17, 0.118],
          [0, 0, side * 0.015],
          '#917655',
        )
        beam(
          [-0.486, 1.058, z],
          [2.169, 0.143, 0.102],
          [0, 0, side * 0.046],
          '#ad997c',
        )
        beam([1.26, 1.026, z], [0.601, 0.138, 0.11], [0, 0, -0.114], '#7e664f')
        for (const x of [-1.42, 0.32, 1.406]) {
          beam(
            [x, 0.893, z + side * 0.074],
            [0.091, 0.539, 0.075],
            [0, 0, 0.041],
            '#69533d',
          )
          beam(
            [x, 1.052, z + side * 0.118],
            [0.051, 0.041, 0.032],
            undefined,
            '#353a39',
          )
        }
        for (const x of [-1.1, 1.1]) {
          const center = [x, 0.48, side * 0.93]
          add((band, loop) => {
            loop('#4e4037', [0, 0, 0], [0.416, 0.416, 0.64], 0.063, 0, 6, 16)
          }, center)
          for (let i = 0; i < 4; i++)
            beam(
              center,
              [0.861, 0.064, 0.084],
              [0, 0, (i * Math.PI) / 4 + x * 0.17],
              i % 2 ? '#a68b65' : '#8b7255',
            )
          add(
            (band) => {
              band('#6c4e36', [
                [-0.121, 0.113, 0.113],
                [0.121, 0.113, 0.113],
              ])
              band('#3b4142', [
                [-0.156, 0.074, 0.074],
                [0.156, 0.074, 0.074],
              ])
            },
            center,
            [Math.PI / 2, 0, 0],
          )
        }
      }
      break
    }
    case 'tent': {
      const { beam, post, add } = timberKit(b)
      beam([0, 3.077, 0], [0.126, 0.154, 4.257], undefined, '#614a35')
      for (const z of [-1.94, 1.94]) post(0, z, 3.145, 0.092, 2.872)
      // Draped panels sag below the ridge and pull taut near the corners.
      const panels = [
        '#ab9877',
        '#b5a181',
        '#978464',
        '#aa9271',
        '#b6a487',
        '#a18e72',
      ]
      for (const side of [-1, 1]) {
        add((_, __, cloth) => {
          const point = (s, t) => {
            const sag = Math.sin(t * Math.PI)
            const fold = Math.sin(t * Math.PI * 8)
            const x =
              side * (s * 2.986 + 0.068 * Math.sin(s * Math.PI) * fold) +
              0.043 * (1 - s)
            const y =
              0.035 +
              (1 - s) * (3.172 - 0.184 * sag) -
              Math.sin(s * Math.PI) * (0.14 + 0.048 * fold) +
              s * 0.044 * fold
            return [x, y, 3.886 * (t - 0.5)]
          }
          const usingPanel = (s, t) => [
            point(s, t),
            point(s + 0.25, t),
            point(s + 0.25, t + 1 / 12),
            point(s, t + 1 / 12),
          ]
          for (let i = 0; i < 12; i++) {
            for (let j = 0; j < 4; j++) {
              const corners = usingPanel(j / 4, i / 12)
              if (side > 0) corners.reverse()
              cloth(panels[Math.floor(i / 2)], corners)
            }
            const edge = [
              point(0.956, i / 12),
              point(1, i / 12),
              point(1, (i + 1) / 12),
              point(0.956, (i + 1) / 12),
            ]
            for (const corner of edge) corner[0] += side * 0.016
            cloth('#65533e', side > 0 ? edge.reverse() : edge)
          }
          for (const end of [-1, 1]) {
            const x = side * 2.96
            const z = end * 1.939
            const pull = side * (end === 1 ? 0.78 : 0.27)
            const top = [0.043, 3.196, z]
            const knee = [pull, 0.958, z + end * 0.128]
            const edge = [x, 0.05, z]
            const bottom = [pull * 1.168, 0.072, z + end * 0.162]
            const panel = (hex, points) =>
              cloth(hex, side * end > 0 ? points : points.reverse())
            panel('#938064', [top, knee, edge])
            panel('#827055', [knee, bottom, edge])
            panel('#ccba91', [
              top,
              [pull - side * 0.082, 0.951, knee[2] + end * 0.02],
              knee,
            ])
            panel('#705c46', [
              top,
              [side * 0.285, 2.29, z + end * 0.073],
              [pull, 0.958, knee[2] + end * 0.01],
            ])
          }
        })
      }
      break
    }
    case 'campFire': {
      const { add } = timberKit(b)
      for (const z of [-0.224, 0.224])
        add(
          (band) =>
            band('#44352e', [
              [-0.56, 0.101, 0.105],
              [0.566, 0.089, 0.091],
            ]),
          [0, 0.115, z],
          [0, z * 0.47, Math.PI / 2],
        )
      add((band) => {
        band(
          '#5f3021',
          [
            [0.007, 0.449, 0.41],
            [0.096, 0.398, 0.369],
          ],
          10,
        )
        for (let i = 0; i < 11; i++) {
          const angle = (2 * Math.PI * i) / 11
          const x = Math.sin(angle)
          const z = Math.cos(angle)
          band(
            i % 2 ? '#615954' : '#756e62',
            [
              [0, 0.187, 0.16, z * 0.634, x * 0.634],
              [0.116, 0.164, 0.154, z * 0.632, x * 0.632],
              [0.173 + (i % 3) * 0.024, 0.093, 0.084, z * 0.627, x * 0.627],
            ],
            6,
          )
          band(
            i % 2 ? '#ca5b24' : '#973517',
            [
              [0.065, 0.115, 0.102, z * 0.144, x * 0.284],
              [0.111 + (i % 3) * 0.026, 0.076, 0.079, z * 0.145, x * 0.285],
            ],
            6,
          )
        }
      })
      break
    }
    case 'lookout': {
      const { beam, post } = timberKit(b)
      for (const x of [-1.2, 1.2])
        for (const z of [-1.2, 1.2]) {
          post(x, z, 4.833, 0.182, 4.429)
          beam([x, 5.36, z], [0.169, 1.17, 0.17])
        }
      for (let i = 0; i < 7; i++)
        beam(
          [0, 4.817 + (i % 2) * 0.015, -1.22 + i * 0.405],
          [2.904, 0.162, 0.397],
          [0, (i % 2) * 0.011, 0],
        )
      for (const s of [-1, 1]) {
        const v = s * 1.2
        for (const angle of [-0.486, 0.486]) {
          beam([0, 2.387, v], [0.177, 5.081, 0.165], [0, 0, angle])
          beam([v, 2.387, 0], [0.165, 5.081, 0.177], [angle, 0, 0])
        }
        beam([0, 5.701, v], [2.641, 0.173, 0.161])
        beam([v, 5.701, 0], [0.161, 0.173, 2.641])
        beam([0, 4.651, v], [2.758, 0.225, 0.231])
        beam([s * 0.363, 2.39, 1.437], [0.131, 4.793, 0.108])
      }
      for (let rung = 0; rung < 8; rung++)
        beam([0, 0.394 + rung * 0.57, 1.457], [0.858, 0.106, 0.11])
      break
    }
    case 'ruinFramePost': {
      const colors = ['#858984', '#797c7b', '#a1a197', '#878c8c', '#969588']
      for (let course = 0; course < 6; course++)
        for (const side of [-1, 1]) {
          const seed = course * 2 + (side > 0 ? 1 : 0)
          const seam = 0.046 * Math.sin(3.7 * course)
          stoneBlock(
            b,
            `stone-${seed}`,
            [side * 0.338 + seam, ((course + 0.5) * 4) / 6, 0],
            [0.676 - side * 2 * seam, 4 / 6, 1.342],
            colors[seed % colors.length],
            seed,
          )
        }
      break
    }
    case 'ruinLintel':
      for (let block = 0; block < 8; block++)
        stoneBlock(
          b,
          `lintel-block-${block}`,
          [(block - 3.5) * 1.612, 0, 0],
          [1.612, 0.762, 1.338],
          block % 3 === 1 ? '#777c7c' : '#8b8c85',
          block,
        )
      break
    case 'porticoPillar': {
      const heights = [0, 0.255, 0.431, 1.125, 1.756, 2.678, 2.922, 3.2]
      const colors = [
        '#616b6c',
        '#798385',
        '#374347',
        '#434e50',
        '#394549',
        '#697578',
        '#565f61',
      ]
      for (let i = 0; i < colors.length; i++) {
        const width = [0.69, 0.655, 0.574, 0.592, 0.585, 0.65, 0.691][i]
        stoneBlock(
          b,
          `pillar-course-${i}`,
          [0, (heights[i] + heights[i + 1]) / 2, 0],
          [width, heights[i + 1] - heights[i], width],
          colors[i],
          i + 51,
        )
      }
      for (const y of [0.478, 2.352, 2.632])
        p(r, `iron-collar-${y}`, 'box', 'iron', [0, y, 0], [0.624, 0.09, 0.624])
      for (const side of [-1, 1])
        p(
          r,
          `iron-holder-${side}`,
          'torus',
          'iron',
          [0, 2.233, side * 0.318],
          [0.244, 0.19, 0.267],
          [Math.PI / 2, 0, 0],
        )
      break
    }
    case 'ropeRailPost':
      p(
        r,
        'post',
        'cylinder',
        'saltWood',
        [0, 0.55, 0],
        [0.2, 1.1, 0.2],
        [0.012, 0, -0.01],
      )
      p(
        r,
        'postCap',
        'box',
        'darkWood',
        [0, 1.02, 0],
        [0.24, 0.12, 0.24],
        [0, 0.08, 0],
      )
      p(
        r,
        'ring',
        'torus',
        'iron',
        [0, 0.9, 0],
        [0.2, 0.2, 0.08],
        [Math.PI / 2, 0, 0],
      )
      p(r, 'lashing', 'torus', 'rope', [0, 0.8, 0], [0.24, 0.24, 0.07])
      break
    case 'frameShelterKey':
      p(
        r,
        'ring',
        'torus',
        'iron',
        [0, 0, 0],
        [0.6, 0.6, 0.18],
        [Math.PI / 2, 0, 0],
      )
      p(r, 'shaft', 'box', 'iron', [0.52, 0, 0], [0.7, 0.1, 0.1])
      p(r, 'tooth', 'box', 'iron', [0.82, -0.12, 0], [0.1, 0.28, 0.1])
      break
    case 'practiceRail': {
      const { add } = timberKit(b)
      for (const x of [-1.5, 1.5]) practiceTimber(add, x)
      // Twist two strands within the original 9 cm rope silhouette.
      add(
        (band) => {
          for (const side of [-1, 1]) {
            const strand = Array.from({ length: 41 }, (_, i) => {
              const angle = (i * Math.PI) / 2
              return [
                3 * (i / 40 - 0.5),
                0.028,
                0.028,
                side * 0.017 * Math.sin(angle),
                side * 0.017 * Math.cos(angle),
              ]
            })
            band(side < 0 ? '#cbaa70' : PALETTE.rope, strand, 5)
          }
        },
        [0, 1.25, 0],
        [0, 0, Math.PI / 2],
      )
      break
    }
    case 'targetPost': {
      const { add } = timberKit(b)
      practiceTimber(add, 0, true)
      // Symmetric layers keep the rings visible from either side of the rail.
      add(
        (band) => {
          for (const [color, radius, depth] of [
            [PALETTE.darkWood, 0.45, 0.048],
            ['#d8c59b', 0.399, 0.051],
            ['#473c33', 0.306, 0.054],
            ['#d8c59b', 0.212, 0.057],
            [PALETTE.accent, 0.111, 0.06],
          ])
            band(
              color,
              [
                [-depth, radius, radius],
                [depth, radius, radius],
              ],
              16,
            )
        },
        [0, 1.7, 0],
        [Math.PI / 2, Math.PI / 16, 0],
      )
      break
    }
    case 'snagPost':
      p(r, 'post', 'cylinder', 'wood', [0, 0.8, 0], [0.5, 1.6, 0.5])
      p(
        r,
        'ring',
        'torus',
        'iron',
        [0, 1.35, 0],
        [0.55, 0.55, 0.18],
        [Math.PI / 2, 0, 0],
      )
      break
    case 'hollowGate':
      for (const x of [-1.2, 0, 1.2])
        p(r, `bar-${x}`, 'box', 'stone', [x, 1.5, 0], [0.35, 3, 0.6])
      p(r, 'crossbar', 'box', 'stone', [0, 2.5, 0], [3, 0.3, 0.6])
      break
    case 'tassel':
      p(r, 'clothTassel', 'box', 'accent', [0, -0.125, 0], [0.06, 0.25, 0.025])
      break
    default:
      throw new Error(`Unknown model ${name}`)
  }
  return b.document
}

function buildModel(name) {
  if (name === 'hero') return buildHuman(name, 'hero')
  if (name === 'roadBrigand') return buildHuman(name, 'brigand')
  if (name === 'brigandArcher') return buildHuman(name, 'archer')
  if (name === 'hollen') return buildHuman(name, 'hollen')
  if (name === 'cliffHound') return buildHound()
  return buildProp(name)
}

await mkdir(OUTPUT, { recursive: true })
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

for (const name of MODEL_NAMES) {
  const document = buildModel(name)
  const animated = Object.hasOwn(CHARACTER_CLIPS, name)
  if (animated)
    await document.transform(
      weld(),
      dedup(),
      prune(),
      quantize({ quantizePosition: 14, quantizeNormal: 10 }),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    )
  else
    await document.transform(
      dedup(),
      flatten(),
      join({ keepNamed: false }),
      weld(),
      prune(),
      quantize({ quantizePosition: 14, quantizeNormal: 10 }),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    )
  await io.write(resolve(OUTPUT, `${name}.glb`), document)
  console.log(`built public/models/${name}.glb`)
}
