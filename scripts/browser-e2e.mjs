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

const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: "new",
    args: [
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--use-gl=angle",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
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
    watch(page, name);
    await page.setViewport({ width: 1100, height: 700 });
    await page.goto(url, { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.getElementById("status").textContent.includes("Connected"));
    return page;
}

try {
    const pageA = await open("A");
    const idsAfterA = Object.keys(room.snapshot());
    assert(idsAfterA.length === 1, `expected 1 player after first join, saw ${idsAfterA.length}`);
    const idA = idsAfterA[0];

    const pageB = await open("B");
    const idB = Object.keys(room.snapshot()).find((id) => id !== idA);
    assert(idB, "second player did not join");
    await pageA.waitForFunction(() => document.getElementById("players").textContent === "Players 2");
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
    await pageB.waitForFunction(() => document.getElementById("players").textContent === "Players 2");
    const board = await pageA.$eval("#scoreboard", (element) => element.textContent);
    assert(board.includes("Cadet"), `scoreboard did not list a name: ${board}`);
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
    const start = room.get(idA);
    await pageA.keyboard.down("KeyW");
    await waitFor(async () => {
        const now = room.get(idA);
        return now && start.z - now.z > 0.6;
    }, "player A to walk forward");
    await pageA.keyboard.up("KeyW");
    const walked = room.get(idA);
    assert(Math.abs(walked.x - start.x) < 1.5, `strafe while walking forward: ${walked.x}`);

    await pageB.waitForFunction(() => document.getElementById("players").textContent === "Players 2");

    await pageA.keyboard.down("KeyS");
    await waitFor(async () => room.get(idA).z > walked.z + 0.4, "player A to walk back toward the spawn line");
    await pageA.keyboard.up("KeyS");

    await pageA.keyboard.press("Space");
    await waitFor(async () => room.get(idB).health === 50, "the first shot to land");
    const healthMid = await pageB.$eval("#health-label", (element) => element.textContent);
    assert(healthMid === "Health 50", `target HUD health after first hit: ${healthMid}`);

    await new Promise((resolve) => setTimeout(resolve, 400));
    await pageA.keyboard.press("Space");
    await waitFor(async () => room.get(idA).score === 1, "the second shot to score");
    await pageA.waitForFunction(() => document.getElementById("score").textContent === "Score 1 / 5");
    const feed = await pageA.$eval("#feed", (element) => element.textContent);
    assert(feed.includes("tagged"), `kill feed missing the tag: ${feed}`);
    const statusA = await pageA.$eval("#status", (element) => element.textContent);
    assert(statusA.includes("Tag"), `shooter status: ${statusA}`);
    await pageB.waitForFunction(() => document.getElementById("health-label").textContent === "Health 100");
    const statusB = await pageB.$eval("#status", (element) => element.textContent);
    assert(statusB.includes("Tagged"), `target status: ${statusB}`);
    assert(room.get(idB).health === 100, "respawn did not restore health");

    await pageB.close();
    await waitFor(async () => room.get(idB) === null, "player B to disconnect");
    await pageA.waitForFunction(() => document.getElementById("players").textContent === "Players 1");

    assert(problems.length === 0, `browser problems:\n${problems.join("\n")}`);
    console.log("Browser end-to-end passed: join, move, shoot, score, respawn, disconnect, no console errors.");
} finally {
    await browser.close();
    io.close();
    await new Promise((resolve) => server.close(resolve));
}
