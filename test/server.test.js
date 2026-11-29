import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { io as ioClient } from "socket.io-client";
import { createGameServer } from "../server.js";
import { loadWorld } from "../lib/world.js";
import { aimDirection } from "../shared/physics.js";

const world = loadWorld();
// The generated duel pair: spawns[0] faces spawns[1] with clear line of sight.
const pair = world.spawns[0];
const mate = world.spawns[1];
const aim = aimDirection(pair.yaw);
const right = { x: Math.cos(pair.yaw), z: Math.sin(pair.yaw) };

function once(socket, event) {
    return new Promise((resolve) => socket.once(event, resolve));
}

async function openPlay(socket, room, sockets) {
    for (const peer of sockets) peer.emit("ready", true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    socket.emit("start", { delay: 0 });
    const deadline = Date.now() + 1000;
    while (room.phaseInfo().phase !== "play" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(room.phaseInfo().phase, "play");
}

function connect(url) {
    const socket = ioClient(url, { transports: ["websocket"], query: { mode: "server" } });
    const players = once(socket, "currentPlayers");
    const connected = once(socket, "connect");
    return Promise.all([connected, players]).then(([, snapshot]) => ({ socket, snapshot }));
}

function get(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (response) => {
            const chunks = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.on("end", () => {
                resolve({
                    status: response.statusCode,
                    body: Buffer.concat(chunks).toString("utf8"),
                });
            });
        }).on("error", reject);
    });
}

