# University Shooter

A small multiplayer prototype. Cubes share a courtyard made of four block buildings, walk around it, and tag each other. The first version was one commit on 7 April 2025. It did not boot.

## Run

Node 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000 in two browser windows.

| Action | Control |
| --- | --- |
| Look | Click the scene, then move the mouse. Esc releases the mouse. |
| Turn without the mouse | Q and E |
| Move | WASD or the arrow keys, relative to the direction you face |
| Shoot | Space, or left click once the mouse is captured |
| Name | Type a name and press Set. It shows above your cube and on the scoreboard. |
| Touch | On a phone, or a window narrower than 800px, use the stick, the turn buttons, and Shoot. |

Health is 100. A hit does 50. At 0 the cube respawns on a courtyard spawn and the shooter scores a point. First to 5 wins the match, then scores reset and everyone respawns. The score reads against that 5, and a short feed lists hits and tags. The corner map shows you, other players, buildings, and pickups.

The courtyard uses CC0 scans and lighting instead of flat colors. Buildings are brick, plaster, roof tiles, and glass under an HDRI sky, with a sun, soft shadows, SSAO, a little bloom, and fog. The oaks are a scanned quiver tree, the boundary is a chain-link fence model, and a few Bermuda grass clumps sit out by the fence. Players are a small original humanoid that walks in place; Poly Haven does not publish a rigged person, so that figure is not a downloaded scan.

## Visual assets

All downloaded files are [CC0](https://creativecommons.org/publicdomain/zero/1.0/) from [Poly Haven](https://polyhaven.com).

| Asset | Author |
| --- | --- |
| leafy_grass, concrete_pavement | Charlotte Baglioni |
| red_brick | Rob Tuytel |
| plastered_wall, clay_roof_tiles | Amal Kumar |
| rough_concrete | Dimitrios Savva |
| kloofendal_48d_partly_cloudy_puresky | Greg Zaal, sky edits by Jarod Guest |
| quiver_tree_02 | Dario Barresi, Rico Cilliers |
| modular_chainlink_fence | James Ray Cock, wire material by Amal Kumar |
| grass_bermuda_01 | Rico Cilliers | A low fence rings the courtyard so the boundary is visible. Red boxes are medkits: they restore 40 health and then disappear for 12 seconds. The blue box is a heavy shot: the next three hits do 100 damage, then it returns to the blaster. Dying, or winning the match, drops it. The name field sits under the health bar so it stays off the cube on a phone. Shots do not pass through buildings or hedges. The server decides hits, medkits, names, and movement limits, so a client cannot teleport or invent a score. A move that jumps across the courtyard is dropped instead of sliding the player toward it, and a position sent from where you died is ignored for half a second after you respawn. Walking keeps its speed through a short frame hitch. The crosshair dims while the shot is cooling, flashes when a tag lands, and the screen edges redden when you are hit. Other players' cubes ease toward the latest position instead of snapping every packet.

`PORT` overrides the default port 3000.

## Tests

```bash
npm test
npm run test:browser
```

`npm test` covers courtyard collision, shot hits and blocked shots, scoring and respawn, and a real Socket.IO room: join, move, shoot, and disconnect. GitHub Actions runs that suite on every push and pull request.

`npm run test:browser` opens two Chrome windows against a local server. It checks that both players join, one walks, shots score a tag and respawn the target, disconnect removes a player, and the page logs no console errors. Set `CHROME_PATH` if Chrome is not at `/usr/local/bin/google-chrome`. It needs the `puppeteer-core` dev dependency and a WebGL-capable Chrome.

## Layout

- `server.js` serves the page, Three.js from `node_modules`, and the shared world files.
- `lib/room.js` is the match: who is connected, where they are, and whether a shot landed.
- `shared/physics.js` is the movement and hit math. The browser and the server both load it.
- `shared/world.json` is the courtyard: arena, buildings, trees, medkits, spawns, speeds.
- `public/game.js` is the Three.js client.

There is no account system, no persistence, and no campus model. Buildings are boxes.

## What was broken in the launch commit

The client imported `three/tsl`, which the browser cannot resolve, and it never reached the scene. The scene, camera, and renderer constructors were misspelled (`scene`, `PrespectiveCamera`, `WebGLRender`), so they would have thrown next. `ThreeMFLoader` was imported and never used, and there is no 3MF asset in the repo. The server told everyone a player had left by emitting `socket.io` (the server object) instead of `socket.id`. The client never listened for `currentPlayers`, so someone joining late saw an empty courtyard. `npm test` was a script that always failed. `package.json` pointed `main` at a missing `index.js`. `node_modules` was committed; install it locally instead.
