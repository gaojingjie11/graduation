import * as T from "three";
import { slabMotion } from "./slabMotion";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildWorkshop, castHousing, createDeckFinish, createFocusMask, createMetalFinishes, createShopFloor, fanCase, impellerBlade, waterFilm } from "./millWorkshop";
import type { Device } from "../../api/thesis";
import { featuredMetric } from "../thesis/metrics";
import { formatValue, statusText } from "../thesis/format";

type Position = [number, number, number];
export type CameraView = "line" | "wide" | "top" | "device";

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
  padBase: { light: "#c4d2e0", night: "#22344a", metal: 0.04, rough: 0.92 },
  padCurb: { light: "#c6d3e1", night: "#31455b", metal: 0.18, rough: 0.78 },
  footing: { light: "#aebed0", night: "#263649", metal: 0.08, rough: 0.88 },
  roughFrame: { light: "#5f778a", night: "#6987a0", metal: 0.44, rough: 0.49 },
  finishFrame: { light: "#24648a", night: "#3a85af", metal: 0.37, rough: 0.47 },
  heatShield: { light: "#b3825e", night: "#907760", metal: 0.31, rough: 0.63 },
  bodyPrimary: { light: "#aec1d4", night: "#2c3e53", metal: 0.22, rough: 0.68 },
  bodySecondary: { light: "#819bb5", night: "#364b63", metal: 0.28, rough: 0.64 },
  metal: { light: "#7e94aa", night: "#506882", metal: 0.45, rough: 0.56 },
  shadow: { light: "#5c7186", night: "#1e2c3d", metal: 0.38, rough: 0.66 },
  duct: { light: "#91a9c1", night: "#415770", metal: 0.34, rough: 0.58 },
  steel: { light: "#d5dfe8", night: "#90a6bc", metal: 0.78, rough: 0.28, machined: true },
  lowerRoll: { light: "#c3d3e2", night: "#99b5cc", metal: 0.76, rough: 0.32, machined: true },
  upperRoll: { light: "#c3d3e2", night: "#99b5cc", metal: 0.76, rough: 0.32, machined: true },
  edge: { light: "#eef3f8", night: "#b3c6d9", metal: 0.82, rough: 0.24, machined: true },
  copper: { light: "#c48c62", night: "#cf9568", metal: 0.58, rough: 0.4 },
  safety: { light: "#e3ad48", night: "#e7b650", metal: 0.35, rough: 0.55 },
  coolingHeader: { light: "#428a99", night: "#4499a9", metal: 0.4, rough: 0.48 },
  aisleLine: { light: "#b9cadb", night: "#39506a", metal: 0.1, rough: 0.85 },
};

