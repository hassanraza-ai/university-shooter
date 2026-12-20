# University Shooter

A browser-based multiplayer prototype built with Three.js, Node.js, Express, and Socket.IO. This repository preserves an early technical experiment, not a supported product. The source uses a real campus model; this page documents the software and asset provenance, not the venue or gameplay.

## Repository notes

- [`package.json`](package.json) records the Node.js requirement (20+) and the dependency and verification scripts.
- [`package-lock.json`](package-lock.json) pins npm dependencies. Use a lockfile-based install for dependency changes.
- Browser code is under `public/` and server-side code is under `lib/`. Automated checks are maintained in `test/` and `scripts/`.
- No hosted demo or packaged release is documented here.

## Asset credits

| Asset | Credit |
| --- | --- |
| Campus model | Created by the repository author. The model has no separate license notice in this README. |
| Sky HDRI | [Kloofendal 48d Partly Cloudy Pure Sky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) by Greg Zaal, with sky edits by Jarod Guest, distributed through [Poly Haven](https://polyhaven.com) under [CC0](https://creativecommons.org/publicdomain/zero/1.0/). |
| Character mesh | Superhero Male from Quaternius’s Universal Base Characters, CC0. |
| Idle and walk animations | Quaternius’s Universal Animation Library, CC0. |

The asset credits above apply to those assets only. This repository is licensed under the MIT + NO CLAUDE License (MITNC-1.0) (LicenseRef-MITNC-1.0). See [`LICENSE`](LICENSE). Review the applicable terms before reusing code or artwork.
