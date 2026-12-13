import * as THREE from "three";
import { getToonGradient } from "./palette.ts";
import { createMountainShrine } from "./shrine.ts";
import { getWorldModel } from "./kamiModels.ts";

/**
 * The mountains of the hidden world: a sacred snow-capped peak presiding
 * over the valley, ringed by receding layers of ridgeline that dissolve
 * into the haze — the classic layered depth of a woodblock print.
 */

export const SACRED_PEAK = new THREE.Vector3(-2100, 0, -2700);

/**
 * A ledge on the sacred peak's valley-facing flank, where a small hokora
 * shrine keeps watch. Stories climb to it; the world simply has it.
 */
export const PEAK_LEDGE = new THREE.Vector3(-1494, 905, -1922);

/* ── Sculpted ranges (tools/blender/mountains_build.py) ──────────────────
 * One eroded heightfield, cut into tiles named mtn_<row>_<col> on a fixed
 * grid. Vertex colours carry the painted snow, rock, turf and forest; custom
 * normals are softened so the cel ramp paints broad planes. */
const TILE_EXTENT = 6500;
const TILE_SIZE = (2 * TILE_EXTENT) / 1023 * 128;
const VALLEY_RADIUS = 3300;
const PEAK_RADIUS = 2050;
const CELL = (2 * TILE_EXTENT) / 1023;
const sculptedTiles = new Map<string, THREE.Mesh>();
type TileHeights = { x0: number; z0: number; nx: number; nz: number; data: Float32Array };
const tileHeights = new Map<string, TileHeights>();

/** Rasterise a tile's triangles onto a grid at the authoring resolution,
 * once, so ground queries are a bilinear lookup instead of a raycast. */
const rasterizeTile = (tile: THREE.Mesh): TileHeights => {
  const geometry = tile.geometry;
  const box = geometry.boundingBox!;
  const x0 = Math.floor(box.min.x / CELL) * CELL, z0 = Math.floor(box.min.z / CELL) * CELL;
  const nx = Math.ceil((box.max.x - x0) / CELL) + 2, nz = Math.ceil((box.max.z - z0) / CELL) + 2;
  const data = new Float32Array(nx * nz).fill(-Infinity);
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const count = index ? index.count : pos.count;
  const vi = (k: number) => (index ? index.getX(k) : k);
  for (let k = 0; k < count; k += 3) {
    const a = vi(k), b = vi(k + 1), c = vi(k + 2);
    const ax = pos.getX(a), az = pos.getZ(a), ay = pos.getY(a);
    const bx = pos.getX(b), bz = pos.getZ(b), by = pos.getY(b);
    const cx = pos.getX(c), cz = pos.getZ(c), cy = pos.getY(c);
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / CELL));
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / CELL));
    const j1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) - z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      const pz = z0 + j * CELL;
      for (let i = i0; i <= i1; i++) {
        const px = x0 + i * CELL;
        const wa = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det;
        const wb = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det;
        const wc = 1 - wa - wb;
        if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue;
        const y = wa * ay + wb * by + wc * cy;
        if (y > data[j * nx + i]) data[j * nx + i] = y;
      }
    }
  }
  return { x0, z0, nx, nz, data };
};

// The procedural cone's shape, for when the sculpted ranges are not loaded.
/**
 * Height of the mountain surface at (x, z), or -Infinity where there is no
 * mountain. Cheap outside the ranges; inside, a single tile is raycast.
 */
export const mountainSurfaceY = (x: number, z: number): number => {
  // The valley floor has no mountain over it; everywhere else needs the built ranges.
  const peakDist = Math.hypot(x - SACRED_PEAK.x, z - SACRED_PEAK.z);
  if (Math.hypot(x, z) < VALLEY_RADIUS && peakDist > PEAK_RADIUS) return -Infinity;
  if (sculptedTiles.size === 0) throw new Error("Kakuriyo: mountainSurfaceY called outside the valley before createMountains built the ranges");
  const key = `mtn_${Math.floor((z + TILE_EXTENT) / TILE_SIZE)}_${Math.floor((x + TILE_EXTENT) / TILE_SIZE)}`;
  let grid = tileHeights.get(key);
  if (!grid) {
    const tile = sculptedTiles.get(key);
    if (!tile) return -Infinity;
    grid = rasterizeTile(tile);
    tileHeights.set(key, grid);
  }
  const fx = (x - grid.x0) / CELL, fz = (z - grid.z0) / CELL;
  const i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= grid.nx - 1 || j >= grid.nz - 1) return -Infinity;
  const tx = fx - i, tz = fz - j, d = grid.data, n = grid.nx;
  const h00 = d[j * n + i], h10 = d[j * n + i + 1], h01 = d[(j + 1) * n + i], h11 = d[(j + 1) * n + i + 1];
  if (h00 === -Infinity || h10 === -Infinity || h01 === -Infinity || h11 === -Infinity) {
    return Math.max(h00, h10, h01, h11); // the ragged edge of the ranges
  }
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
};

const sculptedRanges = (source: THREE.Group): THREE.Group => {
  const group = new THREE.Group();
  group.name = "sculpted-ranges";
  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: getToonGradient() });
  // The ranges read as soft painted masses; ink hulls would crawl over them.
  material.userData.outlineParameters = { visible: false };
  source.updateMatrixWorld(true);
  source.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const tile = new THREE.Mesh(object.geometry, material);
    tile.name = object.name;
    tile.applyMatrix4(object.matrixWorld);
    tile.geometry.computeBoundingBox();
    tile.geometry.computeBoundingSphere();
    tile.matrixAutoUpdate = false;
    tile.updateMatrix();
    tile.updateMatrixWorld(true);
    sculptedTiles.set(object.name, tile);
    group.add(tile);
  });
  // Tales climb the sacred peak: build its ground grids up front so the
  // first step onto the mountain never hitches.
  const peakBox = new THREE.Box3(
    new THREE.Vector3(SACRED_PEAK.x - PEAK_RADIUS, -Infinity, SACRED_PEAK.z - PEAK_RADIUS),
    new THREE.Vector3(SACRED_PEAK.x + PEAK_RADIUS, Infinity, SACRED_PEAK.z + PEAK_RADIUS));
  for (const [key, tile] of sculptedTiles) {
    if (tile.geometry.boundingBox!.intersectsBox(peakBox)) tileHeights.set(key, rasterizeTile(tile));
  }
  return group;
};

/** The eroded ranges from mountains.glb, with the shrine on the sacred peak's ledge. */
export const createMountains = (): THREE.Group => {
  const group = sculptedRanges(getWorldModel("mountains"));
  const shrine = createMountainShrine(PEAK_LEDGE);
  group.add(shrine.group);
  group.userData.updateShrine = shrine.update;
  return group;
};
