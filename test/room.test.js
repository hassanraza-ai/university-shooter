import assert from "node:assert/strict";
import test from "node:test";
import { createRoom } from "../lib/room.js";
import { loadWorld } from "../lib/world.js";
import { aimDirection } from "../shared/physics.js";

const world = loadWorld();
// spawns[0]/spawns[1] are a generated duel pair with clear line of sight;
// every test that places two shooters uses them instead of hardcoded points.
const pair = world.spawns[0];
const mate = world.spawns[1];
const aim = aimDirection(pair.yaw);
const right = { x: Math.cos(pair.yaw), z: Math.sin(pair.yaw) };

function placePair(room) {
    room.place("a", { x: pair.x, z: pair.z, yaw: pair.yaw });
    room.place("b", { x: mate.x, z: mate.z, yaw: mate.yaw });
}

test("join gives each player a distinct campus spawn facing inward", () => {
    const room = createRoom(world);
    const first = room.join("a");
    const second = room.join("b");
    assert.equal(first.health, 100);
    assert.notEqual(`${first.x},${first.z}`, `${second.x},${second.z}`);
    assert.equal(room.snapshot().a.x, first.x);
    const firstAim = aimDirection(first.yaw);
    const secondAim = aimDirection(second.yaw);
    assert.ok(firstAim.x * (second.x - first.x) + firstAim.z * (second.z - first.z) > 0.9);
    assert.ok(secondAim.x * (first.x - second.x) + secondAim.z * (first.z - second.z) > 0.9);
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
    room.place("a", { x: pair.x, z: pair.z, yaw: pair.yaw });
    room.move("a", { x: pair.x + aim.x * 0.1, z: pair.z + aim.z * 0.1, yaw: pair.yaw }, 1000);
    const result = room.move("a", { x: pair.x + aim.x * 20, z: pair.z + aim.z * 20, yaw: pair.yaw }, 1010);
    assert.ok(result.corrected);
    assert.ok(Math.hypot(result.state.x - pair.x, result.state.z - pair.z) < 1);
});

test("a stale position after respawn stays on the spawn", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    placePair(room);
    room.shoot("a", { yaw: pair.yaw }, 1000);
    const kill = room.shoot("a", { yaw: pair.yaw }, 2000);
    const spawnX = kill.players.b.x;
    const spawnZ = kill.players.b.z;
    const stale = room.move("b", { x: mate.x, z: mate.z, yaw: 1 }, 2200);
    assert.equal(stale.corrected, true);
    assert.ok(Math.hypot(stale.state.x - spawnX, stale.state.z - spawnZ) < 0.2);
    assert.ok(Math.abs(stale.state.yaw - 1) < 0.001);
});

test("shots damage, then respawn the target and score the shooter", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    placePair(room);

    const first = room.shoot("a", { yaw: pair.yaw }, 1000);
    assert.equal(first.rejected, false);
    assert.equal(first.hitId, "b");
    assert.equal(first.killed, false);
    assert.equal(first.players.b.health, 50);

    const cooled = room.shoot("a", { yaw: pair.yaw }, 1100);
    assert.equal(cooled.rejected, true);

    const second = room.shoot("a", { yaw: pair.yaw }, 2000);
    assert.equal(second.killed, true);
    assert.equal(second.players.a.score, 1);
    assert.equal(second.players.b.health, 100);
    assert.ok(Math.hypot(second.players.b.x - mate.x, second.players.b.z - mate.z) > 1);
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

    placePair(room);
    room.shoot("a", { yaw: pair.yaw }, 1000);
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
    placePair(room);
    room.shoot("a", { yaw: pair.yaw }, 1000);
    const finish = room.shoot("a", { yaw: pair.yaw }, 2000);
    assert.equal(finish.killed, true);
    assert.equal(finish.winner.name, room.get("a").name);
    assert.equal(finish.winner.score, 1);
    assert.equal(finish.players.a.score, 0);
    assert.equal(finish.players.b.health, 100);
    assert.equal(finish.players.a.health, 100);
});

