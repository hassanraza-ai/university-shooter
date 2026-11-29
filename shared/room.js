import { firstTarget, limitStep, normalizeYaw, resolveMove, aimDirection } from "./physics.js";

export function cleanName(name) {
    if (typeof name !== "string") return null;
    const cleaned = name.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 16);
    return cleaned || null;
}

export const LOOK_CHOICES = {
    skin: ["#8d5524", "#c68642", "#e0ac69", "#f1c27d"],
    outfit: ["#1b4f72", "#1e8449", "#7b241c", "#6c3483"],
    weapon: ["rifle", "carbine", "launcher"],
};

export function cleanLook(look) {
    const source = look && typeof look === "object" ? look : {};
    return {
        skin: LOOK_CHOICES.skin.includes(source.skin) ? source.skin : LOOK_CHOICES.skin[1],
        outfit: LOOK_CHOICES.outfit.includes(source.outfit) ? source.outfit : LOOK_CHOICES.outfit[0],
        weapon: LOOK_CHOICES.weapon.includes(source.weapon) ? source.weapon : LOOK_CHOICES.weapon[0],
    };
}

function publicState(player) {
    return {
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        health: player.health,
        score: player.score,
        name: player.name,
        heavyShots: player.heavyShots,
        look: player.look,
        ready: Boolean(player.ready),
        team: player.team || 0,
    };
}

