import * as THREE from "/vendor/three/build/three.module.js";
import { aimDirection, resolveMove } from "/physics.js";
import { radarPoint } from "/radar.js";

const world = await fetch("/world.json").then((response) => {
    if (!response.ok) throw new Error("Could not load world.json");
    return response.json();
});

const healthLabel = document.getElementById("health-label");
const healthFill = document.getElementById("health-fill");
const scoreEl = document.getElementById("score");
const playersEl = document.getElementById("players");
const statusEl = document.getElementById("status");
const helpEl = document.getElementById("help");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b4e0);
scene.fog = new THREE.Fog(0x87b4e0, 28, 72);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 200);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xd7ecff, 0x3e5c36, 0.9));
const sun = new THREE.DirectionalLight(0xfff1d0, 1.15);
sun.position.set(18, 28, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -30;
sun.shadow.camera.right = 30;
sun.shadow.camera.top = 30;
sun.shadow.camera.bottom = -30;
scene.add(sun);

const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(56, 56),
    new THREE.MeshLambertMaterial({ color: 0x3f7d3a })
);
grass.rotation.x = -Math.PI / 2;
grass.receiveShadow = true;
scene.add(grass);

const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.MeshLambertMaterial({ color: 0xcbb994 })
);
quad.rotation.x = -Math.PI / 2;
quad.position.y = 0.02;
quad.receiveShadow = true;
scene.add(quad);

const bodyGeometry = new THREE.BoxGeometry(0.9, world.playerHeight, 0.9);
const noseGeometry = new THREE.BoxGeometry(0.28, 0.28, 0.35);

function makeAvatar(color) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(bodyGeometry, new THREE.MeshLambertMaterial({ color }));
    body.castShadow = true;
    body.receiveShadow = true;
    const nose = new THREE.Mesh(noseGeometry, new THREE.MeshLambertMaterial({ color: 0x263238 }));
    nose.position.set(0, 0.25, -0.55);
    group.add(body, nose);
    group.userData.body = body;
    return group;
}

for (const building of world.buildings) {
    const geometry = building.shape === "cylinder"
        ? new THREE.CylinderGeometry(building.w / 2, building.w / 2, building.h, 8)
        : new THREE.BoxGeometry(building.w, building.h, building.d);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: building.color }));
    mesh.position.set(building.x, building.h / 2, building.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (building.shape !== "cylinder" && building.h > 2) {
        const glass = new THREE.MeshLambertMaterial({ color: 0xb3e5fc });
        const frontWindows = new THREE.Mesh(
            new THREE.BoxGeometry(building.w * 0.62, building.h * 0.14, 0.08),
            glass
        );
        frontWindows.position.set(0, building.h * 0.16, building.d / 2 + 0.02);
        const backWindows = frontWindows.clone();
        backWindows.position.z = -building.d / 2 - 0.02;
        mesh.add(frontWindows, backWindows);
    }
    scene.add(mesh);
}

const kitMeshes = new Map();
for (const pickup of world.pickups || []) {
    const heavyCrate = pickup.kind === "heavy";
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(heavyCrate ? 0.7 : 0.45, heavyCrate ? 0.7 : 0.45, heavyCrate ? 0.7 : 0.45),
        new THREE.MeshLambertMaterial({
            color: heavyCrate ? 0x42a5f5 : 0xef5350,
            emissive: heavyCrate ? 0x0d47a1 : 0x7f1d1d,
        })
    );
    mesh.position.set(pickup.x, 0.5, pickup.z);
    scene.add(mesh);
    kitMeshes.set(pickup.id, mesh);
}

const player = makeAvatar(0x43a047);
player.position.y = world.playerY;
const muzzle = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfff59d })
);
muzzle.position.set(0, 0.35, -0.95);
muzzle.visible = false;
player.add(muzzle);
scene.add(player);

const remotes = new Map();
const keys = new Set();
let yaw = 0;
let ready = false;
let selfId = null;
let health = world.maxHealth;
let score = 0;
let heavyShots = 0;
const weaponEl = document.getElementById("weapon");
const crosshair = document.getElementById("crosshair");
const hurt = document.getElementById("hurt");
let lastSent = 0;
let lastPacket = null;
let lastShot = 0;
let statusUntil = 0;

function setStatus(text) {
    statusEl.textContent = text;
    statusUntil = performance.now() + 2200;
}

const roster = new Map();
const scoreboard = document.getElementById("scoreboard");

