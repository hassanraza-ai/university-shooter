import * as THREE from "three";
import { GLTFLoader } from "/vendor/three/examples/jsm/loaders/GLTFLoader.js";
import { RGBELoader } from "/vendor/three/examples/jsm/loaders/RGBELoader.js";
import { EffectComposer } from "/vendor/three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "/vendor/three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "/vendor/three/examples/jsm/postprocessing/SSAOPass.js";
import { UnrealBloomPass } from "/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "/vendor/three/examples/jsm/postprocessing/OutputPass.js";
import { clone as cloneSkinned } from "/vendor/three/examples/jsm/utils/SkeletonUtils.js";

let characterTemplate = null;
let idleClip = null;
let walkClip = null;

const textureLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();

async function loadTextureSet(folder) {
    const [diff, nor, rough] = await Promise.all([
        textureLoader.loadAsync(`/assets/textures/${folder}/Diffuse.jpg`),
        textureLoader.loadAsync(`/assets/textures/${folder}/nor_gl.jpg`),
        textureLoader.loadAsync(`/assets/textures/${folder}/Rough.jpg`),
    ]);
    diff.colorSpace = THREE.SRGBColorSpace;
    nor.colorSpace = THREE.NoColorSpace;
    rough.colorSpace = THREE.NoColorSpace;
    return { diff, nor, rough };
}

function surfaceMaterial(set, repeatU, repeatV, anisotropy) {
    const map = set.diff.clone();
    const normalMap = set.nor.clone();
    const roughnessMap = set.rough.clone();
    for (const tex of [map, normalMap, roughnessMap]) {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatU, repeatV);
        tex.anisotropy = anisotropy;
        tex.needsUpdate = true;
    }
    map.colorSpace = THREE.SRGBColorSpace;
    normalMap.colorSpace = THREE.NoColorSpace;
    roughnessMap.colorSpace = THREE.NoColorSpace;
    const material = new THREE.MeshStandardMaterial({
        map,
        normalMap,
        roughnessMap,
        roughness: 1,
        metalness: 0,
    });
    if (repeatU > 6) material.color.set(0xc5d39a);
    return material;
}

function fitToHeight(root, height) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const scale = height / Math.max(size.y, 0.001);
    root.scale.setScalar(scale);
    root.position.y = -box.min.y * scale;
    root.updateMatrixWorld(true);
    return {
        length: size.x * scale,
        depth: size.z * scale,
        height,
    };
}

function hash(index) {
    const value = Math.sin(index * 127.1) * 43758.5453;
    return value - Math.floor(value);
}

function inPlace(clip) {
    const tracks = clip.tracks.filter((track) => !(track.name.startsWith("root") && track.name.endsWith(".position")));
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

function makeWeapon(kind) {
    const group = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.32, metalness: 0.72 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x6d4c32, roughness: 0.72, metalness: 0.02 });
    const accent = new THREE.MeshStandardMaterial({
        color: kind === "launcher" || kind === "heavy" ? 0x1565c0 : 0x8d6e63,
        roughness: 0.4,
        metalness: 0.25,
        emissive: kind === "heavy" ? 0x0d47a1 : 0x000000,
        emissiveIntensity: kind === "heavy" ? 0.35 : 0,
    });
    const barrelLength = kind === "carbine" ? 0.48 : kind === "launcher" || kind === "heavy" ? 0.62 : 0.78;
    const barrelRadius = kind === "launcher" || kind === "heavy" ? 0.04 : 0.018;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(barrelRadius, barrelRadius, barrelLength, 8), metal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.03, -barrelLength / 2);
    group.add(barrel);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, kind === "carbine" ? 0.2 : 0.26), kind === "rifle" ? metal : accent);
    body.position.set(0, 0.01, -0.04);
    group.add(body);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.12, 0.05), wood);
    grip.position.set(0, -0.07, 0.02);
    grip.rotation.x = 0.35;
    group.add(grip);
    if (kind === "rifle" || kind === "heavy") {
        const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.07, 0.24), wood);
        stock.position.set(0, 0, 0.18);
        group.add(stock);
    }
    if (kind === "launcher" || kind === "heavy") {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.07, 10), accent);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(0, -0.02, -0.1);
        group.add(drum);
    }
    group.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
    });
    return group;
}

