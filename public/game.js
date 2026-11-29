import * as THREE from "/vendor/three/build/three.module.js";
import { aimDirection, resolveMove } from "/physics.js";
import { radarPoint } from "/radar.js";
import { createCourtyard } from "/scenery.js";
import { createNet } from "/net.js";
import { LOOK_CHOICES } from "/room.js";
import {
    ensureAudio,
    playClick,
    playFootstep,
    playGun,
    playHit,
    playHurt,
    playPickup,
    playRespawn,
    playTag,
    setAudioLevel,
    startAmbient,
    startLobbyMusic,
    stopAmbient,
    stopLobbyMusic,
} from "/audio.js";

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
// The campus model is nearly a kilometre across; the camera has to see it.
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 2600);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const { makeAvatar, kitMeshes, composer, resizeComposer, setGraphics, setDaylight, updateShadowFocus } = await createCourtyard({ scene, renderer, camera, world });

const look = {
    skin: LOOK_CHOICES.skin[1],
    outfit: LOOK_CHOICES.outfit[0],
    weapon: LOOK_CHOICES.weapon[0],
};
const player = makeAvatar();
player.userData.applyLook(look, false);
player.position.y = world.playerY;
scene.add(player);

const remotes = new Map();
const keys = new Set();
let yaw = 0;
let sensitivity = 1;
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
    statusUntil = performance.now() + 4500;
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
    scoreEl.textContent = `Score ${score} / ${scoreLimit}`;
    const weaponNames = { rifle: "Rifle", carbine: "Carbine", launcher: "Launcher" };
    weaponEl.textContent = heavyShots > 0 ? `Heavy ${heavyShots}` : (weaponNames[look.weapon] || "Rifle");
    playersEl.textContent = `Players ${remotes.size + 1}`;
    renderBoard();
    if (matchPhase === "lobby") renderLobby();
}

function makeLabel(text) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.position.y = 0.95;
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

let effectsLevel = "medium";
let shake = 0;
let stepClock = 0;
let moveBlend = 0;
const sparks = [];
const popup = document.getElementById("popup");
let popupTimer = 0;

function showPopup(text) {
    popup.textContent = text;
    popup.classList.add("show");
    clearTimeout(popupTimer);
    popupTimer = setTimeout(() => popup.classList.remove("show"), 700);
}

function addShake(amount) {
    const scale = effectsLevel === "low" ? 0.35 : 1;
    shake = Math.min(0.1, shake + amount * scale);
}

