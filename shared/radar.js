export function radarPoint(x, z, arena, size) {
    const span = arena.max - arena.min;
    return {
        x: ((x - arena.min) / span) * size,
        y: ((z - arena.min) / span) * size,
    };
}
