import * as T from "three";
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
  const hemi = new T.HemisphereLight(0xf4f8ff, 0x8494ae, 2.1);
  const sun = new T.DirectionalLight(0xffedce, 2.2);
  sun.position.set(-40, 68, 22);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 52, bottom: -52, near: 1, far: 200 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.12;
  scene.add(hemi, sun);
  const core = new T.Group(),
    fixed = new T.Group(),
    highlight = new T.Group();
  scene.add(core, fixed, highlight);
  const materials = new Map<string, T.MeshStandardMaterial>();
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    roundGeo = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  function mat(color: string) {
    let m = materials.get(color);
    if (!m) {
      m = new T.MeshStandardMaterial({ color, metalness: 0.23, roughness: 0.58 });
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
  const metal = "#526b7b",
    steel = "#9aabb0",
    shadow = "#304959",
    edge = "#d3d6c8",
    copper = "#aa643c",
    hot = "#ff9037";
  const safety = "#dca646",
    duct = "#78949b";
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
  box(fixed, [99, 0.7, 45], [0, -0.6, 0], dark ? "#263a50" : "#cbd3d5");
  box(fixed, [97, 0.22, 43], [0, -0.17, 0], dark ? "#34495b" : "#dce1df");
  for (let x = -46; x <= 46; x += 4) box(fixed, [0.055, 0.04, 41], [x, 0, 0], dark ? "#536779" : "#b9c3c5");
  for (let z = -20; z <= 20; z += 4) box(fixed, [95, 0.04, 0.055], [0, 0, z], dark ? "#536779" : "#b9c3c5");
  batch(fixed);
  function rollers(g: T.Group, length: number, offset = 0) {
    for (const z of [-1.7, 1.7]) box(g, [length, 0.68, 0.34], [offset, 1.05, z], metal);
    for (let x = -length / 2 + 0.5; x < length / 2; x += 1.35)
      cylinder(g, 0.8, 3.6, [x + offset, 1.6, 0], steel, "z");
  }
  function furnace(g: T.Group) {
    box(g, [14, 4.7, 7.3], [0, 3.2, 0], "#8796a1");
    box(g, [14.6, 0.65, 7.8], [0, 5.82, 0], edge);
    for (const x of [-6, -3, 0, 3, 6]) {
      box(g, [0.27, 4.8, 7.65], [x, 3.3, 0], metal);
      box(g, [1, 0.8, 0.6], [x, 1.1, 3.95], copper);
    }
    for (const x of [-7.1, 7.1]) {
      box(g, [0.35, 2.5, 4.8], [x, 2.25, 0], shadow);
      box(g, [0.4, 0.8, 4.05], [x, 1.72, 0], hot);
    }
    cylinder(g, 1.45, 4.1, [-4, 8, 0], steel);
    cylinder(g, 1.72, 0.4, [-4, 10, 0], shadow);
    cylinder(g, 1.1, 3, [3, 7.55, 0], metal);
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
  function mill(g: T.Group, finishing: boolean) {
    rollers(g, 12);
    for (const x of finishing ? [-3, 0, 3] : [-2, 2]) {
      for (const z of [-2.6, 2.6]) {
        box(g, [1.1, 5.35, 1.3], [x, 3.1, z], finishing ? metal : "#627e86");
        cylinder(g, 0.83, 1.35, [x, 6.8, z], steel);
      }
      box(g, [1.6, 1.1, 6.8], [x, 5.8, 0], steel);
      cylinder(g, 1.5, 5, [x, 3.55, 0], edge, "z");
      cylinder(g, 1.1, 5, [x, 1.7, 0], metal, "z");
    }
    box(g, [12, 0.12, 1.85], [0, 2.54, 0], hot);
    motor(g, 0, -5);
    for (const x of finishing ? [-3, 0, 3] : [-2, 2]) {
      box(g, [1.65, 0.42, 7.1], [x, 1.02, 0], shadow);
      for (const z of [-2.6, 2.6]) {
        box(g, [1.35, 0.52, 1.55], [x, 4.7, z], duct);
        cylinder(g, 1.08, 0.18, [x, 7.47, z], copper);
        cylinder(g, 0.42, 1.55, [x, 6.95, z], shadow);
      }
    }
    pipe(g, [-5.3, 4.8, -3.5], [5.3, 4.8, -3.5], 0.29, safety);
  }
  function fan(g: T.Group) {
    cylinder(g, 4.6, 2.6, [0, 2.75, 0], metal, "z");
    cylinder(g, 4.25, 0.35, [0, 2.75, 1.44], shadow, "z");
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const blade = box(g, [0.48, 1.32, 0.24], [Math.sin(a) * 1.08, 2.75 + Math.cos(a) * 1.08, 1.69], edge);
      blade.rotation.z = -a - 0.24;
    }
    cylinder(g, 1, 0.36, [0, 2.75, 1.91], copper, "z");
    box(g, [1.7, 2.3, 2], [1.55, 4.7, 0], steel);
    cylinder(g, 2.3, 3.5, [0, 2, -3], metal, "z");
    for (const x of [-1.4, 1.4]) box(g, [0.5, 1.4, 2], [x, 1.15, 0], shadow);
    for (let z = -4.4; z < -2; z += 0.4) cylinder(g, 2.5, 0.13, [0, 2, z], duct, "z");
    box(g, [2.1, 0.35, 2.35], [1.55, 5.95, 0], shadow);
  }
  function cooling(g: T.Group) {
    box(g, [10, 1.1, 5.2], [0, 0.85, 0], "#547a90");
    for (let x = -4; x <= 4; x += 2) {
      for (const z of [-2, 2]) cylinder(g, 0.42, 3, [x, 2.25, z], steel);
      cylinder(g, 0.54, 4.5, [x, 3.8, 0], "#739aa6", "z");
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
  function render() {
    if (disposed) return;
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
    const half = Math.max(26, 54 / aspect);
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
    target.y = station ? 2.5 : 2;
    const destination = target
      .clone()
      .add(next === "top" ? new T.Vector3(0, 100, 0.1) : new T.Vector3(35, 61, 86));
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
        const w = furnaceType ? 21 : 12;
        box(g, [w, 0.46, 9], [0, 0.2, 0], dark ? "#4b6172" : "#acb9bf");
        if (furnaceType) furnace(g);
        else if (d.code.startsWith("IDF")) fan(g);
        else if (d.code.startsWith("CLP")) cooling(g);
        else if (d.code.startsWith("RLT")) rollers(g, 16);
        else mill(g, d.code.startsWith("FM"));
        batch(g);
        const lamp = cylinder(g, 1.5, 0.35, [w / 2 - 1, 0.58, 3.7], "#45a58c");
        beacon.set(d.code, lamp);
        const label = document.createElement("span");
        label.className = "station-label";
        label.textContent = d.code;
        label.setAttribute("aria-hidden", "true");
        host.appendChild(label);
        labels.set(d.code, label);
      }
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
            box(highlight, [2.4, 0.22, 0.28], [s * (width / 2 - 1.1), 0.55, z * 5.1], "#4d87fa");
            box(highlight, [0.28, 0.22, 2.1], [(s * width) / 2, 0.55, z * 4.18], "#4d87fa");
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
