import { useGLTF } from '@react-three/drei'
import type { ThreeElements } from '@react-three/fiber'
import { Component, Suspense, useEffect, useMemo, type ReactNode } from 'react'
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  type AnimationClip,
  type Object3D,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { MODEL_ASSETS, type ModelId } from '../../data/models'
import { finishProp, lightSilhouette } from './surfaceFinish'
import {
  recordModelLoaded,
  reportModelFailure,
  useModelAvailability,
} from './modelAvailability'

const characterGeometry = new WeakMap<Object3D, BufferGeometry>()

// These parts have independent visibility, pose or hit feedback at runtime.
const separateParts = new Set(['reachblade', 'sword', 'buckler', 'leaderSash'])

type CharacterPart = Mesh<BufferGeometry, MeshStandardMaterial>

function rigidPartGeometry(mesh: CharacterPart, jointIndex: number) {
  const source = mesh.geometry
  const positions = source.getAttribute('position')
  const normals = source.getAttribute('normal')
  const paint = source.getAttribute('color')
  const base = mesh.material.color
  const count = positions.count
  const position = new Float32BufferAttribute(count * 3, 3)
  const normal = new Float32BufferAttribute(count * 3, 3)
  const color = new Float32BufferAttribute(count * 3, 3)
  const skinIndex = new Uint16BufferAttribute(count * 4, 4)
  const skinWeight = new Float32BufferAttribute(count * 4, 4)

  // Accessor getters decode normalized GLB values. Bake transforms into float
  // storage, since writing a world-space position back to Int16 can wrap it.
  for (let i = 0; i < count; i += 1) {
    position.setXYZ(i, positions.getX(i), positions.getY(i), positions.getZ(i))
    normal.setXYZ(i, normals.getX(i), normals.getY(i), normals.getZ(i))
    color.setXYZ(
      i,
      base.r * (paint?.getX(i) ?? 1),
      base.g * (paint?.getY(i) ?? 1),
      base.b * (paint?.getZ(i) ?? 1),
    )
    skinIndex.setX(i, jointIndex)
    skinWeight.setX(i, 1)
  }
  const result = new BufferGeometry()
  result.setIndex(source.index)
  result.setAttribute('position', position)
  result.setAttribute('normal', normal)
  result.setAttribute('color', color)
  result.setAttribute('skinIndex', skinIndex)
  result.setAttribute('skinWeight', skinWeight)
  return result.applyMatrix4(mesh.matrixWorld)
}

function batchCharacter(object: Object3D, source: Object3D) {
  const parts: CharacterPart[] = []
  const joints = new Map<Object3D, number>()
  function collect(node: Object3D) {
    if (separateParts.has(node.name)) return
    if (
      node instanceof Mesh &&
      node.material instanceof MeshStandardMaterial &&
      !node.children.length &&
      node.parent
    ) {
      if (!joints.has(node.parent)) joints.set(node.parent, joints.size)
      parts.push(node)
    }
    for (const child of node.children) collect(child)
  }
  collect(object)
  if (parts.length < 2) return null

  // The detached GLB clone is in model space. Clones of the same source have
  // identical traversal order, so only the pose and tint are per actor.
  object.updateMatrixWorld(true)
  let geometry = characterGeometry.get(source)
  if (!geometry) {
    const pieces = parts.map((mesh) =>
      rigidPartGeometry(mesh, joints.get(mesh.parent!)!),
    )
    geometry = mergeGeometries(pieces, false) ?? undefined
    for (const piece of pieces) piece.dispose()
    if (!geometry) return null
    characterGeometry.set(source, geometry)
  }

  // An identity bone follows each original joint. The existing clip bindings
  // continue to drive those joints, including legs, head, hands and tail.
  const bones = Array.from(joints.keys(), (joint) => {
    const bone = new Bone()
    joint.add(bone)
    return bone
  })
  for (const mesh of parts) mesh.removeFromParent()
  object.updateMatrixWorld(true)
  const body = new SkinnedMesh(
    geometry,
    lightSilhouette(
      new MeshStandardMaterial({
        roughness: parts[0].material.roughness,
        vertexColors: true,
      }),
    ),
  )
  body.name = 'optimized-body'
  body.castShadow = true
  body.receiveShadow = true
  body.bind(new Skeleton(bones), object.matrixWorld)
  object.add(body)
  return body
}

type LoadedModelProps = {
  readonly model: ModelId
  readonly path: string
  readonly onReady?: (
    object: Object3D,
    animations: readonly AnimationClip[],
  ) => void
}

function LoadedModel({ model, path, onReady }: LoadedModelProps) {
  const { scene, animations } = useGLTF(path, false, true)
  const { object, body, finishes } = useMemo(() => {
    const clone = scene.clone(true)
    const finishes: MeshStandardMaterial[] = []
    clone.traverse((child) => {
      if (!(child instanceof Mesh)) return
      if (
        !animations.length &&
        child.material instanceof MeshStandardMaterial
      ) {
        const material = finishProp(model, child.material)
        if (material !== child.material) {
          finishes.push(material)
          child.material = material
        }
      }
      child.castShadow = true
      child.receiveShadow = true
    })
    const body = animations.length ? batchCharacter(clone, scene) : null
    return { object: clone, body, finishes }
  }, [animations, scene, model])

  useEffect(
    () => () => {
      body?.skeleton.dispose()
      body?.material.dispose()
      for (const material of finishes) material.dispose()
    },
    [body, finishes],
  )

  useEffect(() => {
    recordModelLoaded(model)
    onReady?.(object, animations)
  }, [animations, model, object, onReady])
  return <primitive object={object} dispose={null} />
}

export type ModelSlotProps = Omit<ThreeElements['group'], 'children'> & {
  readonly model: ModelId
  readonly fallback: ReactNode
  readonly loadedScale?: number
  readonly onReady?: (
    object: Object3D,
    animations: readonly AnimationClip[],
  ) => void
}

type ModelErrorBoundaryProps = {
  readonly path: string
  readonly fallback: ReactNode
  readonly children: ReactNode
}

type ModelErrorBoundaryState = { readonly failed: boolean }

class ModelErrorBoundary extends Component<
  ModelErrorBoundaryProps,
  ModelErrorBoundaryState
> {
  state: ModelErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ModelErrorBoundaryState {
    return { failed: true }
  }

  componentDidCatch(): void {
    reportModelFailure(this.props.path)
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export function ModelSlot({
  model,
  fallback,
  loadedScale = 1,
  onReady,
  ...groupProps
}: ModelSlotProps) {
  const definition = MODEL_ASSETS[model]
  const availability = useModelAvailability(model)

  return (
    <group {...groupProps} name={`model-${definition.id}`}>
      {availability === 'ready' ? (
        <ModelErrorBoundary
          key={definition.path}
          path={definition.path}
          fallback={fallback}
        >
          <Suspense fallback={fallback}>
            <group
              position={[
                definition.offset[0] * loadedScale,
                definition.offset[1] * loadedScale,
                definition.offset[2] * loadedScale,
              ]}
              scale={definition.scale * loadedScale}
            >
              <LoadedModel
                model={model}
                path={definition.path}
                onReady={onReady}
              />
            </group>
          </Suspense>
        </ModelErrorBoundary>
      ) : (
        fallback
      )}
    </group>
  )
}