function makeHuman() {
    const root = new THREE.Group();
    const model = cloneSkinned(characterTemplate);
    model.rotation.y = Math.PI;
    model.position.y -= 1;
    model.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.material = Array.isArray(obj.material) ? obj.material.map((material) => material.clone()) : obj.material.clone();
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
        if (!root.userData.body && obj.material && String(obj.material.name || "").includes("Superhero")) {
            root.userData.body = obj;
        }
    });
    if (!root.userData.body) {
        model.traverse((obj) => {
            if (!root.userData.body && obj.isMesh) root.userData.body = obj;
        });
    }
    root.add(model);
    const shirt = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.42, 0.28),
        new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.04 })
    );
    shirt.position.set(0, 0.28, 0.02);
    shirt.castShadow = true;
    root.add(shirt);
    const weaponMount = new THREE.Group();
    weaponMount.position.set(0.22, 0.12, -0.05);
    root.add(weaponMount);
    root.userData.applyLook = (look, heavy) => {
        const skin = new THREE.Color((look && look.skin) || "#c68642");
        const outfit = new THREE.Color((look && look.outfit) || "#1b4f72");
        if (root.userData.body && root.userData.body.material) {
            const material = root.userData.body.material;
            if (material.color) material.color.copy(skin);
        }
        shirt.material.color.copy(outfit);
        const kind = heavy ? "heavy" : (look && look.weapon) || "rifle";
        if (root.userData.weaponKind !== kind) {
            weaponMount.clear();
            weaponMount.add(makeWeapon(kind));
            root.userData.weaponKind = kind;
        }
    };
    const mixer = new THREE.AnimationMixer(model);
    const idleAction = mixer.clipAction(idleClip);
    const walkAction = mixer.clipAction(walkClip);
    idleAction.play();
    let walking = false;
    root.userData.animate = (dt, moving) => {
        if (moving !== walking) {
            walking = moving;
            if (moving) {
                walkAction.reset().fadeIn(0.24).play();
                idleAction.fadeOut(0.24);
            } else {
                idleAction.reset().fadeIn(0.24).play();
                walkAction.fadeOut(0.24);
            }
        }
        mixer.update(dt);
    };
    return root;
}

function paintedSign(text, subtext, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = Math.max(128, Math.round(1024 * (height / width)));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#1b3a5f";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 18;
    ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);
    ctx.fillStyle = "#f6f1e6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = subtext ? "700 64px sans-serif" : "700 72px sans-serif";
    ctx.fillText(text, canvas.width / 2, subtext ? canvas.height * 0.4 : canvas.height / 2);
    if (subtext) {
        ctx.font = "500 36px sans-serif";
        ctx.fillStyle = "#e7d7a1";
        ctx.fillText(subtext, canvas.width / 2, canvas.height * 0.72);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(
        new THREE.PlaneGeometry(width, height),
        new THREE.MeshStandardMaterial({ map: texture, roughness: 0.55, metalness: 0 })
    );
}

function campusSign(z) {
    const sign = paintedSign("University of Swabi", "Khyber Pakhtunkhwa", 8.2, 1.7);
    sign.position.set(0, 4.35, z);
    return sign;
}

