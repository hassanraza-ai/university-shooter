import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { io as ioClient } from "socket.io-client";
import { createGameServer } from "../server.js";

function once(socket, event) {
    return new Promise((resolve) => socket.once(event, resolve));
}

function connect(url) {
    const socket = ioClient(url, { transports: ["websocket"] });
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

        room.place(first.socket.id, { x: 0, z: 0, yaw: 0 });
        room.place(second.socket.id, { x: 0, z: -4, yaw: 0 });
        const shotPromise = once(second.socket, "shot");
        first.socket.emit("shoot", { yaw: 0 });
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
