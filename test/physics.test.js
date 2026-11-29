import assert from "node:assert/strict";
import test from "node:test";
import { loadWorld } from "../lib/world.js";
import { aimDirection, collides, firstTarget, lineBlocked, resolveMove } from "../shared/physics.js";

const world = loadWorld();
// spawns[0]/spawns[1] are a generated duel pair with a clear corridor.
const pair = world.spawns[0];
const mate = world.spawns[1];
const aim = aimDirection(pair.yaw);

test("spawn points sit on campus, outside buildings", () => {
    for (const spawn of world.spawns) {
        assert.equal(collides(world, spawn.x, spawn.z), false);
        assert.ok(spawn.x > world.arena.minX && spawn.x < world.arena.maxX);
        assert.ok(spawn.z > world.arena.minZ && spawn.z < world.arena.maxZ);
    }
});

test("movement stops at a building instead of passing through it", () => {
    const face = world.buildings.find((building) => {
        if (building.h < 4 || building.w < 8) return false;
        const door = building.x - building.w / 2;
        return !collides(world, door - 3, building.z) && !collides(world, door - 5, building.z);
    });
    assert.ok(face, "no approachable building found");
    const start = face.x - face.w / 2 - 3;
    const next = resolveMove(world, start, face.z, 2, 0);
    assert.ok(next.x < face.x - face.w / 2 + 0.5, `walked into the building: ${next.x}`);
    assert.equal(collides(world, next.x, next.z), false);
});

test("movement stops at the arena edge", () => {
    const next = resolveMove(world, world.arena.maxX - 0.6, pair.z, 5, 0);
    assert.ok(next.x <= world.arena.maxX - world.playerRadius);
});

test("a shot hits the player in front and misses the player behind", () => {
    const players = {
        shooter: { x: pair.x, z: pair.z, yaw: pair.yaw },
        ahead: { x: pair.x + aim.x * 5, z: pair.z + aim.z * 5, yaw: pair.yaw },
        behind: { x: pair.x - aim.x * 5, z: pair.z - aim.z * 5, yaw: pair.yaw },
    };
    assert.equal(firstTarget(world, players, "shooter").id, "ahead");
});

test("medkits sit in the open and the duel lane stays clear", () => {
    for (const pickup of world.pickups) {
        assert.equal(collides(world, pickup.x, pickup.z), false);
    }
    const players = {
        shooter: { x: pair.x, z: pair.z, yaw: pair.yaw },
        ahead: { x: mate.x, z: mate.z, yaw: mate.yaw },
    };
    assert.equal(firstTarget(world, players, "shooter").id, "ahead");
});

test("a building blocks a shot", () => {
    const wall = world.buildings.find((building) => {
        if (building.h < 6 || building.w < 8) return false;
        const door = building.x - building.w / 2;
        return !collides(world, door - 2, building.z);
    });
    assert.ok(wall, "no blocking building found");
    const shooterX = wall.x - wall.w / 2 - 2;
    const targetX = wall.x + wall.w / 2 + 2;
    assert.equal(lineBlocked(world, shooterX, wall.z, targetX, wall.z), true);
    const players = {
        shooter: { x: shooterX, z: wall.z, yaw: Math.PI / 2 },
        hidden: { x: targetX, z: wall.z, yaw: Math.PI / 2 },
    };
    assert.equal(firstTarget(world, players, "shooter"), null);
});