export function createSteelScene(host: HTMLElement, screenMode: boolean, pick: (code: string) => void, onPreview?: (code: string) => void) {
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
  controls.maxZoom = 6;
  controls.maxPolarAngle = Math.PI * 0.465;
  controls.minPolarAngle = 0.04;
  controls.target.set(0, 3.6, 0);
  camera.position.set(34, 54, 88);
  controls.update();

  // Architectural studio illumination + clerestory fill + hearth glow lights
  const hemi = new T.HemisphereLight(0xf4f8ff, 0xcad5e2, 1.05);
  const sun = new T.DirectionalLight(0xfff5e8, 2.55);
  sun.position.set(-32, 52, 28);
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
  const deck = createDeckFinish();
  const vane = impellerBlade();
  const water = waterFilm();
  const curtain = new T.PlaneGeometry(1, 1);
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
      const surface = keyOrColor === "lowerRoll" || keyOrColor === "upperRoll"
        ? finishes[keyOrColor] : machined ? finishes.turned : finishes.painted;
      m = new T.MeshStandardMaterial({
        color: hex,
        metalness: token?.metal ?? 0.35,
        roughness: token?.rough ?? 0.65,
        map: surface,
        bumpMap: surface,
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
    opacity: 0.65,
    alphaMap: water,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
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
  mat("padBase").map = deck.texture;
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

  function rollers(g: T.Group, length: number, offset = 0, stands: number[] = []) {
    for (let x = -length / 2 + 1.1; x < length / 2; x += 4.3) {
      for (const z of [-1.53, 1.53]) box(g, [0.45, 0.89, 0.52], [x + offset, 0.47, z], "shadow");
      box(g, [0.69, 0.12, 4.15], [x + offset, 0.1, 0], "footing");
    }
    for (const z of [-1.7, 1.7]) box(g, [length, 0.68, 0.34], [offset, 1.05, z], "metal");
    for (let x = -length / 2 + 0.5; x < length / 2; x += 1.35) {
      if (stands.some(center => Math.abs(center - x - offset) < 1.05)) continue;
      cylinder(g, 0.8, 3.6, [x + offset, 1.6, 0], "steel", "z");
      for (const side of [-1, 1]) {
        box(g, [0.68, 0.46, 0.24], [x + offset, 1.52, side * 1.82], "roughFrame");
        cylinder(g, 0.35, 0.18, [x + offset, 1.6, side * 1.98], "edge", "z");
      }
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
    // Raised seams follow both slopes of the furnace roof.
    for (const side of [-1, 1]) {
      for (let x = -6; x <= 6; x += 2) {
        const seam = box(g, [0.11, 0.1, 2.56], [x, 6.2, side * 2.55], "metal");
        seam.rotation.x = side * 0.3;
      }
      box(g, [14.32, 0.42, 0.18], [0, 5.28, side * 3.73], "heatShield");
    }
    for (const x of [-5.7, -3.4, -1.1, 1.2, 3.5, 5.7]) {
      box(g, [1.96, 1.27, 0.14], [x, 3.7, 3.72], "heatShield");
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
      part(g, boxGeo, [0.42, 1.16, 4.1], [x, 2.07, 0], "", hotMat);
    }
    cylinder(g, 1.42, 4.1, [-4, 8, 0], "duct");
    cylinder(g, 1.68, 0.38, [-4, 10, 0], "metal");
    cylinder(g, 1.26, 0.06, [-4, 10.2, 0], "shadow");
    for (const y of [6.64, 8.75]) cylinder(g, 1.59, 0.16, [-4, y, 0], "metal");
    cylinder(g, 1.08, 2.6, [3, 7.55, 0], "metal");
    pipe(g, [3, 8.85, 0], [3, 8.85, -3.3], 1.04, "duct");
    pipe(g, [3, 8.85, -3.3], [3, 7.5, -4.5], 1.04, "duct");
    for (const z of [-1, -2.9]) cylinder(g, 1.2, 0.13, [3, 8.85, z], "edge", "z");
    rollers(g, 4.4, 9.1);
    for (const z of [-2.28, 2.28]) {
      box(g, [0.44, 4.22, 0.22], [7.32, 3.28, z], "metal");
      cylinder(g, 0.22, 1.6, [7.6, 4.33, z], "safety");
      cylinder(g, 0.13, 2.15, [7.6, 2.46, z], "steel");
    }
    box(g, [0.64, 0.4, 4.86], [7.33, 5.24, 0], "shadow");
    box(g, [14.8, 0.26, 1.42], [0, 2.1, 4.3], "metal");
    for (let x = -6.9; x <= 7; x += 2.3) cylinder(g, 0.09, 1.36, [x, 2.9, 4.92], "safety");
    for (const h of [2.74, 3.54]) cylinder(g, 0.11, 14, [0, h, 4.92], "safety", "x");
    // End ladder, handholds and recessed inspection ports on the service walkway.
    for (const x of [-6.9, -5.95]) {
      cylinder(g, 0.1, 3.56, [x, 1.8, 5.16], "safety");
      for (const h of [0.46, 2.12]) pipe(g, [x, h, 4.38], [x, h, 5.16], 0.09, "metal");
    }
    for (let i = 0; i < 6; i++) cylinder(g, 0.09, 0.96, [-6.425, 0.32 + i * 0.36, 5.16], "steel", "x");
    for (const x of [-4.5, -1.5, 1.5, 4.5]) {
      box(g, [1.25, 0.46, 0.18], [x, 4.78, 3.7], "shadow");
      for (const dx of [-0.4, 0, 0.4]) part(g, boxGeo, [0.25, 0.24, 0.08], [x + dx, 4.78, 3.81], "", hotMat);
    }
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
    box(g, [13, 0.42, 8.4], [0, 0.22, 0], "footing");
    const centers = finishing ? [-4, 0, 4] : [-3, 3];
    rollers(g, 12, 0, centers);
    // The conveyor top is y=2. Leave room for the incoming 0.22-thick slab.
    const rolls = [[1.35, 1.3, "lowerRoll"], [2.79, 1.13, "upperRoll"], [4.25, 1.77, "steel"]] as const;
    for (const x of centers) {
      for (const side of [-1, 1]) {
        const z = side * 2.9;
        part(
          g,
          housing,
          [finishing ? 0.91 : 1.12, finishing ? 0.95 : 1.07, 1],
          [x, 0.5, z - 0.45],
          finishing ? "finishFrame" : "roughFrame",
        );
        for (const [y] of rolls) {
          box(g, [1.48, 0.88, 0.94], [x, y, z], "duct");
          if (side > 0) flangeBolts(g, x, y, z + 0.64);
          else cylinder(g, 0.76, 0.22, [x, y, z - 0.62], "steel", "z");
        }
        if (!finishing) {
          // The two heavier roughing stands have separate braced feet and caps.
          box(g, [3.72, 0.45, 1.58], [x, 0.72, z], "roughFrame");
          box(g, [2.62, 0.34, 1.36], [x, 7.54, z], "metal");
          for (const dx of [-1, 1]) {
            pipe(g, [x + dx * 1.74, 0.92, z], [x + dx * 1.21, 3.7, z], 0.31, "roughFrame");
          }
        }
        cylinder(g, 0.94, 1.2, [x, 7.56, z], "metal");
        cylinder(g, 1.14, 0.18, [x, 8.24, z], "edge");
        cylinder(g, 0.42, 0.54, [x, 8.6, z], "metal");
      }
      box(g, [1.08, 0.46, 6.58], [x, 6.24, 0], "metal");
      for (const [y, diameter, surface] of rolls) {
        cylinder(g, diameter, 5.1, [x, y, 0], surface, "z");
      }
      for (const offset of [-0.92, 0.92]) {
        pipe(g, [x + offset, 1.33, 3.52], [x + offset, 4.61, 3.52], 0.11, "copper");
        pipe(g, [x + offset, 4.61, 3.52], [x + offset, 4.61, 2.82], 0.11, "copper");
      }
      cylinder(g, 0.58, 1.42, [x, 2.79, -3.92], "steel", "z");
      cylinder(g, 0.84, 1.28, [x, 2.79, -5.1], "metal", "z");
      box(g, [1.6, 2.38, 1.36], [x, 2.37, -5.82], "bodySecondary");
      box(g, [1.84, 0.34, 1.7], [x, 1.13, -5.82], "footing");
    }
    if (finishing) {
      // A continuous gallery and shared headers tie the finishing stands together.
      guardRail(g, -5, 5, 4.6, 6.55);
      for (const x of centers) {
        box(g, [0.34, 0.38, 1.92], [x, 6.28, 3.62], "finishFrame");
        pipe(g, [x, 5.3, 3.22], [x, 6.3, 4.4], 0.16, "metal");
      }
      for (const z of [-1.85, 1.85]) {
        cylinder(g, 0.25, 10.4, [0, 6.82, z], "coolingHeader", "x");
        for (const x of centers) cylinder(g, 0.4, 0.2, [x, 6.82, z], "edge", "x");
      }
      for (const x of [-5.4, -4.6]) cylinder(g, 0.09, 4.95, [x, 5.15, 4.8], "safety");
      for (let y = 3; y < 6.6; y += 0.42) cylinder(g, 0.09, 0.8, [-5, y, 4.8], "steel", "x");
    }
    guardRail(g, -5.7, 4.3, 4.78, 2.7);
    motor(g, 0, -7.25);
  }

  const fanRotors = new Map<string, T.Group>();
  function fan(g: T.Group, code: string) {
    box(g, [5.7, 0.52, 5.25], [0, 0.26, -0.52], "footing");
    part(g, volute, [1, 1, 1], [0, 2.87, -1.13], "bodyPrimary");
    cylinder(g, 3.56, 0.3, [0, 2.89, 1.16], "shadow", "z");
    for (const r of [1.56, 1.79]) part(g, ring, [r, r, 2], [0, 2.89, 1.43], "steel");
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      cylinder(g, 0.1, 0.18, [1.67 * Math.cos(angle), 2.89 + 1.67 * Math.sin(angle), 1.39], "edge", "z");
    }
    cylinder(g, 2.16, 3.5, [0, 2, -3], "duct", "z");
    for (const x of [-1.4, 1.4]) box(g, [0.48, 1.38, 2], [x, 1.15, 0], "metal");
    for (let z = -4.4; z < -2; z += 0.42) cylinder(g, 2.46, 0.12, [0, 2, z], "bodySecondary", "z");
    box(g, [2.05, 0.34, 2.3], [1.55, 5.95, 0], "metal");

    // Keep the blades in one instance batch and rotate the whole assembly.
    const rotor = new T.Group();
    rotor.position.set(0, 2.89, 1.37);
    for (let i = 0; i < 8; i++) {
      const blade = new T.Mesh(vane, mat("edge"));
      blade.rotation.z = i * Math.PI / 4;
      rotor.add(blade);
    }
    batch(rotor);
    cylinder(rotor, 0.74, 0.32, [0, 0, 0.06], "copper", "z");
    cylinder(rotor, 0.42, 0.12, [0, 0, 0.24], "steel", "z");
    return { rotor, code };
  }

  function cooling(g: T.Group) {
    box(g, [11, 0.42, 9.5], [0, 0.2, 1.05], "footing");
    rollers(g, 10);
    for (let x = -4; x <= 4; x += 2) {
      for (const z of [-2, 2]) cylinder(g, 0.4, 3, [x, 2.25, z], "steel");
      cylinder(g, 0.46, 4.5, [x, 3.8, 0], "coolingHeader", "z");
    }
    // Individual curtains sit under the five headers, leaving the rollers visible.
    for (const x of [-4, -2, 0, 2, 4]) {
      part(g, curtain, [2.48, 1.56, 1], [x, 2.79, 0], "", waterVeilMat).rotation.y = Math.PI / 2;
      pipe(g, [x, 3.8, 2], [x, 3.8, 3.3], 0.3, "coolingHeader");
      pipe(g, [x, 3.8, 3.3], [x, 1.7, 3.3], 0.3, "coolingHeader");
      cylinder(g, 0.48, 0.13, [x, 3.02, 3.3], "edge");
    }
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

  const doors = new Map<string, T.Group>();
  const carriages = new Map<string, { base: T.Group; arms: T.Group }>();

  function transferTable() {
    const bed = new T.Group();
    bed.position.x = -20.3;
    const laneCodes = ["RHF-01", "RHF-02"].filter(code => groups.has(code));
    if (!laneCodes.length) return;
    // Gaps between roller shafts receive the two moving support arms.
    for (const z of [0, ...laneCodes.map(code => stations[code][1])]) {
      for (const x of [-2.04, 0, 2.04]) {
        cylinder(bed, 0.8, 3.36, [x, 1.6, z], "steel", "z");
        for (const side of [-1, 1]) box(bed, [0.46, 1.34, 0.32], [x, 0.91, z + side * 1.58], "roughFrame");
      }
    }
    for (const code of laneCodes) {
      const z = stations[code][1];
      const carriage = new T.Group();
      carriage.position.z = z;
      const arms = new T.Group();
      carriage.add(arms);
      box(bed, [5.52, 0.36, 11], [0, 0.18, z / 2 + Math.sign(z)], "footing");
      for (const x of [-1.02, 1.02]) {
        box(bed, [0.48, 0.58, 10.9], [x, 0.64, z / 2 + Math.sign(z)], "metal");
        box(bed, [0.3, 0.11, 10.9], [x, 0.98, z / 2 + Math.sign(z)], "steel");
        box(carriage, [0.56, 0.42, 2.8], [x, 1.25, 0], "roughFrame");
        for (const dz of [-0.85, 0.85]) cylinder(arms, 0.36, 0.64, [x, 1.51, dz], "steel");
        box(arms, [0.48, 0.2, 2.72], [x, 1.82, 0], "safety");
        box(arms, [0.46, 0.08, 2.7], [x, 1.96, 0], "shadow");
      }
      batch(carriage);
      batch(arms);
      carriages.set(code, { base: carriage, arms });
      bed.add(carriage);
    }
    batch(bed);
    transfer.add(bed);
  }
  const slabs = ["RHF-01", "RHF-02", "RHF-01", "RHF-02"].map((source, slot) => {
    const slabMat = new T.MeshStandardMaterial({
      color: "#ff7d2e",
      emissive: new T.Color("#ff5912"),
      emissiveIntensity: 1.25,
      roughness: 0.28,
      metalness: 0.18,
    });
    const mesh = new T.Mesh(boxGeo, slabMat);
    mesh.position.set(-20, 2.08, 0);
    dynamicGroup.add(mesh);
    return { mesh, mat: slabMat, source, slot };
  });

  // Warm furnace hearth point lights
  const hearthWindows = new Map<string, T.Object3D>();
  const hearthLights = new Map<string, T.PointLight>();
  for (const [id, [fx, fz]] of [
    ["RHF-01", stations["RHF-01"]],
    ["RHF-02", stations["RHF-02"]],
  ] as const) {
    const light = new T.PointLight(0xff7828, isNight ? 11 : 4.8, 22, 1.6);
    light.position.set(fx + 8.2, 2.8, fz);
    light.visible = false;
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
  let demonstration = false;
  let deviceSnapshots = new Map<string, Device>();

  function updateSlabs(elapsedSec: number) {
    for (const [source, door] of doors) {
      door.position.y = 2.24;
      const carriage = carriages.get(source);
      if (carriage) {
        carriage.base.position.z = stations[source][1];
        carriage.arms.position.y = 0;
      }
    }
    for (const runner of slabs) {
      const { source, slot } = runner;
      const door = doors.get(source);
      const heated = door && hearthLights.get(source)?.visible;
      const { x, y, z, travel, door: opening, carriageZ, carriageLift } = slabMotion(elapsedSec, slot, stations[source][1]);
      const carriage = carriages.get(source);
      if (heated && carriage && (carriageLift || carriageZ !== stations[source][1])) {
        carriage.base.position.z = carriageZ;
        carriage.arms.position.y = carriageLift * 0.22;
      }
      // Restricted views show only the authorized part of the material path.
      if (heated) {
        door.position.y = Math.max(door.position.y, 2.24 + opening * 1.65);
        hearthLights.get(source)!.intensity = (isNight ? 9 : 5) * (1 + (door.position.y - 2.24) * 1.3);
      }
      runner.mesh.visible = travel > 0 ? hasRollingLine : Boolean(heated);
      if (!runner.mesh.visible) continue;
      if (!groups.has("RLT-01") && z !== stations[source][1]) {
        runner.mesh.visible = false;
        continue;
      }
      // Without the next station, clip at the visible discharge table.
      const endX = !groups.has("RLT-01") ? -21.7 : !hasRollingLine ? -17.7 : 38.6;
      // Elongate & thin strip progressively through RM-01 (x=3) and FM-01 (x=17)
      const rolled = T.MathUtils.smoothstep(x, -2, 22);
      const length = T.MathUtils.lerp(5.2, 9.6, rolled);
      const thickness = T.MathUtils.lerp(0.22, 0.09, rolled);
      runner.mesh.scale.set(length, thickness, T.MathUtils.lerp(1.95, 1.68, rolled));
      runner.mesh.position.set(x, y + (thickness - 0.22) / 2, z);

      // Thermal cooling curve: incandescent orange -> amber -> quenched blue under CLP-01
      if (x < 19 || !waterVeilMat.visible) {
        const t = T.MathUtils.smoothstep(x, -18, 19);
        scratchColor.copy(hotColor).lerp(warmColor, t * 0.65);
        scratchEmissive.copy(hotEmissive).lerp(warmColor, t * 0.45);
        runner.mat.emissiveIntensity = (isNight ? 1.45 : 1.0) * (1 - t * 0.22);
      } else {
        const q = T.MathUtils.smoothstep(x, 21, 35);
        scratchColor.copy(warmColor).lerp(coolColor, q);
        scratchEmissive.copy(hotEmissive).lerp(coolEmissive, q);
        runner.mat.emissiveIntensity = T.MathUtils.lerp(isNight ? 1.15 : 0.78, isNight ? 0.55 : 0.3, q);
      }
      runner.mat.color.copy(scratchColor);
      runner.mat.emissive.copy(scratchEmissive);

      if (x + length / 2 > endX) {
        const remaining = Math.max(0, endX - (x - length / 2));
        runner.mesh.scale.x = remaining;
        runner.mesh.position.x = endX - remaining / 2;
        runner.mesh.visible = remaining > 0.01;
      }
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

  let allLabels = !screenMode;
  // In board mode the canvas extends underneath the device lists on either side.
  const viewport = screenMode ? host.parentElement : null;
  let labelLeft = 0, labelRight = Infinity;

  function syncLabels() {
    const occupied: { x: number; y: number; half: number }[] = [];
    const width = host.clientWidth,
      height = host.clientHeight;
    if (!width || !height) return;
    const focusCode = hovered || selected;
    const coupled = focusCode ? new Set([focusCode, ...(coupledPeers[focusCode] ?? [])]) : undefined;
    const priority = (id: string) => {
      if (id === selected) return 5;
      if (id === focusCode) return 4;
      const state = labels.get(id)?.dataset.state;
      if (state === "critical") return 3;
      if (state === "warning") return 2;
      return coupled?.has(id) ? 1 : 0;
    };
    const ordered = [...groups.entries()].sort(([a], [b]) => priority(b) - priority(a));
    for (const [id, g] of ordered) {
      const label = labels.get(id);
      if (!label) continue;
      projected.copy(g.position);
      const auxiliary = id === "HPP-01" || id === "HYD-01";
      // Anchor foreground auxiliaries below their bases, clear of the rolling stands.
      const below = (auxiliary || id === "IDF-02") && camera.position.z >= controls.target.z && view !== "device";
      projected.y = below ? 0 : id.startsWith("RHF") ? 10.6 : auxiliary ? 5.6 : 7.8;
      if (below) projected.z += 2.8;
      projected.project(camera);
      const x = Math.round(((projected.x + 1) * width) / 2 * 2) / 2;
      let y = Math.round((1 - projected.y) * height) / 2 + (below ? 32 : -6);
      const active = id === selected;
      if (active && view === "device" && y < 82) {
        // A close-up may crop the pin anchor while the machine is still in frame.
        projected.copy(g.position).project(camera);
        if (projected.y < 1 && projected.y > -1) y = 82;
      }
      const isFocus = id === focusCode;
      const abnormal = label.dataset.state === "critical" || label.dataset.state === "warning";
      const fits = (half: number) => x >= labelLeft + half && x <= labelRight - half &&
        !occupied.some((p) => Math.abs(x - p.x) < half + p.half && Math.abs(y - p.y) < 28);
      const expanded = (active || isFocus || abnormal) && fits(86);
      const half = expanded ? 86 : 38;
      const hide = y < 24 || y > height - 8 || !fits(half) ||
        ((!allLabels || width < 390) && !active && !isFocus && !abnormal);
      label.classList.toggle("below", below);
      label.classList.toggle("expanded", expanded);
      label.hidden = hide;
      label.classList.toggle("selected", active);
      label.classList.toggle("preview", id === hovered);
      label.setAttribute("aria-pressed", String(active));
      label.classList.toggle("coupled", Boolean(coupled && !active && coupled.has(id)));
      label.classList.toggle("dimmed", Boolean(coupled && !active && !abnormal && !coupled.has(id)));
      if (!hide) {
        const transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
        if (labelCache.get(id) !== transform) {
          label.style.transform = transform;
          labelCache.set(id, transform);
        }
        occupied.push({ x, y, half });
      }
    }
  }

  let canopyVisible = true;
  // Camera, controls and data updates can fire in the same browser frame.
  // Only the animation loop draws the scene, including when process motion is off.
  let needsLayout = true;
  function requestRender() {
    needsLayout = true;
    ensureLoop();
  }

  function drawScene() {
    const openRear = camera.position.z >= controls.target.z - 5;
    hall.visible = structureEnabled && openRear;
    roofCanopy.visible = structureEnabled && openRear && (view === "line" || view === "wide") && camera.zoom < 1.95;
    if (roofCanopy.visible !== canopyVisible) {
      canopyVisible = roofCanopy.visible;
      refreshShadows();
    }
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
  let elapsed = 1.6;
  let motionEnabled = !reducedMotion.matches;

  function animateProcess(now: number) {
    const dt = Math.min(0.08, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    elapsed += dt;
    updateSlabs(elapsed);

    if (waterVeilMat.visible) water.offset.y = (water.offset.y + dt * 0.9) % 1;
    if (hasRollingLine) {
      finishes.lowerRoll.offset.x = (finishes.lowerRoll.offset.x + dt * 0.6) % 1;
      finishes.upperRoll.offset.x = (finishes.upperRoll.offset.x - dt * 0.69) % 1;
    }

    // Spin fan impellers proportional to live RPM
    for (const [code, rotor] of fanRotors) {
      const dev = deviceSnapshots.get(code);
      const rpm = demonstration ? 950 : dev?.latest.rpm;
      if (!rpm || !Number.isFinite(rpm) || rpm < 0) continue;
      const radPerSec = T.MathUtils.clamp((rpm / 1450) * 5.2, 0.9, 7.2);
      rotor.rotation.z -= radPerSec * dt;
    }
  }

  function tick(now: number) {
    if (disposed || !inViewport || document.hidden) {
      rafId = 0;
      return;
    }
    const activeCamera = interacting || cameraAnimation || now - lastOrbitEnd < 480;
    if (!needsLayout && !activeCamera && now - lastRenderMs < 32) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    lastRenderMs = now;
    // Keep rafId set during controls.update(): its synchronous change event
    // marks the label positions dirty without scheduling a second draw.
    cameraAnimation?.(now);
    controls.update();
    if (motionEnabled) animateProcess(now);
    if (needsLayout) drawScene();
    else renderer.render(scene, camera);
    needsLayout = false;
    rafId = 0;
    if (motionEnabled || cameraAnimation) ensureLoop();
  }

  function ensureLoop() {
    if (disposed || !inViewport || document.hidden) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      return;
    }
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  const intersection = new IntersectionObserver(
    (entries) => {
      inViewport = entries.some((e) => e.isIntersecting);
      requestRender();
    },
    { threshold: 0.02 },
  );
  intersection.observe(host);
  const onVisibility = () => requestRender();
  document.addEventListener("visibilitychange", onVisibility);

  function size() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    const frameWidth = viewport?.clientWidth || w;
    labelLeft = viewport ? Math.max(0, -host.offsetLeft) : 0;
    labelRight = labelLeft + frameWidth;
    const aspect = frameWidth / h;
    const half = Math.max(22, 49 / aspect);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    if (frameWidth < w) camera.setViewOffset(frameWidth, h, -labelLeft, 0, w, h);
    else camera.clearViewOffset();
    renderer.setSize(w, h, false);
    if (autoFit && !cameraAnimation && groups.size > 0) {
      frame(view);
      return;
    }
    requestRender();
  }

  let cameraAnimation: ((now: number) => void) | undefined;
  let autoFit = false;
  function stopCamera() {
    cameraAnimation = undefined;
  }
  const onControlStart = () => {
    autoFit = false;
    interacting = true;
    stopCamera();
  };
  const onControlEnd = () => {
    interacting = false;
    lastOrbitEnd = performance.now();
  };
  controls.addEventListener("start", onControlStart);
  controls.addEventListener("end", onControlEnd);

  // Project only authorized equipment into the orthographic camera's plane.
  // The workshop shell and transfer equipment would expand the bounds to the full hall.
  function fitEquipment(target: T.Vector3, offset: T.Vector3, station?: T.Group) {
    const rotation = new T.Matrix4().lookAt(offset, new T.Vector3(), camera.up);
    const inverse = rotation.clone().transpose();
    const bounds = new T.Box3();
    for (const group of station ? [station] : groups.values()) {
      const box = new T.Box3().setFromObject(group);
      if (!station) box.expandByPoint(group.position.clone().setY(11));
      bounds.union(box.applyMatrix4(inverse));
    }
    const span = bounds.getSize(new T.Vector3());
    bounds.getCenter(target).applyMatrix4(rotation);
    return T.MathUtils.clamp((station ? 0.84 : 0.8) * Math.min(
      (camera.right - camera.left) / span.x, (camera.top - camera.bottom) / span.y,
    ), controls.minZoom, station ? controls.maxZoom : 2.55);
  }

  function frame(next: CameraView, animate = false, intro = false) {
    stopCamera();
    view = next;
    const station = next === "device" ? groups.get(selected) : undefined;
    autoFit = !!station || ((next === "line" || next === "top") && groups.size > 0 && groups.size <= 4);
    const target = station ? station.position.clone() : new T.Vector3(-1, 0, 0);
    target.y = 3.6;
    const offset = next === "top" ? new T.Vector3(0, 102, 0.1) : new T.Vector3(31, 46, 86);
    if (station) {
      if (selected.startsWith("IDF")) offset.set(32, 27, 92);
      else offset.set(52, 35, 79);
    }
    const zoom = autoFit ? fitEquipment(target, offset, station) : 1.04;
    const destination = target.clone().add(offset);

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
      const t = duration ? T.MathUtils.clamp((now - start) / duration, 0, 1) : 1;
      const eased = 1 - (1 - t) ** 3;
      controls.target.lerpVectors(startTarget, target, eased);
      camera.position.lerpVectors(startCamera, destination, eased);
      camera.zoom = T.MathUtils.lerp(startZoom, zoom, eased);
      camera.updateProjectionMatrix();
      needsLayout = true;
      if (t === 1) stopCamera();
    }
    if (duration) cameraAnimation = step;
    else step(start);
    requestRender();
  }

  const highlightMat = new T.MeshStandardMaterial({
    color: "#4d82ab",
    emissive: new T.Color("#3b6284"),
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });

  const focusMask = createFocusMask();
  const focusPlane = new T.PlaneGeometry(1, 1);
  function marker(opacity: number) {
    const mesh = new T.Mesh(focusPlane, new T.MeshBasicMaterial({
      map: focusMask, transparent: true, depthWrite: false, opacity, toneMapped: false,
    }));
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
  const selection = marker(1), previewMarker = marker(0.65);

  function positionMarker(mesh: typeof selection, code: string) {
    const station = groups.get(code);
    if (!station) return;
    const furnace = code.startsWith("RHF");
    const fan = code.startsWith("IDF");
    const auxiliary = code === "HPP-01" || code === "HYD-01";
    const width = furnace ? 21 : fan ? 8 : auxiliary ? 10 : code === "RLT-01" ? 18 : 15;
    const depth = fan || auxiliary || code === "RLT-01" ? 7 : 11.6;
    mesh.scale.set(width, depth, 1);
    mesh.position.copy(station.position);
    mesh.position.y = 0.065;
    if (furnace) mesh.position.x += 1.8;
    if (code === "CLP-01") mesh.position.z += 1;
    if (fan) mesh.position.z -= 0.5;
    highlight.add(mesh);
  }

  function tintMarker(mesh: typeof selection, code: string) {
    const state = labels.get(code)?.dataset.state;
    const palette = isNight
      ? { normal: "#96daff", critical: "#ff8475", warning: "#ffcb67", missing: "#b1becd" }
      : { normal: "#1275bd", critical: "#ce3828", warning: "#ba6505", missing: "#728194" };
    mesh.material.color.set(state === "critical" || state === "warning" || state === "missing" ? palette[state] : palette.normal);
  }

  function rebuildHighlight() {
    highlight.clear();
    const focusCode = hovered || selected;
    positionMarker(selection, selected);
    if (hovered && hovered !== selected) positionMarker(previewMarker, hovered);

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

  function preview(code: string) {
    const next = groups.has(code) ? code : "";
    if (hovered === next) return;
    hovered = next;
    renderer.domElement.style.cursor = next ? "pointer" : "";
    onPreview?.(next);
    rebuildHighlight();
    tintMarker(previewMarker, hovered);
    requestRender();
  }

  let didIntro = false;
  function update(devices: Device[], code: string) {
    deviceSnapshots = new Map(devices.map((d) => [d.code, d]));
    // Demonstration motion is independent of telemetry and does not populate any readings.
    demonstration = devices.length > 0 && devices.every(device => device.previewOnly);

    const id = devices.map((d) => d.code).join(",");
    const rebuilt = id !== signature;
    if (rebuilt) {
      signature = id;
      preview("");
      releaseBatches(core);
      core.clear();
      groups.clear();
      fanRotors.clear();
      doors.clear();
      hearthWindows.clear();
      carriages.clear();
      hearthLights.forEach(light => { light.visible = false; });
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
        if (furnaceType) {
          const windows = g.children.find(child => child instanceof T.Mesh && child.material === hotMat);
          if (windows) hearthWindows.set(d.code, windows);
          // Keep moving components out of the static instanced batches.
          const door = new T.Group();
          door.position.set(7.37, 2.24, 0);
          box(door, [0.3, 1.96, 4.28], [0, 0, 0], "roughFrame");
          for (const y of [-0.77, 0, 0.77]) box(door, [0.15, 0.13, 4.26], [0.19, y, 0], "metal");
          box(door, [0.15, 0.18, 4.2], [0.21, -0.92, 0], "safety");
          batch(door);
          door.children.forEach(mesh => { mesh.castShadow = false; });
          g.add(door);
          doors.set(d.code, door);
        }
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
        const pin = document.createElement("span");
        pin.className = "pin-code";
        pin.textContent = d.code;
        const reading = document.createElement("span");
        reading.className = "pin-reading";
        label.append(pin, reading);
        label.addEventListener("click", (ev) => {
          ev.stopPropagation();
          pick(d.code);
        });
        label.addEventListener("pointerenter", event => {
          if (event.pointerType !== "touch") preview(d.code);
        });
        label.addEventListener("pointerleave", () => {
          if (hovered === d.code) preview("");
        });
        host.appendChild(label);
        labels.set(d.code, label);
      }

      deck.draw(groups);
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
      if (groups.has("RLT-01")) transferTable();
      if (groups.has("RM-01") && groups.has("FM-01")) conveyor(10, 0, 2.7);
      if (groups.has("FM-01") && groups.has("CLP-01")) conveyor(26, 0, 6.5);
    }

    const flow = deviceSnapshots.get("CLP-01")?.latest.flow ?? 0;
    waterVeilMat.visible = demonstration || (Number.isFinite(flow) && flow > 0);
    const speed = deviceSnapshots.get("FM-01")?.latest.speed ?? 0;
    hasRollingLine = ["RLT-01", "RM-01", "FM-01", "CLP-01"].every((c) => groups.has(c)) &&
      (demonstration || Number.isFinite(speed) && speed > 0);
    for (const d of devices) {
      const windows = hearthWindows.get(d.code);
      const light = hearthLights.get(d.code);
      if (light && windows) {
        light.visible = windows.visible = demonstration || Number.isFinite(d.latest.temperature);
      }
      const lamp = beacon.get(d.code),
        label = labels.get(d.code);
      const primary = featuredMetric(d);
      const hasData = d.updatedAt && primary && Number.isFinite(d.latest[primary.key]);
      const stateKey = hasData ? d.status : "missing";
      const color = { normal: "#2fb386", warning: "#f0a03b", critical: "#f25a4b", missing: "#8a99a8" }[stateKey];
      if (lamp) lamp.material = beaconMats.get(stateKey)!;
      if (label) {
        label.dataset.state = stateKey;
        label.style.setProperty("--lamp", color);
        label.title = `${d.name} · ${d.previewOnly ? "仅展示" : hasData ? statusText[d.status] : "无采样"}`;
        const readingEl = label.querySelector(".pin-reading");
        if (readingEl) {
          const reading = hasData && primary ? `${formatValue(d.latest[primary.key])} ${primary.unit}` : "";
          readingEl.textContent = reading;
          if (primary && reading) label.title += ` · ${primary.name} ${reading}`;
          label.setAttribute("aria-label", d.code + " " + label.title);
        }
      }
    }

    const changed = code !== selected;
    selected = code;
    if (changed || rebuilt) rebuildHighlight();
    tintMarker(selection, selected);
    tintMarker(previewMarker, hovered);

    updateSlabs(elapsed);
    if (rebuilt) {
      refreshShadows();
      const intro = !didIntro;
      didIntro = true;
      frame(view, false, intro);
    } else if (changed && view === "device") {
      frame(view, true, false);
    } else {
      requestRender();
    }
  }

  function applyLightingAndMaterials(night: boolean) {
    isNight = night;
    tintMarker(selection, selected);
    tintMarker(previewMarker, hovered);
    const skyColor = resolveSky(night);
    (scene.background as T.Color).setHex(skyColor);
    (scene.fog as T.Fog).color.setHex(skyColor);
    renderer.toneMappingExposure = night ? 1.02 : 0.92;
    scene.environmentIntensity = night ? 0.46 : 0.53;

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
    hemi.intensity = night ? (screenMode ? 0.79 : 0.62) : 0.72;
    sun.color.setHex(night ? 0xc8def8 : 0xfff5e8);
    sun.intensity = night ? (screenMode ? 1.7 : 1.45) : 2.55;
    clerestoryFill.intensity = night ? 1.2 : 0.55;

    floor.setNight(night);
    refreshShadows();
    updateSlabs(elapsed);
    requestRender();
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
    preview(obj?.userData.code ?? "");
  };

  const clearHover = () => preview("");
  host.addEventListener("pointerleave", clearHover);
  renderer.domElement.addEventListener("pointerdown", down);
  renderer.domElement.addEventListener("pointerup", up);
  renderer.domElement.addEventListener("pointermove", pointerMove);
  controls.addEventListener("change", requestRender);
  const observer = new ResizeObserver(size);
  observer.observe(host);
  if (viewport) observer.observe(viewport);
  size();
  ensureLoop();

  return {
    update,
    preview,
    frame,
    setNight(night: boolean) {
      applyLightingAndMaterials(night);
    },
    setAllLabels(enabled: boolean) {
      allLabels = enabled;
      syncLabels();
    },
    setMotion(enabled: boolean) {
      motionEnabled = enabled;
      lastTick = performance.now();
      requestRender();
    },
    showHall(visible: boolean) {
      structureEnabled = visible;
      refreshShadows();
      requestRender();
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      controls.removeEventListener("change", requestRender);
      observer.disconnect();
      controls.dispose();
      host.removeEventListener("pointerleave", clearHover);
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
      deck.texture.dispose();
      vane.dispose();
      curtain.dispose();
      water.dispose();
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
      selection.material.dispose();
      previewMarker.material.dispose();
      focusPlane.dispose();
      focusMask.dispose();
      slabs.forEach((s) => s.mat.dispose());
      beaconMats.forEach((m) => m.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
