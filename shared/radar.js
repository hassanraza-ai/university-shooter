export function radarPoint(x, z, arena, size) {
    const spanX = arena.maxX - arena.minX;
    const spanZ = arena.maxZ - arena.minZ;
    return {
        x: ((x - arena.minX) / spanX) * size,
        y: ((z - arena.minZ) / spanZ) * size,
    };
}
