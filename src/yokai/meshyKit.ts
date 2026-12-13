import * as THREE from "three";
import { getWorldModel } from "./kamiModels.ts";
import { getToonGradient } from "./palette.ts";

/**
 * World models made with Meshy: smart-topology meshes (a few thousand
 * triangles) with a painted base-colour texture, normalised in Blender
 * (tools/meshy/assets.json, tools/blender/meshy_import.py). Every one is
 * drawn with the world's toon material on its own texture, so it bands and
 * takes ink outlines like everything else. There is no substitute: asking
 * for a model that did not load throws, naming the model and its file.
 *
 * glow: texels of that hue light up, driven by a hidden "<name>-glow" mesh
 * whose MeshBasicMaterial colour the owner animates (the stone lanterns'
 * paper windows flicker exactly as the old flame chambers did).
 */
export type MeshyAsset = { glow?: "red" };

export const MESHY_ASSETS: Record<string, MeshyAsset> = {
  // Shrine and village
  lantern: { glow: "red" },
  torii: {},
  pagoda: {},
  honden: {},
  komainu: {},
  minka0: {},
  minka1: {},
  minka2: {},
  // Unit stones, centred (largest side 2, like a radius-1 primitive)
  boulder0: {},
  boulder1: {},
  boulder2: {},
  // Flora, base at the origin
  sakura: {},
  pine: {},
  cedar: {},
  maple: {},
  bush: {},
  bamboo: {},
};

export const MESHY_MODEL_URLS: Record<string, string> = Object.fromEntries(
  Object.keys(MESHY_ASSETS).map((name) => [`meshy/${name}`, `kami/models/meshy/${name}.glb`]),
);

export type MeshyModel = { geometry: THREE.BufferGeometry; map: THREE.Texture };

const cache = new Map<string, MeshyModel>();

/** The loaded geometry and painted texture of a Meshy model; throws if it is unknown or did not load. */
export const meshyModel = (name: string): MeshyModel => {
  const cached = cache.get(name);
  if (cached) return cached;
  const file = `kami/models/meshy/${name}.glb`;
  if (!MESHY_ASSETS[name]) throw new Error(`Kakuriyo: "${name}" is not a Meshy model (add it to MESHY_ASSETS and tools/meshy/assets.json)`);
  const scene = getWorldModel(`meshy/${name}`);
  let mesh: THREE.Mesh | undefined;
  scene.traverse((object) => { if (!mesh && object instanceof THREE.Mesh) mesh = object; });
  if (!mesh) throw new Error(`Kakuriyo: Meshy model "${name}" has no mesh (${file})`);
  const map = (mesh.material as THREE.MeshStandardMaterial).map;
  if (!map) throw new Error(`Kakuriyo: Meshy model "${name}" has no base-colour texture (${file})`);
  map.anisotropy = 4;
  const model = { geometry: mesh.geometry, map };
  cache.set(name, model);
  return model;
};

/**
 * A toon material on a Meshy model's own texture (a fresh one each call).
 * saturation < 1 greys the paint toward its own luminance first (the stones
 * are painted bluer than the world's rock); the colour then tints it.
 * lift adds that much of the paint back as emission, so a stone's shadowed
 * side stays readable instead of sinking to a dark blot.
 */
export const meshyMaterial = (model: MeshyModel, color: THREE.ColorRepresentation = "#ffffff", saturation = 1, lift = 0) => {
  const material = new THREE.MeshToonMaterial({ map: model.map, color, gradientMap: getToonGradient() });
  if (lift > 0) {
    material.emissive.setScalar(lift);
    material.emissiveMap = model.map;
  }
  if (saturation !== 1) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), diffuseColor.rgb, ${saturation.toFixed(3)});`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
  totalEmissiveRadiance = mix(vec3(dot(totalEmissiveRadiance, vec3(0.299, 0.587, 0.114))), totalEmissiveRadiance, ${saturation.toFixed(3)});`);
    };
    material.customProgramCacheKey = () => `kakuriyo-meshy-sat-${saturation}`;
  }
  return material;
};

const shared = new Map<string, THREE.MeshToonMaterial>();

const GLOW_FRAGMENT = /* glsl */ `
#include <emissivemap_fragment>
  // Painted windows: texels whose red clearly leads light up.
  float glowMask = smoothstep(0.04, 0.16, diffuseColor.r - max(diffuseColor.g, diffuseColor.b));
  diffuseColor.rgb = mix(diffuseColor.rgb, uGlowColor, glowMask * 0.75);
  totalEmissiveRadiance += uGlowColor * glowMask * 0.9;
`;

/** A fresh instance of a Meshy prop (shared geometry); throws if it did not load. */
export const meshyPiece = (name: string): THREE.Group => {
  const model = meshyModel(name);
  const asset = MESHY_ASSETS[name]!;
  const group = new THREE.Group();
  group.name = name;
  let material = shared.get(name);
  if (!material) shared.set(name, (material = meshyMaterial(model)));
  if (asset.glow) {
    // Each glowing instance flickers on its own: its own material, one shared program.
    const glow = new THREE.MeshBasicMaterial({ color: "#ffdf9a" });
    material = material.clone();
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGlowColor = { value: glow.color };
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec3 uGlowColor;")
        .replace("#include <emissivemap_fragment>", GLOW_FRAGMENT);
    };
    material.customProgramCacheKey = () => "kakuriyo-meshy-glow";
    const handle = new THREE.Mesh(new THREE.BufferGeometry(), glow);
    handle.name = `${name}-glow`;
    handle.visible = false;
    group.add(handle);
  }
  const mesh = new THREE.Mesh(model.geometry, material);
  mesh.name = `${name}-body`;
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return group;
};
