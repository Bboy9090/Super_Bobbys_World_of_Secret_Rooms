# Vendored Three.js (glTF loading only)

- Package: `three@0.160.0` (MIT, see LICENSE)
- Source: npm registry tarball `three-0.160.0.tgz`
- npm integrity: `sha512-DLU8lc0zNIPkM7rH5/e1Ks1Z8tWCGRq6g8mPowdDJpw1CFBJMU7UoJjC6PefXW7z//SSl0b2+GCw14LB+uDhng==`
- Files copied unchanged from the package:
  - `build/three.module.min.js`
  - `examples/jsm/loaders/GLTFLoader.js`
  - `examples/jsm/utils/BufferGeometryUtils.js` (imported by GLTFLoader)
- No CDN is used at runtime. The page resolves the bare `three` specifier through an import map in `index.html`.
- Upgrade procedure: replace the three files from a newer tarball, re-check the integrity hash, and re-run the browser qualification.
