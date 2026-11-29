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

const gltfLoader = new GLTFLoader();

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
    const flash = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xfff59d, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    flash.name = "muzzle-flash";
    flash.position.set(0, 0.03, -barrelLength);
    flash.visible = false;
    flash.castShadow = false;
    group.add(flash);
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
    // The weapon rides one hand so it follows the idle and walk clips. The
    // local transform was solved against the bind pose (hand_l sits on the
    // side the game's original hip mount read as "gun side"): palm offset,
    // barrel turned to face the way the character looks.
    const weaponMount = new THREE.Group();
    weaponMount.position.set(-0.2933, -0.6762, -0.3527);
    weaponMount.quaternion.set(-0.0208, -0.6414, 0.6671, 0.3783);
    const hand = model.getObjectByName("hand_l");
    (hand || root).add(weaponMount);
    root.userData.applyLook = (look, heavy) => {
        const skin = new THREE.Color((look && look.skin) || "#c68642");
        const outfit = new THREE.Color((look && look.outfit) || "#1b4f72");
        root.userData.outfitColor = outfit;
        if (root.userData.body && root.userData.body.material) {
            const material = root.userData.body.material;
            if (material.color) material.color.copy(skin);
            if (material.emissive) {
                material.emissive.copy(outfit);
                material.emissiveIntensity = 0.16;
            }
        }
        const kind = heavy ? "heavy" : (look && look.weapon) || "rifle";
        if (root.userData.weaponKind !== kind) {
            weaponMount.clear();
            const weapon = makeWeapon(kind);
            weaponMount.add(weapon);
            root.userData.weapon = weapon;
            root.userData.flash = weapon.getObjectByName("muzzle-flash");
            root.userData.weaponKind = kind;
        }
    };
    root.userData.triggerMuzzle = (big) => {
        root.userData.recoil = Math.min(0.09, (big ? 0.085 : 0.05) + (root.userData.recoil || 0));
        const flash = root.userData.flash;
        if (flash) {
            flash.visible = true;
            flash.scale.setScalar(0.9 + Math.random() * 0.5);
            clearTimeout(root.userData.flashTimer);
            root.userData.flashTimer = setTimeout(() => {
                flash.visible = false;
            }, 45);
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
        const recoil = root.userData.recoil || 0;
        if (recoil > 0) {
            root.userData.recoil = Math.max(0, recoil - dt * 0.55);
            const weapon = root.userData.weapon;
            if (weapon) weapon.position.z = root.userData.recoil * 1.4;
        }
        mixer.update(dt);
    };
    return root;
}

export async function createCourtyard({ scene, renderer, camera, world }) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const [campusGltf, playerGltf, animGltf, hdr] = await Promise.all([
        gltfLoader.loadAsync("/assets/campus.glb"),
        gltfLoader.loadAsync("/assets/models/player/Superhero_Male_FullBody.gltf"),
        gltfLoader.loadAsync("/assets/models/player/UAL1_Standard.glb"),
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
    // The campus is a kilometre across, so the fog has to reach far further
    // than the old courtyard did.
    scene.fog = new THREE.FogExp2(0xb9c6cf, 0.0018);
    hdr.dispose();
    pmrem.dispose();

    const sun = new THREE.DirectionalLight(0xffe2b8, 1.7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 220;
    sun.shadow.camera.left = -70;
    sun.shadow.camera.right = 70;
    sun.shadow.camera.top = 70;
    sun.shadow.camera.bottom = -70;
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.03;
    const sunTarget = new THREE.Object3D();
    scene.add(sunTarget);
    sun.target = sunTarget;
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(0xd7e6ff, 0x3d4a32, 0.25));

    const campus = campusGltf.scene;
    const flatBox = new THREE.Box3();
    campus.traverse((obj) => {
        if (!obj.isMesh) return;
        flatBox.setFromObject(obj);
        const flat = flatBox.max.y - flatBox.min.y < 0.2; // ground and road planes
        obj.castShadow = !flat;
        obj.receiveShadow = true;
    });
    scene.add(campus);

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

    const SUN_OFFSET = new THREE.Vector3(28, 36, 14);

    // A static shadow map over a kilometre-wide campus would be one metre per
    // texel, so the lit box travels with whoever the camera follows. Moving in
    // texel-sized steps keeps the edges from swimming.
    function updateShadowFocus(x, z) {
        const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
        const snapX = Math.round(x / texel) * texel;
        const snapZ = Math.round(z / texel) * texel;
        sunTarget.position.set(snapX, 0, snapZ);
        sun.position.set(snapX + SUN_OFFSET.x, SUN_OFFSET.y, snapZ + SUN_OFFSET.z);
    }
    updateShadowFocus(0, 0);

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
        updateShadowFocus,
        resizeComposer(nextWidth, nextHeight) {
            composer.setSize(nextWidth, nextHeight);
            ssao.setSize(nextWidth, nextHeight);
        },
    };
}