function renderBoard() {
    const rows = [...roster.entries()].sort((left, right) => {
        const scoreGap = (right[1].score || 0) - (left[1].score || 0);
        if (scoreGap !== 0) return scoreGap;
        return String(left[1].name || "").localeCompare(String(right[1].name || ""));
    });
    scoreboard.replaceChildren();
    for (const [id, state] of rows) {
        const item = document.createElement("li");
        item.textContent = `${state.name || "Cadet"}  ${state.score || 0}`;
        if (id === selfId) item.className = "self";
        scoreboard.appendChild(item);
    }
}

function remember(id, state) {
    roster.set(id, state);
    renderBoard();
}

function updateHud() {
    healthLabel.textContent = `Health ${Math.max(0, Math.round(health))}`;
    healthFill.style.width = `${Math.max(0, Math.min(100, health))}%`;
    healthFill.style.background = health > 50 ? "#66bb6a" : health > 25 ? "#fdd835" : "#ef5350";
    scoreEl.textContent = `Score ${score} / ${world.scoreToWin}`;
    weaponEl.textContent = heavyShots > 0 ? `Heavy ${heavyShots}` : "Blaster";
    playersEl.textContent = `Players ${remotes.size + 1}`;
    renderBoard();
}

function makeLabel(text) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.position.y = 1.7;
    sprite.scale.set(1.7, 0.42, 1);
    sprite.userData.context = context;
    sprite.userData.texture = texture;
    setLabel(sprite, text);
    return sprite;
}

function setLabel(sprite, text) {
    const shown = text || "Cadet";
    if (sprite.userData.text === shown) return;
    sprite.userData.text = shown;
    const context = sprite.userData.context;
    context.clearRect(0, 0, 256, 64);
    context.font = "bold 28px sans-serif";
    context.textAlign = "center";
    context.fillStyle = "#ffffff";
    context.fillText(shown, 128, 42);
    sprite.userData.texture.needsUpdate = true;
}

function ensureLabel(mesh, name) {
    if (!mesh.userData.label) {
        const label = makeLabel(name);
        mesh.add(label);
        mesh.userData.label = label;
    }
    setLabel(mesh.userData.label, name);
}

let audioCtx = null;
function ensureAudio() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!audioCtx) audioCtx = new Context();
    if (audioCtx.state === "suspended") audioCtx.resume();
}

function tone(frequency, duration, type, volume) {
    if (!audioCtx) return;
    const oscillator = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    oscillator.connect(gain).connect(audioCtx.destination);
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + duration);
}

function placeSelf(state, forcePosition) {
    const previousHealth = health;
    health = state.health;
    score = state.score;
    heavyShots = state.heavyShots || 0;
    const distance = Math.hypot(state.x - player.position.x, state.z - player.position.z);
    if (forcePosition || !ready || distance > 1.25) {
        player.position.set(state.x, world.playerY, state.z);
        if (!ready && Number.isFinite(state.yaw)) yaw = state.yaw;
    }
    if (selfId) remember(selfId, state);
    ensureLabel(player, state.name);
    if (ready && health > previousHealth && distance < 1.25) tone(880, 0.12, "sine", 0.05);
    updateHud();
}

function upsertRemote(id, state) {
    let mesh = remotes.get(id);
    if (!mesh) {
        mesh = makeAvatar(0xe53935);
        remotes.set(id, mesh);
        scene.add(mesh);
    }
    const distance = Math.hypot((state.x || 0) - mesh.position.x, (state.z || 0) - mesh.position.z);
    mesh.userData.goal = { x: state.x, z: state.z, yaw: state.yaw || 0 };
    if (!mesh.userData.seen || distance > 4) {
        mesh.position.set(state.x, world.playerY, state.z);
        mesh.rotation.y = state.yaw || 0;
        mesh.userData.seen = true;
    }
    ensureLabel(mesh, state.name);
    remember(id, state);
    const previous = mesh.userData.health;
    mesh.userData.health = state.health;
    if (previous !== undefined && state.health < previous) {
        mesh.userData.body.material.emissive.setHex(0xff7043);
        setTimeout(() => mesh.userData.body.material.emissive.setHex(0x000000), 120);
    }
    updateHud();
}

function removeRemote(id) {
    const mesh = remotes.get(id);
    if (!mesh) return;
    scene.remove(mesh);
    mesh.traverse((child) => {
        if (!child.material) return;
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
    });
    remotes.delete(id);
    roster.delete(id);
    updateHud();
}