function burst(origin, color, count) {
    const total = effectsLevel === "low" ? Math.min(4, count) : count;
    for (let index = 0; index < total; index += 1) {
        const spark = new THREE.Mesh(
            new THREE.SphereGeometry(0.04, 5, 4),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
        );
        spark.position.copy(origin);
        spark.userData.velocity = new THREE.Vector3(
            (Math.random() - 0.5) * 3,
            Math.random() * 2.2,
            (Math.random() - 0.5) * 3
        );
        spark.userData.life = 0.28;
        scene.add(spark);
        sparks.push(spark);
    }
    if (effectsLevel === "low") return;
    const decal = new THREE.Mesh(
        new THREE.CircleGeometry(0.18, 8),
        new THREE.MeshBasicMaterial({ color: 0x2a241c, transparent: true, opacity: 0.7, depthWrite: false })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(origin.x, 0.04, origin.z);
    decal.userData.life = 2.5;
    decal.userData.velocity = new THREE.Vector3();
    decal.userData.decal = true;
    scene.add(decal);
    sparks.push(decal);
}

function muzzleFlash(heavy) {
    addShake(0.03);
    player.userData.triggerMuzzle?.(heavy);
}

function placeSelf(state, forcePosition) {
    const previousHealth = health;
    const previousHeavy = heavyShots;
    health = state.health;
    score = state.score;
    heavyShots = state.heavyShots || 0;
    const distance = Math.hypot(state.x - player.position.x, state.z - player.position.z);
    if (forcePosition || !ready || distance > 1.25) {
        player.position.set(state.x, world.playerY, state.z);
        if (!ready && Number.isFinite(state.yaw)) yaw = state.yaw;
        // The rig is flipped pi inside, so facing yaw means rotation -yaw.
        player.rotation.y = -yaw;
    }
    if (selfId) remember(selfId, state);
    player.userData.applyLook(state.look || look, (state.heavyShots || 0) > 0);
    ensureLabel(player, state.name);
    if (ready && health > previousHealth && distance < 1.25) playPickup(false);
    if (ready && heavyShots > previousHeavy) playPickup(true);
    if (ready && forcePosition && distance > 1.25 && previousHealth < health) {
        playRespawn();
        hurt.classList.add("respawn");
        setTimeout(() => hurt.classList.remove("respawn"), 280);
        burst(player.position.clone().setY(0.2), 0xffe082, 6);
    }
    updateHud();
}

function upsertRemote(id, state) {
    let mesh = remotes.get(id);
    if (!mesh) {
        mesh = makeAvatar();
        remotes.set(id, mesh);
        scene.add(mesh);
    }
    const distance = Math.hypot((state.x || 0) - mesh.position.x, (state.z || 0) - mesh.position.z);
    mesh.userData.goal = { x: state.x, z: state.z, yaw: Number.isFinite(state.yaw) ? state.yaw : 0 };
    if (!mesh.userData.seen || distance > 1.25) {
        mesh.position.set(state.x, world.playerY, state.z);
        mesh.rotation.y = -mesh.userData.goal.yaw;
        mesh.userData.seen = true;
    }
    ensureLabel(mesh, state.name);
    mesh.userData.applyLook(state.look, (state.heavyShots || 0) > 0);
    remember(id, state);
    const previous = mesh.userData.health;
    mesh.userData.health = state.health;
    if (previous !== undefined && state.health < previous) {
        mesh.userData.body.material.emissive.setHex(0xff7043);
        setTimeout(() => {
            const outfit = mesh.userData.outfitColor;
            if (outfit && mesh.userData.body) {
                mesh.userData.body.material.emissive.copy(outfit);
                mesh.userData.body.material.emissiveIntensity = 0.16;
            }
        }, 120);
    }
    updateHud();
}

function removeRemote(id) {
    const mesh = remotes.get(id);
    roster.delete(id);
    if (!mesh) {
        updateHud();
        return;
    }
    scene.remove(mesh);
    mesh.traverse((child) => {
        const materials = child.material == null ? [] : [].concat(child.material);
        for (const material of materials) {
            if (child.isSprite && material.map) material.map.dispose();
            material.dispose();
        }
    });
    remotes.delete(id);
    updateHud();
}

function addTracer(shot) {
    const victim = shot.hitId ? (shot.players || {})[shot.hitId] : null;
    const end = victim
        ? new THREE.Vector3(victim.x, world.eyeY - 0.3, victim.z)
        : new THREE.Vector3(
            shot.origin.x + shot.direction.x * 14,
            shot.origin.y,
            shot.origin.z + shot.direction.z * 14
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

const mode = new URLSearchParams(location.search).get("mode") === "server" ? "server" : "peer";
const net = createNet({ mode, world });

net.on("self", (id) => {
    selfId = id;
});

net.on("currentPlayers", (players) => {
    const live = new Set(Object.keys(players || {}));
    for (const id of [...remotes.keys()]) {
        if (!live.has(id)) removeRemote(id);
    }
    for (const id of [...roster.keys()]) {
        if (!live.has(id)) roster.delete(id);
    }
    for (const [id, state] of Object.entries(players || {})) {
        if (id === selfId) placeSelf(state, true);
        else upsertRemote(id, state);
    }
    if (!announced) {
        announced = true;
        net.send("look", { ...look });
        if (pendingName) net.send("name", pendingName);
    }
    ready = true;
    updateHud();
    renderLobby();
    if (matchPhase === "menu" || matchPhase === "customize") showScreen("lobby");
    const where = net.host ? " You are the host." : "";
    setStatus(`Connected.${where} Find another player and tag them.`);
});

net.on("phase", applyPhase);

net.on("host", () => {
    renderLobby();
    if (matchPhase === "results") document.getElementById("results-rematch").hidden = !net.host;
});

net.on("newPlayer", (data) => {
    if (!data || data.id === selfId) return;
    upsertRemote(data.id, data.state || data.position);
});

net.on("playerMoved", (data) => {
    if (!data || data.id === selfId || !data.position) return;
    upsertRemote(data.id, data.position);
});

net.on("playerState", (state) => {
    placeSelf(state, false);
});

function applyIdentity(data) {
    if (!data || !data.state) return;
    if (data.id === selfId) placeSelf(data.state, false);
    else upsertRemote(data.id, data.state);
}

net.on("playerNamed", applyIdentity);
net.on("playerLook", applyIdentity);
net.on("playerReady", (data) => {
    applyIdentity(data);
    if (data && data.id === selfId) selfReady = Boolean(data.state && data.state.ready);
    renderLobby();
});
net.on("rules", (rules) => {
    if (!rules) return;
    if (rules.scoreLimit) scoreLimit = rules.scoreLimit;
    const mode = document.getElementById("rule-mode");
    const minutes = document.getElementById("rule-minutes");
    const score = document.getElementById("rule-score");
    if (mode) mode.value = rules.mode;
    if (minutes) minutes.value = String(rules.minutes);
    if (score) score.value = String(rules.scoreLimit);
});
net.on("chat", (message) => {
    if (!message) return;
    const log = document.getElementById("chat-log");
    const item = document.createElement("li");
    item.textContent = `${message.name}: ${message.text}`;
    log.append(item);
    while (log.children.length > 8) log.firstChild.remove();
});
net.on("pong", (rtt) => {
    const label = document.getElementById("lobby-ping");
    if (label && Number.isFinite(rtt)) label.textContent = `Ping ${Math.max(0, Math.round(rtt))} ms`;
});

net.on("pickups", (list) => {
    for (const pickup of list || []) {
        const mesh = kitMeshes.get(pickup.id);
        if (mesh) mesh.visible = pickup.ready;
    }
});

net.on("removePlayer", (id) => {
    if (typeof id === "string") removeRemote(id);
});

net.on("shot", (shot) => {
    addTracer(shot);
    if (shot.players) {
        for (const [id, state] of Object.entries(shot.players)) {
            const respawned = Boolean(shot.winner) || (shot.killed && shot.hitId === id);
            if (id === selfId) placeSelf(state, respawned);
            else upsertRemote(id, state);
        }
    }
    const kind = shot.heavy ? "heavy" : (shot.players?.[shot.shooterId]?.look?.weapon || "rifle");
    if (shot.shooterId !== selfId) {
        playGun(kind);
        remotes.get(shot.shooterId)?.userData.triggerMuzzle?.(Boolean(shot.heavy));
    }
    const victim = shot.hitId ? (shot.players || {})[shot.hitId] : null;
    const impact = victim
        ? new THREE.Vector3(victim.x, 1.1, victim.z)
        : new THREE.Vector3(
            shot.origin.x + shot.direction.x * 12,
            0.2,
            shot.origin.z + shot.direction.z * 12
        );
    burst(impact, shot.heavy ? 0x42a5f5 : 0xffe082, shot.hitId ? 8 : 5);
    if (shot.hitId && shot.players) {
        const shooterName = shot.players[shot.shooterId]?.name || "Cadet";
        const targetName = shot.players[shot.hitId]?.name || "Cadet";
        const item = document.createElement("li");
        item.textContent = shot.killed ? `${shooterName} tagged ${targetName}` : `${shooterName} hit ${targetName}`;
        const feed = document.getElementById("feed");
        feed.prepend(item);
        while (feed.children.length > 4) feed.lastChild.remove();
    }
    if (shot.hitId === selfId) {
        playHurt();
        addShake(shot.killed ? 0.08 : 0.05);
        hurt.classList.add("show");
        setTimeout(() => hurt.classList.remove("show"), 180);
        setStatus(shot.killed ? "Tagged. Back in the courtyard." : "Hit.");
    } else if (shot.shooterId === selfId && shot.hitId) {
        if (shot.killed) {
            playTag();
            showPopup("Tag");
        } else {
            playHit();
            showPopup("Hit");
        }
        crosshair.classList.add("landed");
        setTimeout(() => crosshair.classList.remove("landed"), 120);
        setStatus(shot.killed ? "Tag. They are back at a spawn." : "Hit.");
    }
    if (shot.winner) showResults({ winner: shot.winner, standings: shot.standings });
});

net.on("disconnect", () => {
    ready = false;
    if (leaving) {
        leaving = false;
        return;
    }
    if (matchPhase === "menu") return;
    setStatus("Disconnected from the match.");
    showScreen("left");
});

let announced = false;
let pendingName = "";
let matchPhase = "menu";
let leaving = false;
let countdownEnds = 0;
let lobbyYaw = Math.PI;
let scoreLimit = world.scoreToWin;
let selfReady = false;

function showScreen(name) {
    matchPhase = name;
    document.body.dataset.phase = name === "customize" ? "menu" : name;
    for (const id of ["menu", "controls", "credits", "lobby", "countdown", "pause", "results", "left"]) {
        const screen = document.getElementById(`screen-${id}`);
        if (screen) screen.hidden = id !== name;
    }
    if (name !== "customize") nameGate.hidden = true;
    if (name === "lobby") {
        renderLobby();
        ensureAudio();
        startLobbyMusic();
    }
    if (name === "play" || name === "menu") stopLobbyMusic();
}

function profileStats() {
    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem("university-shooter-profile") || "{}") || {};
    } catch {
        saved = {};
    }
    const xp = saved.xp || 0;
    return {
        matches: saved.matches || 0,
        tags: saved.tags || 0,
        wins: saved.wins || 0,
        xp,
        level: 1 + Math.floor(xp / 50),
    };
}

function renderProfile() {
    const stats = profileStats();
    const name = pendingName.trim() || "Cadet";
    document.getElementById("profile-name").textContent = name;
    document.getElementById("profile-level").textContent = `Level ${stats.level}`;
    document.getElementById("profile-stats").textContent = `${stats.tags} tags · ${stats.wins} wins · ${stats.matches} matches`;
}

function rememberMatch(info) {
    const stats = profileStats();
    stats.matches += 1;
    const mine = (info.standings || []).find((row) => row.id === selfId);
    if (mine) stats.tags += mine.score || 0;
    if (info.winner && info.winner.id === selfId) {
        stats.wins += 1;
        stats.xp += 40;
    } else {
        stats.xp += 10;
    }
    try {
        localStorage.setItem("university-shooter-profile", JSON.stringify(stats));
    } catch {
        // ignore private-mode storage failures
    }
    renderProfile();
}

function renderLobby() {
    const list = document.getElementById("lobby-list");
    if (!list) return;
    list.replaceChildren();
    for (const [, state] of roster) {
        const item = document.createElement("li");
        const weapon = state.look && state.look.weapon ? state.look.weapon : "rifle";
        const team = state.team === 1 ? "B" : "A";
        item.textContent = `${state.name || "Cadet"} · ${weapon} · ${team} · ${state.ready ? "Ready" : "Not ready"}`;
        list.append(item);
    }
    const start = document.getElementById("lobby-start");
    const wait = document.getElementById("lobby-wait");
    const readyButton = document.getElementById("lobby-ready");
    const everyone = roster.size > 0 && [...roster.values()].every((state) => state.ready);
    if (start) {
        start.hidden = !net.host;
        start.disabled = !everyone;
    }
    if (wait) wait.hidden = !!net.host;
    if (readyButton) readyButton.textContent = selfReady ? "Cancel ready" : "Ready";
    for (const id of ["rule-mode", "rule-minutes", "rule-score"]) {
        const field = document.getElementById(id);
        if (field) field.disabled = !net.host;
    }
    renderProfile();
}

function showResults(info) {
    if (matchPhase !== "results") rememberMatch(info || {});
    stopLobbyMusic();
    const winner = info && info.winner;
    document.getElementById("results-title").textContent = winner ? `${winner.name} wins` : "Match over";
    const list = document.getElementById("results-list");
    list.replaceChildren();
    for (const row of (info && info.standings) || []) {
        const item = document.createElement("li");
        item.textContent = `${row.name}  ${row.score}`;
        list.append(item);
    }
    document.getElementById("results-rematch").hidden = !net.host;
    showScreen("results");
}

function leaveMatch() {
    leaving = true;
    if (document.pointerLockElement) document.exitPointerLock();
    net.stop();
    stopAmbient();
    for (const id of [...remotes.keys()]) removeRemote(id);
    roster.clear();
    ready = false;
    selfReady = false;
    announced = false;
    showScreen("menu");
}

function applyPhase(info) {
    if (!info || !info.phase) return;
    countdownEnds = info.countdownEnds || 0;
    if (info.phase === "results") {
        showResults(info);
        return;
    }
    if (info.rules && info.rules.scoreLimit) scoreLimit = info.rules.scoreLimit;
    if (info.phase === "play" && info.players) {
        for (const [id, state] of Object.entries(info.players)) {
            if (id === selfId) placeSelf(state, true);
            else upsertRemote(id, state);
        }
    }
    if (info.phase === "lobby" || info.phase === "countdown" || info.phase === "play") showScreen(info.phase);
}

function choiceGroup(containerId, choices, field, paint) {
    const container = document.getElementById(containerId);
    choices.forEach((value, index) => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "radio";
        input.name = field;
        input.value = value;
        if (index === (field === "skin" ? 1 : 0)) input.checked = true;
        input.addEventListener("change", () => {
            look[field] = value;
            player.userData.applyLook(look, false);
            if (ready) net.send("look", { ...look });
        });
        const mark = document.createElement("span");
        paint(mark, value);
        label.append(input, mark);
        container.append(label);
    });
}

