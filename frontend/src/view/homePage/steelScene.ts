import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildWorkshop, castHousing, createMetalFinishes, createShopFloor, fanCase } from "./millWorkshop";
import type { Device } from "../../api/thesis";
import { formatValue, statusText } from "../thesis/format";

type Position = [number, number, number];
export type CameraView = "line" | "top" | "device";

const stations: Record<string, [number, number]> = {
  "RHF-01": [-33, -9],
  "RHF-02": [-33, 9],
  "IDF-01": [-14, -14],
  "IDF-02": [-14, 14],
  "HPP-01": [-2, 12],
  "RLT-01": [-10, 0],
  "RM-01": [3, 0],
  "FM-01": [17, 0],
  "CLP-01": [33, 0],
  "HYD-01": [12, 13],
};

const coupledPeers: Record<string, string[]> = {
  "RHF-01": ["IDF-01", "RLT-01"],
  "IDF-01": ["RHF-01"],
  "RHF-02": ["IDF-02", "RLT-01"],
  "IDF-02": ["RHF-02"],
  "HPP-01": ["RLT-01", "RM-01"],
  "RLT-01": ["RHF-01", "RHF-02", "HPP-01", "RM-01"],
  "RM-01": ["RLT-01", "HPP-01", "HYD-01", "FM-01"],
  "FM-01": ["RM-01", "CLP-01"],
  "CLP-01": ["FM-01"],
  "HYD-01": ["RM-01"],
};

// Architectural Maquette Dual-Theme Token Table (Light Exhibition Maquette vs Dark Slate Maquette)
const paletteTokens: Record<string, { light: string; night: string; metal?: number; rough?: number; machined?: boolean }> = {
  maquetteWall: { light: "#e5ecf3", night: "#223144", metal: 0.08, rough: 0.88 },
  maquettePlinth: { light: "#d6e0ea", night: "#1c293a", metal: 0.06, rough: 0.9 },
  maquetteFrame: { light: "#90a4b8", night: "#435971", metal: 0.36, rough: 0.62 },
  maquetteTrim: { light: "#b2c2d2", night: "#546d87", metal: 0.32, rough: 0.65 },
  maquetteCrane: { light: "#c8a378", night: "#b48856", metal: 0.42, rough: 0.52 },
  padBase: { light: "#e3eaf1", night: "#1b2838", metal: 0.04, rough: 0.92 },
  padCurb: { light: "#c6d3e1", night: "#31455b", metal: 0.18, rough: 0.78 },
  footing: { light: "#cfd9e4", night: "#263649", metal: 0.08, rough: 0.88 },
  bodyPrimary: { light: "#dce5ee", night: "#2c3e53", metal: 0.22, rough: 0.68 },
  bodySecondary: { light: "#cad6e3", night: "#364b63", metal: 0.28, rough: 0.64 },
  metal: { light: "#7e94aa", night: "#506882", metal: 0.45, rough: 0.56 },
  shadow: { light: "#5c7186", night: "#1e2c3d", metal: 0.38, rough: 0.66 },
  duct: { light: "#a8b9ca", night: "#415770", metal: 0.34, rough: 0.58 },
  steel: { light: "#d5dfe8", night: "#90a6bc", metal: 0.78, rough: 0.28, machined: true },
  edge: { light: "#eef3f8", night: "#b3c6d9", metal: 0.82, rough: 0.24, machined: true },
  copper: { light: "#c48c62", night: "#cf9568", metal: 0.58, rough: 0.4 },
  safety: { light: "#cbb089", night: "#b99868", metal: 0.35, rough: 0.55 },
  coolingHeader: { light: "#8eb5d4", night: "#4c7ba3", metal: 0.4, rough: 0.48 },
  aisleLine: { light: "#b9cadb", night: "#39506a", metal: 0.1, rough: 0.85 },
};

