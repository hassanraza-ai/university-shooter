import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Server } from "socket.io";
import { createRoom } from "./lib/room.js";
import { loadWorld } from "./lib/world.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createGameServer() {
    const app = express();
    const server = createServer(app);
    const io = new Server(server);
    const world = loadWorld();
    const room = createRoom(world);
    room.enterLobby();
    let matchHostId = null;

    app.use(express.static(path.join(__dirname, "public")));
    app.use(express.static(path.join(__dirname, "shared")));
    app.use("/vendor/three", express.static(path.join(__dirname, "node_modules/three")));

    let hostId = null;

    io.on("connection", (socket) => {
        const mode = socket.handshake.query.mode === "server" ? "server" : "peer";
        console.log(`Player connected: ${socket.id} (${mode})`);
        socket.on("probe", (sent) => socket.emit("probe", sent));

        if (mode === "peer") {
            socket.on("peer-hello", () => {
                if (!hostId) {
                    hostId = socket.id;
                    socket.emit("peer-role", { role: "host" });
                    return;
                }
                socket.emit("peer-role", { role: "guest", hostId });
            });
            socket.on("peer-signal", (message) => {
                if (!message || typeof message.to !== "string") return;
                io.to(message.to).emit("peer-signal", {
                    from: socket.id,
                    description: message.description || null,
                    candidate: message.candidate || null,
                });
            });
            socket.on("disconnect", () => {
                console.log(`Player disconnected: ${socket.id}`);
                if (socket.id === hostId) {
                    hostId = null;
                    socket.broadcast.emit("peer-closed");
                    return;
                }
                if (hostId) io.to(hostId).emit("peer-left", { id: socket.id });
            });
            return;
        }

        if (!matchHostId) matchHostId = socket.id;
        room.join(socket.id);
        socket.emit("currentPlayers", room.snapshot());
        socket.emit("pickups", room.pickupSnapshot(Date.now()));
        socket.emit("phase", room.phaseInfo());
        socket.emit("matchHost", { id: matchHostId });
        socket.broadcast.emit("newPlayer", {
            id: socket.id,
            position: room.get(socket.id),
            state: room.get(socket.id),
        });

        socket.on("name", (name) => {
            const state = room.rename(socket.id, name);
            if (!state) return;
            io.emit("playerNamed", { id: socket.id, state });
        });

        socket.on("look", (look) => {
            const state = room.setLook(socket.id, look);
            if (!state) return;
            io.emit("playerLook", { id: socket.id, state });
        });

        socket.on("ready", (ready) => {
            const state = room.setReady(socket.id, ready);
            if (!state) return;
            io.emit("playerReady", { id: socket.id, state });
        });

        socket.on("rules", (rules) => {
            if (socket.id !== matchHostId) return;
            io.emit("rules", room.setRules(rules));
        });

        socket.on("chat", (text) => {
            const clean = String(text || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80);
            if (!clean) return;
            const state = room.get(socket.id);
            io.emit("chat", { id: socket.id, name: state?.name || "Cadet", text: clean });
        });

        socket.on("probe", (sent) => socket.emit("probe", sent));

        socket.on("move", (data) => {
            const now = Date.now();
            const result = room.move(socket.id, data, now);
            if (!result) return;
            socket.broadcast.emit("playerMoved", { id: socket.id, position: result.state });
            if (result.corrected || result.collected.length > 0) socket.emit("playerState", result.state);
            if (result.collected.length > 0) io.emit("pickups", room.pickupSnapshot(now));
        });

        socket.on("start", (options) => {
            if (socket.id !== matchHostId || !room.allReady()) return;
            const requested = Number(options?.delay);
            const delay = Number.isFinite(requested) ? Math.max(0, Math.min(3000, requested)) : 3000;
            room.beginCountdown(Date.now(), delay);
            if (delay === 0) room.tick(Date.now());
            io.emit("phase", room.phaseInfo());
            // The server is the authority here, so it — not a client — ends the countdown.
            setTimeout(() => {
                if (room.tick(Date.now())) io.emit("phase", room.phaseInfo());
            }, delay + 40);
        });

        socket.on("rematch", () => {
            if (socket.id !== matchHostId) return;
            room.rematch(Date.now());
            io.emit("phase", room.phaseInfo());
        });

        socket.on("shoot", (data) => {
            const shot = room.shoot(socket.id, data, Date.now());
            if (!shot || shot.rejected) return;
            io.emit("shot", shot);
            if (shot.winner) io.emit("phase", room.phaseInfo());
        });

        socket.on("disconnect", () => {
            console.log(`Player disconnected: ${socket.id}`);
            room.leave(socket.id);
            if (socket.id === matchHostId) {
                const next = Object.keys(room.snapshot())[0];
                matchHostId = next || null;
                if (matchHostId) io.emit("matchHost", { id: matchHostId });
            }
            io.emit("removePlayer", socket.id);
        });
    });

    return { app, server, io, room };
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
    const port = Number(process.env.PORT) || 3000;
    const { server } = createGameServer();
    server.listen(port, () => {
        console.log(`Server running on http://localhost:${port}`);
    });
}