test("a heavy crate drops a full-health player in one shot, then runs out", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    const crate = world.pickups.find((pickup) => pickup.kind === "heavy");
    room.place("a", { x: crate.x, z: crate.z, yaw: 0 });
    const picked = room.move("a", { x: crate.x, z: crate.z + 0.05, yaw: 0 }, 1000);
    assert.deepEqual(picked.collected, [crate.id]);
    assert.equal(picked.state.heavyShots, 3);

    for (let shotNumber = 0; shotNumber < 3; shotNumber += 1) {
        room.place("a", { x: pair.x, z: pair.z, yaw: pair.yaw });
        room.place("b", { x: mate.x, z: mate.z, yaw: mate.yaw });
        const shot = room.shoot("a", { yaw: pair.yaw }, 2000 + shotNumber * 1000);
        assert.equal(shot.heavy, true);
        assert.equal(shot.killed, true);
        assert.equal(shot.players.a.heavyShots, 2 - shotNumber);
    }

    room.place("a", { x: pair.x, z: pair.z, yaw: pair.yaw });
    room.place("b", { x: mate.x, z: mate.z, yaw: mate.yaw });
    const plain = room.shoot("a", { yaw: pair.yaw }, 6000);
    assert.equal(plain.heavy, false);
    assert.equal(plain.killed, false);
    assert.equal(plain.players.b.health, 50);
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

test("four players spawn on separate points", () => {
    const room = createRoom(world);
    const states = ["a", "b", "c", "d"].map((id) => room.join(id));
    assert.equal(Object.keys(room.snapshot()).length, 4);
    for (let i = 0; i < states.length; i += 1) {
        for (let j = i + 1; j < states.length; j += 1) {
            const gap = Math.hypot(states[i].x - states[j].x, states[i].z - states[j].z);
            assert.ok(gap >= 1.5, `spawn gap ${gap} between ${i} and ${j}`);
        }
    }
});

test("when every spawn is crowded, the next player gets the emptiest one", () => {
    const room = createRoom(world);
    world.spawns.forEach((spawn, index) => {
        const id = `near-${index}`;
        room.join(id);
        const gap = index === 5 ? 1.4 : 0.2;
        room.place(id, { x: spawn.x + gap, z: spawn.z, yaw: 0 });
    });
    const extra = room.join("extra");
    const spawn = world.spawns[5];
    assert.ok(Math.hypot(extra.x - spawn.x, extra.z - spawn.z) < 0.05);
});

test("a shot tags the nearest player and leaves the others where they are", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    room.join("c");
    room.join("d");
    const spots = {
        a: { x: pair.x, z: pair.z },
        b: { x: pair.x + aim.x * 3, z: pair.z + aim.z * 3 },
        c: { x: pair.x + aim.x * 7, z: pair.z + aim.z * 7 },
        d: { x: pair.x + right.x * 5, z: pair.z + right.z * 5 },
    };
    room.place("a", { ...spots.a, yaw: pair.yaw });
    room.place("b", { ...spots.b, yaw: pair.yaw });
    room.place("c", { ...spots.c, yaw: pair.yaw });
    room.place("d", { ...spots.d, yaw: pair.yaw });

    const shot = room.shoot("a", { yaw: pair.yaw }, 1000);
    assert.equal(shot.hitId, "b");
    assert.equal(shot.players.b.health, 50);
    assert.equal(shot.players.c.health, 100);
    assert.equal(shot.players.c.x, spots.c.x);
    assert.equal(shot.players.c.z, spots.c.z);
    assert.equal(shot.players.d.health, 100);
    assert.equal(shot.players.d.x, spots.d.x);

    const kill = room.shoot("a", { yaw: pair.yaw }, 2000);
    assert.equal(kill.killed, true);
    assert.equal(kill.players.a.score, 1);
    assert.equal(kill.players.b.health, 100);
    assert.equal(kill.players.c.health, 100);
    assert.equal(kill.players.c.z, spots.c.z);
    assert.equal(kill.players.d.x, spots.d.x);
    assert.ok(Math.hypot(kill.players.b.x - spots.b.x, kill.players.b.z - spots.b.z) > 1);
});

test("the lobby blocks shots until the host starts", () => {
    const room = createRoom(world);
    room.enterLobby();
    room.join("a");
    room.join("b");
    placePair(room);
    assert.equal(room.shoot("a", { yaw: pair.yaw }, 1000).rejected, true);
    room.beginCountdown(1000, 0);
    assert.equal(room.tick(1000), true);
    assert.equal(room.phaseInfo().phase, "play");
    assert.equal(room.shoot("a", { yaw: pair.yaw }, 1000).hitId, "b");
});

test("a look is stored and unknown values are replaced", () => {
    const room = createRoom(world);
    room.join("a");
    const chosen = room.setLook("a", { skin: "#e0ac69", outfit: "#1e8449", weapon: "carbine" });
    assert.equal(chosen.look.skin, "#e0ac69");
    assert.equal(chosen.look.outfit, "#1e8449");
    assert.equal(chosen.look.weapon, "carbine");
    assert.equal(room.get("a").look.weapon, "carbine");
    const cleaned = room.setLook("a", { skin: "red", outfit: "#ffffff", weapon: "rocket" });
    assert.equal(cleaned.look.skin, "#c68642");
    assert.equal(cleaned.look.outfit, "#1b4f72");
    assert.equal(cleaned.look.weapon, "rifle");
});

test("a player behind the shooter is not hit", () => {
    const room = createRoom(world);
    room.join("a");
    room.join("b");
    room.place("a", { x: pair.x, z: pair.z, yaw: pair.yaw });
    room.place("b", { x: pair.x - aim.x * 5, z: pair.z - aim.z * 5, yaw: mate.yaw });
    const shot = room.shoot("a", { yaw: pair.yaw }, 1000);
    assert.equal(shot.hitId, null);
    assert.equal(shot.players.b.health, 100);
});
