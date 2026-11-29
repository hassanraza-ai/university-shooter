import puppeteer from "puppeteer-core";
import { createGameServer } from "../server.js";

const chromePath = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

async function waitFor(fn, label, timeoutMs = 8000) {
    const start = Date.now();
    let last = null;
    while (Date.now() - start < timeoutMs) {
        last = await fn();
        if (last) return last;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for ${label}. Last value: ${JSON.stringify(last)}`);
}

const problems = [];
const { server, io, room } = createGameServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const world = await (await fetch(`${url}/world.json`)).json();
// spawns[0]/spawns[1] are the generated duel pair with clear line of sight.
const pairA = world.spawns[0];
const pairB = world.spawns[1];
const aimA = { x: Math.sin(pairA.yaw), z: -Math.cos(pairA.yaw) };

const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: "new",
    args: [
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--use-gl=angle",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--disable-features=WebRtcHideLocalIpsWithMdns",
        "--no-sandbox",
        "--disable-dev-shm-usage",
    ],
});

function watch(page, name) {
    page.on("pageerror", (error) => problems.push(`${name} pageerror: ${error.message}`));
    page.on("console", (message) => {
        if (message.type() === "error") problems.push(`${name} console: ${message.text()}`);
    });
    page.on("response", (response) => {
        if (response.status() >= 400) problems.push(`${name} HTTP ${response.status()} ${response.url()}`);
    });
}

async function open(name) {
    const page = await browser.newPage();
    page.setDefaultTimeout(60000);
    watch(page, name);
    await page.setViewport({ width: 800, height: 450 });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.dataset.ui === "ready", { timeout: 60000 });
    await page.click("#menu-play");
    await page.waitForSelector("#name-gate:not([hidden])");
    await page.click("#name-gate button");
    await page.waitForSelector("#screen-lobby:not([hidden])", { timeout: 90000 });
    return page;
}

async function playerCount(page, count) {
    await page.waitForFunction(
        (expected) => document.getElementById("players").textContent === `Players ${expected}`,
        { timeout: 60000 },
        count
    );
}

try {
    const pageA = await open("A");
    const pageB = await open("B");
    const pageC = await open("C");
    const pageD = await open("D");
    for (const page of [pageA, pageB, pageC, pageD]) {
        await page.evaluate(() => document.getElementById("lobby-ready").click());
    }
    await pageA.waitForFunction(() => document.getElementById("lobby-start").disabled === false, { timeout: 15000 });
    await pageA.bringToFront();
    await pageA.evaluate(() => document.getElementById("lobby-start").click());
    for (const page of [pageA, pageB, pageC, pageD]) {
        await page.waitForFunction(() => document.body.dataset.phase === "play", { timeout: 15000 });
    }
    const poseOf = (page) => page.evaluate(() => window.__view.pose());
    const poseA = await poseOf(pageA);
    const poseB = await poseOf(pageB);
    const poseC = await poseOf(pageC);
    const poseD = await poseOf(pageD);
    assert(poseA.host && !poseB.host && !poseC.host && !poseD.host, "expected one host and three guests");
    assert(Object.keys(room.snapshot()).length === 0, "peer mode stored the match on the server");
    assert(Math.hypot(poseA.x - pairA.x, poseA.z - pairA.z) < 0.2, `host did not spawn on the duel point: ${poseA.x},${poseA.z}`);
    assert(Math.hypot(poseB.x - pairB.x, poseB.z - pairB.z) < 0.2, `second player did not spawn on the duel point: ${poseB.x},${poseB.z}`);
    const separated = [poseA, poseB, poseC, poseD];
    for (let i = 0; i < separated.length; i += 1) {
        for (let j = i + 1; j < separated.length; j += 1) {
            const gap = Math.hypot(separated[i].x - separated[j].x, separated[i].z - separated[j].z);
            assert(gap >= 1.5, `spawns overlapped: ${gap}`);
        }
    }
    await playerCount(pageA, 4);
    await playerCount(pageB, 4);
    await playerCount(pageC, 4);
    await playerCount(pageD, 4);
    const radarInk = await pageA.waitForFunction(() => {
        const canvas = document.getElementById("radar");
        if (!canvas) return false;
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = 0;
        for (let index = 0; index < pixels.length; index += 16) {
            if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 30) ink += 1;
        }
        return ink > 40 ? ink : false;
    });
    assert(await radarInk.jsonValue() > 40, "the courtyard radar did not draw");
    const board = await pageC.$$eval("#scoreboard li", (rows) => rows.map((row) => row.textContent));
    assert(board.length === 4, `scoreboard did not list four players: ${board.join(" | ")}`);
    assert(board.every((row) => row.includes("Cadet")), `scoreboard did not list a name: ${board.join(" | ")}`);
    assert(await pageA.$("#name-gate"), "name form is missing");
    const kitCount = await pageA.evaluate(() => document.body.innerHTML.includes("medkits"));
    assert(kitCount, "help text does not mention medkits");

    const canvas = await pageA.$("body > canvas");
    assert(canvas, "the game did not create a canvas");
    const webgl = await pageA.evaluate(() => {
        const element = document.querySelector("body > canvas");
        return !!(element.getContext("webgl2") || element.getContext("webgl"));
    });
    assert(webgl, "WebGL context was not created");

    await pageA.bringToFront();
    const start = await poseOf(pageA);
    await pageA.keyboard.down("KeyW");
    await waitFor(async () => {
        const now = await poseOf(pageA);
        return Math.hypot(now.x - start.x, now.z - start.z) > 0.6;
    }, "player A to walk forward");
    await pageA.keyboard.up("KeyW");
    const walked = await poseOf(pageA);
    const walkedX = walked.x - start.x;
    const walkedZ = walked.z - start.z;
    const walkedAlong = walkedX * aimA.x + walkedZ * aimA.z;
    const walkedAcross = Math.abs(walkedX * aimA.z - walkedZ * aimA.x);
    assert(walkedAlong > 0.6 && walkedAcross < 0.5, `strayed from the spawn lane: ${walkedX},${walkedZ}`);

    await pageB.bringToFront();
    await waitFor(async () => {
        const pose = await poseOf(pageB);
        const remote = pose.remotes.find((item) => item.id === start.id);
        return remote && Math.hypot(remote.x - start.x, remote.z - start.z) > 0.4;
    }, "player B to see A move", 15000);
    await pageA.bringToFront();
    await playerCount(pageB, 4);

    await pageA.keyboard.down("KeyS");
    await waitFor(async () => {
        const pose = await poseOf(pageA);
        return Math.hypot(pose.x - walked.x, pose.z - walked.z) > 0.4;
    }, "player A to walk back toward the spawn line");
    await pageA.keyboard.up("KeyS");

    await pageA.keyboard.press("Space");
    await waitFor(async () => (await pageB.$eval("#health-label", (element) => element.textContent)) === "Health 50", "the first shot to land", 20000);
    assert((await pageC.$eval("#health-label", (element) => element.textContent)) === "Health 100", "bystander C took damage");
    assert((await pageD.$eval("#health-label", (element) => element.textContent)) === "Health 100", "bystander D took damage");

    await new Promise((resolve) => setTimeout(resolve, 400));
    await pageA.keyboard.press("Space");
    await waitFor(async () => (await pageA.$eval("#score", (element) => element.textContent)) === "Score 1 / 5", "the second shot to score", 20000);
    const feed = await pageA.$eval("#feed", (element) => element.textContent);
    assert(feed.includes("tagged"), `kill feed missing the tag: ${feed}`);
    const feedC = await pageC.$eval("#feed", (element) => element.textContent);
    const feedD = await pageD.$eval("#feed", (element) => element.textContent);
    assert(feedC.includes("tagged"), `bystander C missed the tag: ${feedC}`);
    assert(feedD.includes("tagged"), `bystander D missed the tag: ${feedD}`);
    await pageB.waitForFunction(() => document.getElementById("health-label").textContent === "Health 100");
    assert((await pageC.$eval("#health-label", (element) => element.textContent)) === "Health 100", "bystander C health changed on the tag");
    const boardAfter = await pageD.$$eval("#scoreboard li", (rows) => rows.map((row) => row.textContent));
    assert(boardAfter.length === 4, `scoreboard lost a player: ${boardAfter.join(" | ")}`);
    assert(boardAfter.some((row) => row.endsWith("  1")), `score did not reach the fourth client: ${boardAfter.join(" | ")}`);
    assert(await pageC.$eval("#score", (element) => element.textContent) === "Score 0 / 5", "bystander score changed");
    assert(Object.keys(room.snapshot()).length === 0, "the server took over the peer match");

    await pageD.close();
    await playerCount(pageA, 3);
    await playerCount(pageC, 3);
    await pageC.close();
    await playerCount(pageA, 2);
    await pageB.close();
    await playerCount(pageA, 1);

    assert(problems.length === 0, `browser problems:\n${problems.join("\n")}`);
    console.log("Browser end-to-end passed: four clients joined one session, moved, tagged, scored, respawned, and left, with no console errors.");
} finally {
    await browser.close();
    io.close();
    await new Promise((resolve) => server.close(resolve));
}