function addBuilding(building, sets, anisotropy) {
    const group = new THREE.Group();
    const brickBlock = building.name === "Examination" || building.name === "Hostel";
    const wallSet = brickBlock ? sets.brick : sets.plaster;
    const wallHeight = building.h * 0.86;
    const wallMaterial = surfaceMaterial(wallSet, building.w / 2.4, wallHeight / 2.2, anisotropy);
    if (!brickBlock) wallMaterial.color.set(0xf3e6d0);
    const walls = new THREE.Mesh(
        new THREE.BoxGeometry(building.w, wallHeight, building.d),
        wallMaterial
    );
    walls.position.y = wallHeight / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);

    const slab = new THREE.Mesh(
        new THREE.BoxGeometry(building.w + 0.35, 0.22, building.d + 0.35),
        surfaceMaterial(sets.concrete, building.w / 3, building.d / 3, anisotropy)
    );
    slab.position.y = wallHeight + 0.12;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
    const parapetH = 0.5;
    const parapetT = 0.16;
    const parapetY = wallHeight + 0.22 + parapetH / 2;
    const parapetMat = surfaceMaterial(sets.concrete, 2, 1, anisotropy);
    parapetMat.color.set(0xe7dcc8);
    for (const [pw, pd, px, pz] of [
        [building.w + 0.4, parapetT, 0, building.d / 2 + 0.1],
        [building.w + 0.4, parapetT, 0, -building.d / 2 - 0.1],
        [parapetT, building.d + 0.2, building.w / 2 + 0.1, 0],
        [parapetT, building.d + 0.2, -building.w / 2 - 0.1, 0],
    ]) {
        const parapet = new THREE.Mesh(new THREE.BoxGeometry(pw, parapetH, pd), parapetMat);
        parapet.position.set(px, parapetY, pz);
        parapet.castShadow = true;
        group.add(parapet);
    }

    const base = new THREE.Mesh(
        new THREE.BoxGeometry(building.w + 0.12, 0.18, building.d + 0.12),
        surfaceMaterial(sets.concrete, building.w / 2, 1, anisotropy)
    );
    base.position.y = 0.09;
    base.receiveShadow = true;
    base.castShadow = true;
    group.add(base);

    const trim = surfaceMaterial(sets.concrete, 1, 1, anisotropy);
    trim.color.set(0xd7d2c8);
    const frameMat = trim.clone();
    frameMat.color.set(0x3c3834);
    const holeMat = new THREE.MeshStandardMaterial({ color: 0x16181a, roughness: 0.95, metalness: 0 });
    const doorMat = surfaceMaterial(sets.concrete, 1, 2, anisotropy);
    doorMat.color.set(0x5c4030);
    const glass = new THREE.MeshPhysicalMaterial({
        color: 0xb7c6d1,
        roughness: 0.06,
        metalness: 0.02,
        transparent: true,
        opacity: 0.45,
        envMapIntensity: 1.2,
    });
    const columns = Math.max(1, Math.round(building.w / 2.6));
    const rows = building.simple ? 1 : Math.max(1, Math.round(wallHeight / 2.4));
    const windowW = Math.min(0.78, (building.w * 0.62) / columns);
    const windowH = Math.min(1.05, (wallHeight * 0.42) / rows);
    const frame = 0.07;
    for (const face of [1, -1]) {
        for (let col = 0; col < columns; col += 1) {
            for (let row = 0; row < rows; row += 1) {
                const x = ((col + 0.5) / columns) * building.w - building.w / 2;
                const y = 0.7 + ((row + 0.5) / rows) * (wallHeight - 1.05);
                if (face > 0 && Math.abs(x) < 0.85 && y < 2.35) continue;
                const wallZ = face * (building.d / 2);
                const recess = new THREE.Mesh(new THREE.BoxGeometry(windowW + 0.08, windowH + 0.08, 0.22), holeMat);
                recess.position.set(x, y, wallZ - face * 0.05);
                group.add(recess);
                for (const [fw, fh, fx, fy] of [
                    [windowW + frame * 2, frame, 0, windowH / 2 + frame / 2],
                    [windowW + frame * 2, frame, 0, -windowH / 2 - frame / 2],
                    [frame, windowH, -windowW / 2 - frame / 2, 0],
                    [frame, windowH, windowW / 2 + frame / 2, 0],
                ]) {
                    const piece = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 0.1), frameMat);
                    piece.position.set(x + fx, y + fy, wallZ + face * 0.03);
                    piece.castShadow = true;
                    group.add(piece);
                }
                const sill = new THREE.Mesh(new THREE.BoxGeometry(windowW + frame * 3, 0.05, 0.16), trim);
                sill.position.set(x, y - windowH / 2 - frame, wallZ + face * 0.06);
                group.add(sill);
                const pane = new THREE.Mesh(new THREE.PlaneGeometry(windowW - 0.04, windowH - 0.04), glass);
                pane.position.set(x, y, wallZ - face * 0.06);
                if (face < 0) pane.rotation.y = Math.PI;
                group.add(pane);
                if (building.simple) continue;
                const barZ = wallZ + face * 0.05;
                const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.04, windowH - 0.02, 0.045), frameMat);
                mullionV.position.set(x, y, barZ);
                group.add(mullionV);
                const mullionH = new THREE.Mesh(new THREE.BoxGeometry(windowW - 0.02, 0.04, 0.045), frameMat);
                mullionH.position.set(x, y, barZ);
                group.add(mullionH);
            }
        }
    }
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.05, 0.12), trim);
    doorFrame.position.set(0, 1.02, building.d / 2 + 0.02);
    doorFrame.castShadow = true;
    group.add(doorFrame);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.86, 0.06), doorMat);
    door.position.set(0, 0.95, building.d / 2 + 0.08);
    door.castShadow = true;
    group.add(door);
    const cornice = new THREE.Mesh(
        new THREE.BoxGeometry(building.w + 0.2, 0.16, building.d + 0.2),
        trim
    );
    cornice.position.y = wallHeight - 0.02;
    cornice.castShadow = true;
    group.add(cornice);

    const band = trim.clone();
    band.color.set(brickBlock ? 0xe4d3b8 : 0xc9b08a);
    for (let floor = 1; floor <= 2; floor += 1) {
        const course = new THREE.Mesh(
            new THREE.BoxGeometry(building.w + 0.06, 0.1, building.d + 0.06),
            band
        );
        course.position.y = floor * (wallHeight / 3);
        group.add(course);
    }
    const wainscot = new THREE.Mesh(
        new THREE.BoxGeometry(building.w * 0.98, 0.72, 0.08),
        surfaceMaterial(sets.brick, building.w / 2, 1, anisotropy)
    );
    wainscot.position.set(0, 0.42, building.d / 2 + 0.04);
    wainscot.castShadow = true;
    group.add(wainscot);
    const labels = {
        Administration: "Administration Block",
        Academic: "Academic Block",
        Examination: "Examination Block",
        Hostel: "Hostel",
    };
    if (labels[building.name]) {
        const nameplate = paintedSign(labels[building.name], "", 4.4, 0.48);
        nameplate.position.set(0, 2.55, building.d / 2 + 0.14);
        group.add(nameplate);
    }

    if (building.name === "Administration") {
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.16, 2.15), trim);
        canopy.position.set(0, 3.15, building.d / 2 + 1.05);
        canopy.castShadow = true;
        canopy.receiveShadow = true;
        group.add(canopy);
        group.add(campusSign(building.d / 2 + 0.08));
        for (let step = 0; step < 3; step += 1) {
            const tread = new THREE.Mesh(
                new THREE.BoxGeometry(3.2 - step * 0.15, 0.12, 0.42),
                trim
            );
            tread.position.set(0, 0.08 + step * 0.12, building.d / 2 + 0.55 + step * 0.38);
            tread.castShadow = true;
            tread.receiveShadow = true;
            group.add(tread);
        }
        const porchLight = new THREE.PointLight(0xffe0b0, 0.55, 9, 1.4);
        porchLight.position.set(0, 3.0, building.d / 2 + 1.1);
        group.add(porchLight);
    }

    group.position.set(building.x, 0, building.z);
    return group;
}

