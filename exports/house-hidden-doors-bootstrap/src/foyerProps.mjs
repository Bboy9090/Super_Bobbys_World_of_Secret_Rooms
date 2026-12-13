// Blender-authored furnishings for the foyer (scripts/blender/build_foyer_props.py).
// Pure data and helpers with no three.js import, so the visibility tests can run under plain node.
//
// Each prop is a separate GLB with its own SHA-256 digest (sha256sum), mesh and texture counts, and
// world-space bounds of its authored geometry. `offset` is a scene-level placement transform applied
// at runtime; the assets are authored at their original procedural footprints, so a layout change
// does not rebuild geometry.
//
// `visibilityBounds`, when given, is the part of the prop that the camera is required to show. The
// The chandelier's suspension chain runs up to the ceiling, which lies above the frame by design, so only its
// body (below y 2.6) is scored.

export const FOYER_PROPS = Object.freeze([
  { id: 'clock', url: './assets/models/foyer_clock_blender.glb', digest: '7e8f45f2684fe488763158db6086923e0bc1a2351112cab883b2e013a12e3a25', meshes: 6, textures: 2, bounds: { min: [-3.732, -0.006, 1.517], max: [-3.068, 2.83, 2.283] }, offset: [0, 0, -5.4] },
  { id: 'console', url: './assets/models/foyer_console_blender.glb', digest: '26acb3cc64801262916e6a085b773d12a5bb38ad83c01e490578020d1a56e429', meshes: 9, textures: 1, bounds: { min: [-3.61, 0, -4.711], max: [-1.896, 1.3, -4.189] }, offset: [0, 0, 0] },
  { id: 'chandelier', url: './assets/models/foyer_chandelier_blender.glb', digest: 'a2e703a06a8201ca2bd3d711c8498ef5d9db38824b5f7c3826926ff18ab1f1b1', meshes: 4, textures: 0, bounds: { min: [-0.575, 1.925, -1.375], max: [0.575, 4.2, -0.225] }, visibilityBounds: { min: [-0.575, 1.925, -1.375], max: [0.575, 2.6, -0.225] }, offset: [0, 0, 0] },
  { id: 'coatRack', url: './assets/models/foyer_coat_rack_blender.glb', digest: 'ab33b31d64c850440bc23529b2baebd16d357da9ddd75a99081c08657afca0e8', meshes: 3, textures: 1, bounds: { min: [-2.9, 0, -2.945], max: [-2.5, 2.055, -2.555] }, offset: [0, 0, 0] },
  { id: 'portrait', url: './assets/models/foyer_portrait_blender.glb', digest: '14f597dbde5c1aebef3e37e14d594940c74b2f8bc47bcd4e96be62b95254b121', meshes: 3, textures: 2, bounds: { min: [-3.45, 1.45, -4.7], max: [-2.45, 2.65, -4.63] }, offset: [0, 0, 0] },
  { id: 'rug', url: './assets/models/foyer_rug_blender.glb', digest: '591de96c0347d11bb20c11e32b999cfa1747a4911d2f484b8c4ea01bddbe2d47', meshes: 2, textures: 1, bounds: { min: [-1.3, 0, -0.66], max: [1.3, 0.03, 1.46] }, offset: [0, 0, 0] },
]);

// Physical hidden objects (scripts/blender/build_foyer_discoveries.py). The canonical gameplay ids are kept.
// Each model is authored around its anchor's local origin (see the script header), so the loader places
// it with the same group position as the procedural object, and New Game+ moves it with its region.
export const FOYER_DISCOVERY_MODELS = Object.freeze([
  { id: 'foyer-pocket-watch', url: './assets/models/foyer_pocket_watch_blender.glb', digest: '4681aaaccb2307c071ec18245bb2f558f2d648b8ba9612ca2cfd348374252758', meshes: 5, textures: 1, bounds: { min: [-0.186, 0, -0.107], max: [0.269, 0.418, 0.122] }, boundsTolerance: 0.01, offset: [0, 0, 0] },
  { id: 'foyer-wax-seal', url: './assets/models/foyer_wax_seal_blender.glb', digest: '1618f5b7eaee9b385cb0512586bd179769cbdfccd4d34a20260c05a9d700c18c', meshes: 2, textures: 2, bounds: { min: [-0.2, -0.004, -0.154], max: [0.2, 0.043, 0.153] }, boundsTolerance: 0.01, offset: [0, 0, 0] },
  { id: 'foyer-silver-compass', url: './assets/models/foyer_silver_compass_blender.glb', digest: 'e2812907d25d56b6e76b1e0cfc32c2042f43203de9dceb82f3526a7fa06102b0', meshes: 6, textures: 1, bounds: { min: [-0.118, 0, -0.118], max: [0.118, 0.074, 0.118] }, boundsTolerance: 0.01, offset: [0, 0, 0] },
  { id: 'foyer-velvet-glove', url: './assets/models/foyer_monocle_blender.glb', digest: '41826603b7b90b5df190ef3a265366bf4186f600c7239f83a7a39b48cbeaf9c7', meshes: 3, textures: 0, bounds: { min: [-0.1, -0.1, -0.008], max: [0.1, 0.224, 0.009] }, boundsTolerance: 0.01, offset: [0, 0, 0] },
  { id: 'foyer-oil-lantern', url: './assets/models/foyer_lantern_blender.glb', digest: '7c904e98de96295701c8a1d45ef7147f7d4f27d3ed93a9ffbf6650e4600c200e', meshes: 5, textures: 0, bounds: { min: [-0.081, -0.18, -0.079], max: [0.081, 0.255, 0.079] }, boundsTolerance: 0.01, offset: [0, 0, 0] },
]);

// Horizontal fit: on a narrow viewport, widen the vertical field so the horizontal view matches a 1.5:1
// display. Side props (clock, console, rack) then stay in frame on phones. Returns degrees, clamped.
export function fitFovDegrees(fovYRadians, aspect) {
  const tanY = Math.tan(fovYRadians / 2);
  const tanFit = aspect < 1.5 ? tanY * (1.5 / aspect) : tanY;
  return Math.min(100, (2 * Math.atan(tanFit) * 180) / Math.PI);
}
