export function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

export function collides(world, x, z) {
    const radius = world.playerRadius;
    for (const building of world.buildings) {
        const halfX = building.w / 2 + radius;
        const halfZ = building.d / 2 + radius;
        if (Math.abs(x - building.x) < halfX && Math.abs(z - building.z) < halfZ) {
            return true;
        }
    }
    return false;
}

function resolveStep(world, x, z, dx, dz) {
    const minX = world.arena.minX + world.playerRadius;
    const maxX = world.arena.maxX - world.playerRadius;
    const minZ = world.arena.minZ + world.playerRadius;
    const maxZ = world.arena.maxZ - world.playerRadius;
    const nextX = clamp(x + dx, minX, maxX);
    const nextZ = clamp(z + dz, minZ, maxZ);
    if (!collides(world, nextX, nextZ)) return { x: nextX, z: nextZ };
    if (!collides(world, nextX, z)) return { x: nextX, z };
    if (!collides(world, x, nextZ)) return { x, z: nextZ };
    return { x, z };
}

export function resolveMove(world, x, z, dx, dz) {
    const distance = Math.hypot(dx, dz);
    const piece = 0.35;
    if (distance <= piece) return resolveStep(world, x, z, dx, dz);
    const pieces = Math.ceil(distance / piece);
    let currentX = x;
    let currentZ = z;
    for (let index = 0; index < pieces; index += 1) {
        const next = resolveStep(world, currentX, currentZ, dx / pieces, dz / pieces);
        if (next.x === currentX && next.z === currentZ) break;
        currentX = next.x;
        currentZ = next.z;
    }
    return { x: currentX, z: currentZ };
}

export function limitStep(world, previous, next, dtSeconds) {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0.05;
    const maxDistance = world.moveSpeed * dt * world.speedSlack + 0.02;
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= maxDistance || distance === 0) return { x: next.x, z: next.z };
    const scale = maxDistance / distance;
    return { x: previous.x + dx * scale, z: previous.z + dz * scale };
}

export function aimDirection(yaw) {
    return { x: Math.sin(yaw), z: -Math.cos(yaw) };
}

export function normalizeYaw(yaw) {
    if (!Number.isFinite(yaw)) return 0;
    const turn = Math.PI * 2;
    return ((yaw % turn) + turn) % turn;
}

function segmentHitsBuilding(x0, z0, x1, z1, building) {
    let t0 = 0;
    let t1 = 1;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const slabs = [
        [x0, dx, building.x - building.w / 2, building.x + building.w / 2],
        [z0, dz, building.z - building.d / 2, building.z + building.d / 2],
    ];
    for (const [origin, delta, min, max] of slabs) {
        if (Math.abs(delta) < 1e-8) {
            if (origin < min || origin > max) return false;
            continue;
        }
        let tNear = (min - origin) / delta;
        let tFar = (max - origin) / delta;
        if (tNear > tFar) {
            const swap = tNear;
            tNear = tFar;
            tFar = swap;
        }
        t0 = Math.max(t0, tNear);
        t1 = Math.min(t1, tFar);
        if (t0 > t1) return false;
    }
    return t1 > 0 && t0 < 1 && t0 > 0.01;
}

export function lineBlocked(world, x0, z0, x1, z1) {
    return world.buildings.some((building) => segmentHitsBuilding(x0, z0, x1, z1, building));
}

export function firstTarget(world, players, shooterId) {
    const shooter = players[shooterId];
    if (!shooter) return null;
    const direction = aimDirection(shooter.yaw);
    let best = null;
    for (const [id, player] of Object.entries(players)) {
        if (id === shooterId) continue;
        const along = (player.x - shooter.x) * direction.x + (player.z - shooter.z) * direction.z;
        if (along < 0.4 || along > world.shotRange) continue;
        const closestX = shooter.x + direction.x * along;
        const closestZ = shooter.z + direction.z * along;
        const miss = Math.hypot(player.x - closestX, player.z - closestZ);
        if (miss > world.shotRadius) continue;
        if (lineBlocked(world, shooter.x, shooter.z, player.x, player.z)) continue;
        if (!best || along < best.distance) best = { id, distance: along };
    }
    return best;
}