function dressCampus(scene, sets, grassSet, anisotropy, edge) {
    const concrete = surfaceMaterial(sets.concrete, 2, 1, anisotropy);
    concrete.color.set(0xd9d3c7);
    const brick = surfaceMaterial(sets.brick, 1, 1, anisotropy);
    const soil = surfaceMaterial(sets.concrete, 1, 1, anisotropy);
    soil.color.set(0x6b4a32);
    const shrubMat = surfaceMaterial(grassSet, 1, 1, anisotropy);
    shrubMat.color.set(0x2f6b34);

    const avenue = new THREE.Mesh(
        new THREE.PlaneGeometry(3.4, 22),
        surfaceMaterial(sets.concrete, 2, 8, anisotropy)
    );
    avenue.material.color.set(0xcfc6b6);
    avenue.rotation.x = -Math.PI / 2;
    avenue.position.set(0, 0.03, -2);
    avenue.receiveShadow = true;
    scene.add(avenue);

    const arch = new THREE.Group();
    for (const x of [-2.35, 2.35]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.15, 0.38), concrete);
        post.position.set(x, 1.57, 0);
        post.castShadow = true;
        arch.add(post);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.28, 0.42), concrete);
    lintel.position.y = 3.2;
    lintel.castShadow = true;
    arch.add(lintel);
    const archSign = paintedSign("University of Swabi", "Main approach", 4.6, 0.7);
    archSign.position.y = 3.55;
    arch.add(archSign);
    arch.position.set(0, 0, -8.2);
    scene.add(arch);

    const gate = new THREE.Group();
    for (const x of [-2.15, 2.15]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.4, 0.55), brick);
        pier.position.set(x, 1.2, 0);
        pier.castShadow = true;
        gate.add(pier);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.16, 0.7), concrete);
        cap.position.set(x, 2.48, 0);
        gate.add(cap);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.18, 0.28), concrete);
    bar.position.y = 2.15;
    bar.castShadow = true;
    gate.add(bar);
    const gateSign = paintedSign("University of Swabi", "Main gate", 3.6, 0.62);
    gateSign.position.y = 2.55;
    gate.add(gateSign);
    gate.position.set(0, 0, edge - 0.3);
    scene.add(gate);
    const pitch = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 16),
        surfaceMaterial(grassSet, 4, 4, anisotropy)
    );
    pitch.material.color.set(0x3d7a45);
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.set(0, 0.035, 30);
    pitch.receiveShadow = true;
    scene.add(pitch);
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xf4f1e8 });
    for (const [w, d, x, z] of [[16, 0.12, 0, 30], [0.12, 14, 0, 30], [8, 0.1, -4, 26], [8, 0.1, 4, 34]]) {
        const line = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(x, 0.04, z);
        scene.add(line);
    }
    const lot = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 18),
        surfaceMaterial(sets.concrete, 3, 4, anisotropy)
    );
    lot.material.color.set(0x9a9a9a);
    lot.rotation.x = -Math.PI / 2;
    lot.position.set(-32, 0.032, 8);
    lot.receiveShadow = true;
    scene.add(lot);

    for (const [x, z] of [[5.4, 1.2], [-5.4, 1.2], [5.4, -5.2], [-5.4, -5.2], [3.6, -10.4], [-3.6, -10.4]]) {
        const planter = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 1.15), concrete);
        box.position.y = 0.21;
        box.castShadow = true;
        box.receiveShadow = true;
        planter.add(box);
        const fill = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.96), soil);
        fill.position.y = 0.44;
        planter.add(fill);
        const shrub = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), shrubMat);
        shrub.position.y = 0.72;
        shrub.castShadow = true;
        planter.add(shrub);
        planter.position.set(x, 0, z);
        scene.add(planter);
    }
}

