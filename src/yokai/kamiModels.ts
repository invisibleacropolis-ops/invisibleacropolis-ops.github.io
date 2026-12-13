import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MESHY_MODEL_URLS } from "./meshyKit.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Sculpted kami bodies authored in Blender (tools/blender/*_build.py).
 *
 * A model is a set of named rigid parts, each already in the local space of
 * the procedural bone it dresses ("head", "ear_n", "leg_lower", "tail", ...).
 * The articulated rig in kamiCharacters.ts keeps every bone, IK chain and
 * animation; a loaded model replaces the primitive blockout. Only the kinds
 * listed in KAMI_MODEL_URLS have one; every other kami is built from its
 * primitives by design.
 */
export type SculptPart = {
  geometry: THREE.BufferGeometry;
  /** Per geometry group: the authored material name and its colour. */
  surfaces: { name: string; color: THREE.Color }[];
};
export type SculptModel = Map<string, SculptPart>;

const models = new Map<string, SculptModel>();

/** The model URLs shipped in public/kami/models. */
export const KAMI_MODEL_URLS: Record<string, string> = {
  kitsune: "kami/models/kitsune.glb",
};

export function getSculptModel(kind: string): SculptModel | undefined {
  return models.get(kind);
}

/** Turn a loaded glTF scene into reusable, merged per-part geometry. */
export function registerSculptModel(kind: string, scene: THREE.Object3D): SculptModel {
  scene.updateMatrixWorld(true);
  const model: SculptModel = new Map();
  for (const node of scene.children) {
    const meshes: THREE.Mesh[] = [];
    node.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    if (!meshes.length) continue;
    const geometries = meshes.map((mesh) => {
      const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      // Only the shape matters: the toon materials need positions and normals.
      for (const name of Object.keys(geometry.attributes)) {
        if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
      }
      return geometry;
    });
    const geometry = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, true);
    if (!geometry) throw new Error(`Could not merge sculpted part ${node.name}`);
    if (geometries.length === 1) {
      geometry.clearGroups();
      geometry.addGroup(0, geometry.index ? geometry.index.count : geometry.attributes.position.count, 0);
    } else {
      geometries.forEach((g) => g.dispose());
    }
    geometry.computeBoundingSphere();
    const surfaces = meshes.map((mesh) => {
      const source = mesh.material as THREE.MeshStandardMaterial;
      return { name: source.name, color: source.color?.clone() ?? new THREE.Color("#ffffff") };
    });
    model.set(node.name, { geometry, surfaces });
  }
  models.set(kind, model);
  return model;
}

let loader: GLTFLoader | undefined;
function gltfLoader(base: string) {
  if (!loader) {
    // Large world meshes ship Draco-compressed; the WASM decoder is served
    // from public/kami/draco.
    const draco = new DRACOLoader();
    draco.setDecoderPath(`${base}kami/draco/`);
    draco.setDecoderConfig({ type: "wasm" });
    loader = new GLTFLoader().setDRACOLoader(draco);
  }
  return loader;
}

/**
 * World scenery, kept as loaded scenes: the Blender mountain ranges (their
 * vertex colours and custom normals are part of the look) and every Meshy
 * model (meshyKit.ts). All of them are required.
 */
const worldModels = new Map<string, THREE.Group>();
export const WORLD_MODEL_URLS: Record<string, string> = {
  mountains: "kami/models/mountains.glb",
  // Meshy models (meshyKit.ts): "meshy/<name>" -> kami/models/meshy/<name>.glb
  ...MESHY_MODEL_URLS,
};
/** A loaded world model; throws, naming its file, if it is unknown or did not load. */
export function getWorldModel(name: string): THREE.Group {
  const scene = worldModels.get(name);
  if (!scene) throw new Error(`Kakuriyo: world model "${name}" is not loaded (${WORLD_MODEL_URLS[name] ?? "not in WORLD_MODEL_URLS"})`);
  return scene;
}

/** Fetch every shipped model. Any failure rejects, naming the model and its URL. */
export async function preloadKamiModels(base = "/"): Promise<void> {
  const load = (label: string, url: string, register: (scene: THREE.Group) => void) =>
    gltfLoader(base).loadAsync(url).then(
      (gltf) => register(gltf.scene),
      (error: unknown) => {
        throw new Error(`Kakuriyo: the ${label} model failed to load from ${url}: ${error instanceof Error ? error.message : String(error)}`);
      });
  await Promise.all([
    ...Object.entries(KAMI_MODEL_URLS).map(([kind, path]) =>
      load(kind, base + path, (scene) => { registerSculptModel(kind, scene); })),
    ...Object.entries(WORLD_MODEL_URLS).map(([name, path]) =>
      load(name, base + path, (scene) => { worldModels.set(name, scene); })),
  ]);
}