choiceGroup("skin-choices", LOOK_CHOICES.skin, "skin", (mark, value) => {
    mark.style.background = value;
});
choiceGroup("outfit-choices", LOOK_CHOICES.outfit, "outfit", (mark, value) => {
    mark.style.background = value;
});
choiceGroup("weapon-choices", LOOK_CHOICES.weapon, "weapon", (mark, value) => {
    mark.textContent = value;
});

const nameGate = document.getElementById("name-gate");
nameGate.dataset.ready = "1";
nameGate.addEventListener("submit", (event) => {
    event.preventDefault();
    ensureAudio();
    startAmbient(effectsLevel === "low");
    playClick();
    pendingName = document.getElementById("name-input").value;
    player.userData.applyLook(look, false);
    nameGate.hidden = true;
    net.start();
});

document.getElementById("menu-play").addEventListener("click", () => {
    playClick();
    showScreen("customize");
    nameGate.hidden = false;
});
document.getElementById("menu-settings").addEventListener("click", () => {
    playClick();
    settings.hidden = false;
});
document.getElementById("menu-controls").addEventListener("click", () => {
    playClick();
    showScreen("controls");
});
document.getElementById("menu-credits").addEventListener("click", () => {
    playClick();
    showScreen("credits");
});
document.getElementById("controls-back").addEventListener("click", () => showScreen("menu"));
document.getElementById("credits-back").addEventListener("click", () => showScreen("menu"));
document.getElementById("lobby-start").addEventListener("click", () => {
    if (document.getElementById("lobby-start").disabled) return;
    playClick();
    net.send("start");
});
document.getElementById("lobby-ready").addEventListener("click", () => {
    playClick();
    selfReady = !selfReady;
    net.send("ready", selfReady);
    renderLobby();
});
document.getElementById("tab-squad").addEventListener("click", () => {
    document.getElementById("squad-panel").hidden = false;
    document.getElementById("wardrobe").hidden = true;
});
document.getElementById("tab-wardrobe").addEventListener("click", () => {
    document.getElementById("squad-panel").hidden = true;
    document.getElementById("wardrobe").hidden = false;
});
for (const id of ["rule-mode", "rule-minutes", "rule-score"]) {
    document.getElementById(id).addEventListener("change", () => {
        if (!net.host) return;
        net.send("rules", {
            mode: document.getElementById("rule-mode").value,
            minutes: Number(document.getElementById("rule-minutes").value),
            scoreLimit: Number(document.getElementById("rule-score").value),
        });
    });
}
const chatInput = document.getElementById("chat-input");
chatInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    net.send("chat", text);
    chatInput.value = "";
});
const stage = document.getElementById("lobby-stage");
let dragX = null;
stage.addEventListener("pointerdown", (event) => {
    dragX = event.clientX;
    stage.setPointerCapture(event.pointerId);
});
stage.addEventListener("pointermove", (event) => {
    if (dragX == null) return;
    // -lobbyYaw drives the rig, so subtract to keep "drag right turns right".
    lobbyYaw -= (event.clientX - dragX) * 0.01;
    dragX = event.clientX;
});
stage.addEventListener("pointerup", () => {
    dragX = null;
});
document.getElementById("lobby-leave").addEventListener("click", leaveMatch);
document.getElementById("pause-resume").addEventListener("click", () => showScreen("play"));
document.getElementById("pause-settings").addEventListener("click", () => {
    settings.hidden = false;
});
document.getElementById("pause-leave").addEventListener("click", leaveMatch);
document.getElementById("results-rematch").addEventListener("click", () => net.send("rematch"));
document.getElementById("results-menu").addEventListener("click", leaveMatch);
document.getElementById("left-menu").addEventListener("click", leaveMatch);

