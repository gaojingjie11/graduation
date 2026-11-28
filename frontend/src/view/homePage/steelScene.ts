import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildWorkshop, castHousing, createShopFloor, createMetalFinishes, fanCase } from "./millWorkshop";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Device } from "../../api/thesis";
import { statusText } from "../thesis/format";

type Position = [number, number, number];
export type CameraView = "line" | "top" | "device";
const stations: Record<string, [number, number]> = {
  "RHF-01": [-33, -9],
  "RHF-02": [-33, 9],
  "IDF-01": [-14, -14],
  "IDF-02": [-14, 14],
  "RLT-01": [-10, 0],
  "RM-01": [3, 0],
  "FM-01": [17, 0],
  "CLP-01": [33, 0],
};
export function createSteelScene(host: HTMLElement, dark: boolean, pick: (code: string) => void) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);
  const scene = new T.Scene();
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = dark ? 1.04 : 1.12;
  const environment = new RoomEnvironment();
  const generator = new T.PMREMGenerator(renderer);
  const lighting = generator.fromScene(environment, 0.04);
  scene.environment = lighting.texture;
  scene.environmentIntensity = 0.68;
  environment.dispose();
  generator.dispose();
  const sky = dark ? 0x465359 : 0xaeb8b5;
  scene.background = new T.Color(sky);
  scene.fog = new T.Fog(sky, 107, 182);
  const camera = new T.OrthographicCamera(-55, 55, 30, -30, 0.1, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minZoom = 0.5;
  controls.maxZoom = 5;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minPolarAngle = 0.03;
  controls.target.set(0, 0, 0);
  camera.position.set(40, 61, 85);
  controls.update();
  const hemi = new T.HemisphereLight(0xe4f2ff, 0x554f47, 0.91);
  const sun = new T.DirectionalLight(0xffe6bb, 3.1);
  sun.position.set(-32, 63, -21);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 52, bottom: -52, near: 1, far: 200 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.12;
  scene.add(hemi, sun);
  const core = new T.Group(),
    fixed = new T.Group(),
    highlight = new T.Group();
  const hall = new T.Group(),
    transfer = new T.Group();
  scene.add(core, fixed, highlight, hall, transfer);
  const finishes = createMetalFinishes();
  const floor = createShopFloor(dark);
  scene.add(floor.mesh);
  const housing = castHousing(),
    volute = fanCase();
  const ring = new T.TorusGeometry(1, 0.035, 6, 36);
  const materials = new Map<string, T.MeshStandardMaterial>();
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    roundGeo = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  function mat(color: string) {
    let m = materials.get(color);
    if (!m) {
      const machined = color === "#a5adaa" || color === "#bdc4bc";
      const concrete = color === footing;
      m = new T.MeshStandardMaterial({
        color,
        metalness: concrete ? 0.02 : machined ? 0.84 : 0.44,
        roughness: concrete ? 0.94 : machined ? 0.3 : 0.71,
        map: machined ? finishes.turned : finishes.painted,
        bumpMap: machined ? finishes.turned : finishes.painted,
        bumpScale: machined ? 0.012 : 0.03,
      });
      materials.set(color, m);
    }
    return m;
  }
  function part(parent: T.Group, geo: T.BufferGeometry, size: Position, pos: Position, color: string) {
    const mesh = new T.Mesh(geo, mat(color));
    mesh.scale.set(...size);
    mesh.position.set(...pos);
    mesh.castShadow = size[1] > 0.4;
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
  const footing = "#797b73";
  const metal = "#485753",
    steel = "#a5adaa",
    shadow = "#323936",
    edge = "#bdc4bc",
    copper = "#915e40",
    hot = "#d66f3b";
  const safety = "#b89345",
    duct = "#71807b";
  mat(hot).emissive.set("#ff6115");
  mat(hot).emissiveIntensity = 0.48;
  // Draw repeated bolts, pipes and roller shafts in batches with shared geometry.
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
  function pipe(g: T.Group, from: Position, to: Position, d: number, c: string) {
    const a = new T.Vector3(...from),
      b = new T.Vector3(...to),
      delta = b.clone().sub(a);
    const piece = cylinder(g, d, delta.length(), [0, 0, 0], c);
    piece.position.copy(a).lerp(b, 0.5);
    piece.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  }
  function motor(g: T.Group, x: number, z: number) {
    box(g, [3, 0.5, 2], [x, 0.8, z], shadow);
    cylinder(g, 1.55, 2.4, [x, 1.85, z], duct, "x");
    for (let i = -0.85; i < 1; i += 0.32) cylinder(g, 1.72, 0.09, [x + i, 1.85, z], metal, "x");
    cylinder(g, 1.25, 0.45, [x + 1.36, 1.85, z], edge, "x");
    box(g, [0.85, 0.45, 0.7], [x, 2.75, z], shadow);
  }
  buildWorkshop(hall, { box, pipe });
  batch(hall);
  // Ground markings follow the access aisle and the production trench.
  for (const z of [7.6, 8]) box(fixed, [70, 0.023, 0.085], [12, -0.054, z], "#ad935d");
  box(fixed, [87, 0.08, 0.42], [0, -0.031, -6.45], "#4a514e");
  for (let x = -43; x < 44; x += 0.54) box(fixed, [0.075, 0.041, 0.37], [x, 0.027, -6.45], "#777e79");
  for (const x of [-38, -20, -2, 16, 34]) box(fixed, [0.1, 0.03, 3.5], [x, -0.05, 13], "#c4bda7");
  batch(fixed);
  function rollers(g: T.Group, length: number, offset = 0) {
    for (let x = -length / 2 + 1.1; x < length / 2; x += 4.3) {
      for (const z of [-1.53, 1.53]) box(g, [0.45, 0.89, 0.52], [x + offset, 0.47, z], shadow);
      box(g, [0.69, 0.12, 4.15], [x + offset, 0.1, 0], footing);
    }
    for (const z of [-1.7, 1.7]) box(g, [length, 0.68, 0.34], [offset, 1.05, z], metal);
    for (let x = -length / 2 + 0.5; x < length / 2; x += 1.35)
      cylinder(g, 0.8, 3.6, [x + offset, 1.6, 0], steel, "z");
  }
  function furnace(g: T.Group) {
    box(g, [14.6, 0.6, 7.95], [0, 0.29, 0], footing);
    box(g, [14.3, 0.82, 7.57], [0, 0.98, 0], "#675b4e");
    box(g, [14, 4.4, 7.3], [0, 3.32, 0], "#6f7167");
    box(g, [14.35, 0.26, 7.62], [0, 5.63, 0], shadow);
    for (const side of [-1, 1]) {
      const slope = box(g, [14.32, 0.25, 2.6], [0, 6.04, side * 2.52], "#96968a");
      slope.rotation.x = side * 0.3;
    }
    box(g, [14.35, 0.26, 2.65], [0, 6.42, 0], "#82877b");
    for (const x of [-5.7, -3.4, -1.1, 1.2, 3.5, 5.7]) {
      box(g, [1.96, 1.27, 0.14], [x, 3.7, 3.72], "#81796a");
      cylinder(g, 0.54, 0.22, [x, 3.73, 3.9], shadow, "z");
      pipe(g, [x, 2.05, 4.13], [x, 3.7, 4.13], 0.17, copper);
    }
    cylinder(g, 0.33, 13.3, [0, 2.1, 4.13], copper, "x");
    for (const x of [-6, -3, 0, 3, 6]) {
      box(g, [0.27, 4.8, 7.65], [x, 3.3, 0], metal);
      box(g, [1, 0.8, 0.6], [x, 1.1, 3.95], copper);
    }
    for (const x of [-7.1, 7.1]) {
      box(g, [0.35, 2.5, 4.8], [x, 2.25, 0], shadow);
      box(g, [0.4, 0.8, 4.05], [x, 1.72, 0], hot);
    }
    cylinder(g, 1.45, 4.1, [-4, 8, 0], "#7c817a");
    cylinder(g, 1.72, 0.4, [-4, 10, 0], shadow);
    cylinder(g, 1.1, 2.6, [3, 7.55, 0], metal);
    pipe(g, [3, 8.85, 0], [3, 8.85, -3.3], 1.08, metal);
    pipe(g, [3, 8.85, -3.3], [3, 7.5, -4.5], 1.08, metal);
    for (const z of [-1, -2.9]) cylinder(g, 1.22, 0.13, [3, 8.85, z], edge, "z");
    rollers(g, 4.4, 9.1);
    box(g, [5.3, 0.16, 2.25], [8.35, 2.09, 0], hot);
    // Inspection walkway, ladder and the flanged combustion-air manifold.
    box(g, [14.8, 0.28, 1.45], [0, 2.1, 4.3], shadow);
    for (let x = -6.9; x <= 7; x += 2.3) cylinder(g, 0.1, 1.38, [x, 2.9, 4.92], safety);
    for (const h of [2.74, 3.54]) cylinder(g, 0.13, 14, [0, h, 4.92], safety, "x");
    for (const x of [4.6, 5.4]) cylinder(g, 0.12, 3.25, [x, 4.05, 4.2], edge);
    for (let y = 2.6; y < 5.8; y += 0.42) cylinder(g, 0.12, 1, [5, y, 4.2], safety, "x");
    cylinder(g, 0.8, 12.8, [0, 5.1, -3.95], duct, "x");
    for (const x of [-5, -2, 1, 4]) {
      cylinder(g, 1.02, 0.22, [x, 5.1, -3.95], edge, "x");
      pipe(g, [x, 5, -3.95], [x, 3.5, -3.95], 0.4, duct);
      cylinder(g, 0.84, 0.42, [x, 3.5, -3.74], copper, "z");
    }
    for (const x of [-4, 3])
      for (const h of [7.5, 8.35]) cylinder(g, x === -4 ? 1.61 : 1.25, 0.15, [x, h, 0], shadow);
    for (const x of [-4.4, -1.4, 1.6, 4.6]) box(g, [1.65, 0.63, 0.15], [x, 3.92, 3.72], shadow);
  }
  function guardRail(g: T.Group, x0: number, x1: number, z: number, deckY: number) {
    box(g, [x1 - x0, 0.2, 1.35], [(x0 + x1) / 2, deckY, z - 0.46], shadow);
    for (let x = x0; x <= x1 + 0.01; x += 2) pipe(g, [x, deckY, z], [x, deckY + 1.18, z], 0.085, safety);
    for (const h of [0.6, 1.16]) pipe(g, [x0, deckY + h, z], [x1, deckY + h, z], 0.085, safety);
  }
  function flangeBolts(g: T.Group, x: number, y: number, z: number) {
    cylinder(g, 0.94, 0.16, [x, y, z], shadow, "z");
    cylinder(g, 0.65, 0.21, [x, y, z + 0.05], steel, "z");
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      cylinder(g, 0.13, 0.18, [x + 0.39 * Math.cos(a), y + 0.39 * Math.sin(a), z + 0.08], edge, "z");
    }
  }
  function mill(g: T.Group, finishing: boolean) {
    rollers(g, 12);
    box(g, [13, 0.42, 8.4], [0, 0.22, 0], footing);
    const centers = finishing ? [-4, 0, 4] : [-3, 3];
    for (const x of centers) {
      for (const side of [-1, 1]) {
        const z = side * 2.9;
        part(
          g,
          housing,
          [finishing ? 0.91 : 1.12, finishing ? 0.95 : 1.07, 1],
          [x, 0.5, z - 0.45],
          finishing ? "#525e5a" : "#665e50",
        );
        for (const y of [1.75, 3.15, 4.73]) {
          box(g, [1.5, 0.9, 0.96], [x, y, z], "#70766c");
          if (side > 0) flangeBolts(g, x, y, z + 0.64);
          else cylinder(g, 0.77, 0.24, [x, y, z - 0.62], steel, "z");
        }
        cylinder(g, 0.96, 1.23, [x, 7.56, z], "#666e68");
        cylinder(g, 1.15, 0.19, [x, 8.24, z], edge);
        cylinder(g, 0.43, 0.56, [x, 8.6, z], shadow);
      }
      box(g, [1.1, 0.47, 6.58], [x, 6.24, 0], metal);
      for (const [y, r] of [
        [1.75, 1.3],
        [3.15, 1.13],
        [4.73, 1.77],
      ]) {
        cylinder(g, r, 5.1, [x, y, 0], steel, "z");
      }
      for (const offset of [-0.92, 0.92]) {
        pipe(g, [x + offset, 1.33, 3.52], [x + offset, 4.61, 3.52], 0.12, copper);
        pipe(g, [x + offset, 4.61, 3.52], [x + offset, 4.61, 2.82], 0.12, copper);
      }
      cylinder(g, 0.6, 1.45, [x, 3.1, -3.92], steel, "z");
      cylinder(g, 0.86, 1.3, [x, 3.1, -5.1], metal, "z");
      box(g, [1.62, 2.4, 1.38], [x, 2.37, -5.82], metal);
      box(g, [1.86, 0.36, 1.72], [x, 1.13, -5.82], shadow);
      pipe(g, [x, 0.97, -3.5], [x, 3.16, -3.55], 0.24, safety);
    }
    box(g, [12.9, 0.08, 1.85], [0, 2.48, 0], finishing ? "#794a38" : "#ad6542");
    guardRail(g, -5.7, 4.3, 4.78, 2.7);
    for (let i = 0; i < 7; i++) box(g, [0.4, 0.15, 1.15], [6.8 - i * 0.39, 0.37 + i * 0.36, 4.3], steel);
    for (const z of [3.8, 4.81]) pipe(g, [6.85, 0.23, z], [4.28, 2.58, z], 0.1, metal);
    motor(g, 0, -7.25);
    pipe(g, [-5.3, 4.8, -3.5], [5.3, 4.8, -3.5], 0.29, safety);
  }
  function fan(g: T.Group) {
    box(g, [5.7, 0.52, 5.25], [0, 0.26, -0.52], footing);
    part(g, volute, [1, 1, 1], [0, 2.87, -1.13], "#59625b");
    cylinder(g, 3.62, 0.33, [0, 2.89, 1.16], shadow, "z");
    for (const r of [0.36, 0.68, 1, 1.32, 1.62]) part(g, ring, [r, r, 1], [0, 2.89, 1.37], steel);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      pipe(g, [0, 2.89, 1.4], [1.73 * Math.cos(a), 2.89 + 1.73 * Math.sin(a), 1.4], 0.056, metal);
    }
    cylinder(g, 0.69, 0.42, [0, 2.89, 1.45], edge, "z");
    cylinder(g, 2.2, 3.5, [0, 2, -3], metal, "z");
    for (const x of [-1.4, 1.4]) box(g, [0.5, 1.4, 2], [x, 1.15, 0], shadow);
    for (let z = -4.4; z < -2; z += 0.4) cylinder(g, 2.5, 0.13, [0, 2, z], duct, "z");
    box(g, [2.1, 0.35, 2.35], [1.55, 5.95, 0], shadow);
  }
  function cooling(g: T.Group) {
    box(g, [11, 0.42, 9.5], [0, 0.2, 1.05], footing);
    rollers(g, 10);
    box(g, [7, 0.08, 1.8], [0, 2.04, 0], "#66534a");
    for (let x = -4; x <= 4; x += 2) {
      for (const z of [-2, 2]) cylinder(g, 0.42, 3, [x, 2.25, z], steel);
      cylinder(g, 0.49, 4.5, [x, 3.8, 0], "#586d70", "z");
    }
    cylinder(g, 1.65, 7, [0, 1.7, 3.3], "#668898", "x");
    cylinder(g, 2.25, 2.6, [3.3, 1.7, 3.3], metal, "x");
    cylinder(g, 0.8, 9, [0, 4, -2.05], duct, "x");
    for (const x of [-4, -2, 0, 2, 4]) {
      for (const z of [-1, 0, 1]) cylinder(g, 0.27, 0.5, [x, 3.45, z], copper);
      cylinder(g, 1, 0.21, [x, 4, -2.05], edge, "x");
    }
    motor(g, -0.5, 4.1);
  }
  const groups = new Map<string, T.Group>();
  let signature = "",
    selected = "",
    view: CameraView = "line",
    disposed = false;
  const labels = new Map<string, HTMLSpanElement>();
  const beacon = new Map<string, T.Mesh>();
  const projected = new T.Vector3();
  let structureEnabled = true;
  function render() {
    if (disposed) return;
    // Open the rear elevation when orbiting behind the cutaway to keep stations visible.
    hall.visible = structureEnabled && camera.position.z >= controls.target.z - 5;
    renderer.render(scene, camera);
    const occupied: { x: number; y: number }[] = [];
    const width = host.clientWidth,
      height = host.clientHeight;
    const ordered = [...groups.entries()].sort(([a], [b]) => Number(b === selected) - Number(a === selected));
    for (const [id, g] of ordered) {
      const label = labels.get(id);
      if (!label) continue;
      projected.copy(g.position);
      projected.y = id.startsWith("RHF") ? 11 : 7;
      projected.project(camera);
      const x = ((projected.x + 1) * width) / 2,
        y = ((1 - projected.y) * height) / 2 - 6;
      const active = id === selected;
      const crowded = occupied.some((p) => Math.abs(x - p.x) < 75 && Math.abs(y - p.y) < 29);
      label.hidden = x < 28 || x > width - 28 || y < 17 || y > height - 8 || (!active && (width < 390 || crowded));
      label.classList.toggle("selected", active);
      if (!label.hidden) {
        label.style.left = x + "px";
        label.style.top = y + "px";
        occupied.push({ x, y });
      }
    }
  }
  function size() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    const half = Math.max(23, 51 / aspect);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    render();
  }
  let cameraAnimation = 0;
  function stopCamera() {
    cancelAnimationFrame(cameraAnimation);
  }
  controls.addEventListener("start", stopCamera);
  function frame(next: CameraView, animate = false) {
    stopCamera();
    view = next;
    const station = next === "device" || groups.size === 1 ? groups.get(selected) : undefined;
    const target = station ? station.position.clone() : new T.Vector3();
    target.y = station ? 3.8 : 3.9;
    const destination = target
      .clone()
      .add(next === "top" ? new T.Vector3(0, 100, 0.1) : new T.Vector3(30, 47, 88));
    const zoom = station ? 2.6 : 1;
    const startTarget = controls.target.clone();
    const startCamera = camera.position.clone();
    const startZoom = camera.zoom;
    const duration = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? 290 : 0;
    const start = performance.now();
    function step(now: number) {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const eased = 1 - (1 - t) ** 3;
      controls.target.lerpVectors(startTarget, target, eased);
      camera.position.lerpVectors(startCamera, destination, eased);
      camera.zoom = T.MathUtils.lerp(startZoom, zoom, eased);
      camera.updateProjectionMatrix();
      controls.update();
      render();
      if (t < 1) cameraAnimation = requestAnimationFrame(step);
    }
    step(start);
  }
  function update(devices: Device[], code: string) {
    const id = devices.map((d) => d.code).join(",");
    const rebuilt = id !== signature;
    if (rebuilt) {
      signature = id;
      releaseBatches(core);
      core.clear();
      groups.clear();
      beacon.clear();
      labels.forEach((l) => l.remove());
      labels.clear();
      for (const d of devices) {
        const pos = stations[d.code];
        if (!pos) continue;
        const g = new T.Group();
        g.position.set(pos[0], 0, pos[1]);
        g.userData.code = d.code;
        core.add(g);
        groups.set(d.code, g);
        const furnaceType = d.code.startsWith("RHF");

        if (furnaceType) furnace(g);
        else if (d.code.startsWith("IDF")) fan(g);
        else if (d.code.startsWith("CLP")) cooling(g);
        else if (d.code.startsWith("RLT")) rollers(g, 16);
        else mill(g, d.code.startsWith("FM"));
        batch(g);
        const lampX = furnaceType ? 6.2 : 2.2;
        cylinder(g, 0.12, 1.62, [lampX, 0.83, 4.9], shadow);
        const lamp = cylinder(g, 0.28, 0.33, [lampX, 1.82, 4.9], "#45a58c");
        beacon.set(d.code, lamp);
        const label = document.createElement("span");
        label.className = "station-label";
        label.textContent = d.code;
        label.setAttribute("aria-hidden", "true");
        host.appendChild(label);
        labels.set(d.code, label);
      }
      releaseBatches(transfer);
      transfer.clear();
      function conveyor(x: number, z: number, length: number) {
        const section = new T.Group();
        section.position.set(x, 0, z);
        rollers(section, length);
        batch(section);
        transfer.add(section);
      }
      // Route each furnace exhaust branch only when both endpoints are present.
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
        const points: Position[] = [
          [-30, 7.5, zi],
          [-27.8, 7.5, zi],
          [-25.2, 7.5, zj],
          [-14, 7.5, zj],
          [-12.5, 6.2, zj],
        ];
        for (let k = 1; k < points.length; k++) pipe(branch, points[k - 1], points[k], 0.93, duct);
        for (const x of [-24, -21, -18, -15]) cylinder(branch, 1.07, 0.14, [x, 7.5, zj], edge, "x");
        for (const x of [-24, -17.8]) {
          box(branch, [0.36, 7, 0.38], [x, 3.5, zj], metal);
          box(branch, [1.1, 0.33, 1.1], [x, 0.16, zj], footing);
          box(branch, [0.68, 0.26, 1.35], [x, 6.96, zj], shadow);
        }
        batch(branch);
        transfer.add(branch);
      }
      if (groups.has("RLT-01")) {
        for (const [code, z] of [
          ["RHF-01", -9],
          ["RHF-02", 9],
        ] as const) {
          if (!groups.has(code)) continue;
          const transferBed = new T.Group();
          transferBed.position.set(-20.3, 0, z / 2);
          box(transferBed, [5.8, 0.44, 10.2], [0, 0.29, 0], footing);
          for (const x of [-2.0, 0, 2.0]) {
            box(transferBed, [0.46, 0.7, 10.4], [x, 1.1, 0], metal);
            box(transferBed, [0.22, 0.17, 10.5], [x, 1.54, 0], steel);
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
      const color = hasData ? { normal: "#39ad87", warning: "#f2a744", critical: "#f66048" }[d.status] : "#829198";
      if (lamp) lamp.material = mat(color);
      if (label) {
        label.style.setProperty("--lamp", color);
        label.title = d.name + " · " + (hasData ? statusText[d.status] : "无采样");
      }
    }
    const changed = code !== selected;
    selected = code;
    if (changed || rebuilt) {
      highlight.clear();
      const origin = groups.get(code);
      if (origin) {
        highlight.position.copy(origin.position);
        const width = code.startsWith("RHF") ? 22 : 14;
        for (const s of [-1, 1])
          for (const z of [-1, 1]) {
            box(highlight, [2.0, 0.04, 0.13], [s * (width / 2 - 1.0), 0.018, z * 5.1], "#8fbcb7");
            box(highlight, [0.13, 0.04, 2.1], [(s * width) / 2, 0.55, z * 4.18], "#8fbcb7");
          }
      }
    }
    if (rebuilt || (changed && view === "device")) frame(view, !rebuilt);
    else render();
  }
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
  renderer.domElement.addEventListener("pointerdown", down);
  renderer.domElement.addEventListener("pointerup", up);
  controls.addEventListener("change", render);
  const observer = new ResizeObserver(size);
  observer.observe(host);
  size();
  return {
    update,
    frame,
    setNight(night: boolean) {
      const skyColor = night ? (dark ? 0x465359 : 0x25374b) : 0xaeb8b5;
      (scene.background as T.Color).setHex(skyColor);
      (scene.fog as T.Fog).color.setHex(skyColor);
      renderer.toneMappingExposure = dark ? 1.04 : night ? 1.01 : 1.12;
      floor.mesh.material.color.setHex(night && !dark ? 0x7e8fa6 : 0xffffff);
      if (!dark) {
        hemi.intensity = night ? 0.75 : 0.91;
        sun.intensity = night ? 2.5 : 3.1;
      }
      render();
    },
    showHall(visible: boolean) {
      structureEnabled = visible;
      render();
    },
    dispose() {
      disposed = true;
      stopCamera();
      controls.removeEventListener("start", stopCamera);
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointerup", up);
      labels.forEach((l) => l.remove());
      releaseBatches(core);
      releaseBatches(fixed);
      releaseBatches(hall);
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
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
