// Presentation only. The flat arena, walls and gate still use the Hollow layout.
export const HOLLOW_VISUALS = {
  light: {
    sky: '#c4e4fa',
    bounce: '#899897',
    fillIntensity: 2.1,
    sunIntensity: 2.55,
    shadowExtent: 22,
  },
  fog: { color: '#acc5ca', start: 18, end: 126 },
  sky: { horizon: '#f9dfb6', zenith: '#739bb3', radius: 240 },
  stone: {
    floor: '#829693',
    wall: '#6a7d7e',
    noiseSize: 128,
    seed: 137,
  },
  cliffs: [
    { countPerSide: 44, radius: 3.5, height: 6, setback: 0, color: '#536667' },
    { countPerSide: 27, radius: 7, height: 13, setback: 7, color: '#5b7075' },
    { countPerSide: 15, radius: 13, height: 23, setback: 19, color: '#60717c' },
  ],
} as const