export function createRoom(world) {
    const players = new Map();
    let spawnCursor = 0;
    let phase = "play";
    let countdownEnds = 0;
    let lastWinner = null;
    let standings = [];
    let matchEnds = 0;
    let rules = { mode: "ffa", minutes: 5, scoreLimit: world.scoreToWin || 5 };
    const kits = new Map((world.pickups || []).map((pickup) => [pickup.id, { ...pickup, readyAt: 0 }]));

    function pickSpawn() {
        const count = world.spawns.length;
        let bestSpawn = world.spawns[spawnCursor % count];
        let bestOffset = 0;
        let bestGap = -1;
        for (let offset = 0; offset < count; offset += 1) {
            const spawn = world.spawns[(spawnCursor + offset) % count];
            let nearest = Infinity;
            for (const player of players.values()) {
                nearest = Math.min(nearest, Math.hypot(player.x - spawn.x, player.z - spawn.z));
            }
            if (nearest >= 1.5) {
                spawnCursor = (spawnCursor + offset + 1) % count;
                return spawn;
            }
            if (nearest > bestGap) {
                bestGap = nearest;
                bestSpawn = spawn;
                bestOffset = offset;
            }
        }
        spawnCursor = (spawnCursor + bestOffset + 1) % count;
        return bestSpawn;
    }

    function join(id) {
        const spawn = pickSpawn();
        const player = {
            x: spawn.x,
            y: world.playerY,
            z: spawn.z,
            // Generated spawn pairs carry a yaw (facing each other); the rest
            // face the arena center.
            yaw: spawn.yaw !== undefined
                ? spawn.yaw
                : Math.atan2((world.arena.minX + world.arena.maxX) / 2 - spawn.x, spawn.z - (world.arena.minZ + world.arena.maxZ) / 2),
            health: world.maxHealth,
            score: 0,
            name: `Cadet ${String(id).slice(-4)}`,
            look: cleanLook(null),
            ready: false,
            team: players.size % 2,
            heavyShots: 0,
            lastShotAt: 0,
            updatedAt: 0,
            respawnedAt: 0,
        };
        players.set(id, player);
        return publicState(player);
    }

    function leave(id) {
        return players.delete(id);
    }

    function snapshot() {
        const all = {};
        for (const [id, player] of players) all[id] = publicState(player);
        return all;
    }

    function get(id) {
        const player = players.get(id);
        return player ? publicState(player) : null;
    }

    function place(id, pose) {
        const player = players.get(id);
        if (!player || !pose) return null;
        if (!Number.isFinite(pose.x) || !Number.isFinite(pose.z)) return null;
        player.x = pose.x;
        player.z = pose.z;
        player.y = world.playerY;
        if (Number.isFinite(pose.yaw)) player.yaw = normalizeYaw(pose.yaw);
        player.updatedAt = 0;
        return publicState(player);
    }

    function move(id, data, now) {
        const player = players.get(id);
        if (!player || !data || typeof data !== "object") return null;
        const x = Number(data.x);
        const z = Number(data.z);
        if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
        const yaw = Number.isFinite(Number(data.yaw)) ? normalizeYaw(Number(data.yaw)) : player.yaw;
        const dt = player.updatedAt ? Math.max(0, (now - player.updatedAt) / 1000) : 0.05;
        const requested = Math.hypot(x - player.x, z - player.z);
        const maxStep = world.moveSpeed * dt * world.speedSlack + 0.02;
        const justRespawned = player.respawnedAt && now - player.respawnedAt < 500;
        let nextX = x;
        let nextZ = z;
        if ((justRespawned && requested > 1) || requested > maxStep * 4) {
            nextX = player.x;
            nextZ = player.z;
        } else {
            const limited = limitStep(world, player, { x, z }, dt);
            const resolved = resolveMove(world, player.x, player.z, limited.x - player.x, limited.z - player.z);
            nextX = resolved.x;
            nextZ = resolved.z;
        }
        const corrected = Math.hypot(nextX - x, nextZ - z) > 0.15;
        player.x = nextX;
        player.z = nextZ;
        player.y = world.playerY;
        player.yaw = yaw;
        player.updatedAt = now;
        const collected = collectPickups(player, now);
        return { state: publicState(player), corrected, collected };
    }

    function rename(id, name) {
        const player = players.get(id);
        const cleaned = cleanName(name);
        if (!player || !cleaned) return null;
        player.name = cleaned;
        return publicState(player);
    }

    function setLook(id, look) {
        const player = players.get(id);
        if (!player) return null;
        player.look = cleanLook(look);
        return publicState(player);
    }

    function collectPickups(player, now) {
        const collected = [];
        for (const pickup of kits.values()) {
            if (pickup.readyAt > now) continue;
            const radius = pickup.radius || 1.1;
            if (Math.hypot(player.x - pickup.x, player.z - pickup.z) > radius) continue;
            const kind = pickup.kind || "medkit";
            if (kind === "medkit") {
                if (player.health >= world.maxHealth) continue;
                player.health = Math.min(world.maxHealth, player.health + (pickup.amount || 0));
            } else if (kind === "heavy") {
                if (player.heavyShots > 0) continue;
                player.heavyShots = world.heavyShots || 3;
            } else {
                continue;
            }
            pickup.readyAt = now + (world.pickupCooldownMs || 12000);
            collected.push(pickup.id);
        }
        return collected;
    }

    function pickupSnapshot(now) {
        return [...kits.values()].map((pickup) => ({
            id: pickup.id,
            x: pickup.x,
            z: pickup.z,
            amount: pickup.amount,
            ready: pickup.readyAt <= now,
        }));
    }

    function respawn(player, now) {
        const spawn = pickSpawn();
        player.x = spawn.x;
        player.z = spawn.z;
        player.y = world.playerY;
        player.health = world.maxHealth;
        player.heavyShots = 0;
        player.updatedAt = 0;
        player.respawnedAt = now;
    }

    function cleanRules(next) {
        const source = next && typeof next === "object" ? next : {};
        const minutes = Number(source.minutes);
        const scoreLimit = Number(source.scoreLimit);
        rules = {
            mode: source.mode === "teams" ? "teams" : "ffa",
            minutes: [3, 5, 10].includes(minutes) ? minutes : rules.minutes,
            scoreLimit: [3, 5, 10].includes(scoreLimit) ? scoreLimit : rules.scoreLimit,
        };
        return { ...rules };
    }

    function setReady(id, ready) {
        const player = players.get(id);
        if (!player) return null;
        player.ready = Boolean(ready);
        return publicState(player);
    }

    function allReady() {
        return players.size > 0 && [...players.values()].every((player) => player.ready);
    }

    function phaseInfo() {
        return {
            phase,
            countdownEnds,
            winner: lastWinner,
            standings,
            players: snapshot(),
            rules: { ...rules },
            matchEnds,
        };
    }

    function enterLobby() {
        phase = "lobby";
        lastWinner = null;
        countdownEnds = 0;
        return phaseInfo();
    }

    function beginCountdown(now, delay) {
        if (phase !== "lobby" && phase !== "results") return null;
        const wait = Math.max(0, Number(delay) || 0);
        phase = "countdown";
        countdownEnds = now + wait;
        return phaseInfo();
    }

    function tick(now) {
        if (phase === "countdown" && now >= countdownEnds) {
            phase = "play";
            matchEnds = now + rules.minutes * 60000;
            return true;
        }
        if (phase === "play" && matchEnds && now >= matchEnds) {
            standings = [...players.entries()]
                .map(([playerId, player]) => ({ id: playerId, name: player.name, score: player.score }))
                .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
            lastWinner = standings[0] && standings[0].score > 0 ? standings[0] : null;
            phase = "results";
            return true;
        }
        return false;
    }

    function rematch(now) {
        phase = "lobby";
        lastWinner = null;
        standings = [];
        countdownEnds = 0;
        for (const player of players.values()) {
            player.score = 0;
            player.health = world.maxHealth;
            player.heavyShots = 0;
            player.ready = false;
            respawn(player, now);
        }
        return phaseInfo();
    }

    function shoot(id, data, now) {
        const shooter = players.get(id);
        if (!shooter) return null;
        if (phase !== "play") return { rejected: true };
        if (data && Number.isFinite(Number(data.yaw))) shooter.yaw = normalizeYaw(Number(data.yaw));
        const heavy = shooter.heavyShots > 0;
        const cooldown = heavy ? (world.heavyCooldownMs || 800) : world.shotCooldownMs;
        if (now - shooter.lastShotAt < cooldown) return { rejected: true };
        shooter.lastShotAt = now;
        if (heavy) shooter.heavyShots -= 1;
        const damage = heavy ? (world.heavyDamage || 100) : world.shotDamage;
        const roster = Object.fromEntries(players);
        if (rules.mode === "teams") {
            for (const [otherId, other] of Object.entries(roster)) {
                if (otherId !== id && other.team === shooter.team) delete roster[otherId];
            }
        }
        const hit = firstTarget(world, roster, id);
        let killed = false;
        if (hit) {
            const target = players.get(hit.id);
            target.health = Math.max(0, target.health - damage);
            if (target.health <= 0) {
                shooter.score += 1;
                killed = true;
                respawn(target, now);
            }
        }
        let winner = null;
        if (killed && shooter.score >= (rules.scoreLimit || world.scoreToWin || 5)) {
            standings = [...players.entries()]
                .map(([playerId, player]) => ({ id: playerId, name: player.name, score: player.score }))
                .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
            winner = { id, name: shooter.name, score: shooter.score };
            lastWinner = winner;
            phase = "results";
            for (const player of players.values()) {
                player.score = 0;
                player.health = world.maxHealth;
                respawn(player, now);
            }
        }
        return {
            rejected: false,
            shooterId: id,
            origin: { x: shooter.x, y: world.eyeY, z: shooter.z },
            direction: aimDirection(shooter.yaw),
            hitId: hit ? hit.id : null,
            killed,
            winner,
            standings,
            heavy,
            players: snapshot(),
        };
    }

    return {
        join, leave, snapshot, get, place, move, shoot, rename, setLook, pickupSnapshot,
        enterLobby, beginCountdown, tick, rematch, phaseInfo, setReady, setRules: cleanRules, allReady,
    };
}
