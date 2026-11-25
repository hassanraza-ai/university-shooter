import assert from "node:assert/strict";
import test from "node:test";
import { loadWorld } from "../lib/world.js";
import { collides, firstTarget, lineBlocked, resolveMove } from "../shared/physics.js";

const world = loadWorld();

test("spawn points sit inside the courtyard and outside buildings", () => {
    for (const spawn of world.spawns) {
        assert.equal(collides(world, spawn.x, spawn.z), false);
        assert.ok(spawn.x > world.arena.min && spawn.x < world.arena.max);
        assert.ok(spawn.z > world.arena.min && spawn.z < world.arena.max);
    }
});

test("movement stops at a building instead of passing through it", () => {
    const startZ = -12;
    assert.equal(collides(world, 0, startZ), false);
    const next = resolveMove(world, 0, startZ, 0, -2);
    assert.ok(next.z > -12.55);
    assert.equal(collides(world, next.x, next.z), false);
});

test("the fence stops you inside the courtyard", () => {
    const east = world.buildings.find((building) => building.name === "Fence" && building.x > 0 && building.d > building.w);
    const next = resolveMove(world, east.x - 2.4, 0, 5, 0);
    assert.ok(next.x < east.x);
    assert.equal(collides(world, next.x, next.z), false);
});

test("movement stops at the arena edge", () => {
    const next = resolveMove(world, world.arena.max - 0.6, 0, 5, 0);
    assert.ok(next.x <= world.arena.max - world.playerRadius);
});

test("a shot hits the player in front and misses the player behind", () => {
    const players = {
        shooter: { x: 0, z: 0, yaw: 0 },
        ahead: { x: 0, z: -5, yaw: 0 },
        behind: { x: 0, z: 5, yaw: 0 },
    };
    assert.equal(firstTarget(world, players, "shooter").id, "ahead");
});

test("medkits sit in the open and the center lane stays clear", () => {
    for (const pickup of world.pickups) {
        assert.equal(collides(world, pickup.x, pickup.z), false);
    }
    const players = {
        shooter: { x: 0, z: 6, yaw: 0 },
        ahead: { x: 0, z: -6, yaw: Math.PI },
    };
    assert.equal(firstTarget(world, players, "shooter").id, "ahead");
});

test("a building blocks a shot", () => {
    assert.equal(lineBlocked(world, 0, -10, 0, -20), true);
    const players = {
        shooter: { x: 0, z: -10, yaw: 0 },
        hidden: { x: 0, z: -20, yaw: 0 },
    };
    assert.equal(firstTarget(world, players, "shooter"), null);
});
