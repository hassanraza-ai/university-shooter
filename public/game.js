import * as THREE from "/vendor/three/build/three.module.js";
import { aimDirection, resolveMove } from "/physics.js";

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
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(building.w, building.h, building.d),
        new THREE.MeshLambertMaterial({ color: building.color })
    );
    mesh.position.set(building.x, building.h / 2, building.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const glass = new THREE.MeshLambertMaterial({ color: 0xb3e5fc });
    const frontWindows = new THREE.Mesh(
        new THREE.BoxGeometry(building.w * 0.62, building.h * 0.14, 0.08),
        glass
    );
    frontWindows.position.set(0, building.h * 0.16, building.d / 2 + 0.02);
    const backWindows = frontWindows.clone();
    backWindows.position.z = -building.d / 2 - 0.02;
    mesh.add(frontWindows, backWindows);
    scene.add(mesh);
}

const player = makeAvatar(0x43a047);
player.position.y = world.playerY;
scene.add(player);

const remotes = new Map();
const keys = new Set();
let yaw = 0;
let ready = false;
let selfId = null;
let health = world.maxHealth;
let score = 0;
let lastSent = 0;
let lastPacket = null;
let lastShot = 0;
let statusUntil = 0;

function setStatus(text) {
    statusEl.textContent = text;
    statusUntil = performance.now() + 2200;
}

function updateHud() {
    healthLabel.textContent = `Health ${Math.max(0, Math.round(health))}`;
    healthFill.style.width = `${Math.max(0, Math.min(100, health))}%`;
    healthFill.style.background = health > 50 ? "#66bb6a" : health > 25 ? "#fdd835" : "#ef5350";
    scoreEl.textContent = `Score ${score}`;
    playersEl.textContent = `Players ${remotes.size + 1}`;
}

function placeSelf(state, forcePosition) {
    health = state.health;
    score = state.score;
    const distance = Math.hypot(state.x - player.position.x, state.z - player.position.z);
    if (forcePosition || !ready || distance > 1.25) {
        player.position.set(state.x, world.playerY, state.z);
        if (!ready && Number.isFinite(state.yaw)) yaw = state.yaw;
    }
    updateHud();
}

function upsertRemote(id, state) {
    let mesh = remotes.get(id);
    if (!mesh) {
        mesh = makeAvatar(0xe53935);
        remotes.set(id, mesh);
        scene.add(mesh);
    }
    mesh.position.set(state.x, world.playerY, state.z);
    mesh.rotation.y = state.yaw || 0;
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
        if (child.material) child.material.dispose();
    });
    remotes.delete(id);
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
    const material = new THREE.LineBasicMaterial({ color: 0xffe082 });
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
    placeSelf(state, true);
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
    if (shot.hitId === socket.id) {
        setStatus(shot.killed ? "Tagged. Back in the courtyard." : "Hit.");
    } else if (shot.shooterId === socket.id && shot.hitId) {
        setStatus(shot.killed ? "Tag. They are back at a spawn." : "Hit.");
    }
});

socket.on("disconnect", () => {
    ready = false;
    setStatus("Disconnected from the server.");
});

function fire() {
    if (!ready) return;
    const now = performance.now();
    if (now - lastShot < world.shotCooldownMs) return;
    lastShot = now;
    socket.emit("shoot", { yaw });
}

document.addEventListener("keydown", (event) => {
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
        ? "Mouse looks. WASD or arrows move. Space or click shoots. Esc frees the mouse."
        : "Click the courtyard to look around. WASD or arrows move. Q and E turn. Space or click shoots.";
});

window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

function pressed(code) {
    return keys.has(code);
}

let previous = performance.now();
function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - previous) / 1000);
    previous = now;

    if (ready) {
        if (pressed("q") || pressed("Q")) yaw -= world.turnSpeed * dt;
        if (pressed("e") || pressed("E")) yaw += world.turnSpeed * dt;

        let forward = 0;
        let strafe = 0;
        if (pressed("w") || pressed("W") || pressed("ArrowUp")) forward += 1;
        if (pressed("s") || pressed("S") || pressed("ArrowDown")) forward -= 1;
        if (pressed("d") || pressed("D") || pressed("ArrowRight")) strafe += 1;
        if (pressed("a") || pressed("A") || pressed("ArrowLeft")) strafe -= 1;

        const aim = aimDirection(yaw);
        const rightX = Math.cos(yaw);
        const rightZ = Math.sin(yaw);
        let dx = aim.x * forward + rightX * strafe;
        let dz = aim.z * forward + rightZ * strafe;
        const magnitude = Math.hypot(dx, dz);
        if (magnitude > 0) {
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
    camera.lookAt(
        player.position.x + aim.x * lookDistance,
        world.eyeY,
        player.position.z + aim.z * lookDistance
    );

    if (statusUntil && now > statusUntil) {
        statusEl.textContent = "";
        statusUntil = 0;
    }

    renderer.render(scene, camera);
}

updateHud();
animate(previous);
