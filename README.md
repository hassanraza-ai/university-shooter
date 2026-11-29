# University Shooter

A small multiplayer prototype. Players share a real-scale 3D model of the university campus and tag each other. The first version was one commit on 7 April 2025. It did not boot.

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

Health is 100. A hit does 50. At 0 you respawn on a campus spawn and the shooter scores a point. First to 5 wins the match, then scores reset and everyone respawns. The score reads against that 5, and a short feed lists hits and tags. The corner map shows you, other players, buildings, and pickups.

Spawns cluster around the central lawns and courts so matches keep a courtyard-like pace, while the arena spans the whole campus for anyone who wants to roam out to the gates, the field, or the back lawn.

The world is a real-scale 3D model of the campus (`assets/campus_real.blend`, exported to `public/assets/campus.glb` with `assets/export_glb.py`). Movement, shots, spawns, and pickups are decided against the model: `node scripts/build-world.mjs` reads the GLB, turns solid geometry into collision boxes, samples open ground for the spawn ring and pickups, and writes `shared/world.json`. Re-run it after any re-export of the model. Players are a rigged Quaternius character with idle and walk clips. Lighting is an HDRI sky, a warm sun whose shadow box follows you across campus, ACES tone mapping, SSAO, a little bloom, and light fog.

## Visual assets

The campus model is the author's own. Two downloaded files are still loaded and are [CC0](https://creativecommons.org/publicdomain/zero/1.0/) from [Poly Haven](https://polyhaven.com): the [kloofendal_48d_partly_cloudy_puresky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) HDRI by Greg Zaal (sky edits by Jarod Guest) and, unused since the model moved in, a set of textures and props that remain in `public/assets` for reuse.

The player mesh is Quaternius's Superhero Male from Universal Base Characters, CC0. Idle and walk clips are from Quaternius's Universal Animation Library, also CC0. Both were mirrored unchanged from the author's packs.

Red boxes are medkits: they restore 40 health and then disappear for 12 seconds. The blue box is a heavy shot: the next three hits do 100 damage, then it returns to the blaster. Dying, or winning the match, drops it. Shots do not pass through buildings or parked cars. The host window decides hits, medkits, names, and movement limits. In `?mode=server`, the Node process does that instead. A move that jumps across campus is dropped, and a position sent from where you died is ignored for half a second after you respawn. The crosshair dims while the shot is cooling, flashes when a tag lands, and the screen edges redden when you are hit.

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
- `shared/world.json` is the campus: arena, collision boxes, medkits, spawns, speeds. Generated — run `node scripts/build-world.mjs` after re-exporting `public/assets/campus.glb`.
- `public/game.js` is the Three.js client.
- `public/scenery.js` loads the campus model, the HDRI sky, and the postprocessing stack.

There is no account system and no persistence. Collision boxes are rectangles.

## What was broken in the launch commit

The client imported `three/tsl`, which the browser cannot resolve, and it never reached the scene. The scene, camera, and renderer constructors were misspelled (`scene`, `PrespectiveCamera`, `WebGLRender`), so they would have thrown next. `ThreeMFLoader` was imported and never used, and there is no 3MF asset in the repo. The server told everyone a player had left by emitting `socket.io` (the server object) instead of `socket.id`. The client never listened for `currentPlayers`, so someone joining late saw an empty courtyard. `npm test` was a script that always failed. `package.json` pointed `main` at a missing `index.js`. `node_modules` was committed; install it locally instead.
