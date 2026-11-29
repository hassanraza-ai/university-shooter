#!/usr/bin/env node
// Rebuild shared/world.json from the campus model in public/assets/campus.glb.
//
// The GLB joins meshes per material, so one node can hold every wall on
// campus. Colliders therefore come from the triangles: big architecture is
// rasterized onto a 3 m grid and merged into rectangles, while small discrete
// objects (cars, trunks, poles, gate pieces) become one box per connected
// triangle cluster. Spawn points, pickups, and the lobby spot are sampled
// from the resulting colliders so they are always on open ground.
//
// Run: node scripts/build-world.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const glbPath = path.join(here, "../public/assets/campus.glb");
const outPath = path.join(here, "../shared/world.json");

// ------------------------------------------------------------- glTF parsing

const buffer = readFileSync(glbPath);
const jsonLength = buffer.readUInt32LE(12);
const gltf = JSON.parse(buffer.slice(20, 20 + jsonLength).toString("utf8"));
const binStart = 20 + jsonLength;
const binLength = buffer.readUInt32LE(binStart);
const bin = buffer.subarray(binStart + 8, binStart + 8 + binLength);

const COMPONENT_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function accessorData(index) {
    const accessor = gltf.accessors[index];
    const view = gltf.bufferViews[accessor.bufferView];
    const base = (view.byteOffset || 0) + (accessor.byteOffset || 0);
    const size = COMPONENT_SIZE[accessor.componentType];
    const stride = view.byteStride || size * (accessor.type === "VEC3" ? 3 : 1);
    const count = accessor.count;
    if (accessor.type === "VEC3") {
        const out = new Float32Array(count * 3);
        for (let i = 0; i < count; i += 1) {
            const at = base + i * stride;
            out[i * 3] = buffer.readFloatLE(bin.byteOffset + at);
            out[i * 3 + 1] = buffer.readFloatLE(bin.byteOffset + at + 4);
            out[i * 3 + 2] = buffer.readFloatLE(bin.byteOffset + at + 8);
        }
        return out;
    }
    if (accessor.type === "SCALAR") {
        const out = new Uint32Array(count);
        const read = size === 4 ? buffer.readUInt32LE.bind(buffer) : size === 2 ? buffer.readUInt16LE.bind(buffer) : buffer.readUInt8.bind(buffer);
        for (let i = 0; i < count; i += 1) {
            out[i] = read(bin.byteOffset + base + i * stride);
        }
        return out;
    }
    throw new Error(`Unsupported accessor type ${accessor.type}`);
}

function nodeMatrix(node) {
    if (node.matrix) return node.matrix;
    const t = node.translation || [0, 0, 0];
    const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
    const s = node.scale || [1, 1, 1];
    return [
        (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y - z * w)) * s[0], (2 * (x * z + y * w)) * s[0], 0,
        (2 * (x * y + z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1], (2 * (y * z - x * w)) * s[1], 0,
        (2 * (x * z - y * w)) * s[2], (2 * (y * z + x * w)) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
        t[0], t[1], t[2], 1,
    ];
}