export async function createCourtyard({ scene, renderer, camera, world }) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const [grassSet, pathSet, brickSet, plasterSet, roofSet, concreteSet, treeGltf, fenceGltf, grassGltf, playerGltf, animGltf, benchGltf, lampGltf, hdr] = await Promise.all([
        loadTextureSet("grass"),
        loadTextureSet("path"),
        loadTextureSet("brick"),
        loadTextureSet("plaster"),
        loadTextureSet("roof"),
        loadTextureSet("concrete"),
        gltfLoader.loadAsync("/assets/models/quiver_tree/quiver_tree_02_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/fence/modular_chainlink_fence_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/grass_clump/grass_bermuda_01_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/player/Superhero_Male_FullBody.gltf"),
        gltfLoader.loadAsync("/assets/models/player/UAL1_Standard.glb"),
        gltfLoader.loadAsync("/assets/models/bench/painted_wooden_bench_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/lamp/street_lamp_01_1k.gltf"),
        new RGBELoader().loadAsync("/assets/hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr"),
    ]);

    characterTemplate = playerGltf.scene;
    fitToHeight(characterTemplate, 1.8);
    idleClip = inPlace(THREE.AnimationClip.findByName(animGltf.animations, "Idle_Loop"));
    walkClip = inPlace(THREE.AnimationClip.findByName(animGltf.animations, "Walk_Loop"));

    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    scene.environment = env;
    scene.background = env;
    scene.fog = new THREE.FogExp2(0xb9c6cf, 0.0065);
    hdr.dispose();
    pmrem.dispose();

    const sun = new THREE.DirectionalLight(0xffe2b8, 1.7);
    sun.position.set(28, 36, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 90;
    sun.shadow.camera.left = -30;
    sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(0xd7e6ff, 0x3d4a32, 0.25));

    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const sets = { brick: brickSet, plaster: plasterSet, roof: roofSet, concrete: concreteSet };

    const edge = Math.abs(world.buildings.find((building) => building.name === "Fence" && building.x > 0).x);
    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(edge * 2 + 8, edge * 2 + 8),
        surfaceMaterial(grassSet, 14, 14, anisotropy)
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const path = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 14),
        surfaceMaterial(pathSet, 4, 4, anisotropy)
    );
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.025;
    path.receiveShadow = true;
    scene.add(path);
    const crossPath = new THREE.Mesh(
        new THREE.PlaneGeometry(30, 3.2),
        surfaceMaterial(pathSet, 8, 1.4, anisotropy)
    );
    crossPath.rotation.x = -Math.PI / 2;
    crossPath.position.y = 0.02;
    crossPath.receiveShadow = true;
    scene.add(crossPath);

    for (const building of world.buildings) {
        if (building.name === "Fence" || building.shape === "cylinder") continue;
        if (building.shape === "column") {
            const column = new THREE.Mesh(
                new THREE.CylinderGeometry(building.w / 2, building.w / 2, building.h, 12),
                surfaceMaterial(sets.concrete, 1, 2, anisotropy)
            );
            column.position.set(building.x, building.h / 2, building.z);
            column.castShadow = true;
            column.receiveShadow = true;
            scene.add(column);
            continue;
        }
        if (building.name === "Hedge") {
            const hedge = new THREE.Mesh(
                new THREE.BoxGeometry(building.w, building.h, building.d),
                surfaceMaterial(grassSet, building.w / 1.5, building.h, anisotropy)
            );
            hedge.position.set(building.x, building.h / 2, building.z);
            hedge.castShadow = true;
            hedge.receiveShadow = true;
            scene.add(hedge);
            continue;
        }
        scene.add(addBuilding(building, sets, anisotropy));
    }

    const tree = treeGltf.scene;
    fitToHeight(tree, 3.5);
    const oaks = world.buildings.filter((building) => building.shape === "cylinder");
    oaks.forEach((oak, index) => {
        const copy = index === 0 ? tree : tree.clone(true);
        copy.position.x = oak.x;
        copy.position.z = oak.z;
        copy.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = true;
            obj.receiveShadow = true;
        });
        scene.add(copy);
    });
    for (const [x, z] of [[15, 11], [-16, -12], [14, -13]]) {
        const copy = tree.clone(true);
        copy.position.x = x;
        copy.position.z = z;
        scene.add(copy);
    }

    const fence = fenceGltf.scene;
    const removable = [];
    fence.traverse((obj) => {
        if (obj.isMesh && !(obj.name || "").includes("end_01")) removable.push(obj);
    });
    for (const obj of removable) obj.removeFromParent();
    const fenceFit = fitToHeight(fence, 1.15);
    const fenceGroup = new THREE.Group();
    const span = edge * 2 - 2;
    const step = Math.max(fenceFit.length * 0.92, 0.8);
    for (let offset = -span / 2; offset < span / 2; offset += step) {
        const sections = [
            [offset + step / 2, -edge, 0],
            [offset + step / 2, edge, Math.PI],
            [-edge, offset + step / 2, Math.PI / 2],
            [edge, offset + step / 2, -Math.PI / 2],
        ];
        for (const [x, z, rotationY] of sections) {
            if (Math.abs(z - edge) < 0.2 && Math.abs(x) < 2.6) continue;
            const copy = fence.clone(true);
            copy.position.x = x;
            copy.position.z = z;
            copy.rotation.y = rotationY;
            copy.traverse((obj) => {
                if (!obj.isMesh) return;
                obj.castShadow = true;
                obj.receiveShadow = true;
            });
            fenceGroup.add(copy);
        }
    }
    scene.add(fenceGroup);

    const clump = grassGltf.scene;
    fitToHeight(clump, 0.4);
    for (let index = 0; index < 12; index += 1) {
        const x = (hash(index) - 0.5) * 36;
        const z = (hash(index + 20) - 0.5) * 36;
        const nearCourt = Math.abs(x) < 14 && Math.abs(z) < 14;
        const inside = world.buildings.some((building) => (
            Math.abs(x - building.x) < building.w / 2 + 1.5 && Math.abs(z - building.z) < building.d / 2 + 1.5
        ));
        if (nearCourt || inside) continue;
        const copy = clump.clone(true);
        copy.position.x = x;
        copy.position.z = z;
        copy.rotation.y = hash(index + 40) * Math.PI * 2;
        copy.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = false;
            obj.receiveShadow = true;
        });
        scene.add(copy);
    }

    const placeModel = (gltf, height, spots) => {
        const prototype = gltf.scene;
        fitToHeight(prototype, height);
        for (const [x, z, rotationY] of spots) {
            const copy = prototype.clone(true);
            copy.position.x = x;
            copy.position.z = z;
            copy.rotation.y = rotationY || 0;
            copy.traverse((obj) => {
                if (!obj.isMesh) return;
                obj.castShadow = true;
                obj.receiveShadow = true;
            });
            scene.add(copy);
        }
    };
    placeModel(benchGltf, 0.82, [[4.8, 3.4, Math.PI / 2], [-4.8, -3.4, -Math.PI / 2]]);
    placeModel(lampGltf, 3.3, [[9.5, 9.2, 0], [-9.5, -9.2, 0], [9.5, -9.2, Math.PI], [-9.5, 9.2, Math.PI]]);
    dressCampus(scene, sets, grassSet, anisotropy, edge);

    const kitMeshes = new Map();
    for (const pickup of world.pickups || []) {
        const heavyCrate = pickup.kind === "heavy";
        const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(heavyCrate ? 0.62 : 0.42, heavyCrate ? 0.38 : 0.28, heavyCrate ? 0.62 : 0.42),
            new THREE.MeshStandardMaterial({
                color: heavyCrate ? 0x1565c0 : 0xc62828,
                roughness: 0.45,
                metalness: 0.15,
                emissive: heavyCrate ? 0x0d47a1 : 0x4a1212,
                emissiveIntensity: 0.25,
            })
        );
        mesh.position.set(pickup.x, heavyCrate ? 0.22 : 0.16, pickup.z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);
        kitMeshes.set(pickup.id, mesh);
    }

    const width = window.innerWidth;
    const height = window.innerHeight;
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const ssao = new SSAOPass(scene, camera, width, height, 16);
    ssao.kernelRadius = 0.35;
    ssao.minDistance = 0.001;
    ssao.maxDistance = 0.09;
    composer.addPass(ssao);
    const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.08, 0.3, 0.88);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    function setGraphics(level) {
        const low = level === "low";
        const high = level === "high";
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, low ? 1 : high ? 1.5 : 1.25));
        ssao.enabled = !low;
        bloom.enabled = !low;
        bloom.strength = high ? 0.12 : 0.08;
        const mapSize = low ? 512 : 1024;
        if (sun.shadow.mapSize.x !== mapSize) {
            sun.shadow.mapSize.set(mapSize, mapSize);
            if (sun.shadow.map) {
                sun.shadow.map.dispose();
                sun.shadow.map = null;
            }
        }
    }

    function setDaylight(mode) {
        if (mode === "afternoon") {
            sun.color.set(0xffb26b);
            sun.intensity = 1.45;
            scene.fog.color.set(0xc9b39a);
            return;
        }
        sun.color.set(0xffe2b8);
        sun.intensity = 1.7;
        scene.fog.color.set(0xb9c6cf);
    }

    return {
        kitMeshes,
        makeAvatar: makeHuman,
        composer,
        setGraphics,
        setDaylight,
        resizeComposer(nextWidth, nextHeight) {
            composer.setSize(nextWidth, nextHeight);
            ssao.setSize(nextWidth, nextHeight);
        },
    };
}
