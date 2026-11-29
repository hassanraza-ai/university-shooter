import { createRoom } from "/room.js";

const ICE = {
    iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun.cloudflare.com:3478" },
    ],
};

function pack(event, payload) {
    return JSON.stringify({ event, payload });
}

function unpack(raw) {
    const message = JSON.parse(raw);
    if (!message || typeof message.event !== "string") return null;
    return message;
}

export function createNet({ mode, world }) {
    const handlers = new Map();
    let selfId = null;
    let isHost = false;
    let room = null;
    let socket = null;
    const links = new Map();
    const gone = new Set();

    function on(event, fn) {
        handlers.set(event, fn);
        return api;
    }

    function emit(event, payload) {
        const fn = handlers.get(event);
        if (fn) fn(payload);
    }

    function sendRaw(id, event, payload) {
        if (id === selfId) {
            emit(event, payload);
            return;
        }
        const link = links.get(id);
        if (link && link.dc && link.dc.readyState === "open") link.dc.send(pack(event, payload));
    }

    function sendOthers(event, payload, exceptId) {
        if (exceptId !== selfId) emit(event, payload);
        for (const id of links.keys()) {
            if (id !== exceptId) sendRaw(id, event, payload);
        }
    }

    function sendAll(event, payload) {
        emit(event, payload);
        sendOthers(event, payload, selfId);
    }

    function handleAction(id, type, data) {
        if (!room) return;
        if (type === "name") {
            const state = room.rename(id, data);
            if (!state) return;
            sendAll("playerNamed", { id, state });
            return;
        }
        if (type === "look") {
            const state = room.setLook(id, data);
            if (!state) return;
            sendAll("playerLook", { id, state });
            return;
        }
        if (type === "ready") {
            const state = room.setReady(id, data);
            if (!state) return;
            sendAll("playerReady", { id, state });
            return;
        }
        if (type === "rules") {
            if (!isHost || id !== selfId) return;
            sendAll("rules", room.setRules(data));
            return;
        }
        if (type === "chat") {
            const text = String(data || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80);
            if (!text) return;
            const state = room.get(id);
            sendAll("chat", { id, name: state?.name || "Cadet", text });
            return;
        }
        if (type === "move") {
            const now = Date.now();
            const result = room.move(id, data, now);
            if (!result) return;
            sendOthers("playerMoved", { id, position: result.state }, id);
            if (result.corrected || result.collected.length > 0) sendRaw(id, "playerState", result.state);
            if (result.collected.length > 0) sendAll("pickups", room.pickupSnapshot(now));
            return;
        }
        if (type === "start") {
            if (!isHost || id !== selfId || !room.allReady()) return;
            const delay = 3000;
            room.beginCountdown(Date.now(), delay);
            sendAll("phase", room.phaseInfo());
            setTimeout(() => advance(Date.now()), delay + 40);
            return;
        }
        if (type === "rematch") {
            if (!isHost || id !== selfId) return;
            room.rematch(Date.now());
            sendAll("phase", room.phaseInfo());
            return;
        }
        if (type === "shoot") {
            const shot = room.shoot(id, data, Date.now());
            if (!shot || shot.rejected) return;
            sendAll("shot", shot);
            if (shot.winner) sendAll("phase", room.phaseInfo());
        }
    }

    function dropGuest(id) {
        if (gone.has(id)) return;
        gone.add(id);
        const link = links.get(id);
        links.delete(id);
        if (link && link.pc) link.pc.close();
        if (room && room.get(id)) {
            room.leave(id);
            sendAll("removePlayer", id);
        }
    }

    function signal(to, message) {
        socket.emit("peer-signal", { to, ...message });
    }

    function candidateJSON(candidate) {
        return candidate ? candidate.toJSON() : null;
    }

    function attachChannel(link, dc, remoteId) {
        link.dc = dc;
        dc.onopen = () => {
            if (!isHost) return;
            room.join(remoteId);
            const snapshot = room.snapshot();
            dc.send(pack("currentPlayers", snapshot));
            dc.send(pack("pickups", room.pickupSnapshot(Date.now())));
            dc.send(pack("phase", room.phaseInfo()));
            sendAll("newPlayer", { id: remoteId, state: snapshot[remoteId] });
        };
        dc.onmessage = (event) => {
            const message = unpack(event.data);
            if (!message) return;
            if (isHost) {
                handleAction(remoteId, message.event, message.payload);
                return;
            }
            emit(message.event, message.payload);
        };
        dc.onclose = () => {
            if (isHost) dropGuest(remoteId);
            else emit("disconnect");
        };
    }

    function makePeer(remoteId) {
        const pc = new RTCPeerConnection(ICE);
        const link = { pc, dc: null, pending: [], remoteSet: false };
        links.set(remoteId, link);
        pc.onicecandidate = (event) => {
            if (event.candidate) signal(remoteId, { candidate: candidateJSON(event.candidate) });
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === "failed") {
                if (isHost) dropGuest(remoteId);
                else emit("disconnect");
            }
        };
        pc.ondatachannel = (event) => attachChannel(link, event.channel, remoteId);
        return link;
    }

    async function acceptSignal(remoteId, message) {
        let link = links.get(remoteId);
        if (!link) link = makePeer(remoteId);
        if (message.description) {
            await link.pc.setRemoteDescription(message.description);
            link.remoteSet = true;
            while (link.pending.length > 0) {
                const candidate = link.pending.shift();
                await link.pc.addIceCandidate(candidate);
            }
            if (message.description.type === "offer") {
                await link.pc.setLocalDescription(await link.pc.createAnswer());
                signal(remoteId, { description: { type: link.pc.localDescription.type, sdp: link.pc.localDescription.sdp } });
            }
        }
        if (message.candidate) {
            if (!link.remoteSet) link.pending.push(message.candidate);
            else await link.pc.addIceCandidate(message.candidate);
        }
    }

    function startServerMode() {
        socket.on("connect", () => {
            selfId = socket.id;
            emit("self", selfId);
        });
        socket.on("probe", (sent) => emit("pong", Date.now() - Number(sent)));
        socket.on("matchHost", ({ id } = {}) => {
            isHost = id === selfId;
            emit("host", isHost);
        });
        for (const event of ["currentPlayers", "newPlayer", "playerMoved", "playerState", "playerNamed", "playerLook", "playerReady", "pickups", "removePlayer", "shot", "phase", "rules", "chat"]) {
            socket.on(event, (payload) => emit(event, payload));
        }
        socket.on("disconnect", () => emit("disconnect"));
    }

    function startPeerMode() {
        room = createRoom(world);
        room.enterLobby();
        const chains = new Map();
        socket.on("connect", () => {
            selfId = socket.id;
            emit("self", selfId);
            socket.emit("peer-hello");
        });
        socket.on("probe", (sent) => emit("pong", Date.now() - Number(sent)));
        socket.on("peer-role", async (role) => {
            if (!role || role.role === "host") {
                isHost = true;
                room.join(selfId);
                emit("currentPlayers", room.snapshot());
                emit("pickups", room.pickupSnapshot(Date.now()));
                emit("phase", room.phaseInfo());
                return;
            }
            isHost = false;
            const link = makePeer(role.hostId);
            const dc = link.pc.createDataChannel("game");
            attachChannel(link, dc, role.hostId);
            const offer = await link.pc.createOffer();
            await link.pc.setLocalDescription(offer);
            signal(role.hostId, { description: { type: link.pc.localDescription.type, sdp: link.pc.localDescription.sdp } });
        });
        socket.on("peer-signal", (message) => {
            if (!message || typeof message.from !== "string") return;
            const previous = chains.get(message.from) || Promise.resolve();
            const next = previous
                .then(() => acceptSignal(message.from, message))
                .catch((error) => {
                    console.log(`Peer signal failed: ${error.message}`);
                });
            chains.set(message.from, next);
        });
        socket.on("peer-left", ({ id } = {}) => {
            if (isHost && id) dropGuest(id);
        });
        socket.on("peer-closed", () => {
            for (const link of links.values()) link.pc.close();
            links.clear();
            emit("disconnect");
        });
        socket.on("disconnect", () => {
            if (!isHost && links.size === 0) emit("disconnect");
        });
    }

    function start() {
        socket = io({ query: { mode } });
        if (mode === "server") startServerMode();
        else startPeerMode();
    }

    function ping() {
        if (socket) socket.emit("probe", Date.now());
    }

    function send(type, data) {
        if (mode === "server") {
            socket.emit(type, data);
            return;
        }
        if (isHost) {
            handleAction(selfId, type, data);
            return;
        }
        const hostLink = [...links.values()][0];
        if (hostLink && hostLink.dc && hostLink.dc.readyState === "open") hostLink.dc.send(pack(type, data));
    }

    function advance(now) {
        if (!isHost || !room) return;
        if (room.tick(now)) sendAll("phase", room.phaseInfo());
    }

    function stop() {
        for (const link of links.values()) {
            try { link.pc.close(); } catch { /* already closed */ }
        }
        links.clear();
        if (socket) {
            socket.disconnect();
            socket = null;
        }
        isHost = false;
        room = null;
        selfId = null;
    }

    const api = {
        on,
        start,
        send,
        advance,
        stop,
        ping,
        get id() {
            return selfId;
        },
        get host() {
            return isHost;
        },
    };
    return api;
}
