import * as THREE from "three";
import { GLTFLoader } from "/vendor/three/examples/jsm/loaders/GLTFLoader.js";
import { RGBELoader } from "/vendor/three/examples/jsm/loaders/RGBELoader.js";
import { EffectComposer } from "/vendor/three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "/vendor/three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "/vendor/three/examples/jsm/postprocessing/SSAOPass.js";
import { UnrealBloomPass } from "/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "/vendor/three/examples/jsm/postprocessing/OutputPass.js";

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

function makeHuman(shirtColor) {
    const root = new THREE.Group();
    const rig = new THREE.Group();
    rig.position.y = -1;
    root.add(rig);

    const skin = new THREE.MeshStandardMaterial({ color: 0xc68642, roughness: 0.55, metalness: 0 });
    const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.78, metalness: 0 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.86, metalness: 0 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x2a2118, roughness: 0.7, metalness: 0 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6, metalness: 0.05 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.38, 4, 10), shirt);
    torso.position.set(0, 1.22, 0);
    torso.castShadow = true;
    rig.add(torso);

    const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.16, 3, 8), pants);
    hips.position.set(0, 0.92, 0);
    hips.castShadow = true;
    rig.add(hips);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin);
    head.position.set(0, 1.62, 0);
    head.castShadow = true;
    rig.add(head);
    const scalp = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), hair);
    scalp.position.copy(head.position);
    scalp.castShadow = true;
    rig.add(scalp);
    const eyeGeo = new THREE.SphereGeometry(0.018, 8, 8);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.3 });
    for (const x of [-0.045, 0.045]) {
        const eye = new THREE.Mesh(eyeGeo, eyeMat);
        eye.position.set(x, 1.64, -0.11);
        rig.add(eye);
    }

    function limb(length, radius, material, pivotY) {
        const pivot = new THREE.Group();
        pivot.position.y = pivotY;
        const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 3, 8), material);
        mesh.position.y = -length / 2 - radius;
        mesh.castShadow = true;
        pivot.add(mesh);
        return pivot;
    }

    const leftLeg = limb(0.38, 0.07, pants, 0.9);
    const rightLeg = limb(0.38, 0.07, pants, 0.9);
    leftLeg.position.x = -0.1;
    rightLeg.position.x = 0.1;
    const leftShin = limb(0.36, 0.055, pants, -0.48);
    const rightShin = limb(0.36, 0.055, pants, -0.48);
    leftLeg.add(leftShin);
    rightLeg.add(rightShin);
    const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.2), shoe);
    const rightShoe = leftShoe.clone();
    leftShoe.position.set(0, -0.9, -0.03);
    rightShoe.position.set(0, -0.9, -0.03);
    leftShoe.castShadow = true;
    rightShoe.castShadow = true;
    leftLeg.add(leftShoe);
    rightLeg.add(rightShoe);
    rig.add(leftLeg, rightLeg);

    const leftArm = limb(0.28, 0.055, shirt, 1.48);
    const rightArm = limb(0.28, 0.055, shirt, 1.48);
    leftArm.position.x = -0.28;
    rightArm.position.x = 0.28;
    const leftFore = limb(0.26, 0.045, skin, -0.36);
    const rightFore = limb(0.26, 0.045, skin, -0.36);
    leftArm.add(leftFore);
    rightArm.add(rightFore);
    rig.add(leftArm, rightArm);

    const phase = { value: 0 };
    root.userData.body = torso;
    root.userData.animate = (dt, moving) => {
        phase.value += dt * (moving ? 7.5 : 1.4);
        const swing = Math.sin(phase.value) * (moving ? 0.55 : 0.04);
        leftLeg.rotation.x = swing;
        rightLeg.rotation.x = -swing;
        leftShin.rotation.x = Math.max(0, -swing) * 0.8;
        rightShin.rotation.x = Math.max(0, swing) * 0.8;
        leftArm.rotation.x = -swing * 0.75;
        rightArm.rotation.x = swing * 0.75;
    };
    return root;
}