function addTracer(shot) {
    const reach = shot.hitId ? Math.min(world.shotRange, 16) : 14;
    const end = new THREE.Vector3(
        shot.origin.x + shot.direction.x * reach,
        shot.origin.y,
        shot.origin.z + shot.direction.z * reach
    );
    const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(shot.origin.x, shot.origin.y, shot.origin.z),
        end,
    ]);
    const material = new THREE.LineBasicMaterial({ color: shot.heavy ? 0x42a5f5 : 0xffe082 });
    const line = new THREE.Line(geometry, material);
    scene.add(line);
    setTimeout(() => {
        scene.remove(line);
        geometry.dispose();
        material.dispose();
    }, 90);
}

if (typeof io !== "function") {
    setStatus("Multiplayer socket failed to load.");
    throw new Error("socket.io client failed to load");
}

const socket = io();

socket.on("connect", () => {
    selfId = socket.id;
    setStatus("Connected. Find another cube and tag it.");
});

socket.on("currentPlayers", (players) => {
    for (const [id, state] of Object.entries(players)) {
        if (id === socket.id) placeSelf(state, true);
        else upsertRemote(id, state);
    }
    ready = true;
    updateHud();
});

socket.on("newPlayer", (data) => {
    if (!data || data.id === socket.id) return;
    upsertRemote(data.id, data.state || data.position);
});

socket.on("playerMoved", (data) => {
    if (!data || data.id === socket.id || !data.position) return;
    upsertRemote(data.id, data.position);
});

socket.on("playerState", (state) => {
    placeSelf(state, false);
});

socket.on("playerNamed", (data) => {
    if (!data || !data.state) return;
    if (data.id === socket.id) placeSelf(data.state, false);
    else upsertRemote(data.id, data.state);
});

socket.on("pickups", (list) => {
    for (const pickup of list || []) {
        const mesh = kitMeshes.get(pickup.id);
        if (mesh) mesh.visible = pickup.ready;
    }
});

socket.on("removePlayer", (id) => {
    if (typeof id === "string") removeRemote(id);
});

socket.on("shot", (shot) => {
    addTracer(shot);
    if (shot.players) {
        for (const [id, state] of Object.entries(shot.players)) {
            if (id === socket.id) placeSelf(state, shot.killed && shot.hitId === socket.id);
            else upsertRemote(id, state);
        }
    }
    if (shot.shooterId === socket.id) tone(shot.heavy ? 180 : (shot.hitId ? 680 : 420), shot.heavy ? 0.14 : 0.08, "square", 0.04);
    if (shot.hitId && shot.players) {
        const shooterName = shot.players[shot.shooterId]?.name || "Cadet";
        const targetName = shot.players[shot.hitId]?.name || "Cadet";
        const item = document.createElement("li");
        item.textContent = shot.killed ? `${shooterName} tagged ${targetName}` : `${shooterName} hit ${targetName}`;
        const feed = document.getElementById("feed");
        feed.prepend(item);
        while (feed.children.length > 4) feed.lastChild.remove();
    }
    if (shot.hitId === socket.id) {
        tone(140, 0.16, "sawtooth", 0.05);
        hurt.classList.add("show");
        setTimeout(() => hurt.classList.remove("show"), 180);
        setStatus(shot.killed ? "Tagged. Back in the courtyard." : "Hit.");
    } else if (shot.shooterId === socket.id && shot.hitId) {
        crosshair.classList.add("landed");
        setTimeout(() => crosshair.classList.remove("landed"), 120);
        setStatus(shot.killed ? "Tag. They are back at a spawn." : "Hit.");
    }
    if (shot.winner) {
        const banner = document.getElementById("winner");
        banner.hidden = false;
        banner.textContent = `${shot.winner.name} wins ${shot.winner.score} to nothing. New match.`;
        tone(520, 0.18, "triangle", 0.06);
        setTimeout(() => {
            banner.hidden = true;
        }, 4000);
    }
});

socket.on("disconnect", () => {
    ready = false;
    setStatus("Disconnected from the server.");
});

function fire() {
    if (!ready) return;
    const now = performance.now();
    const cooldown = heavyShots > 0 ? world.heavyCooldownMs : world.shotCooldownMs;
    if (now - lastShot < cooldown) return;
    lastShot = now;
    ensureAudio();
    muzzle.visible = true;
    setTimeout(() => {
        muzzle.visible = false;
    }, 60);
    socket.emit("shoot", { yaw });
}