test("two browsers can see each other move, shoot, and leave", async () => {
    const { server, io, room } = createGameServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}`;
    const clients = [];

    try {
        const page = await get(`${url}/`);
        assert.equal(page.status, 200);
        assert.match(page.body, /University Shooter/);
        assert.match(page.body, /\/game\.js/);

        const worldFile = await get(`${url}/world.json`);
        assert.equal(worldFile.status, 200);
        assert.equal(JSON.parse(worldFile.body).maxHealth, 100);

        const three = await get(`${url}/vendor/three/build/three.module.js`);
        assert.equal(three.status, 200);
        assert.match(three.body, /PerspectiveCamera/);

        const first = await connect(url);
        clients.push(first.socket);
        assert.ok(first.snapshot[first.socket.id]);
        assert.equal(typeof first.socket.id, "string");

        const joined = once(first.socket, "newPlayer");
        const second = await connect(url);
        clients.push(second.socket);
        const arrival = await joined;
        assert.equal(arrival.id, second.socket.id);
        assert.equal(typeof arrival.id, "string");
        assert.ok(second.snapshot[first.socket.id]);

        const start = room.get(first.socket.id);
        const moved = once(second.socket, "playerMoved");
        first.socket.emit("move", { x: start.x + 0.2, y: 1, z: start.z, yaw: 0.3 });
        const move = await moved;
        assert.equal(move.id, first.socket.id);
        assert.ok(Math.abs(move.position.x - (start.x + 0.2)) < 0.05);
        assert.ok(Math.abs(move.position.yaw - 0.3) < 0.001);

        room.place(first.socket.id, { x: pair.x, z: pair.z, yaw: pair.yaw });
        room.place(second.socket.id, { x: mate.x, z: mate.z, yaw: mate.yaw });
        await openPlay(first.socket, room, clients);
        const shotPromise = once(second.socket, "shot");
        first.socket.emit("shoot", { yaw: pair.yaw });
        const shot = await shotPromise;
        assert.equal(shot.shooterId, first.socket.id);
        assert.equal(shot.hitId, second.socket.id);
        assert.equal(shot.players[second.socket.id].health, 50);

        const removed = once(second.socket, "removePlayer");
        const leavingId = first.socket.id;
        first.socket.disconnect();
        const removedId = await removed;
        assert.equal(removedId, leavingId);
        assert.equal(typeof removedId, "string");
        assert.equal(room.get(leavingId), null);
    } finally {
        for (const socket of clients) socket.disconnect();
        io.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("four players share one session, and a bystander stays in sync", async () => {
    const { server, io, room } = createGameServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const clients = [];

    try {
        const first = await connect(url);
        clients.push(first.socket);
        for (let count = 2; count <= 4; count += 1) {
            const arrivals = clients.map((socket) => once(socket, "newPlayer"));
            const next = await connect(url);
            clients.push(next.socket);
            const joined = await Promise.all(arrivals);
            assert.equal(joined.length, count - 1);
            for (const arrival of joined) {
                assert.equal(arrival.id, next.socket.id);
                assert.equal(typeof arrival.id, "string");
                assert.equal(arrival.state.health, 100);
            }
            assert.equal(Object.keys(next.snapshot).length, count);
            for (const socket of clients) assert.ok(next.snapshot[socket.id]);
        }

        const ids = clients.map((socket) => socket.id);
        assert.equal(new Set(ids).size, 4);
        const gaps = [];
        for (let i = 0; i < ids.length; i += 1) {
            for (let j = i + 1; j < ids.length; j += 1) {
                const left = room.get(ids[i]);
                const right = room.get(ids[j]);
                gaps.push(Math.hypot(left.x - right.x, left.z - right.z));
            }
        }
        assert.ok(gaps.every((gap) => gap >= 1.5));

        const start = room.get(ids[0]);
        const moved = clients.slice(1).map((socket) => once(socket, "playerMoved"));
        clients[0].emit("move", { x: start.x + 0.2, y: 1, z: start.z, yaw: 0.4 });
        const moves = await Promise.all(moved);
        assert.equal(moves.length, 3);
        for (const move of moves) {
            assert.equal(move.id, ids[0]);
            assert.ok(Math.abs(move.position.x - (start.x + 0.2)) < 0.05);
            assert.equal(move.position.health, 100);
        }

        const spots = {
            a: { x: pair.x, z: pair.z },
            b: { x: pair.x + aim.x * 3, z: pair.z + aim.z * 3 },
            c: { x: pair.x + aim.x * 7, z: pair.z + aim.z * 7 },
            d: { x: pair.x + right.x * 5, z: pair.z + right.z * 5 },
        };
        room.place(ids[0], { ...spots.a, yaw: pair.yaw });
        room.place(ids[1], { ...spots.b, yaw: pair.yaw });
        room.place(ids[2], { ...spots.c, yaw: pair.yaw });
        room.place(ids[3], { ...spots.d, yaw: pair.yaw });
        await openPlay(clients[0], room, clients);
        const shots = clients.map((socket) => once(socket, "shot"));
        clients[0].emit("shoot", { yaw: pair.yaw });
        const results = await Promise.all(shots);
        assert.equal(results.length, 4);
        for (const shot of results) {
            assert.equal(shot.shooterId, ids[0]);
            assert.equal(shot.hitId, ids[1]);
            assert.equal(shot.players[ids[1]].health, 50);
            assert.equal(shot.players[ids[2]].health, 100);
            assert.equal(shot.players[ids[2]].z, spots.c.z);
            assert.equal(shot.players[ids[3]].x, spots.d.x);
            assert.equal(Object.keys(shot.players).length, 4);
        }

        const removed = clients.slice(0, 3).map((socket) => once(socket, "removePlayer"));
        const leavingId = ids[3];
        clients[3].disconnect();
        const removedIds = await Promise.all(removed);
        assert.deepEqual(removedIds, [leavingId, leavingId, leavingId]);
        assert.equal(room.get(leavingId), null);
        assert.equal(Object.keys(room.snapshot()).length, 3);
    } finally {
        for (const socket of clients) socket.disconnect();
        io.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("a chosen look is broadcast to the other player", async () => {
    const { server, io, room } = createGameServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const clients = [];
    try {
        const first = await connect(url);
        const second = await connect(url);
        clients.push(first.socket, second.socket);
        const seen = once(second.socket, "playerLook");
        first.socket.emit("look", { skin: "#e0ac69", outfit: "#7b241c", weapon: "launcher" });
        const message = await seen;
        assert.equal(message.id, first.socket.id);
        assert.equal(message.state.look.weapon, "launcher");
        assert.equal(message.state.look.outfit, "#7b241c");
        assert.equal(room.get(first.socket.id).look.skin, "#e0ac69");
    } finally {
        for (const socket of clients) socket.disconnect();
        io.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("peer mode introduces four browsers and does not keep the match", async () => {
    const { server, io, room } = createGameServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const sockets = [];

    function peer() {
        const socket = ioClient(url, { transports: ["websocket"], query: { mode: "peer" } });
        sockets.push(socket);
        return socket;
    }

    try {
        const host = peer();
        const rolePromise = once(host, "peer-role");
        host.emit("peer-hello");
        const role = await rolePromise;
        assert.equal(role.role, "host");

        for (let index = 0; index < 3; index += 1) {
            const guest = peer();
            const guestRolePromise = once(guest, "peer-role");
            guest.emit("peer-hello");
            const guestRole = await guestRolePromise;
            assert.equal(guestRole.role, "guest");
            assert.equal(guestRole.hostId, host.id);
        }

        const forwarded = once(host, "peer-signal");
        sockets[1].emit("peer-signal", {
            to: host.id,
            description: { type: "offer", sdp: "v=0" },
        });
        const message = await forwarded;
        assert.equal(message.from, sockets[1].id);
        assert.equal(message.description.type, "offer");
        assert.equal(Object.keys(room.snapshot()).length, 0);

        const left = once(host, "peer-left");
        const leavingId = sockets[3].id;
        sockets[3].disconnect();
        assert.equal((await left).id, leavingId);
        assert.equal(Object.keys(room.snapshot()).length, 0);
    } finally {
        for (const socket of sockets) socket.disconnect();
        io.close();
        await new Promise((resolve) => server.close(resolve));
    }
});
