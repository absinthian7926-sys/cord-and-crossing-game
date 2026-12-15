import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ZONE } from '../src/data/zone'
import { ROAD_LENGTH, roadPointAt } from '../src/game/world/road'
import { startGame } from './helpers'

test.setTimeout(120_000)
test.use({ viewport: { width: 1_600, height: 900 }, deviceScaleFactor: 1 })

const outputDirectory = resolve(process.cwd(), 'output', 'playwright')

type CameraState = { yaw: number; pitch: number; distance: number }
type Point2 = { x: number; z: number }

async function facePoint(
  page: Page,
  camera: CameraState,
  from: Point2,
  target: Point2,
  pitch: number,
  distance = 5.3,
): Promise<void> {
  const nextYaw = Math.atan2(-(target.x - from.x), -(target.z - from.z))
  const movementX = (camera.yaw - nextYaw) / 0.004
  const movementY = (camera.pitch - pitch) / 0.003
  await page.locator('canvas').dispatchEvent('wheel', {
    deltaY: (distance - camera.distance) / 0.004,
  })
  await page.locator('canvas').dispatchEvent('pointerdown', { button: 1 })
  await page.evaluate(
    ({ movementX, movementY }) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          movementX,
          movementY,
          bubbles: true,
        }),
      )
    },
    { movementX, movementY },
  )
  await page.locator('canvas').dispatchEvent('pointerup', { button: 1 })
  camera.yaw = nextYaw
  camera.pitch = pitch
  camera.distance = distance
  await page.waitForFunction(
    (yaw) => {
      const heading =
        window.__CORD_AND_CROSSING_DEBUG__!.getCompass().headingDegrees
      return Math.cos((heading * Math.PI) / 180 + yaw) > 0.999
    },
    nextYaw,
    { timeout: 8_000 },
  )
  // Use ordinary movement to face the landmark, then return to the mark.
  await page.keyboard.down('w')
  await page.waitForFunction(({ x, z }) => {
    const p = window.__CORD_AND_CROSSING_DEBUG__!.getPlayerPosition()
    return Math.hypot(p.x - x, p.z - z) > 0.05
  }, from)
  await page.keyboard.up('w')
  await teleportAndWait(page, from)
}

async function teleportAndWait(page: Page, point: Point2): Promise<void> {
  await page.evaluate(
    ({ x, z }) => window.__CORD_AND_CROSSING_DEBUG__!.teleport(x, z),
    point,
  )
  await page.waitForFunction(
    ({ x, z }) => {
      const position = window.__CORD_AND_CROSSING_DEBUG__!.getPlayerPosition()
      return Math.hypot(position.x - x, position.z - z) < 0.5
    },
    point,
    { timeout: 10_000 },
  )
}

async function capture(
  page: Page,
  filename: string,
  requiredModels: readonly string[],
): Promise<void> {
  await page.waitForFunction(
    (models) => {
      const loaded = window.__CORD_AND_CROSSING_DEBUG__!.getLoadedModels()
      return models.every((model) => loaded.includes(model))
    },
    requiredModels,
    { timeout: 15_000 },
  )
  await page.waitForFunction(
    () => window.__CORD_AND_CROSSING_DEBUG__!.getPerfStats().drawCalls > 0,
    undefined,
    { timeout: 10_000 },
  )
  await page.waitForTimeout(1_200)
  const stats = await page.evaluate(() =>
    window.__CORD_AND_CROSSING_DEBUG__!.getPerfStats(),
  )
  expect(stats.drawCalls, `${filename} draw calls`).toBeLessThan(250)
  expect(stats.triangles, `${filename} triangles`).toBeLessThan(500_000)
  console.log(filename, stats.drawCalls, 'draws', stats.triangles, 'triangles')
  await page.screenshot({ path: resolve(outputDirectory, filename) })
}

