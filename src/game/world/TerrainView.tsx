import {
  CuboidCollider,
  HeightfieldCollider,
  RigidBody,
} from '@react-three/rapier'
import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, LOD, Mesh } from 'three'
import { VISUALS } from '../../data/visuals'
import { ZONE } from '../../data/zone'
import { groundMaterial } from './coastalSurface'
import { ROAD_LENGTH, roadPointAt, roadProgressAt } from './road'
import {
  fillColumnMajorHeightGrid,
  fillHeightGrid,
  heightGridIndex,
  TERRAIN_CELL_SIZE,
  TERRAIN_DEPTH,
  TERRAIN_WIDTH,
  worldXForGridIndex,
  worldZForGridIndex,
} from './terrain'

const grassColor = new Color(VISUALS.terrain.grassColor)
const dirtColor = new Color(VISUALS.terrain.dirtColor)
const rockColor = new Color(VISUALS.terrain.rockColor)

function smoothStep(minimum: number, maximum: number, value: number): number {
  const normalized = Math.max(
    0,
    Math.min(1, (value - minimum) / (maximum - minimum)),
  )
  return normalized * normalized * (3 - 2 * normalized)
}

function createChunkGeometry(
  grid: Float32Array,
  startX: number,
  startZ: number,
  cells: number,
  step: number,
  centerX: number,
  centerZ: number,
): BufferGeometry {
  const resolution = ZONE.heightmap.resolution
  const cellsPerSide = Math.floor(cells / step)
  const verticesPerSide = cellsPerSide + 1
  const positions = new Float32Array(verticesPerSide * verticesPerSide * 3)
  const uvs = new Float32Array(verticesPerSide * verticesPerSide * 2)
  const colors = new Float32Array(verticesPerSide * verticesPerSide * 3)
  const indices = new Uint32Array(cellsPerSide * cellsPerSide * 6)
  const nearest = { x: 0, z: 0 }

  for (let z = 0; z < verticesPerSide; z += 1) {
    const gridZ = startZ + z * step
    for (let x = 0; x < verticesPerSide; x += 1) {
      const gridX = startX + x * step
      const vertex = z * verticesPerSide + x
      const positionOffset = vertex * 3
      const worldX = worldXForGridIndex(gridX)
      const worldZ = worldZForGridIndex(gridZ)
      positions[positionOffset] = worldX - centerX
      positions[positionOffset + 1] =
        grid[heightGridIndex(gridX, gridZ, resolution)]
      positions[positionOffset + 2] = worldZ - centerZ
      const previousX = Math.max(0, gridX - step)
      const nextX = Math.min(resolution - 1, gridX + step)
      const previousZ = Math.max(0, gridZ - step)
      const nextZ = Math.min(resolution - 1, gridZ + step)
      const slopeX =
        (grid[heightGridIndex(nextX, gridZ, resolution)] -
          grid[heightGridIndex(previousX, gridZ, resolution)]) /
        Math.max(TERRAIN_CELL_SIZE, (nextX - previousX) * TERRAIN_CELL_SIZE)
      const slopeZ =
        (grid[heightGridIndex(gridX, nextZ, resolution)] -
          grid[heightGridIndex(gridX, previousZ, resolution)]) /
        Math.max(TERRAIN_CELL_SIZE, (nextZ - previousZ) * TERRAIN_CELL_SIZE)
      const slope = Math.hypot(slopeX, slopeZ)
      const height = positions[positionOffset + 1]
      const highRock = smoothStep(
        VISUALS.terrain.highRockStart,
        VISUALS.terrain.highRockEnd,
        height,
      )
      const steepRock = smoothStep(
        VISUALS.terrain.rockSlopeStart,
        VISUALS.terrain.rockSlopeEnd,
        slope,
      )
      const rockWeight = Math.min(1, steepRock * 0.82 + highRock * 0.42)
      const dirtSlope = smoothStep(
        VISUALS.terrain.dirtSlopeStart,
        VISUALS.terrain.dirtSlopeEnd,
        slope,
      )
      const dirtWeight =
        (1 - rockWeight) * (0.16 + dirtSlope * 0.5 + highRock * 0.16)
      const grassWeight = Math.max(0, 1 - rockWeight - dirtWeight)
      colors[positionOffset] =
        grassColor.r * grassWeight +
        dirtColor.r * dirtWeight +
        rockColor.r * rockWeight
      colors[positionOffset + 1] =
        grassColor.g * grassWeight +
        dirtColor.g * dirtWeight +
        rockColor.g * rockWeight
      colors[positionOffset + 2] =
        grassColor.b * grassWeight +
        dirtColor.b * dirtWeight +
        rockColor.b * rockWeight
      // Distance across and along the cart road, in metres. For this
      // eastbound route the sign of the Z offset identifies the bank.
      // Interpolating signed distances preserves both ruts even when a
      // whole road section fits between two coarse terrain vertices.
      const progress = roadProgressAt(worldX, worldZ)
      roadPointAt(progress, nearest)
      const lateral = Math.hypot(worldX - nearest.x, worldZ - nearest.z)
      uvs[vertex * 2] = worldZ < nearest.z ? -lateral : lateral
      uvs[vertex * 2 + 1] = progress * ROAD_LENGTH
    }
  }

  let indexOffset = 0
  for (let z = 0; z < cellsPerSide; z += 1) {
    for (let x = 0; x < cellsPerSide; x += 1) {
      const a = z * verticesPerSide + x
      const b = a + 1
      const c = a + verticesPerSide
      const d = c + 1
      indices[indexOffset] = a
      indices[indexOffset + 1] = c
      indices[indexOffset + 2] = b
      indices[indexOffset + 3] = b
      indices[indexOffset + 4] = c
      indices[indexOffset + 5] = d
      indexOffset += 6
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

export function Terrain() {
  const terrain = useMemo(() => {
    const resolution = ZONE.heightmap.resolution
    const grid = fillHeightGrid(new Float32Array(resolution * resolution))
    const colliderGrid = fillColumnMajorHeightGrid(
      grid,
      new Float32Array(grid.length),
      resolution,
    )
    const material = groundMaterial()
    const chunksPerSide = (resolution - 1) / ZONE.heightmap.chunkCells
    const lods: LOD[] = []

    for (let chunkZ = 0; chunkZ < chunksPerSide; chunkZ += 1) {
      for (let chunkX = 0; chunkX < chunksPerSide; chunkX += 1) {
        const startX = chunkX * ZONE.heightmap.chunkCells
        const startZ = chunkZ * ZONE.heightmap.chunkCells
        const endX = startX + ZONE.heightmap.chunkCells
        const endZ = startZ + ZONE.heightmap.chunkCells
        const centerX =
          (worldXForGridIndex(startX) + worldXForGridIndex(endX)) / 2
        const centerZ =
          (worldZForGridIndex(startZ) + worldZForGridIndex(endZ)) / 2
        const highGeometry = createChunkGeometry(
          grid,
          startX,
          startZ,
          ZONE.heightmap.chunkCells,
          1,
          centerX,
          centerZ,
        )
        const lowGeometry = createChunkGeometry(
          grid,
          startX,
          startZ,
          ZONE.heightmap.chunkCells,
          ZONE.heightmap.lodLevels,
          centerX,
          centerZ,
        )
        const high = new Mesh(highGeometry, material)
        const low = new Mesh(lowGeometry, material)
        high.receiveShadow = true
        low.receiveShadow = true
        high.frustumCulled = true
        low.frustumCulled = true
        const lod = new LOD()
        lod.position.set(centerX, 0, centerZ)
        lod.addLevel(high, 0)
        lod.addLevel(low, ZONE.heightmap.lodDistance)
        lods.push(lod)
      }
    }

    return {
      colliderHeights: Array.from(colliderGrid),
      lods,
      material,
    }
  }, [])

  useEffect(
    () => () => {
      for (const lod of terrain.lods) {
        for (const level of lod.levels) {
          const mesh = level.object as Mesh
          mesh.geometry.dispose()
        }
      }
      terrain.material.dispose()
    },
    [terrain],
  )

  const centerX = (ZONE.bounds.minimumX + ZONE.bounds.maximumX) / 2
  const centerZ = (ZONE.bounds.minimumZ + ZONE.bounds.maximumZ) / 2
  const halfWallHeight = ZONE.boundary.wallHeight / 2
  const halfWallThickness = ZONE.boundary.wallThickness / 2
  const halfWidth = TERRAIN_WIDTH / 2
  const halfDepth = TERRAIN_DEPTH / 2

  return (
    <>
      <group name="terrain-chunks">
        {terrain.lods.map((lod, index) => (
          <primitive key={index} object={lod} />
        ))}
      </group>
      <RigidBody
        type="fixed"
        colliders={false}
        position={[centerX, 0, centerZ]}
        name="terrain-heightfield"
      >
        <HeightfieldCollider
          args={[
            ZONE.heightmap.resolution - 1,
            ZONE.heightmap.resolution - 1,
            terrain.colliderHeights,
            { x: TERRAIN_WIDTH, y: 1, z: TERRAIN_DEPTH },
          ]}
        />
      </RigidBody>
      <RigidBody type="fixed" colliders={false} name="zone-boundaries">
        <CuboidCollider
          args={[halfWallThickness, halfWallHeight, halfDepth]}
          position={[
            ZONE.bounds.minimumX - halfWallThickness,
            halfWallHeight,
            centerZ,
          ]}
        />
        <CuboidCollider
          args={[halfWallThickness, halfWallHeight, halfDepth]}
          position={[
            ZONE.bounds.maximumX + halfWallThickness,
            halfWallHeight,
            centerZ,
          ]}
        />
        <CuboidCollider
          args={[halfWidth, halfWallHeight, halfWallThickness]}
          position={[
            centerX,
            halfWallHeight,
            ZONE.bounds.minimumZ - halfWallThickness,
          ]}
        />
        <CuboidCollider
          args={[halfWidth, halfWallHeight, halfWallThickness]}
          position={[
            centerX,
            halfWallHeight,
            ZONE.bounds.maximumZ + halfWallThickness,
          ]}
        />
      </RigidBody>
    </>
  )
}
