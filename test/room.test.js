import assert from "node:assert/strict";
import test from "node:test";
import { createRoom } from "../lib/room.js";
import { loadWorld } from "../lib/world.js";
import { aimDirection } from "../shared/physics.js";

const world = loadWorld();

test("join gives each player a distinct courtyard spawn facing inward", () => {
    const room = createRoom(world);
    const first = room.join("a");
    const second = room.join("b");
    assert.equal(first.health, 100);
    assert.notEqual(`${first.x},${first.z}`, `${second.x},${second.z}`);
    assert.equal(room.snapshot().a.x, first.x);
    const firstAim = aimDirection(first.yaw);
    const secondAim = aimDirection(second.yaw);
    assert.ok(firstAim.z < -0.9);
    assert.ok(secondAim.z > 0.9);
});

test("leave removes the player", () => {
    const room = createRoom(world);
    room.join("a");
    assert.equal(room.leave("a"), true);
    assert.deepEqual(room.snapshot(), {});
});

test("invalid moves are ignored", () => {
    const room = createRoom(world);
    const start = room.join("a");
    assert.equal(room.move("a", { x: "nope", z: 0 }, 1000), null);
    assert.equal(room.move("a", null, 1000), null);
    assert.equal(room.get("a").x, start.x);
    assert.equal(room.get("a").z, start.z);
});

test("a move cannot teleport across the courtyard", () => {
    const room = createRoom(world);
    room.join("a");
    room.place("a", { x: 0, z: 0, yaw: 0 });
    room.move("a", { x: 0.1, z: 0, yaw: 0 }, 1000);
    const result = room.move("a", { x: 0, z: 20, yaw: 0 }, 1010);
    assert.ok(result.corrected);
    assert.ok(result.state.z < 1);
});

test("shots damage, then respawn the target and score the shooter", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    room.place("a", { x: 0, z: 0, yaw: 0 });
    room.place("b", { x: 0, z: -4, yaw: 0 });

    const first = room.shoot("a", { yaw: 0 }, 1000);
    assert.equal(first.rejected, false);
    assert.equal(first.hitId, "b");
    assert.equal(first.killed, false);
    assert.equal(first.players.b.health, 50);

    const cooled = room.shoot("a", { yaw: 0 }, 1100);
    assert.equal(cooled.rejected, true);

    const second = room.shoot("a", { yaw: 0 }, 2000);
    assert.equal(second.killed, true);
    assert.equal(second.players.a.score, 1);
    assert.equal(second.players.b.health, 100);
    assert.ok(Math.hypot(second.players.b.x, second.players.b.z + 4) > 1);
});

test("names are trimmed and medkits heal once per cooldown", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    assert.match(room.get("a").name, /^Cadet /);
    assert.equal(room.rename("a", "  <Hassan>  ").name, "Hassan");
    assert.equal(room.rename("a", "   "), null);
    assert.equal(room.get("a").name, "Hassan");
    assert.equal(room.rename("a", "abcdefghijklmnopqrstuvwxyz").name.length, 16);

    room.place("a", { x: 0, z: 0, yaw: 0 });
    room.place("b", { x: 0, z: -4, yaw: 0 });
    room.shoot("a", { yaw: 0 }, 1000);
    const kit = world.pickups[0];
    room.place("b", { x: kit.x, z: kit.z, yaw: 0 });
    const healed = room.move("b", { x: kit.x, z: kit.z + 0.05, yaw: 0 }, 2000);
    assert.deepEqual(healed.collected, [kit.id]);
    assert.equal(healed.state.health, 90);
    const blocked = room.move("b", { x: kit.x + 0.05, z: kit.z, yaw: 0 }, 2100);
    assert.deepEqual(blocked.collected, []);
    assert.equal(blocked.state.health, 90);
    const later = room.move("b", { x: kit.x, z: kit.z, yaw: 0 }, 2000 + world.pickupCooldownMs + 50);
    assert.equal(later.state.health, 100);
    assert.equal(room.pickupSnapshot(2000 + world.pickupCooldownMs + 50).find((pickup) => pickup.id === kit.id).ready, false);
});

test("first to the winning score resets the match and names the winner", () => {
    const room = createRoom({ ...world, scoreToWin: 1 });
    room.join("a");
    room.join("b");
    room.place("a", { x: 0, z: 0, yaw: 0 });
    room.place("b", { x: 0, z: -4, yaw: 0 });
    room.shoot("a", { yaw: 0 }, 1000);
    const finish = room.shoot("a", { yaw: 0 }, 2000);
    assert.equal(finish.killed, true);
    assert.equal(finish.winner.name, room.get("a").name);
    assert.equal(finish.winner.score, 1);
    assert.equal(finish.players.a.score, 0);
    assert.equal(finish.players.b.health, 100);
    assert.equal(finish.players.a.health, 100);
});

test("a full health player leaves a medkit behind", () => {
    const room = createRoom(world);
    room.join("a");
    const kit = world.pickups[0];
    room.place("a", { x: kit.x, z: kit.z, yaw: 0 });
    const result = room.move("a", { x: kit.x, z: kit.z + 0.04, yaw: 0 }, 1000);
    assert.deepEqual(result.collected, []);
    assert.equal(result.state.health, 100);
    assert.equal(room.pickupSnapshot(1000)[0].ready, true);
});

test("a player behind the shooter is not hit", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    room.place("a", { x: 0, z: 0, yaw: 0 });
    room.place("b", { x: 0, z: 4, yaw: 0 });
    const shot = room.shoot("a", { yaw: 0 }, 1000);
    assert.equal(shot.hitId, null);
    assert.equal(shot.players.b.health, 100);
});