test('captures the five staged visual-pass views', async ({ page }) => {
  await mkdir(outputDirectory, { recursive: true })
  const shaderErrors: string[] = []
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /shader|WebGLProgram/i.test(message.text())
    )
      shaderErrors.push(message.text())
  })

  // This fixture is development-only and is verified absent from production.
  // Playwright runs in a disposable browser context, so its new-game save cannot
  // read or mutate a real Cord and Crossing save.
  await startGame(page, { newGame: true })
  await expect(page.locator('canvas')).toBeVisible()
  expect(
    await page.evaluate(() =>
      window.__CORD_AND_CROSSING_DEBUG__!.setSetting('quality', 'High'),
    ),
  ).toBe(true)
  await page.waitForFunction(
    () => window.__CORD_AND_CROSSING_DEBUG__!.getQualityTier() === 'High',
  )
  await page.waitForFunction(() =>
    window.__CORD_AND_CROSSING_DEBUG__!.getLoadedModels().includes('hero'),
  )

  const initialOrbit = { yaw: 0, pitch: 0.32, distance: 4.5 }
  const camera: CameraState = { ...initialOrbit }

  // Step alongside the training dummies to frame the waystation and sea.
  const spawn = { x: ZONE.spawn[0] - 1.25, z: ZONE.spawn[2] + 2 }
  const waystation = {
    x: ZONE.placeholders.waystation.shelterCenter[0],
    z: ZONE.placeholders.waystation.shelterCenter[1] - 0.4,
  }
  await teleportAndWait(page, spawn)
  await facePoint(page, camera, spawn, waystation, 0.12, 5.6)
  await capture(page, '01-spawn.png', [
    'hero',
    'hollen',
    'waystationShelter',
    'waterBarrel',
  ])

  const cart = roadPointAt(ZONE.road.wreckDistances[0] / ROAD_LENGTH, {
    x: 0,
    z: 0,
  })
  const cartApproach = { x: cart.x + 4, z: cart.z - 2.3 }
  await teleportAndWait(page, cartApproach)
  await facePoint(
    page,
    camera,
    cartApproach,
    { x: cart.x, z: cart.z + 3.6 },
    0.225,
  )
  await capture(page, '02-cart-road.png', ['hero', 'cart'])

  const camp = {
    x: ZONE.locations.D.center[0],
    z: ZONE.locations.D.center[1],
  }
  const campApproach = { x: camp.x - 12, z: camp.z + 21 }
  await teleportAndWait(page, campApproach)
  await facePoint(page, camera, campApproach, camp, 0.17)
  await capture(page, '03-camp.png', [
    'hero',
    'roadBrigand',
    'brigandArcher',
    'tent',
    'campFire',
    'lookout',
  ])

  const portico = { x: ZONE.portico.center[0], z: ZONE.portico.center[1] }
  // Look back toward the sea from the high side of the ruined frame.
  const porticoApproach = { x: portico.x + 8.5, z: portico.z + 8.2 }
  expect(
    await page.evaluate(() =>
      window.__CORD_AND_CROSSING_DEBUG__!.unlockPortico(),
    ),
  ).toBe(true)
  await teleportAndWait(page, porticoApproach)
  await facePoint(
    page,
    camera,
    porticoApproach,
    { x: portico.x - 3.7, z: portico.z + 4.75 },
    0.12,
    6.4,
  )
  await page.waitForFunction(
    () => window.__CORD_AND_CROSSING_DEBUG__!.getPorticoScreenInView(),
    undefined,
    { timeout: 10_000 },
  )
  await capture(page, '04-portico.png', [
    'hero',
    'ruinFramePost',
    'ruinLintel',
    'porticoPillar',
  ])

  await page.evaluate(() => {
    const debug = window.__CORD_AND_CROSSING_DEBUG__!
    debug.prepareHollowEncounter()
    debug.loadScene('hollow')
    debug.grantEffect('Strength')
  })
  await page.waitForFunction(
    () => window.__CORD_AND_CROSSING_DEBUG__!.getScene() === 'hollow',
    undefined,
    { timeout: 10_000 },
  )
  // The new scene mounts a fresh CameraRig with its own orbit.
  const hollowApproach = { x: -2, z: -16 }
  const hollowInterior = { x: 1.5, z: -6 }
  await teleportAndWait(page, hollowApproach)
  await facePoint(page, initialOrbit, hollowApproach, hollowInterior, 0.19)
  await capture(page, '05-crossing-hollow.png', [
    'hero',
    'roadBrigand',
    'brigandArcher',
    'practiceRail',
    'targetPost',
    'snagPost',
    'porticoPillar',
  ])
  expect(shaderErrors).toEqual([])
})