function transformPoint(m, p) {
    return [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
}

// ------------------------------------------------------- material selection

// Ground, road markings, and foliage canopies never block movement: the
// physics is 2D, so canopies would seal the ground under every tree.
const GROUND_MATERIALS = new Set([
    "DryEarth", "TractBare", "Field", "Asphalt", "Lawn", "Dirt",
    "FlowerBed", "PaintLine", "SandyPlot", "Paving",
]);
const CANOPY_MATERIALS = new Set(["LeafA", "LeafB", "LeafC"]);
// Discrete props get exact per-cluster boxes instead of grid cells.
const SMALL_OBJECT_MATERIALS = new Set([
    "Trunk", "PoleMetal", "Dark", "Gold",
    "Car0", "Car1", "Car2", "Car3", "Car4", "Car5", "CarGlass",
]);

const COLLIDER_NAMES = {
    WallCream: "Wall", RoofParapet: "Roof", SalmonTrim: "Trim", RoofGray: "Roof",
    RoofWhite: "Roof", HallWhite: "Wall", GateStone: "Gate", GlassDark: "Glass",
};

// ------------------------------------------------ collect solid triangles

const clusters = []; // { name, vertices: [[x,y,z], ...] }
const gridCells = new Map(); // "ix,iz" -> { name, top }

function classifyTriangles(node, mesh) {
    const matrix = nodeMatrix(node);
    const materialName = gltf.materials[mesh.primitives[0].material]?.name || "";
    if (GROUND_MATERIALS.has(materialName) || CANOPY_MATERIALS.has(materialName)) return;

    const positions = accessorData(mesh.primitives[0].attributes.POSITION);
    const indices = accessorData(mesh.primitives[0].indices);
    const name = COLLIDER_NAMES[materialName] || materialName;
    const small = SMALL_OBJECT_MATERIALS.has(materialName);

    for (let t = 0; t < indices.length; t += 3) {
        const triangle = [];
        let top = 0;
        for (const corner of indices.subarray(t, t + 3)) {
            const world = transformPoint(matrix, [positions[corner * 3], positions[corner * 3 + 1], positions[corner * 3 + 2]]);
            triangle.push(world);
            top = Math.max(top, world[1]);
        }
        if (top <= 0.35) continue; // kerbs and painted ground stay walkable
        if (small) {
            clusters.push({ name, triangle });
        } else {
            markGrid(triangle, name);
        }
    }
}

// ------------------------------------------------------------------- grid

const CELL = 3;

function markGrid(triangle, name) {
    let minI = Infinity, maxI = -Infinity, minK = Infinity, maxK = -Infinity;
    for (const [x, , z] of triangle) {
        minI = Math.min(minI, Math.floor(x / CELL));
        maxI = Math.max(maxI, Math.floor(x / CELL));
        minK = Math.min(minK, Math.floor(z / CELL));
        maxK = Math.max(maxK, Math.floor(z / CELL));
    }
    for (let i = minI; i <= maxI; i += 1) {
        for (let k = minK; k <= maxK; k += 1) {
            if (!triangleOverlapsCell(triangle, i, k)) continue;
            const key = `${i},${k}`;
            const cell = gridCells.get(key);
            const top = Math.max(triangle[0][1], triangle[1][1], triangle[2][1]);
            if (!cell) gridCells.set(key, { name, top });
            else cell.top = Math.max(cell.top, top);
        }
    }
}

function pointInTriangle(px, pz, tri) {
    const sign = (ax, az, bx, bz, cx, cz) => (ax - cx) * (bz - cz) - (bx - cx) * (az - cz);
    const a = sign(tri[0][0], tri[0][2], tri[1][0], tri[1][2], px, pz);
    const b = sign(tri[1][0], tri[1][2], tri[2][0], tri[2][2], px, pz);
    const c = sign(tri[2][0], tri[2][2], tri[0][0], tri[0][2], px, pz);
    const hasNegative = a < 0 || b < 0 || c < 0;
    const hasPositive = a > 0 || b > 0 || c > 0;
    return !(hasNegative && hasPositive);
}

function segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
    const d1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const d2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
    const d3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
    const d4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

function triangleOverlapsCell(triangle, ix, ik) {
    const x0 = ix * CELL, z0 = ik * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
    const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    for (const [px, pz] of triangle) {
        if (px >= x0 && px <= x1 && pz >= z0 && pz <= z1) return true;
    }
    for (const [px, pz] of corners) {
        if (pointInTriangle(px, pz, triangle)) return true;
    }
    const edges = [[triangle[0], triangle[1]], [triangle[1], triangle[2]], [triangle[2], triangle[0]]];
    const cellEdges = [[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[3]], [corners[3], corners[0]]];
    for (const [a, b] of edges) {
        for (const [c, d] of cellEdges) {
            if (segmentsIntersect(a[0], a[2], b[0], b[2], c[0], c[1], d[0], d[1])) return true;
        }
    }
    return false;
}

function mergedRectangles() {
    const occupied = (i, k) => gridCells.has(`${i},${k}`);
    const used = new Set();
    const rects = [];
    const keys = [...gridCells.keys()].sort((a, b) => {
        const [ai, ak] = a.split(",").map(Number);
        const [bi, bk] = b.split(",").map(Number);
        return ak - bk || ai - bi;
    });
    for (const key of keys) {
        if (used.has(key)) continue;
        const [i0, k0] = key.split(",").map(Number);
        let i1 = i0;
        while (occupied(i1 + 1, k0) && !used.has(`${i1 + 1},${k0}`)) i1 += 1;
        let k1 = k0;
        grow: while (occupied(i0, k1 + 1)) {
            for (let i = i0; i <= i1; i += 1) {
                if (used.has(`${i},${k1 + 1}`) || !occupied(i, k1 + 1)) break grow;
            }
            k1 += 1;
        }
        for (let i = i0; i <= i1; i += 1) {
            for (let k = k0; k <= k1; k += 1) used.add(`${i},${k}`);
        }
        const cell = gridCells.get(key);
        rects.push({
            name: cell.name,
            x: (i0 * CELL + (i1 + 1) * CELL) / 2,
            z: (k0 * CELL + (k1 + 1) * CELL) / 2,
            w: (i1 - i0 + 1) * CELL,
            d: (k1 - k0 + 1) * CELL,
            h: Math.max(0.4, cell.top),
        });
    }
    return rects;
}

// -------------------------------------------- connected clusters for props

function mergedClusters() {
    const parent = clusters.map((_, index) => index);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const centroids = clusters.map(({ triangle }) => [
        (triangle[0][0] + triangle[1][0] + triangle[2][0]) / 3,
        (triangle[0][2] + triangle[1][2] + triangle[2][2]) / 3,
    ]);
    // Bucket centroids on a 2.5 m grid so each triangle only compares to neighbours.
    const buckets = new Map();
    centroids.forEach(([x, z], index) => {
        const key = `${Math.floor(x / 2.5)},${Math.floor(z / 2.5)}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(index);
    });
    centroids.forEach(([x, z], index) => {
        const bi = Math.floor(x / 2.5);
        const bk = Math.floor(z / 2.5);
        for (let i = bi - 1; i <= bi + 1; i += 1) {
            for (let k = bk - 1; k <= bk + 1; k += 1) {
                for (const other of buckets.get(`${i},${k}`) || []) {
                    if (other <= index) continue;
                    if (Math.hypot(centroids[other][0] - x, centroids[other][1] - z) < 2.2) {
                        parent[find(other)] = find(index);
                    }
                }
            }
        }
    });
    const groups = new Map();
    for (const [index, cluster] of clusters.entries()) {
        const root = find(index);
        if (!groups.has(root)) groups.set(root, { name: cluster.name, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] });
        const group = groups.get(root);
        for (const point of cluster.triangle) {
            for (let axis = 0; axis < 3; axis += 1) {
                group.min[axis] = Math.min(group.min[axis], point[axis]);
                group.max[axis] = Math.max(group.max[axis], point[axis]);
            }
        }
    }
    return [...groups.values()].map((group) => ({
        name: group.name,
        x: (group.min[0] + group.max[0]) / 2,
        z: (group.min[2] + group.max[2]) / 2,
        w: Math.max(0.35, group.max[0] - group.min[0]),
        d: Math.max(0.35, group.max[2] - group.min[2]),
        h: Math.max(0.4, group.max[1]),
    }));
}

// ------------------------------------------------------------ world layout

for (const nodeIndex of gltf.scenes[0].nodes) {
    const node = gltf.nodes[nodeIndex];
    if (node.mesh === undefined) continue;
    classifyTriangles(node, gltf.meshes[node.mesh]);
}

const gridRects = mergedRectangles();
const propBoxes = mergedClusters();
let buildings = [...gridRects, ...propBoxes]
    .sort((a, b) => a.x - b.x || a.z - b.z);

// The arena follows the detailed ground patches, trimmed so players cannot
// wander onto the bare 10 km base plane far from campus.
const groundNodes = gltf.scenes[0].nodes
    .map((index) => gltf.nodes[index])
    .filter((node) => {
        if (node.mesh === undefined) return false;
        const material = gltf.materials[gltf.meshes[node.mesh].primitives[0].material]?.name;
        return GROUND_MATERIALS.has(material) && node.name !== "Base.001";
    });
const arena = { minX: 1e9, maxX: -1e9, minZ: 1e9, maxZ: -1e9 };
for (const node of groundNodes) {
    const mesh = gltf.meshes[node.mesh];
    const matrix = nodeMatrix(node);
    for (const prim of mesh.primitives) {
        const accessor = gltf.accessors[prim.attributes.POSITION];
        for (const cx of [accessor.min[0], accessor.max[0]]) {
            for (const cy of [accessor.min[1], accessor.max[1]]) {
                for (const cz of [accessor.min[2], accessor.max[2]]) {
                    const [x, , z] = transformPoint(matrix, [cx, cy, cz]);
                    arena.minX = Math.min(arena.minX, x);
                    arena.maxX = Math.max(arena.maxX, x);
                    arena.minZ = Math.min(arena.minZ, z);
                    arena.maxZ = Math.max(arena.maxZ, z);
                }
            }
        }
    }
}
const MARGIN = 12;
arena.minX = Math.floor(arena.minX + MARGIN);
arena.maxX = Math.ceil(arena.maxX - MARGIN);
arena.minZ = Math.floor(arena.minZ + MARGIN);
arena.maxZ = Math.ceil(arena.maxZ - MARGIN);
// The western road wing runs far past the buildings; keep the arena on campus.
arena.minX = Math.max(arena.minX, -345);
arena.maxX = Math.min(arena.maxX, 570);
arena.minZ = Math.max(arena.minZ, -430);

// Colliders far outside the arena can never be touched; drop them.
buildings = buildings.filter((box) => (
    box.x + box.w / 2 > arena.minX - 5 && box.x - box.w / 2 < arena.maxX + 5
    && box.z + box.d / 2 > arena.minZ - 5 && box.z - box.d / 2 < arena.maxZ + 5
));

// ------------------------------------------------------------------ spawns

function collidesAt(x, z, radius) {
    for (const building of buildings) {
        if (Math.abs(x - building.x) < building.w / 2 + radius && Math.abs(z - building.z) < building.d / 2 + radius) return true;
    }
    return false;
}

function segmentBlocked(x0, z0, x1, z1, radius) {
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5);
    for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        if (collidesAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, radius)) return true;
    }
    return false;
}

const centerX = (arena.minX + arena.maxX) / 2;
const centerZ = (arena.minZ + arena.maxZ) / 2;
// The matchable core of campus: lawn and courts around the Hall and the AB1
// complex. Spawns cluster here so matches keep a courtyard-like pace.
const WINDOW = { minX: -60, maxX: 220, minZ: -20, maxZ: 300 };
const CORE = { x: (WINDOW.minX + WINDOW.maxX) / 2, z: (WINDOW.minZ + WINDOW.maxZ) / 2 };
const SPAWN_COUNT = 14;
const CORRIDOR = 16;

function facingCandidates(x, z) {
    // aim is (sin yaw, -cos yaw), so facing a point d is atan2(d.x, -d.z).
    const base = Math.atan2(centerX - x, z - centerZ);
    const options = [0, Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2];
    return options.map((turn) => base + turn).filter((yaw) => {
        const aim = { x: Math.sin(yaw), z: -Math.cos(yaw) };
        return !segmentBlocked(x, z, x + aim.x * CORRIDOR, z + aim.z * CORRIDOR, 0.6);
    });
}

const candidates = [];
for (let x = WINDOW.minX; x <= WINDOW.maxX; x += 12) {
    for (let z = WINDOW.minZ; z <= WINDOW.maxZ; z += 12) {
        if (collidesAt(x, z, 2.2)) continue;
        const yaws = facingCandidates(x, z);
        if (yaws.length === 0) continue;
        candidates.push({ x, z, yaw: yaws[0], yaws, coreGap: Math.hypot(x - CORE.x, z - CORE.z) });
    }
}
candidates.sort((a, b) => a.coreGap - b.coreGap);

// spawns[0] and spawns[1] are a duel pair: close, clear line of sight,
// facing each other — matches the flow the browser end-to-end test drives.
// The pair sits as close to the core as possible.
const SPAWN_GAP = 10;
let pair = null;
outer: for (const a of candidates) {
    for (const yaw of a.yaws) {
        const aim = { x: Math.sin(yaw), z: -Math.cos(yaw) };
        const bx = a.x + aim.x * SPAWN_GAP;
        const bz = a.z + aim.z * SPAWN_GAP;
        if (collidesAt(bx, bz, 2.2)) continue;
        const back = Math.atan2(a.x - bx, bz - a.z);
        if (segmentBlocked(bx, bz, a.x, a.z, 0.6)) continue;
        pair = { a: { x: a.x, z: a.z, yaw }, b: { x: bx, z: bz, yaw: back } };
        break outer;
    }
}
if (!pair) throw new Error("No open spawn pair found in the campus window");

// The rest spread out with farthest-point sampling so no edge of the window
// hogs every slot.
const spawns = [pair.a, pair.b];
while (spawns.length < SPAWN_COUNT) {
    let best = null;
    let bestSpread = -1;
    for (const candidate of candidates) {
        if (spawns.some((spawn) => Math.hypot(spawn.x - candidate.x, spawn.z - candidate.z) < 14)) continue;
        const spread = Math.min(...spawns.map((spawn) => Math.hypot(spawn.x - candidate.x, spawn.z - candidate.z)));
        if (spread > bestSpread) {
            bestSpread = spread;
            best = candidate;
        }
    }
    if (!best) throw new Error(`Only found ${spawns.length} open spawns`);
    spawns.push({ x: best.x, z: best.z, yaw: best.yaw });
}

// Pickups sit on open ground near — but not on — spawn points.
function pickupSpot(pick) {
    const spots = candidates.filter((candidate) => (
        spawns.every((spawn) => Math.hypot(spawn.x - candidate.x, spawn.z - candidate.z) > 8)
    ));
    if (spots.length === 0) throw new Error("No open pickup spot found");
    let bestSpot = null;
    let bestScore = -Infinity;
    for (const spot of spots) {
        const score = pick(spot);
        if (score > bestScore) {
            bestScore = score;
            bestSpot = spot;
        }
    }
    return bestSpot;
}
const medEast = pickupSpot((spot) => spot.x - spot.z / 100);
const medWest = pickupSpot((spot) => -spot.x - spot.z / 100);
const heavySouth = pickupSpot((spot) => spot.z + Math.abs(spot.x) / -100);

const pickups = [
    { id: "med-east", x: medEast.x, z: medEast.z, amount: 40, radius: 1.1 },
    { id: "med-west", x: medWest.x, z: medWest.z, kind: "medkit", amount: 40, radius: 1.1 },
    { id: "heavy-south", x: heavySouth.x, z: heavySouth.z, kind: "heavy", radius: 1.1 },
];

const lobby = { x: pair.a.x, z: pair.a.z + 4 };

// ------------------------------------------------------------------- emit

const previous = JSON.parse(readFileSync(path.join(here, "../shared/world.json"), "utf8"));
const world = {
    arena,
    playerRadius: previous.playerRadius,
    playerHeight: previous.playerHeight,
    playerY: previous.playerY,
    eyeY: previous.eyeY,
    moveSpeed: previous.moveSpeed,
    speedSlack: previous.speedSlack,
    turnSpeed: previous.turnSpeed,
    shotRange: previous.shotRange,
    shotRadius: previous.shotRadius,
    shotCooldownMs: previous.shotCooldownMs,
    shotDamage: previous.shotDamage,
    heavyDamage: previous.heavyDamage,
    heavyCooldownMs: previous.heavyCooldownMs,
    heavyShots: previous.heavyShots,
    maxHealth: previous.maxHealth,
    scoreToWin: previous.scoreToWin,
    pickupCooldownMs: previous.pickupCooldownMs,
    spawns,
    buildings,
    pickups,
    lobby,
};

writeFileSync(outPath, `${JSON.stringify(world, null, 2)}\n`);
console.log(`buildings: ${buildings.length} (grid ${gridRects.length} + clusters ${propBoxes.length})`);
console.log(`arena: x[${arena.minX},${arena.maxX}] z[${arena.minZ},${arena.maxZ}]`);
console.log(`spawns: ${spawns.length}, pair A(${pair.a.x},${pair.a.z}) B(${pair.b.x},${pair.b.z})`);
console.log(`wrote ${outPath}`);
