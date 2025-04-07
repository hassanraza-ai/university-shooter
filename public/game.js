import * as THREE from "https://cdn.jsdelivr.net/npm/three@latest/build/three.module.js";
import { ThreeMFLoader } from "https://cdn.jsdelivr.net/npm/three@latest/examples/jsm/loaders/3MFLoader.js";
import { color } from "three/tsl";

const socket = io();// connet to server

//create scene
const scene = new THREE.scene();
const camera = new THREE.PrespectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRender();
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

//create basic ground
const groundGeometry = new THREE.PlaneGeometry(50, 50);
const groundMaterial = new THREE.MeshBasicMaterial({color: 0xaaaaaa, side: THREE.DoubleSide });
const ground = new THREE.Mesh(groundGeometry, groundMaterial);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

//create player cube for now
const playerGeometry = new THREE.BoxGeometry(1, 2, 1);
const playerMaterial = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
const player = new THREE.Mesh(playerGeometry, playerMaterial);
scene.add(player);

camera.position.set(0, 5, 10);
camera.lookAt(player.position);

// Store players
const players = {};

// Handle new players
socket.on("newPlayer", (data) => {
    const playerMesh = new THREE.Mesh(playerGeometry, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    playerMesh.position.set(data.position.x, data.position.y, data.position.z);
    players[data.id] = playerMesh;
    scene.add(playerMesh);
});

// Handle player movement
socket.on("playerMoved", (data) => {
    if (players[data.id]) {
        players[data.id].position.set(data.position.x, data.position.y, data.position.z);
    }
});

// Remove disconnected players
socket.on("removePlayer", (id) => {
    if (players[id]) {
        scene.remove(players[id]);
        delete players[id];
    }
});

// Move player (using arrow keys)
const speed = 0.1;
document.addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp") player.position.z -= speed;
    if (event.key === "ArrowDown") player.position.z += speed;
    if (event.key === "ArrowLeft") player.position.x -= speed;
    if (event.key === "ArrowRight") player.position.x += speed;

    // Send movement to server
    socket.emit("move", { x: player.position.x, y: player.position.y, z: player.position.z });
});

// Game loop
function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
}

animate();