const { Socket } = require("dgram");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public")); //serve static frontend files

const players = {}; //Store connected Players

io.on("connection", (socket) => {
    console.log(`Player connected: ${socket.id}`);

    players[socket.id] = {x: 0, y: 0, z: 0};//default player position

    //Send all players data to the new player
    socket.emit("currentPlayers", players);

    //Broadcast new player to others
    socket.broadcast.emit("newPlayer", {id: socket.id, position: players[socket.id] });

    //Handle movement updates
    socket.on("move", (data) => {
        if (players[socket.id]) {
            players[socket.id] = data;
            socket.broadcast.emit("playerMoved", {id: socket.id, position: data });
        }
    });

    //Handle disconnection
    socket.on("disconnect", () => {
        console.log(`Player disconnected: ${socket.id}`);
        delete players[socket.id];
        io.emit("removePlayer", socket.io);
    });
});

server.listen(3000, () => console.log("Server running on http://localhost:3000"));