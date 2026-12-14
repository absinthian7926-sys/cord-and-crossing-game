// PLACEHOLDER Slice 1 game-feel settings. All values are GAME (NEW).
export const FEEL = {
  reduceMotion: {
    crossingFlashPeakOpacity: 0.35,
    transitionFadeSeconds: 0.3,
    shimmerSpeedMultiplier: 0.5,
  },
  animation: {
    crossfadeSeconds: 0.12,
    walkTimeScale: 0.4,
    movementEpsilon: 0.05,
    heelstonePassDurationSeconds: 1.2,
  },
  shake: {
    seed: 17,
    noiseFrequencyHz: 11,
    decayPerSecond: 1.6,
    maxOffsetMeters: 0.12,
    maxRollDegrees: 1.2,
    trauma: {
      playerHit: 0.35,
      closeStrikeThree: 0.15,
      carriedGuardBreak: 0.3,
      cordCut: 0.2,
      snagPull: 0.25,
      validCrossing: 0.2,
    },
  },
  hitFlash: {
    enemy: {
      color: '#f4ead7',
      mix: 0.6,
      holdSeconds: 0.08,
      returnSeconds: 0.06,
    },
    player: {
      color: '#9f493e',
      durationSeconds: 0.18,
      peakOpacity: 0.35,
      reducedMotionMultiplier: 0.5,
    },
    block: {
      color: '#c9a46a',
      durationSeconds: 0.08,
    },
  },
  footsteps: {
    walkIntervalSeconds: 0.5,
    runIntervalSeconds: 0.32,
    minimumMovementSpeed: 0.05,
    pitchVariation: 0.04,
    seed: 37,
    ruinShelfRadiusMeters: 42,
  },
  post: {
    mediumMaximumCostMilliseconds: 2,
    vignette: {
      offset: 0.3,
      darkness: 0.35,
    },
    colorGrade: {
      brightness: 0.02,
      contrast: 0.05,
      saturation: 0.04,
      shadowTint: '#6f9da0',
      highlightTint: '#ffd29a',
      shadowStrength: 0.075,
      highlightStrength: 0.065,
    },
    bloom: {
      intensity: 0.35,
      luminanceThreshold: 0.85,
      mipmapBlur: true,
    },
  },
  presentation: {
    camera: {
      baseFovDegrees: 52,
      runFovDegrees: 55,
      fovDamping: 7,
      followDamping: 13,
      teleportSnapDistance: 10,
    },
    hitStop: {
      lightSeconds: 0.035,
      heavySeconds: 0.055,
    },
    particles: {
      capacity: 192,
      qualityScale: {
        Low: 0.5,
        Medium: 0.75,
        High: 1,
      },
      footstepCount: 4,
      dodgeCount: 10,
      hitSparkCount: 10,
      cordTrailIntervalSeconds: {
        Low: 0.065,
        Medium: 0.04,
        High: 0.026,
      },
    },
    strengthAura: {
      color: '#f2a95c',
      opacity: 0.16,
      pulseHz: 0.75,
    },
    portico: {
      edgeBrightness: 1.7,
      filamentBrightness: 0.85,
      edgeParticleIntervalSeconds: {
        Low: 0.11,
        Medium: 0.075,
        High: 0.05,
      },
    },
  },
} as const
