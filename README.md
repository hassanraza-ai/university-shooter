# University Shooter

A small multiplayer prototype. Players share a courtyard modeled on University of Swabi (Anbar, Khyber Pakhtunkhwa) and tag each other. The first version was one commit on 7 April 2025. It did not boot.

## Run

Node 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Choose Play, set your look, and wait in the lobby. The first window is the host and starts the match. The others connect peer-to-peer. Add `?mode=server` if you want the Node process to run the match instead. What still has to be hosted, including signaling, STUN, and TURN, is in [docs/MULTIPLAYER.md](docs/MULTIPLAYER.md).

| Action | Control |
| --- | --- |
| Look | Click the scene, then move the mouse. Esc releases the mouse. |
| Turn without the mouse | Q and E |
| Move | WASD or the arrow keys, relative to the direction you face |
| Shoot | Space, or left click once the mouse is captured |
| Name | Type a name and press Set. It shows above your head and on the scoreboard. |
| Touch | On a phone, or a window narrower than 800px, use the stick, the turn buttons, and Shoot. |

Health is 100. A hit does 50. At 0 you respawn on a courtyard spawn and the shooter scores a point. First to 5 wins the match, then scores reset and everyone respawns. The score reads against that 5, and a short feed lists hits and tags. The corner map shows you, other players, buildings, and pickups.

The compound follows University of Swabi's published campus program: an administration block on the north side of the lawn, an academic block, an examination block, a hostel, and a boundary fence, with open lawns between them. Official pages name those blocks and a green campus at Anbar, about 2.5 km from the Swabi motorway interchange, but no measured drawing or usable facade photograph was available, so the buildings use the usual form of a Pakistani public university: cream concrete and brick, a columned porch on the main entrance, rows of windows, and a flat roof with a parapet. Sources: [University of Swabi](https://www.uoswabi.edu.pk/), the [campus gallery](https://www.uoswabi.edu.pk/gallery), and the annual reports [2013–14](http://www.uoswabi.edu.pk/data/downloads/212.pdf) and [2014–15](https://www.uoswabi.edu.pk/data/downloads/213.pdf).

Benches and street lamps sit on the paths. The oaks are a scanned quiver tree, the boundary is a chain-link fence, and a few grass clumps sit out by that fence. Players are a rigged Quaternius character with idle and walk clips. Lighting is an HDRI sky, a warm sun, soft shadows, ACES tone mapping, SSAO, a little bloom, and light fog.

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
| grass_bermuda_01 | Rico Cilliers |
| painted_wooden_bench | Kirill Sannikov |
| street_lamp_01 | Josh Dean |

The player mesh is Quaternius's Superhero Male from Universal Base Characters, CC0. Idle and walk clips are from Quaternius's Universal Animation Library, also CC0. Both were mirrored unchanged from the author's packs.

Red boxes are medkits: they restore 40 health and then disappear for 12 seconds. The blue box is a heavy shot: the next three hits do 100 damage, then it returns to the blaster. Dying, or winning the match, drops it. Shots do not pass through buildings or hedges. The host window decides hits, medkits, names, and movement limits. In `?mode=server`, the Node process does that instead. A move that jumps across the courtyard is dropped, and a position sent from where you died is ignored for half a second after you respawn. The crosshair dims while the shot is cooling, flashes when a tag lands, and the screen edges redden when you are hit.

`PORT` overrides the default port 3000.

## Tests

```bash
npm test
npm run test:browser
```

`npm test` covers courtyard collision, shot hits and blocked shots, scoring and respawn, a four-player server match, and peer signaling that does not store the match. GitHub Actions runs that suite on every push and pull request.

`npm run test:browser` opens four Chrome pages against a local server in the default peer-to-peer mode. It checks that one page hosts, the other three join that same match, one walks and the others see it, a tag scores and respawns only the target, disconnects update the count, and the pages log no console errors. Set `CHROME_PATH` if Chrome is not at `/usr/local/bin/google-chrome`. It needs the `puppeteer-core` dev dependency and a WebGL-capable Chrome.

## Layout

- `server.js` serves the page, Three.js from `node_modules`, and the shared world files.
- `lib/room.js` is the match: who is connected, where they are, and whether a shot landed.
- `shared/physics.js` is the movement and hit math. The browser and the server both load it.
- `shared/world.json` is the courtyard: arena, buildings, trees, medkits, spawns, speeds.
- `public/game.js` is the Three.js client.

There is no account system, no persistence, and no campus model. Buildings are boxes.

## What was broken in the launch commit

The client imported `three/tsl`, which the browser cannot resolve, and it never reached the scene. The scene, camera, and renderer constructors were misspelled (`scene`, `PrespectiveCamera`, `WebGLRender`), so they would have thrown next. `ThreeMFLoader` was imported and never used, and there is no 3MF asset in the repo. The server told everyone a player had left by emitting `socket.io` (the server object) instead of `socket.id`. The client never listened for `currentPlayers`, so someone joining late saw an empty courtyard. `npm test` was a script that always failed. `package.json` pointed `main` at a missing `index.js`. `node_modules` was committed; install it locally instead.