const settings = document.getElementById("settings");
const qualityInput = document.getElementById("quality");
const daylightInput = document.getElementById("daylight");
const sensitivityInput = document.getElementById("sensitivity");
const volumeInput = document.getElementById("volume");
const muteInput = document.getElementById("mute");
const settingsKey = "university-shooter-settings";
const narrowScreen = window.matchMedia("(max-width: 800px), (pointer: coarse)").matches;

function readSettings() {
    try {
        return JSON.parse(localStorage.getItem(settingsKey) || "{}") || {};
    } catch {
        return {};
    }
}

function applySettings(next) {
    const quality = next.quality || (narrowScreen ? "low" : "medium");
    const daylight = next.daylight === "afternoon" ? "afternoon" : "day";
    sensitivity = Math.min(2, Math.max(0.6, Number(next.sensitivity) || 1));
    const sound = Math.min(1, Math.max(0, next.volume === undefined ? 0.7 : Number(next.volume)));
    effectsLevel = quality;
    qualityInput.value = quality;
    daylightInput.value = daylight;
    sensitivityInput.value = String(sensitivity);
    volumeInput.value = String(sound);
    muteInput.checked = Boolean(next.muted);
    setAudioLevel(sound, next.muted);
    setGraphics(quality);
    setDaylight(daylight);
    renderer.setSize(window.innerWidth, window.innerHeight);
    resizeComposer(window.innerWidth, window.innerHeight);
    try {
        localStorage.setItem(settingsKey, JSON.stringify({
            quality,
            daylight,
            sensitivity,
            volume: Number(volumeInput.value),
            muted: muteInput.checked,
        }));
    } catch {
        // Private mode can reject storage. The choice still applies for this visit.
    }
}

