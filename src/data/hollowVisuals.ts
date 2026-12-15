// Presentation only. The flat arena, walls and gate still use the Hollow layout.
export const HOLLOW_VISUALS = {
  light: {
    sky: '#c4e4fa',
    bounce: '#899897',
    fillIntensity: 1.8,
    sunIntensity: 2.85,
    shadowExtent: 22,
  },
  fog: { color: '#89a9b8', start: 30, end: 156 },
  sky: { horizon: '#f9dfb6', zenith: '#608bac', radius: 240 },
  stone: {
    floor: '#728889',
    wall: '#536567',
    contactStrength: 0.52,
    shadedMargin: 12,
    noiseSize: 128,
    seed: 137,
  },
  cliffs: [
    {
      countPerSide: 60,
      radius: 1.6,
      height: 3,
      setback: -0.45,
      color: '#45555a',
    },
    { countPerSide: 44, radius: 3.5, height: 7, setback: 0, color: '#52686c' },
    { countPerSide: 27, radius: 7, height: 12, setback: 7, color: '#607478' },
    { countPerSide: 15, radius: 13, height: 18, setback: 19, color: '#657989' },
  ],
} as const
