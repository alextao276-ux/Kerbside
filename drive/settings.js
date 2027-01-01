export const WEATHERS = ['clear', 'cloudy', 'overcast', 'rain', 'storm', 'fog', 'snow'], MAPS = ['roam', 'city', 'coast', 'alpine', 'desert'], CAMERAS = ['chase', 'far', 'hood', 'cockpit'];
export const defaultSettings = {
  steer: 'wheel',            // 'wheel' (mini wheel) or 'tilt' (turn the phone)
  wheelTurn: 180,            // degrees of mini-wheel turn, each way, for full lock
  tiltRange: 45, steerSense: 1, steerFilter: .35, controlSize: 1, showName: true, swapSides: false, gears: 'auto', assists: 'normal', // off normal full
  ignition: true,            // you start the car yourself: turn the key, or press the start button
  nitro: true, units: 'kmh', camera: 'cockpit', fov: 72, shake: .6, headLook: true, lookBack: true,
  map: 'roam', weather: 'clear', time: 17.2, timeFlow: 0, traffic: .5,        // time in hours; timeFlow = game minutes per real second
  quality: 'auto',           // auto low medium high ultra
  scale: 1, shadows: true, reflections: true, ao: true, bloom: true, motionBlur: .6, bars: false, theme: 'workshop', volumetric: true, grain: .25, grade: 'cinema', // cinema natural film cool warm neon mono
  master: .9, engine: 1, road: .7, ambience: .7,
};
export const QUALITY = { // features read from here; the settings switches above can only turn things further off
  low: { dpr: 1, out: 1.7, taa: true, shadow: 1024, refl: 0, ao: false, msaa: 0, blurTaps: 5, density: .45, far: 700, particles: .4 },
  medium: { dpr: 1.35, out: 2.1, taa: true, shadow: 1536, refl: .33, ao: false, msaa: 2, blurTaps: 7, density: .7, far: 1100, particles: .7 },
  high: { dpr: 1.7, out: 2.4, taa: true, shadow: 2048, refl: .5, ao: true, msaa: 4, blurTaps: 9, density: 1, far: 1600, particles: 1 },
  ultra: { dpr: 2.25, out: 3, taa: true, shadow: 3072, refl: .75, ao: true, msaa: 4, blurTaps: 13, density: 1.25, far: 2200, particles: 1.4 },
};