document.getElementById("name-gate").addEventListener("submit", (event) => {
    event.preventDefault();
    ensureAudio();
    socket.emit("name", document.getElementById("name-input").value);
    event.currentTarget.hidden = true;
});

const touch = { forward: 0, strafe: 0, turn: 0 };
const stick = document.getElementById("stick");
stick.addEventListener("pointerdown", (event) => {
    ensureAudio();
    stick.setPointerCapture(event.pointerId);
});
stick.addEventListener("pointermove", (event) => {
    if (!stick.hasPointerCapture(event.pointerId)) return;
    const rect = stick.getBoundingClientRect();
    const dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    touch.strafe = Math.max(-1, Math.min(1, dx));
    touch.forward = Math.max(-1, Math.min(1, -dy));
});
function releaseStick(event) {
    if (stick.hasPointerCapture(event.pointerId)) stick.releasePointerCapture(event.pointerId);
    touch.forward = 0;
    touch.strafe = 0;
}
stick.addEventListener("pointerup", releaseStick);
stick.addEventListener("pointercancel", releaseStick);

function bindTurn(button, direction) {
    button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        ensureAudio();
        touch.turn = direction;
    });
    const stop = () => {
        if (touch.turn === direction) touch.turn = 0;
    };
    button.addEventListener("pointerup", stop);
    button.addEventListener("pointercancel", stop);
    button.addEventListener("pointerleave", stop);
}
bindTurn(document.getElementById("turn-left"), -1);
bindTurn(document.getElementById("turn-right"), 1);
document.getElementById("touch-shoot").addEventListener("pointerdown", (event) => {
    event.preventDefault();
    fire();
});

document.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    ensureAudio();
    keys.add(event.key);
    if (event.code === "Space") {
        event.preventDefault();
        fire();
    }
    if (event.key.startsWith("Arrow")) event.preventDefault();
});
document.addEventListener("keyup", (event) => keys.delete(event.key));
window.addEventListener("blur", () => keys.clear());

renderer.domElement.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    if (document.pointerLockElement !== renderer.domElement) {
        renderer.domElement.requestPointerLock();
        return;
    }
    fire();
});

document.addEventListener("mousemove", (event) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    yaw += event.movementX * 0.0025;
});

document.addEventListener("pointerlockchange", () => {
    const locked = document.pointerLockElement === renderer.domElement;
    helpEl.textContent = locked
        ? "Mouse looks. WASD or arrows move. Space or click shoots. Esc frees the mouse. The corner map shows players and pickups."
        : "Click the courtyard to look around. WASD or arrows move. Q and E turn. Space or click shoots. The corner map shows players and pickups. Red boxes are medkits. The blue box is a heavy shot.";
});

window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

function pressed(code) {
    return keys.has(code);
}

const radar = document.getElementById("radar");
const radarCtx = radar.getContext("2d");

function drawRadar() {
    const size = radar.width;
    radarCtx.clearRect(0, 0, size, size);
    radarCtx.fillStyle = "#1b3320";
    radarCtx.fillRect(0, 0, size, size);
    for (const building of world.buildings) {
        const corner = radarPoint(building.x - building.w / 2, building.z - building.d / 2, world.arena, size);
        const opposite = radarPoint(building.x + building.w / 2, building.z + building.d / 2, world.arena, size);
        radarCtx.fillStyle = building.name === "Fence" ? "#90a4ae" : "#6d4c41";
        radarCtx.fillRect(corner.x, corner.y, opposite.x - corner.x, opposite.y - corner.y);
    }
    for (const pickup of world.pickups || []) {
        const mesh = kitMeshes.get(pickup.id);
        if (mesh && !mesh.visible) continue;
        const point = radarPoint(pickup.x, pickup.z, world.arena, size);
        radarCtx.fillStyle = pickup.kind === "heavy" ? "#42a5f5" : "#ef5350";
        radarCtx.fillRect(point.x - 2, point.y - 2, 4, 4);
    }
    for (const mesh of remotes.values()) {
        const point = radarPoint(mesh.position.x, mesh.position.z, world.arena, size);
        radarCtx.fillStyle = "#e53935";
        radarCtx.beginPath();
        radarCtx.arc(point.x, point.y, 3, 0, Math.PI * 2);
        radarCtx.fill();
    }
    const self = radarPoint(player.position.x, player.position.z, world.arena, size);
    const aim = aimDirection(yaw);
    const tip = radarPoint(player.position.x + aim.x * 3, player.position.z + aim.z * 3, world.arena, size);
    radarCtx.strokeStyle = "#c8e6c9";
    radarCtx.lineWidth = 2;
    radarCtx.beginPath();
    radarCtx.moveTo(self.x, self.y);
    radarCtx.lineTo(tip.x, tip.y);
    radarCtx.stroke();
    radarCtx.fillStyle = "#66bb6a";
    radarCtx.beginPath();
    radarCtx.arc(self.x, self.y, 3.5, 0, Math.PI * 2);
    radarCtx.fill();
}