applySettings(readSettings());
document.getElementById("settings-open").addEventListener("click", () => {
    ensureAudio();
    playClick();
    settings.hidden = false;
});
document.getElementById("settings-close").addEventListener("click", () => {
    playClick();
    settings.hidden = true;
});
for (const input of [qualityInput, daylightInput, sensitivityInput, volumeInput, muteInput]) {
    input.addEventListener("change", () => {
        applySettings({
            quality: qualityInput.value,
            daylight: daylightInput.value,
            sensitivity: sensitivityInput.value,
            volume: volumeInput.value,
            muted: muteInput.checked,
        });
    });
}

function fire() {
    if (!ready || matchPhase !== "play") return;
    const now = performance.now();
    const cooldown = heavyShots > 0 ? world.heavyCooldownMs : world.shotCooldownMs;
    if (now - lastShot < cooldown) return;
    lastShot = now;
    ensureAudio();
    startAmbient(effectsLevel === "low");
    playGun(heavyShots > 0 ? "heavy" : look.weapon);
    muzzleFlash(heavyShots > 0);
    net.send("shoot", { yaw });
}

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
    if (event.key === "Escape") {
        // Releasing pointer lock already pauses (and some browsers never deliver
        // this keydown), so ignore the Escape that comes from an unlock.
        if (performance.now() - lastUnlockAt > 250) {
            if (matchPhase === "play") showScreen("pause");
            else if (matchPhase === "pause") showScreen("play");
        }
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
    yaw += event.movementX * 0.0025 * sensitivity;
});

