import { readFileSync } from "node:fs";

export function loadWorld() {
    const url = new URL("../shared/world.json", import.meta.url);
    return JSON.parse(readFileSync(url, "utf8"));
}