function addBuilding(building, sets, anisotropy) {
    const group = new THREE.Group();
    const wallSet = building.name === "Lab" || building.name === "Dorm" ? sets.plaster : sets.brick;
    const wallHeight = building.h * 0.78;
    const walls = new THREE.Mesh(
        new THREE.BoxGeometry(building.w, wallHeight, building.d),
        surfaceMaterial(wallSet, building.w / 2.4, wallHeight / 2.2, anisotropy)
    );
    walls.position.y = wallHeight / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);

    const roof = new THREE.Mesh(
        new THREE.BoxGeometry(building.w + 0.45, building.h * 0.22, building.d + 0.45),
        surfaceMaterial(sets.roof, (building.w + 0.45) / 1.6, (building.d + 0.45) / 1.6, anisotropy)
    );
    roof.position.y = wallHeight + building.h * 0.11;
    roof.castShadow = true;
    roof.receiveShadow = true;
    group.add(roof);

    const base = new THREE.Mesh(
        new THREE.BoxGeometry(building.w + 0.12, 0.18, building.d + 0.12),
        surfaceMaterial(sets.concrete, building.w / 2, 1, anisotropy)
    );
    base.position.y = 0.09;
    base.receiveShadow = true;
    base.castShadow = true;
    group.add(base);

    const glass = new THREE.MeshPhysicalMaterial({
        color: 0x9eb4c4,
        roughness: 0.08,
        metalness: 0.04,
        transparent: true,
        opacity: 0.55,
        envMapIntensity: 1,
    });
    const columns = Math.max(1, Math.round(building.w / 2.4));
    const rows = Math.max(1, Math.round(wallHeight / 2.2));
    const windowW = Math.min(0.7, (building.w * 0.7) / columns);
    const windowH = Math.min(0.9, (wallHeight * 0.45) / rows);
    for (const face of [1, -1]) {
        for (let col = 0; col < columns; col += 1) {
            for (let row = 0; row < rows; row += 1) {
                const pane = new THREE.Mesh(new THREE.PlaneGeometry(windowW, windowH), glass);
                const x = (col + 0.5) / columns * building.w - building.w / 2;
                const y = 0.55 + (row + 0.5) / rows * (wallHeight - 0.7);
                pane.position.set(x, y, face * (building.d / 2 + 0.02));
                if (face < 0) pane.rotation.y = Math.PI;
                group.add(pane);
            }
        }
    }
    const door = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 1.7, 0.08),
        surfaceMaterial(sets.concrete, 1, 2, anisotropy)
    );
    door.position.set(0, 0.85, building.d / 2 + 0.04);
    door.castShadow = true;
    group.add(door);

    group.position.set(building.x, 0, building.z);
    return group;
}

export async function createCourtyard({ scene, renderer, camera, world }) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const [grassSet, pathSet, brickSet, plasterSet, roofSet, concreteSet, treeGltf, fenceGltf, grassGltf, hdr] = await Promise.all([
        loadTextureSet("grass"),
        loadTextureSet("path"),
        loadTextureSet("brick"),
        loadTextureSet("plaster"),
        loadTextureSet("roof"),
        loadTextureSet("concrete"),
        gltfLoader.loadAsync("/assets/models/quiver_tree/quiver_tree_02_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/fence/modular_chainlink_fence_1k.gltf"),
        gltfLoader.loadAsync("/assets/models/grass_clump/grass_bermuda_01_1k.gltf"),
        new RGBELoader().loadAsync("/assets/hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr"),
    ]);

    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    scene.environment = env;
    scene.background = env;
    scene.fog = new THREE.FogExp2(0xc5d0d8, 0.012);
    hdr.dispose();
    pmrem.dispose();

    const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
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

    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(56, 56),
        surfaceMaterial(grassSet, 10, 10, anisotropy)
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

    for (const building of world.buildings) {
        if (building.name === "Fence" || building.shape === "cylinder") continue;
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

    const fence = fenceGltf.scene;
    const removable = [];
    fence.traverse((obj) => {
        if (obj.isMesh && !(obj.name || "").includes("end_01")) removable.push(obj);
    });
    for (const obj of removable) obj.removeFromParent();
    const fenceFit = fitToHeight(fence, 1.15);
    const fenceGroup = new THREE.Group();
    const span = 44;
    const step = Math.max(fenceFit.length * 0.92, 0.8);
    for (let offset = -span / 2; offset < span / 2; offset += step) {
        const sections = [
            [offset + step / 2, -22.4, 0],
            [offset + step / 2, 22.4, Math.PI],
            [-22.4, offset + step / 2, Math.PI / 2],
            [22.4, offset + step / 2, -Math.PI / 2],
        ];
        for (const [x, z, rotationY] of sections) {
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
    const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.18, 0.35, 0.72);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    return {
        kitMeshes,
        makeAvatar: makeHuman,
        composer,
        resizeComposer(nextWidth, nextHeight) {
            composer.setSize(nextWidth, nextHeight);
            ssao.setSize(nextWidth, nextHeight);
        },
    };
}