export function createSteelScene(host: HTMLElement, screenMode: boolean, pick: (code: string) => void) {
  let isNight = document.documentElement.classList.contains("dark");
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);
  const refreshShadows = () => {
    renderer.shadowMap.needsUpdate = true;
  };

  const scene = new T.Scene();
  const environment = new RoomEnvironment();
  const generator = new T.PMREMGenerator(renderer);
  const lighting = generator.fromScene(environment, 0.04);
  scene.environment = lighting.texture;
  scene.environmentIntensity = 0.58;
  environment.dispose();
  generator.dispose();

  const resolveSky = (night: boolean) => (night ? (screenMode ? 0x2c3b4c : 0x141d29) : 0xeef2f6);
  const initialSky = resolveSky(isNight);
  scene.background = new T.Color(initialSky);
  scene.fog = new T.Fog(initialSky, 116, 205);

  const camera = new T.OrthographicCamera(-55, 55, 30, -30, 0.1, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minZoom = 0.55;
  controls.maxZoom = 5;
  controls.maxPolarAngle = Math.PI * 0.465;
  controls.minPolarAngle = 0.04;
  controls.target.set(0, 3.6, 0);
  camera.position.set(34, 54, 88);
  controls.update();

  // Architectural studio illumination + clerestory fill + hearth glow lights
  const hemi = new T.HemisphereLight(0xf4f8ff, 0xcad5e2, 1.05);
  const sun = new T.DirectionalLight(0xfff5e8, 2.55);
  sun.position.set(-28, 66, 26);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 52, bottom: -52, near: 1, far: 210 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.1;

  const clerestoryFill = new T.DirectionalLight(0x9ec8ff, 0);
  clerestoryFill.position.set(16, 48, -36);
  scene.add(hemi, sun, clerestoryFill);

  const core = new T.Group(),
    fixed = new T.Group(),
    highlight = new T.Group(),
    hall = new T.Group(),
    roofCanopy = new T.Group(),
    transfer = new T.Group(),
    dynamicGroup = new T.Group();
  scene.add(core, fixed, highlight, hall, roofCanopy, transfer, dynamicGroup);

  const finishes = createMetalFinishes();
  const floor = createShopFloor(isNight, screenMode);
  scene.add(floor.mesh);

  const housing = castHousing(),
    volute = fanCase();
  const ring = new T.TorusGeometry(1, 0.035, 6, 36);
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    roundGeo = new T.CylinderGeometry(0.5, 0.5, 1, 24);

  const materials = new Map<string, T.MeshStandardMaterial>();
  function mat(keyOrColor: string) {
    let m = materials.get(keyOrColor);
    if (!m) {
      const token = paletteTokens[keyOrColor];
      const hex = token ? (isNight ? token.night : token.light) : keyOrColor;
      const machined = Boolean(token?.machined);
      m = new T.MeshStandardMaterial({
        color: hex,
        metalness: token?.metal ?? 0.35,
        roughness: token?.rough ?? 0.65,
        map: machined ? finishes.turned : finishes.painted,
        bumpMap: machined ? finishes.turned : finishes.painted,
        bumpScale: machined ? 0.008 : 0.015,
      });
      materials.set(keyOrColor, m);
    }
    return m;
  }

  // Dedicated luminous & translucent materials
  const hotMat = new T.MeshStandardMaterial({
    color: "#ff7b29",
    emissive: new T.Color("#ff5912"),
    emissiveIntensity: isNight ? 1.35 : 0.92,
    roughness: 0.32,
    metalness: 0.12,
  });
  const glassMat = new T.MeshStandardMaterial({
    color: isNight ? "#7ab4ef" : "#d8e9f8",
    emissive: new T.Color(isNight ? "#3a72b0" : "#000000"),
    emissiveIntensity: isNight ? 0.42 : 0,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: isNight ? 0.36 : 0.42,
  });
  const waterVeilMat = new T.MeshStandardMaterial({
    color: "#6bc2f2",
    emissive: new T.Color("#3898d8"),
    emissiveIntensity: isNight ? 0.55 : 0.25,
    roughness: 0.18,
    metalness: 0.05,
    transparent: true,
    opacity: 0.28,
  });

  function part(parent: T.Group, geo: T.BufferGeometry, size: Position, pos: Position, color: string, customMat?: T.Material) {
    const mesh = new T.Mesh(geo, customMat ?? mat(color));
    mesh.scale.set(...size);
    mesh.position.set(...pos);
    mesh.castShadow = !customMat && size[1] > 0.35;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  const box = (g: T.Group, s: Position, p: Position, c: string) => part(g, boxGeo, s, p, c);
  const cylinder = (g: T.Group, d: number, h: number, p: Position, c: string, axis: "x" | "y" | "z" = "y") => {
    const m = part(g, roundGeo, [d, h, d], p, c);
    if (axis === "x") m.rotation.z = Math.PI / 2;
    if (axis === "z") m.rotation.x = Math.PI / 2;
    return m;
  };
  function pipe(g: T.Group, from: Position, to: Position, d: number, c: string) {
    const a = new T.Vector3(...from),
      b = new T.Vector3(...to),
      delta = b.clone().sub(a);
    const piece = cylinder(g, d, delta.length(), [0, 0, 0], c);
    piece.position.copy(a).lerp(b, 0.5);
    piece.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  }

  function batch(group: T.Group) {
    const bins = new Map<string, T.Mesh[]>();
    for (const mesh of [...group.children]) {
      if (!(mesh instanceof T.Mesh)) continue;
      const key = mesh.geometry.uuid + mesh.material.uuid;
      const bin = bins.get(key) ?? [];
      bin.push(mesh);
      bins.set(key, bin);
    }
    for (const bin of bins.values()) {
      if (bin.length < 2) continue;
      const first = bin[0],
        merged = new T.InstancedMesh(first.geometry, first.material, bin.length);
      merged.castShadow = bin.some((mesh) => mesh.castShadow);
      merged.receiveShadow = true;
      bin.forEach((mesh, index) => {
        mesh.updateMatrix();
        merged.setMatrixAt(index, mesh.matrix);
        group.remove(mesh);
      });
      merged.computeBoundingSphere();
      group.add(merged);
    }
  }
  function releaseBatches(group: T.Group) {
    group.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
    });
  }

  // Build cutaway hall + clerestory glazing panes
  buildWorkshop(hall, roofCanopy, { box, pipe });
  part(hall, boxGeo, [105.2, 2.9, 0.1], [0, 9.6, -22.12], "", glassMat);
  part(roofCanopy, boxGeo, [105.0, 1.15, 0.08], [0, 15.22, -8.0], "", glassMat);
  batch(hall);
  batch(roofCanopy);

  // Architectural plinth pad under the rolling line + crisp bay tick marks
  box(fixed, [94, 0.09, 36], [-2, -0.035, 0], "padBase");
  for (const z of [-18, 18]) box(fixed, [94.2, 0.13, 0.18], [-2, -0.015, z], "padCurb");
  for (const x of [-49, 45]) box(fixed, [0.18, 0.13, 36.2], [x, -0.015, 0], "padCurb");
  for (const z of [7.6, 8.05]) box(fixed, [74, 0.025, 0.075], [8, 0.02, z], "aisleLine");
  box(fixed, [82, 0.06, 0.36], [2, 0.02, -6.2], "padCurb");
  for (const x of [-34, -17, 0, 17, 34]) {
    box(fixed, [0.08, 0.025, 3.2], [x, 0.02, 13.4], "aisleLine");
  }
  batch(fixed);

  function motor(g: T.Group, x: number, z: number) {
    box(g, [3, 0.5, 2], [x, 0.8, z], "shadow");
    cylinder(g, 1.55, 2.4, [x, 1.85, z], "duct", "x");
    for (let i = -0.85; i < 1; i += 0.34) cylinder(g, 1.72, 0.085, [x + i, 1.85, z], "metal", "x");
    cylinder(g, 1.25, 0.45, [x + 1.36, 1.85, z], "edge", "x");
    box(g, [0.85, 0.45, 0.7], [x, 2.75, z], "shadow");
  }

  function rollers(g: T.Group, length: number, offset = 0) {
    for (let x = -length / 2 + 1.1; x < length / 2; x += 4.3) {
      for (const z of [-1.53, 1.53]) box(g, [0.45, 0.89, 0.52], [x + offset, 0.47, z], "shadow");
      box(g, [0.69, 0.12, 4.15], [x + offset, 0.1, 0], "footing");
    }
    for (const z of [-1.7, 1.7]) box(g, [length, 0.68, 0.34], [offset, 1.05, z], "metal");
    for (let x = -length / 2 + 0.5; x < length / 2; x += 1.35) {
      cylinder(g, 0.8, 3.6, [x + offset, 1.6, 0], "steel", "z");
    }
  }

  function furnace(g: T.Group) {
    box(g, [14.6, 0.6, 7.95], [0, 0.29, 0], "footing");
    box(g, [14.3, 0.82, 7.57], [0, 0.98, 0], "bodySecondary");
    box(g, [14, 4.4, 7.3], [0, 3.32, 0], "bodyPrimary");
    box(g, [14.35, 0.26, 7.62], [0, 5.63, 0], "metal");
    for (const side of [-1, 1]) {
      const slope = box(g, [14.32, 0.24, 2.6], [0, 6.04, side * 2.52], "bodySecondary");
      slope.rotation.x = side * 0.3;
    }
    box(g, [14.35, 0.26, 2.65], [0, 6.42, 0], "duct");
    for (const x of [-5.7, -3.4, -1.1, 1.2, 3.5, 5.7]) {
      box(g, [1.96, 1.27, 0.14], [x, 3.7, 3.72], "bodySecondary");
      cylinder(g, 0.54, 0.22, [x, 3.73, 3.9], "metal", "z");
      pipe(g, [x, 2.05, 4.13], [x, 3.7, 4.13], 0.16, "copper");
    }
    cylinder(g, 0.32, 13.3, [0, 2.1, 4.13], "copper", "x");
    for (const x of [-6, -3, 0, 3, 6]) {
      box(g, [0.26, 4.8, 7.65], [x, 3.3, 0], "metal");
      box(g, [0.95, 0.78, 0.58], [x, 1.1, 3.95], "copper");
    }
    for (const x of [-7.1, 7.1]) {
      box(g, [0.35, 2.5, 4.8], [x, 2.25, 0], "shadow");
      part(g, boxGeo, [0.42, 0.86, 4.1], [x, 1.72, 0], "", hotMat);
    }
    cylinder(g, 1.42, 4.1, [-4, 8, 0], "duct");
    cylinder(g, 1.68, 0.38, [-4, 10, 0], "metal");
    cylinder(g, 1.08, 2.6, [3, 7.55, 0], "metal");
    pipe(g, [3, 8.85, 0], [3, 8.85, -3.3], 1.04, "duct");
    pipe(g, [3, 8.85, -3.3], [3, 7.5, -4.5], 1.04, "duct");
    for (const z of [-1, -2.9]) cylinder(g, 1.2, 0.13, [3, 8.85, z], "edge", "z");
    rollers(g, 4.4, 9.1);
    // Glowing slab emerging at furnace discharge table
    part(g, boxGeo, [5.1, 0.18, 2.2], [8.35, 2.09, 0], "", hotMat);
    box(g, [14.8, 0.26, 1.42], [0, 2.1, 4.3], "metal");
    for (let x = -6.9; x <= 7; x += 2.3) cylinder(g, 0.09, 1.36, [x, 2.9, 4.92], "safety");
    for (const h of [2.74, 3.54]) cylinder(g, 0.11, 14, [0, h, 4.92], "safety", "x");
    cylinder(g, 0.78, 12.8, [0, 5.1, -3.95], "duct", "x");
    for (const x of [-5, -2, 1, 4]) {
      cylinder(g, 1.0, 0.2, [x, 5.1, -3.95], "edge", "x");
      pipe(g, [x, 5, -3.95], [x, 3.5, -3.95], 0.38, "duct");
      cylinder(g, 0.82, 0.4, [x, 3.5, -3.74], "copper", "z");
    }
  }

  function guardRail(g: T.Group, x0: number, x1: number, z: number, deckY: number) {
    box(g, [x1 - x0, 0.18, 1.32], [(x0 + x1) / 2, deckY, z - 0.46], "metal");
    for (let x = x0; x <= x1 + 0.01; x += 2) pipe(g, [x, deckY, z], [x, deckY + 1.15, z], 0.08, "safety");
    for (const h of [0.58, 1.14]) pipe(g, [x0, deckY + h, z], [x1, deckY + h, z], 0.08, "safety");
  }

  function flangeBolts(g: T.Group, x: number, y: number, z: number) {
    cylinder(g, 0.92, 0.15, [x, y, z], "metal", "z");
    cylinder(g, 0.64, 0.2, [x, y, z + 0.05], "steel", "z");
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      cylinder(g, 0.12, 0.17, [x + 0.39 * Math.cos(a), y + 0.39 * Math.sin(a), z + 0.08], "edge", "z");
    }
  }

  function mill(g: T.Group, finishing: boolean) {
    rollers(g, 12);
    box(g, [13, 0.42, 8.4], [0, 0.22, 0], "footing");
    const centers = finishing ? [-4, 0, 4] : [-3, 3];
    for (const x of centers) {
      for (const side of [-1, 1]) {
        const z = side * 2.9;
        part(
          g,
          housing,
          [finishing ? 0.91 : 1.12, finishing ? 0.95 : 1.07, 1],
          [x, 0.5, z - 0.45],
          finishing ? "bodyPrimary" : "bodySecondary",
        );
        for (const y of [1.75, 3.15, 4.73]) {
          box(g, [1.48, 0.88, 0.94], [x, y, z], "duct");
          if (side > 0) flangeBolts(g, x, y, z + 0.64);
          else cylinder(g, 0.76, 0.22, [x, y, z - 0.62], "steel", "z");
        }
        cylinder(g, 0.94, 1.2, [x, 7.56, z], "bodySecondary");
        cylinder(g, 1.14, 0.18, [x, 8.24, z], "edge");
        cylinder(g, 0.42, 0.54, [x, 8.6, z], "metal");
      }
      box(g, [1.08, 0.46, 6.58], [x, 6.24, 0], "metal");
      for (const [y, r] of [
        [1.75, 1.3],
        [3.15, 1.13],
        [4.73, 1.77],
      ] as const) {
        cylinder(g, r, 5.1, [x, y, 0], "steel", "z");
      }
      for (const offset of [-0.92, 0.92]) {
        pipe(g, [x + offset, 1.33, 3.52], [x + offset, 4.61, 3.52], 0.11, "copper");
        pipe(g, [x + offset, 4.61, 3.52], [x + offset, 4.61, 2.82], 0.11, "copper");
      }
      cylinder(g, 0.58, 1.42, [x, 3.1, -3.92], "steel", "z");
      cylinder(g, 0.84, 1.28, [x, 3.1, -5.1], "metal", "z");
      box(g, [1.6, 2.38, 1.36], [x, 2.37, -5.82], "bodySecondary");
      box(g, [1.84, 0.34, 1.7], [x, 1.13, -5.82], "footing");
    }
    guardRail(g, -5.7, 4.3, 4.78, 2.7);
    motor(g, 0, -7.25);
  }

  const fanRotors = new Map<string, T.Group>();
  function fan(g: T.Group, code: string) {
    box(g, [5.7, 0.52, 5.25], [0, 0.26, -0.52], "footing");
    part(g, volute, [1, 1, 1], [0, 2.87, -1.13], "bodyPrimary");
    cylinder(g, 3.56, 0.3, [0, 2.89, 1.16], "shadow", "z");
    for (const r of [0.5, 0.95, 1.42]) part(g, ring, [r, r, 1], [0, 2.89, 1.35], "steel");
    cylinder(g, 2.16, 3.5, [0, 2, -3], "duct", "z");
    for (const x of [-1.4, 1.4]) box(g, [0.48, 1.38, 2], [x, 1.15, 0], "metal");
    for (let z = -4.4; z < -2; z += 0.42) cylinder(g, 2.46, 0.12, [0, 2, z], "bodySecondary", "z");
    box(g, [2.05, 0.34, 2.3], [1.55, 5.95, 0], "metal");

    // Live rotating impeller assembly (not batched so it spins smoothly)
    const rotor = new T.Group();
    rotor.position.set(0, 2.89, 1.4);
    for (let i = 0; i < 8; i++) {
      const blade = new T.Mesh(boxGeo, mat("edge"));
      blade.scale.set(1.52, 0.18, 0.06);
      const a = (i * Math.PI) / 4;
      blade.position.set(0.76 * Math.cos(a), 0.76 * Math.sin(a), 0);
      blade.rotation.z = a + 0.22;
      rotor.add(blade);
    }
    const hub = new T.Mesh(roundGeo, mat("copper"));
    hub.scale.set(0.68, 0.36, 0.68);
    hub.rotation.x = Math.PI / 2;
    rotor.add(hub);
    return { rotor, code };
  }

  function cooling(g: T.Group) {
    box(g, [11, 0.42, 9.5], [0, 0.2, 1.05], "footing");
    rollers(g, 10);
    for (let x = -4; x <= 4; x += 2) {
      for (const z of [-2, 2]) cylinder(g, 0.4, 3, [x, 2.25, z], "steel");
      cylinder(g, 0.46, 4.5, [x, 3.8, 0], "coolingHeader", "z");
    }
    // Translucent laminar water-spray curtain
    part(g, boxGeo, [8.4, 1.55, 2.1], [0, 2.88, 0], "", waterVeilMat);
    cylinder(g, 1.62, 7, [0, 1.7, 3.3], "coolingHeader", "x");
    cylinder(g, 2.2, 2.6, [3.3, 1.7, 3.3], "bodySecondary", "x");
    cylinder(g, 0.78, 9, [0, 4, -2.05], "duct", "x");
    for (const x of [-4, -2, 0, 2, 4]) {
      for (const z of [-1, 0, 1]) cylinder(g, 0.25, 0.48, [x, 3.45, z], "copper");
      cylinder(g, 0.98, 0.2, [x, 4, -2.05], "edge", "x");
    }
    motor(g, -0.5, 4.1);
  }

  function descalingPump(g: T.Group) {
    box(g, [8, 0.38, 5.6], [0, 0.18, 0], "footing");
    for (const z of [-1.3, 1.3]) {
      motor(g, 1.6, z);
      cylinder(g, 1.88, 1.55, [-0.78, 1.7, z], "coolingHeader", "x");
      cylinder(g, 2.02, 0.18, [-1.5, 1.7, z], "edge", "x");
      cylinder(g, 0.75, 1.65, [-1.1, 2.95, z], "coolingHeader");
      pipe(g, [-1.1, 3.75, z], [-2.7, 3.75, z], 0.62, "steel");
    }
    cylinder(g, 0.83, 3.8, [-2.7, 3.75, 0], "coolingHeader", "z");
  }

  function hydraulicStation(g: T.Group) {
    box(g, [7.8, 0.38, 5.3], [0, 0.18, 0], "footing");
    box(g, [4.6, 1.1, 3.3], [-0.75, 0.92, 0], "bodySecondary");
    box(g, [4.85, 0.24, 3.55], [-0.75, 1.49, 0], "steel");
    motor(g, -0.8, 0);
    box(g, [1.35, 3.1, 1.9], [2.6, 1.92, -0.65], "bodyPrimary");
    box(g, [0.76, 0.58, 0.06], [2.6, 2.53, 0.33], "shadow");
    for (const x of [-2.4, -1.4]) {
      cylinder(g, 0.54, 2.45, [x, 2.64, -1.05], "bodySecondary");
      pipe(g, [x, 3.65, -1.05], [x, 3.65, 0.95], 0.17, "copper");
    }
  }

  // Animated glowing steel slabs travelling along the main rolling spine
  interface SlabRunner {
    mesh: T.Mesh;
    mat: T.MeshStandardMaterial;
    glow: T.PointLight;
    offset: number;
  }
  const slabs: SlabRunner[] = [0, 0.52].map((offset) => {
    const slabMat = new T.MeshStandardMaterial({
      color: "#ff7d2e",
      emissive: new T.Color("#ff5912"),
      emissiveIntensity: 1.25,
      roughness: 0.28,
      metalness: 0.18,
    });
    const mesh = new T.Mesh(boxGeo, slabMat);
    mesh.position.set(-20, 2.08, 0);
    const glow = new T.PointLight(0xff7426, isNight ? 5.5 : 2.6, 14, 1.8);
    glow.position.set(0, 1.2, 0);
    mesh.add(glow);
    dynamicGroup.add(mesh);
    return { mesh, mat: slabMat, glow, offset };
  });

  // Warm furnace hearth point lights
  const hearthLights = new Map<string, T.PointLight>();
  for (const [id, [fx, fz]] of [
    ["RHF-01", stations["RHF-01"]],
    ["RHF-02", stations["RHF-02"]],
  ] as const) {
    const light = new T.PointLight(0xff7828, isNight ? 11 : 4.8, 22, 1.6);
    light.position.set(fx + 8.2, 2.8, fz);
    dynamicGroup.add(light);
    hearthLights.set(id, light);
  }

  const hotColor = new T.Color("#ff7424");
  const warmColor = new T.Color("#f09542");
  const coolColor = new T.Color("#58a8dc");
  const hotEmissive = new T.Color("#ff4f0f");
  const coolEmissive = new T.Color("#2272a8");
  const scratchColor = new T.Color();
  const scratchEmissive = new T.Color();

  let hasRollingLine = false;
  let deviceSnapshots = new Map<string, Device>();
  let timelinePhase = 0;

  function updateSlabs(elapsedSec: number) {
    for (const runner of slabs) {
      runner.mesh.visible = hasRollingLine;
      if (!hasRollingLine) continue;
      const u = (elapsedSec * 0.085 + timelinePhase + runner.offset) % 1;
      const x = -22 + u * 60; // -22 (RLT entry) -> +38 (CLP exit)
      // Elongate & thin strip progressively through RM-01 (x=3) and FM-01 (x=17)
      const rolled = T.MathUtils.smoothstep(x, -2, 22);
      const length = T.MathUtils.lerp(5.2, 9.6, rolled);
      const thickness = T.MathUtils.lerp(0.22, 0.09, rolled);
      runner.mesh.scale.set(length, thickness, T.MathUtils.lerp(1.95, 1.68, rolled));
      runner.mesh.position.set(x, 2.06, 0);

      // Thermal cooling curve: incandescent orange -> amber -> quenched blue under CLP-01
      if (x < 19) {
        const t = T.MathUtils.smoothstep(x, -18, 19);
        scratchColor.copy(hotColor).lerp(warmColor, t * 0.65);
        scratchEmissive.copy(hotEmissive).lerp(warmColor, t * 0.45);
        runner.mat.emissiveIntensity = (isNight ? 1.45 : 1.0) * (1 - t * 0.22);
        runner.glow.color.setHex(0xff7828);
      } else {
        const q = T.MathUtils.smoothstep(x, 21, 35);
        scratchColor.copy(warmColor).lerp(coolColor, q);
        scratchEmissive.copy(hotEmissive).lerp(coolEmissive, q);
        runner.mat.emissiveIntensity = T.MathUtils.lerp(isNight ? 1.15 : 0.78, isNight ? 0.55 : 0.3, q);
        runner.glow.color.copy(scratchColor);
      }
      runner.mat.color.copy(scratchColor);
      runner.mat.emissive.copy(scratchEmissive);

      // Smooth fade-in at furnace transfer and fade-out at coiler exit
      const edgeFade = Math.min(T.MathUtils.smoothstep(u, 0, 0.08), 1 - T.MathUtils.smoothstep(u, 0.9, 1));
      runner.glow.intensity = (isNight ? 5.8 : 2.4) * edgeFade;
      runner.mesh.visible = edgeFade > 0.02;
    }
  }

  const groups = new Map<string, T.Group>();
  const labels = new Map<string, HTMLButtonElement>();
  const labelCache = new Map<string, string>();
  const beacon = new Map<string, T.Mesh>();
  const beaconMats = new Map<string, T.MeshStandardMaterial>();
  for (const [key, hex] of Object.entries({
    normal: "#2fb386",
    warning: "#f0a03b",
    critical: "#f25a4b",
    missing: "#8a99a8",
  })) {
    beaconMats.set(
      key,
      new T.MeshStandardMaterial({
        color: hex,
        emissive: new T.Color(hex),
        emissiveIntensity: key === "missing" ? 0.1 : 0.75,
        roughness: 0.25,
      }),
    );
  }

  let signature = "",
    selected = "",
    hovered = "",
    view: CameraView = "line",
    disposed = false,
    structureEnabled = true;

  const projected = new T.Vector3();

  function syncLabels() {
    const occupied: { x: number; y: number }[] = [];
    const width = host.clientWidth,
      height = host.clientHeight;
    if (!width || !height) return;
    const focusCode = hovered || selected;
    const coupled = focusCode ? new Set([focusCode, ...(coupledPeers[focusCode] ?? [])]) : undefined;
    const ordered = [...groups.entries()].sort(
      ([a], [b]) => Number(b === focusCode || b === selected) - Number(a === focusCode || a === selected),
    );
    for (const [id, g] of ordered) {
      const label = labels.get(id);
      if (!label) continue;
      projected.copy(g.position);
      const auxiliary = id === "HPP-01" || id === "HYD-01";
      projected.y = id.startsWith("RHF") ? 10.6 : auxiliary ? 5.6 : 6.8;
      projected.project(camera);
      const x = Math.round(((projected.x + 1) * width) / 2 * 2) / 2;
      const y = Math.round(((1 - projected.y) * height) / 2 * 2) / 2 - 6;
      const active = id === selected;
      const isFocus = id === focusCode;
      const crowded = occupied.some((p) => Math.abs(x - p.x) < 76 && Math.abs(y - p.y) < 28);
      const hide = x < 32 || x > width - 32 || y < 22 || y > height - 14 || (!active && !isFocus && (width < 390 || crowded));
      label.hidden = hide;
      label.classList.toggle("selected", active);
      label.classList.toggle("coupled", Boolean(coupled && !active && coupled.has(id)));
      label.classList.toggle("dimmed", Boolean(coupled && !coupled.has(id)));
      if (!hide) {
        const transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
        if (labelCache.get(id) !== transform) {
          label.style.transform = transform;
          labelCache.set(id, transform);
        }
        occupied.push({ x, y });
      }
    }
  }

  function renderFrame() {
    if (disposed) return;
    const openRear = camera.position.z >= controls.target.z - 5;
    hall.visible = structureEnabled && openRear;
    roofCanopy.visible = structureEnabled && openRear && view !== "device" && camera.zoom < 1.95;
    renderer.render(scene, camera);
    syncLabels();
  }

  // Low-power animation loop: full refresh while orbiting, throttled ~30fps when idle, 0% when offscreen
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let inViewport = true;
  let interacting = false;
  let lastOrbitEnd = 0;
  let lastRenderMs = 0;
  let rafId = 0;
  let lastTick = performance.now();
  let elapsed = 0;

  function tick(now: number) {
    rafId = 0;
    if (disposed || !inViewport || document.hidden || reducedMotion.matches) return;
    const activeCamera = interacting || cameraAnimation !== 0 || now - lastOrbitEnd < 480;
    if (!activeCamera && now - lastRenderMs < 32) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    lastRenderMs = now;
    const dt = Math.min(0.08, Math.max(0.001, (now - lastTick) / 1000));
    lastTick = now;
    elapsed += dt;

    controls.update();
    updateSlabs(elapsed);

    // Spin fan impellers proportional to live RPM
    for (const [code, rotor] of fanRotors) {
      const dev = deviceSnapshots.get(code);
      const rpm = dev?.latest.rpm ?? 1400;
      const radPerSec = T.MathUtils.clamp((rpm / 1450) * 5.2, 0.9, 7.2);
      rotor.rotation.z -= radPerSec * dt;
    }

    // Gentle hearth glow breathing (amplified if furnace is critical)
    for (const [id, light] of hearthLights) {
      const dev = deviceSnapshots.get(id);
      const present = groups.has(id);
      light.visible = present;
      if (!present) continue;
      const crit = dev?.status === "critical";
      const base = isNight ? (crit ? 14.5 : 10.5) : crit ? 6.8 : 4.5;
      const wave = Math.sin(elapsed * (crit ? 3.8 : 1.8) + (id === "RHF-01" ? 0 : 1.7));
      light.intensity = base * (1 + wave * (crit ? 0.16 : 0.07));
    }

    renderFrame();
    rafId = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (disposed) return;
    if (reducedMotion.matches || !inViewport || document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      updateSlabs(2.4);
      renderFrame();
      return;
    }
    if (!rafId) {
      lastTick = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  const intersection = new IntersectionObserver(
    (entries) => {
      inViewport = entries.some((e) => e.isIntersecting);
      ensureLoop();
    },
    { threshold: 0.02 },
  );
  intersection.observe(host);
  const onVisibility = () => ensureLoop();
  document.addEventListener("visibilitychange", onVisibility);

  function size() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    const half = Math.max(22, 49 / aspect);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    renderFrame();
  }

  let cameraAnimation = 0;
  function stopCamera() {
    cancelAnimationFrame(cameraAnimation);
    cameraAnimation = 0;
  }
  const onControlStart = () => {
    interacting = true;
    stopCamera();
  };
  const onControlEnd = () => {
    interacting = false;
    lastOrbitEnd = performance.now();
  };
  controls.addEventListener("start", onControlStart);
  controls.addEventListener("end", onControlEnd);

  function frame(next: CameraView, animate = false, intro = false) {
    stopCamera();
    view = next;
    const station = next === "device" || groups.size === 1 ? groups.get(selected) : undefined;
    const target = station ? station.position.clone() : new T.Vector3(-1, 0, 0);
    target.y = station ? 3.6 : 3.6;
    const destination = target
      .clone()
      .add(next === "top" ? new T.Vector3(0, 102, 0.1) : new T.Vector3(31, 46, 86));
    const zoom = station ? 2.55 : 1.04;

    if (intro && !reducedMotion.matches) {
      controls.target.set(-4, 5.5, 0);
      camera.position.set(48, 72, 104);
      camera.zoom = 0.86;
      camera.updateProjectionMatrix();
    }

    const startTarget = controls.target.clone();
    const startCamera = camera.position.clone();
    const startZoom = camera.zoom;
    const duration = (animate || intro) && !reducedMotion.matches ? (intro ? 680 : 380) : 0;
    const start = performance.now();

    function step(now: number) {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const eased = 1 - (1 - t) ** 3;
      controls.target.lerpVectors(startTarget, target, eased);
      camera.position.lerpVectors(startCamera, destination, eased);
      camera.zoom = T.MathUtils.lerp(startZoom, zoom, eased);
      camera.updateProjectionMatrix();
      controls.update();
      renderFrame();
      if (t < 1) cameraAnimation = requestAnimationFrame(step);
    }
    step(start);
  }

  const highlightMat = new T.MeshStandardMaterial({
    color: "#4d82ab",
    emissive: new T.Color("#3b6284"),
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });

  function rebuildHighlight() {
    highlight.clear();
    const focusCode = hovered || selected;
    const origin = groups.get(selected);
    if (origin) {
      const bracket = new T.Group();
      bracket.position.copy(origin.position);
      const width = selected.startsWith("RHF") ? 21 : 13.6;
      for (const s of [-1, 1]) {
        for (const z of [-1, 1]) {
          part(bracket, boxGeo, [2.1, 0.05, 0.14], [s * (width / 2 - 1.05), 0.03, z * 5.05], "", highlightMat);
          part(bracket, boxGeo, [0.14, 0.05, 2.1], [(s * width) / 2, 0.03, z * 4.08], "", highlightMat);
        }
      }
      highlight.add(bracket);
    }

    // Subtle luminous coupling trace between active device and its process neighbors
    if (focusCode && groups.has(focusCode)) {
      const fromPos = groups.get(focusCode)!.position;
      for (const peer of coupledPeers[focusCode] ?? []) {
        const peerGroup = groups.get(peer);
        if (!peerGroup) continue;
        const a = new T.Vector3(fromPos.x, 0.14, fromPos.z);
        const b = new T.Vector3(peerGroup.position.x, 0.14, peerGroup.position.z);
        const delta = b.clone().sub(a);
        const beam = new T.Mesh(roundGeo, highlightMat);
        beam.scale.set(0.16, delta.length(), 0.16);
        beam.position.copy(a).lerp(b, 0.5);
        beam.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
        highlight.add(beam);
      }
    }
  }

  let didIntro = false;
  function update(devices: Device[], code: string) {
    deviceSnapshots = new Map(devices.map((d) => [d.code, d]));
    const firstUpdated = devices[0]?.updatedAt ? Date.parse(devices[0].updatedAt) : NaN;
    if (Number.isFinite(firstUpdated)) {
      timelinePhase = ((firstUpdated / (5 * 60 * 1000)) * 0.09) % 1;
    }

    const id = devices.map((d) => d.code).join(",");
    const rebuilt = id !== signature;
    if (rebuilt) {
      signature = id;
      releaseBatches(core);
      core.clear();
      groups.clear();
      fanRotors.clear();
      beacon.clear();
      labels.forEach((l) => l.remove());
      labels.clear();
      labelCache.clear();

      for (const d of devices) {
        const pos = stations[d.code];
        if (!pos) continue;
        const g = new T.Group();
        g.position.set(pos[0], 0, pos[1]);
        g.userData.code = d.code;
        core.add(g);
        groups.set(d.code, g);

        const furnaceType = d.code.startsWith("RHF");
        let fanRotorInfo: { rotor: T.Group; code: string } | undefined;
        if (furnaceType) furnace(g);
        else if (d.code.startsWith("IDF")) fanRotorInfo = fan(g, d.code);
        else if (d.code === "HPP-01") descalingPump(g);
        else if (d.code === "HYD-01") hydraulicStation(g);
        else if (d.code.startsWith("CLP")) cooling(g);
        else if (d.code.startsWith("RLT")) rollers(g, 16);
        else mill(g, d.code.startsWith("FM"));

        batch(g);
        if (fanRotorInfo) {
          g.add(fanRotorInfo.rotor);
          fanRotors.set(fanRotorInfo.code, fanRotorInfo.rotor);
        }

        const lampX = furnaceType ? 6.2 : 2.2;
        cylinder(g, 0.11, 1.58, [lampX, 0.82, 4.9], "metal");
        const lamp = new T.Mesh(roundGeo, beaconMats.get("normal")!);
        lamp.scale.set(0.3, 0.34, 0.3);
        lamp.position.set(lampX, 1.8, 4.9);
        g.add(lamp);
        beacon.set(d.code, lamp);

        const label = document.createElement("button");
        label.type = "button";
        label.className = "station-label";
        label.innerHTML = `<span class="pin-code">${d.code}</span><span class="pin-reading"></span>`;
        label.addEventListener("click", (ev) => {
          ev.stopPropagation();
          pick(d.code);
        });
        label.addEventListener("pointerenter", () => {
          hovered = d.code;
          rebuildHighlight();
          renderFrame();
        });
        label.addEventListener("pointerleave", () => {
          if (hovered === d.code) {
            hovered = "";
            rebuildHighlight();
            renderFrame();
          }
        });
        host.appendChild(label);
        labels.set(d.code, label);
      }

      hasRollingLine = ["RLT-01", "RM-01", "FM-01", "CLP-01"].every((c) => groups.has(c));

      releaseBatches(transfer);
      transfer.clear();
      function conveyor(x: number, z: number, length: number) {
        const section = new T.Group();
        section.position.set(x, 0, z);
        rollers(section, length);
        batch(section);
        transfer.add(section);
      }
      for (const [furnaceId, fanId] of [
        ["RHF-01", "IDF-01"],
        ["RHF-02", "IDF-02"],
      ]) {
        const furnaceStation = groups.get(furnaceId),
          fanStation = groups.get(fanId);
        if (!furnaceStation || !fanStation) continue;
        const zi = furnaceStation.position.z - 4.5,
          zj = fanStation.position.z;
        const branch = new T.Group();
        const pts: Position[] = [
          [-30, 7.5, zi],
          [-27.8, 7.5, zi],
          [-25.2, 7.5, zj],
          [-14, 7.5, zj],
          [-12.5, 6.2, zj],
        ];
        for (let k = 1; k < pts.length; k++) pipe(branch, pts[k - 1], pts[k], 0.9, "duct");
        for (const x of [-24, -21, -18, -15]) cylinder(branch, 1.05, 0.13, [x, 7.5, zj], "edge", "x");
        for (const x of [-24, -17.8]) {
          box(branch, [0.34, 7, 0.36], [x, 3.5, zj], "metal");
          box(branch, [1.05, 0.32, 1.05], [x, 0.16, zj], "footing");
        }
        batch(branch);
        transfer.add(branch);
      }
      if (groups.has("RLT-01")) {
        for (const [c, z] of [
          ["RHF-01", -9],
          ["RHF-02", 9],
        ] as const) {
          if (!groups.has(c)) continue;
          const transferBed = new T.Group();
          transferBed.position.set(-20.3, 0, z / 2);
          box(transferBed, [5.8, 0.42, 10.2], [0, 0.28, 0], "footing");
          for (const x of [-2.0, 0, 2.0]) {
            box(transferBed, [0.44, 0.68, 10.4], [x, 1.08, 0], "metal");
            box(transferBed, [0.22, 0.16, 10.5], [x, 1.52, 0], "steel");
          }
          batch(transferBed);
          transfer.add(transferBed);
        }
      }
      if (groups.has("RM-01") && groups.has("FM-01")) conveyor(10, 0, 2.7);
      if (groups.has("FM-01") && groups.has("CLP-01")) conveyor(26, 0, 6.5);
    }

    for (const d of devices) {
      const lamp = beacon.get(d.code),
        label = labels.get(d.code);
      const hasData = Object.keys(d.latest).length > 0;
      const stateKey = hasData ? d.status : "missing";
      const color = { normal: "#2fb386", warning: "#f0a03b", critical: "#f25a4b", missing: "#8a99a8" }[stateKey];
      if (lamp) lamp.material = beaconMats.get(stateKey)!;
      if (label) {
        label.style.setProperty("--lamp", color);
        label.title = `${d.name} · ${hasData ? statusText[d.status] : "无采样"}`;
        const primary = d.metrics[0];
        const val = primary ? d.latest[primary.key] : undefined;
        const readingEl = label.querySelector(".pin-reading");
        if (readingEl) {
          readingEl.textContent = primary && Number.isFinite(val) ? `${formatValue(val!)} ${primary.unit}` : "";
        }
      }
    }

    const changed = code !== selected;
    selected = code;
    if (changed || rebuilt) rebuildHighlight();

    if (rebuilt) {
      refreshShadows();
      const intro = !didIntro;
      didIntro = true;
      frame(view, false, intro);
    } else if (changed && view === "device") {
      frame(view, true, false);
    } else {
      updateSlabs(elapsed);
      renderFrame();
    }
    ensureLoop();
  }

  function applyLightingAndMaterials(night: boolean) {
    isNight = night;
    const skyColor = resolveSky(night);
    (scene.background as T.Color).setHex(skyColor);
    (scene.fog as T.Fog).color.setHex(skyColor);
    renderer.toneMappingExposure = night ? 1.08 : 1.06;

    for (const [key, m] of materials) {
      const token = paletteTokens[key];
      if (token) m.color.set(night ? token.night : token.light);
    }
    hotMat.emissiveIntensity = night ? 1.38 : 0.92;
    glassMat.color.set(night ? "#7ab4ef" : "#d8e9f8");
    glassMat.emissive.set(night ? "#3a72b0" : "#000000");
    glassMat.emissiveIntensity = night ? 0.45 : 0;
    glassMat.opacity = night ? 0.38 : 0.42;
    waterVeilMat.emissiveIntensity = night ? 0.58 : 0.25;
    highlightMat.color.set(night ? "#82b7e6" : "#3b6284");
    highlightMat.emissive.set(night ? "#4d85b8" : "#3b6284");
    highlightMat.emissiveIntensity = night ? 0.65 : 0.35;

    hemi.color.setHex(night ? 0x8fb8e8 : 0xf5f9ff);
    hemi.groundColor.setHex(night ? (screenMode ? 0x2b3c4e : 0x162231) : 0xcdd8e4);
    hemi.intensity = night ? (screenMode ? 0.79 : 0.62) : 1.06;
    sun.color.setHex(night ? 0xc8def8 : 0xfff5e8);
    sun.intensity = night ? (screenMode ? 1.7 : 1.45) : 2.55;
    clerestoryFill.intensity = night ? 0.85 : 0.18;

    floor.setNight(night);
    refreshShadows();
    updateSlabs(elapsed);
    renderFrame();
  }

  applyLightingAndMaterials(isNight);

  const ray = new T.Raycaster();
  let pressed = [0, 0];
  const down = (e: PointerEvent) => {
    pressed = [e.clientX, e.clientY];
  };
  const up = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      ),
      camera,
    );
    let obj: T.Object3D | null = ray.intersectObjects(core.children, true)[0]?.object ?? null;
    while (obj && !obj.userData.code) obj = obj.parent;
    if (obj) pick(obj.userData.code);
  };
  const pointerMove = (e: PointerEvent) => {
    if (e.buttons !== 0) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      ),
      camera,
    );
    let obj: T.Object3D | null = ray.intersectObjects(core.children, true)[0]?.object ?? null;
    while (obj && !obj.userData.code) obj = obj.parent;
    const nextHover = obj?.userData.code ?? "";
    if (nextHover !== hovered) {
      hovered = nextHover;
      renderer.domElement.style.cursor = nextHover ? "pointer" : "";
      rebuildHighlight();
      renderFrame();
    }
  };

  renderer.domElement.addEventListener("pointerdown", down);
  renderer.domElement.addEventListener("pointerup", up);
  renderer.domElement.addEventListener("pointermove", pointerMove);
  controls.addEventListener("change", renderFrame);
  const observer = new ResizeObserver(size);
  observer.observe(host);
  size();
  ensureLoop();

  return {
    update,
    frame,
    setNight(night: boolean) {
      applyLightingAndMaterials(night);
    },
    showHall(visible: boolean) {
      structureEnabled = visible;
      refreshShadows();
      renderFrame();
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      controls.removeEventListener("change", renderFrame);
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointerup", up);
      renderer.domElement.removeEventListener("pointermove", pointerMove);
      labels.forEach((l) => l.remove());
      releaseBatches(core);
      releaseBatches(fixed);
      releaseBatches(hall);
      releaseBatches(roofCanopy);
      releaseBatches(transfer);
      lighting.dispose();
      floor.dispose();
      finishes.dispose();
      housing.dispose();
      volute.dispose();
      ring.dispose();
      sun.shadow.dispose();
      boxGeo.dispose();
      roundGeo.dispose();
      hotMat.dispose();
      glassMat.dispose();
      waterVeilMat.dispose();
      highlightMat.dispose();
      slabs.forEach((s) => s.mat.dispose());
      beaconMats.forEach((m) => m.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
