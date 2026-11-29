import assert from "node:assert/strict";
import test from "node:test";
import { loadWorld } from "../lib/world.js";
import { radarPoint } from "../shared/radar.js";

const world = loadWorld();
const size = 160;
const centerX = (world.arena.minX + world.arena.maxX) / 2;
const centerZ = (world.arena.minZ + world.arena.maxZ) / 2;

test("the campus center sits in the middle of the radar", () => {
    const point = radarPoint(centerX, centerZ, world.arena, size);
    assert.ok(Math.abs(point.x - size / 2) < 0.01);
    assert.ok(Math.abs(point.y - size / 2) < 0.01);
});

test("north is above south and east is right of west", () => {
    const north = radarPoint(centerX, world.arena.minZ, world.arena, size);
    const south = radarPoint(centerX, world.arena.maxZ, world.arena, size);
    const west = radarPoint(world.arena.minX, centerZ, world.arena, size);
    const east = radarPoint(world.arena.maxX, centerZ, world.arena, size);
    assert.ok(north.y < south.y);
    assert.ok(west.x < east.x);
    assert.ok(Math.abs(north.y) < 0.01);
    assert.ok(Math.abs(east.x - size) < 0.01);
});
