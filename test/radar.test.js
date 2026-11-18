import assert from "node:assert/strict";
import test from "node:test";
import { loadWorld } from "../lib/world.js";
import { radarPoint } from "../shared/radar.js";

const world = loadWorld();
const size = 160;

test("the courtyard center sits in the middle of the radar", () => {
    const point = radarPoint(0, 0, world.arena, size);
    assert.ok(Math.abs(point.x - size / 2) < 0.01);
    assert.ok(Math.abs(point.y - size / 2) < 0.01);
});

test("north is above south and east is right of west", () => {
    const north = radarPoint(0, world.arena.min, world.arena, size);
    const south = radarPoint(0, world.arena.max, world.arena, size);
    const west = radarPoint(world.arena.min, 0, world.arena, size);
    const east = radarPoint(world.arena.max, 0, world.arena, size);
    assert.ok(north.y < south.y);
    assert.ok(west.x < east.x);
    assert.equal(north.y, 0);
    assert.equal(east.x, size);
});
