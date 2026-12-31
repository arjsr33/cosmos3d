# Cosmos3D

[Explore cosmos3d.org](https://cosmos3d.org/) · [Text catalogue](https://cosmos3d.org/?mode=text) · [Contribute](CONTRIBUTING.md)

Cosmos3D is a free, non-commercial astronomy project. Our goal is to build a detailed 3D model of the observable universe that anyone can explore and learn from. Start in the Solar System and zoom out to the cosmic microwave background, right in your browser without an account.

[![Cosmos3D with the Solar System and orbit controls](public/preview.png)](https://cosmos3d.org/)

## Find an object

Press **/** or select **Search the universe**. Try **Titan**, **Sgr A***, **M31**, a PGC number or **CMB**. Filter by object type, use the arrow keys and press Enter. Recent destinations stay on your device. **Clear recent** removes them.

The catalogue lists individually addressable destinations. Survey point clouds, decorative stars and belt particles are rendered collectively. The 3D view requires WebGL 2. The text catalogue works without WebGL. See [accessibility](https://cosmos3d.org/accessibility/) and [privacy](https://cosmos3d.org/privacy/).

| Action | Controls |
| --- | --- |
| Zoom, orbit or rotate a globe | Pinch, wheel, + or −, drag |
| Hide or restore controls | H or the visibility button |
| Toggle fullscreen when supported | F |
| Change time speed | 1× is real time. Choose 1 d/s to see one day each second. |
| Pause orbital time or reset the Solar System | Space or R |
| Choose a Solar System camera | 1, 2 or 3 |
| Reduce automatic movement | Reduce motion or Pause motion in the panel |

## Reading the model

Open **Position & sources** for the methods and references behind a view. Planet positions use a compact fit to [JPL DE440](https://ssd.jpl.nasa.gov/planets/eph_export.html) where available, with orbital models for other bodies and dates. Changing rates independently breaks physical synchronisation. Compact mode changes orbital spacing. Display radii can be exaggerated even at true distances.

Beyond the Solar System, directions and distances locate objects in three dimensions. Some distances refer to a host or group, or are estimated from nearby sightlines. A measured direction alone cannot establish depth. A survey’s coverage limits what appears in the atlas. Weather, plasma and black hole views are illustrative reconstructions. Use scientific ephemerides for observation planning.

## Contact

| Topic | Email |
| --- | --- |
| Questions, feedback and [accessibility support](https://cosmos3d.org/accessibility/) | [contact@cosmos3d.org](mailto:contact@cosmos3d.org) |
| [Privacy](https://cosmos3d.org/privacy/) and personal data requests | [privacy@cosmos3d.org](mailto:privacy@cosmos3d.org) |
| [Private security reports](SECURITY.md) | [security@cosmos3d.org](mailto:security@cosmos3d.org) |

Use [GitHub issues](https://github.com/arjsr33/cosmos3d/issues) for public bug reports and scientific corrections. Keep personal information and security reports private.

## Run locally

Use the Node version in [.nvmrc](.nvmrc) and npm. A fresh checkout includes the input catalogues and assets. If npm reports EBADENGINE, run `nvm install` and `nvm use` here, then repeat `npm ci` with optional dependencies enabled for the native build tools.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. For a production build and checks, run

```sh
npm test
npm run build
npm run check:release
npx playwright install chromium --only-shell
npm run check:browser
npm run preview
```

The browser check also accepts a Chrome executable in `CHROME`. TypeScript, React and Three.js power the interface and renderer. Workers handle catalogue search and simulation work. Vite prepares ephemeris pages, spatial tiles and search data. A service worker caches the application and previously requested assets. After the service worker finishes installing, Solar System search and text links work offline. Open Search the universe online once and wait for the destination count to load to cache the wider catalogues. Offline access to images and 3D data depends on previous visits and browser storage.

Use `npm run preview` to explore the static build in `dist/`. To test the optional Node server and its precomputed survey response, run `npm start` after building.

## Community and licensing

See [AGENTS.md](AGENTS.md), the [contributor guide](CONTRIBUTING.md), [conduct policy](CODE_OF_CONDUCT.md), [security reporting](SECURITY.md), [changelog](CHANGELOG.md) and [releases](https://github.com/arjsr33/cosmos3d/releases). Original project code is available under the [MIT licence](LICENSE). Images, fonts, data and other dependencies retain [separate terms and credits](ATTRIBUTION.md).