let lastUnlockAt = 0;
document.addEventListener("pointerlockchange", () => {
    const locked = document.pointerLockElement === renderer.domElement;
    if (!locked) lastUnlockAt = performance.now();
    helpEl.textContent = locked
        ? "Mouse looks. WASD or arrows move. Space or click shoots. Esc frees the mouse. The corner map shows players and pickups."
        : "Click the courtyard to look around. WASD or arrows move. Q and E turn. Space or click shoots. The corner map shows players and pickups. Red boxes are medkits. The blue box is a heavy shot.";
    // The Esc that releases the mouse does not reach this page as a keydown in
    // Chrome, so pause on the release itself. Safe orderings: if the keydown
    // lands first it has already paused; if it lands after, the guard skips it.
    if (!locked && matchPhase === "play") showScreen("pause");
});

window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    resizeComposer(window.innerWidth, window.innerHeight);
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

    if (ready && matchPhase === "play") {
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
        if (magnitude > 0) moveBlend = Math.min(1, moveBlend + dt * 5);
        else moveBlend = Math.max(0, moveBlend - dt * 8);
        if (magnitude > 0) {
            bobbing = true;
            const pace = 0.45 + 0.55 * moveBlend;
            dx = (dx / magnitude) * world.moveSpeed * dt * pace;
            dz = (dz / magnitude) * world.moveSpeed * dt * pace;
            const next = resolveMove(world, player.position.x, player.position.z, dx, dz);
            player.position.x = next.x;
            player.position.z = next.z;
            stepClock += dt;
            if (stepClock > 0.42) {
                stepClock = 0;
                playFootstep();
            }
        } else {
            stepClock = 0.2;
        }
        player.position.y = world.playerY;
        player.rotation.y = -yaw;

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
            net.send("move", packet);
        }
    }

    const inLobby = matchPhase === "lobby";
    if (inLobby) {
        const lobby = world.lobby || { x: 0, z: 0 };
        const members = [player, ...remotes.values()];
        members.forEach((mesh, index) => {
            const x = lobby.x + (index - (members.length - 1) / 2) * 1.7;
            mesh.position.set(x, world.playerY, lobby.z);
            mesh.rotation.y = mesh === player ? -lobbyYaw : Math.PI;
            mesh.userData.animate?.(dt, false);
        });
        camera.position.set(lobby.x, 2.15, lobby.z + 4.4);
        camera.lookAt(lobby.x, 1.15, lobby.z);
    }
    const aim = aimDirection(yaw);
    const lookDistance = 16;
    if (!inLobby) camera.position.set(
        player.position.x - aim.x * 6.5,
        player.position.y + 3.4,
        player.position.z - aim.z * 6.5
    );
    const bob = bobbing ? Math.sin(now * 0.012) * 0.05 : 0;
    shake = Math.max(0, shake - dt * 0.35);
    const kick = shake * Math.sin(now * 0.05);
    if (!inLobby) {
        camera.position.y += bob + kick;
        camera.position.x += kick * 0.35;
        camera.lookAt(
            player.position.x + aim.x * lookDistance,
            world.eyeY,
            player.position.z + aim.z * lookDistance
        );
    }
    const cooldown = heavyShots > 0 ? world.heavyCooldownMs : world.shotCooldownMs;
    crosshair.classList.toggle("cooling", now - lastShot < cooldown);
    drawRadar();

    if (!inLobby) for (const mesh of remotes.values()) {
        const goal = mesh.userData.goal;
        if (!goal) continue;
        const blend = Math.min(1, dt * 12);
        mesh.position.x += (goal.x - mesh.position.x) * blend;
        mesh.position.z += (goal.z - mesh.position.z) * blend;
        mesh.position.y = world.playerY;
        let yawGap = -goal.yaw - mesh.rotation.y;
        while (yawGap > Math.PI) yawGap -= Math.PI * 2;
        while (yawGap < -Math.PI) yawGap += Math.PI * 2;
        mesh.rotation.y += yawGap * blend;
        const stillMoving = Math.hypot(goal.x - mesh.position.x, goal.z - mesh.position.z) > 0.04;
        mesh.userData.animate?.(dt, stillMoving);
    }
    for (let index = sparks.length - 1; index >= 0; index -= 1) {
        const spark = sparks[index];
        spark.userData.life -= dt;
        if (!spark.userData.decal) {
            spark.position.addScaledVector(spark.userData.velocity, dt);
            spark.userData.velocity.y -= dt * 6;
        }
        spark.material.opacity = spark.userData.decal
            ? Math.max(0, spark.userData.life / 2.5)
            : Math.max(0, spark.userData.life / 0.28);
        if (spark.userData.life <= 0) {
            scene.remove(spark);
            spark.geometry.dispose();
            spark.material.dispose();
            sparks.splice(index, 1);
        }
    }
    for (const mesh of kitMeshes.values()) {
        if (mesh.visible) mesh.rotation.y += dt * 1.5;
    }

    if (statusUntil && now > statusUntil) {
        statusEl.textContent = "";
        statusUntil = 0;
    }

    if (matchPhase === "countdown") {
        const left = Math.max(0, Math.ceil((countdownEnds - Date.now()) / 1000));
        const count = document.getElementById("count-num");
        if (count) count.textContent = left > 0 ? String(left) : "Go";
    }
    updateShadowFocus(player.position.x, player.position.z);
    if (net.host) net.advance(Date.now());

    if (!inLobby) player.userData.animate?.(dt, bobbing);
    composer.render();
}

window.__view = {
    pose() {
        return {
            id: selfId,
            host: net.host,
            x: player.position.x,
            z: player.position.z,
            health,
            score,
            ready,
            remotes: [...remotes.entries()].map(([id, mesh]) => ({
                id,
                x: mesh.position.x,
                z: mesh.position.z,
                health: mesh.userData.health,
            })),
        };
    },
};

updateHud();
setInterval(() => {
    if (matchPhase === "lobby") net.ping();
}, 2000);
document.body.dataset.ui = "ready";
animate(previous);