let previous = performance.now();
function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, (now - previous) / 1000);
    previous = now;
    let bobbing = false;

    if (ready) {
        yaw += touch.turn * world.turnSpeed * dt;
        if (pressed("q") || pressed("Q")) yaw -= world.turnSpeed * dt;
        if (pressed("e") || pressed("E")) yaw += world.turnSpeed * dt;

        let forward = touch.forward;
        let strafe = touch.strafe;
        if (pressed("w") || pressed("W") || pressed("ArrowUp")) forward += 1;
        if (pressed("s") || pressed("S") || pressed("ArrowDown")) forward -= 1;
        if (pressed("d") || pressed("D") || pressed("ArrowRight")) strafe += 1;
        if (pressed("a") || pressed("A") || pressed("ArrowLeft")) strafe -= 1;
        forward = Math.max(-1, Math.min(1, forward));
        strafe = Math.max(-1, Math.min(1, strafe));

        const aim = aimDirection(yaw);
        const rightX = Math.cos(yaw);
        const rightZ = Math.sin(yaw);
        let dx = aim.x * forward + rightX * strafe;
        let dz = aim.z * forward + rightZ * strafe;
        const magnitude = Math.hypot(dx, dz);
        if (magnitude > 0) {
            bobbing = true;
            dx = (dx / magnitude) * world.moveSpeed * dt;
            dz = (dz / magnitude) * world.moveSpeed * dt;
            const next = resolveMove(world, player.position.x, player.position.z, dx, dz);
            player.position.x = next.x;
            player.position.z = next.z;
        }
        player.position.y = world.playerY;
        player.rotation.y = yaw;

        const packet = {
            x: player.position.x,
            y: player.position.y,
            z: player.position.z,
            yaw,
        };
        const movedEnough = !lastPacket
            || Math.hypot(packet.x - lastPacket.x, packet.z - lastPacket.z) > 0.02
            || Math.abs(packet.yaw - lastPacket.yaw) > 0.02;
        if (movedEnough && now - lastSent > 50) {
            lastSent = now;
            lastPacket = packet;
            socket.emit("move", packet);
        }
    }

    const aim = aimDirection(yaw);
    const lookDistance = 16;
    camera.position.set(
        player.position.x - aim.x * 6.5,
        player.position.y + 3.4,
        player.position.z - aim.z * 6.5
    );
    const bob = bobbing ? Math.sin(now * 0.014) * 0.07 : 0;
    camera.position.y += bob;
    camera.lookAt(
        player.position.x + aim.x * lookDistance,
        world.eyeY,
        player.position.z + aim.z * lookDistance
    );
    const cooldown = heavyShots > 0 ? world.heavyCooldownMs : world.shotCooldownMs;
    crosshair.classList.toggle("cooling", now - lastShot < cooldown);
    drawRadar();

    for (const mesh of remotes.values()) {
        const goal = mesh.userData.goal;
        if (!goal) continue;
        const blend = Math.min(1, dt * 12);
        mesh.position.x += (goal.x - mesh.position.x) * blend;
        mesh.position.z += (goal.z - mesh.position.z) * blend;
        mesh.position.y = world.playerY;
        let yawGap = goal.yaw - mesh.rotation.y;
        while (yawGap > Math.PI) yawGap -= Math.PI * 2;
        while (yawGap < -Math.PI) yawGap += Math.PI * 2;
        mesh.rotation.y += yawGap * blend;
    }
    for (const mesh of kitMeshes.values()) {
        if (mesh.visible) mesh.rotation.y += dt * 1.5;
    }

    if (statusUntil && now > statusUntil) {
        statusEl.textContent = "";
        statusUntil = 0;
    }

    renderer.render(scene, camera);
}

updateHud();
animate(previous);
