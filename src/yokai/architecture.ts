import * as THREE from "three";
import { createRng } from "../scene/random.ts";
import { TEMPLE_CENTER, heightAt } from "./terrain.ts";
import { getGlowTexture } from "./textures.ts";
import { reserve } from "./occupancy.ts";
import { meshyPiece } from "./meshyKit.ts";

/**
 * Sacred architecture on the shrine plateau: a five-storied pagoda, a
 * small honden shrine hall, a procession of vermilion torii marching up
 * the southern slope, stone tōrō lanterns, and komainu guardians. Every
 * structure is a painted Meshy model (meshyKit.ts).
 */

export type Architecture = {
  group: THREE.Group;
  update: (t: number) => void;
  /** Torii path waypoints — spirits like to wander this route. */
  toriiPath: THREE.Vector3[];
  /** Top of the pagoda, for the tengu's perch. */
  pagodaTop: THREE.Vector3;
};

/** The lantern: its painted windows glow, driven by "lantern-glow", and a soft halo breathes with them. */
const createLantern = (): THREE.Group => {
  const lantern = meshyPiece("lantern");
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getGlowTexture(), color: "#ffd98a", transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  halo.scale.set(58, 58, 1);
  halo.position.y = 40;
  halo.name = "lantern-halo";
  lantern.add(halo);
  return lantern;
};

export const createArchitecture = (): Architecture => {
  const group = new THREE.Group();
  const rng = createRng(0x70a1);
  const lanternGlows: THREE.Mesh[] = [];
  const lanternHalos: THREE.Sprite[] = [];

  const templeY = heightAt(TEMPLE_CENTER.x, TEMPLE_CENTER.y);

  // The pagoda crowns the plateau
  const pagoda = meshyPiece("pagoda");
  pagoda.position.set(TEMPLE_CENTER.x, templeY, TEMPLE_CENTER.y);
  pagoda.rotation.y = -0.35;
  group.add(pagoda);
  reserve(TEMPLE_CENTER.x, TEMPLE_CENTER.y, 230);
  const pagodaTop = new THREE.Vector3(TEMPLE_CENTER.x, templeY + 320, TEMPLE_CENTER.y);

  // A small honden hall beside it
  const honden = meshyPiece("honden");
  honden.position.set(TEMPLE_CENTER.x - 240, templeY, TEMPLE_CENTER.y + 160);
  honden.rotation.y = 0.5;
  group.add(honden);
  reserve(TEMPLE_CENTER.x - 240, TEMPLE_CENTER.y + 160, 170);

  // Komainu pair guarding the approach
  const approachAngle = Math.PI * 0.62; // path heads south-ish
  for (const side of [-1, 1]) {
    const guardian = meshyPiece("komainu");
    const gx = TEMPLE_CENTER.x + Math.cos(approachAngle) * 250 + Math.cos(approachAngle + Math.PI / 2) * side * 70;
    const gz = TEMPLE_CENTER.y + Math.sin(approachAngle) * 250 + Math.sin(approachAngle + Math.PI / 2) * side * 70;
    guardian.position.set(gx, heightAt(gx, gz), gz);
    guardian.lookAt(gx + Math.cos(approachAngle), guardian.position.y, gz + Math.sin(approachAngle));
    // The pair mirror each other across the approach.
    if (side > 0) guardian.scale.x = -1;
    group.add(guardian);
    reserve(gx, gz, 50);
  }

  // The torii procession descending the southern slope
  const toriiPath: THREE.Vector3[] = [];
  const toriiCount = 6;
  for (let i = 0; i < toriiCount; i += 1) {
    const dist = 320 + i * 230;
    const wiggle = Math.sin(i * 1.1) * 140;
    const x = TEMPLE_CENTER.x + Math.cos(approachAngle) * dist + Math.cos(approachAngle + Math.PI / 2) * wiggle;
    const z = TEMPLE_CENTER.y + Math.sin(approachAngle) * dist + Math.sin(approachAngle + Math.PI / 2) * wiggle;
    const y = heightAt(x, z);
    const torii = meshyPiece("torii");
    torii.scale.setScalar(1 - i * 0.04);
    torii.position.set(x, y, z);
    const nx = TEMPLE_CENTER.x + Math.cos(approachAngle) * (dist + 200);
    const nz = TEMPLE_CENTER.y + Math.sin(approachAngle) * (dist + 200);
    torii.lookAt(nx, y, nz);
    group.add(torii);
    toriiPath.push(new THREE.Vector3(x, y, z));
    reserve(x, z, 105);
  }

  // Stone lanterns scattered along the way and around the plateau
  for (let i = 0; i < 14; i += 1) {
    const lantern = createLantern();
    let x: number;
    let z: number;
    if (i < toriiCount) {
      const p = toriiPath[i]!;
      x = p.x + (rng() - 0.5) * 120;
      z = p.z + 70 + (rng() - 0.5) * 60;
    } else {
      const angle = rng() * Math.PI * 2;
      const r = 180 + rng() * 320;
      x = TEMPLE_CENTER.x + Math.cos(angle) * r;
      z = TEMPLE_CENTER.y + Math.sin(angle) * r;
    }
    lantern.position.set(x, heightAt(x, z), z);
    lantern.rotation.y = rng() * Math.PI * 2;
    reserve(x, z, 36);
    lanternGlows.push(lantern.getObjectByName("lantern-glow") as THREE.Mesh);
    lanternHalos.push(lantern.getObjectByName("lantern-halo") as THREE.Sprite);
    group.add(lantern);
  }

  const update = (t: number) => {
    lanternGlows.forEach((glow, i) => {
      const mat = glow.material as THREE.MeshBasicMaterial;
      mat.color.setScalar(0.9 + Math.sin(t * 2.2 + i * 1.7) * 0.1);
      mat.color.lerp(new THREE.Color("#ffdf9a"), 0.9);
    });
    lanternHalos.forEach((halo, i) => {
      const mat = halo.material as THREE.SpriteMaterial;
      mat.opacity = 0.32 + Math.sin(t * 2.2 + i * 1.7) * 0.1;
    });
  };

  return { group, update, toriiPath, pagodaTop };
};
