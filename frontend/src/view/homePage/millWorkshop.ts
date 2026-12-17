import * as T from "three";

type Position = [number, number, number];
interface Primitives {
  box(group: T.Group, size: Position, point: Position, color: string): T.Mesh;
  pipe(group: T.Group, from: Position, to: Position, diameter: number, color: string): void;
}

// Architectural cutaway maquette hall: slender structural colonnade, translucent clerestory
// glazing, sawtooth north-light trusses, and a parked twin-girder bridge crane.
export function buildWorkshop(hall: T.Group, roofCanopy: T.Group, { box, pipe }: Primitives) {
  const structure = "maquetteFrame",
    flange = "maquetteTrim",
    siding = "maquetteWall",
    plinth = "maquettePlinth",
    craneTone = "maquetteCrane";

  const bays = [-51, -34, -17, 0, 17, 34, 51];

  // Rear architectural elevation wall with dado, acoustic cladding panels, and clerestory band
  box(hall, [106, 3.8, 0.34], [0, 1.9, -22.2], plinth);
  box(hall, [106, 4.2, 0.28], [0, 5.9, -22.2], siding);
  for (let x = -51; x <= 51; x += 1.7) {
    box(hall, [0.05, 4.0, 0.08], [x, 5.9, -22.02], flange);
  }
  for (const y of [3.85, 8.05, 11.15, 13.65]) {
    box(hall, [106, 0.16, 0.44], [0, y, -22.1], flange);
  }

  // Clerestory mullions along upper ribbon window (y = 8.1 .. 11.1)
  for (let x = -51; x <= 51; x += 2.125) {
    box(hall, [0.08, 3.0, 0.28], [x, 9.6, -22.08], structure);
  }

  // Structural H-columns along rear elevation + subtle front colonnade pedestals
  for (const x of bays) {
    box(hall, [1.55, 0.55, 1.55], [x, 0.27, -21.1], plinth);
    box(hall, [0.22, 13.8, 0.88], [x, 6.9, -21.1], structure);
    for (const z of [-21.52, -20.68]) {
      box(hall, [0.76, 13.8, 0.12], [x, 6.9, z], flange);
    }
    // Crane corbel bracket
    box(hall, [0.96, 0.38, 2.2], [x, 10.65, -20.3], flange);
    pipe(hall, [x, 9.2, -20.9], [x, 10.55, -19.4], 0.22, structure);

    // Front cutaway column base markers (keeps front view open while anchoring the bay grid)
    box(hall, [1.3, 0.32, 1.3], [x, 0.16, 17.6], plinth);
    box(hall, [0.46, 1.35, 0.46], [x, 0.82, 17.6], flange);
  }

  // Cross-bracing in outer structural bays
  for (const x of [-51, 34]) {
    pipe(hall, [x, 1.1, -21.1], [x + 17, 10.4, -21.1], 0.12, structure);
    pipe(hall, [x + 17, 1.1, -21.1], [x, 10.4, -21.1], 0.12, structure);
  }

  // Recessed architectural portal bays
  for (const x of [-25.5, 25.5]) {
    box(hall, [5.6, 5.0, 0.18], [x, 2.5, -21.95], flange);
    for (let y = 0.4; y < 4.9; y += 0.38) {
      box(hall, [5.2, 0.05, 0.08], [x, y, -21.82], siding);
    }
    for (const post of [-2.9, 2.9]) {
      box(hall, [0.18, 5.2, 0.32], [x + post, 2.6, -21.88], structure);
    }
    box(hall, [6.1, 0.32, 0.48], [x, 5.18, -21.84], structure);
  }

  // Rear crane runway girder
  box(hall, [105, 0.56, 0.38], [0, 11.1, -19.55], structure);
  box(hall, [105, 0.12, 0.66], [0, 11.42, -19.55], flange);

  // Sawtooth clerestory roof canopy & open-web steel trusses (partial cutaway z = -22 .. +6)
  for (const x of bays) {
    // Bottom horizontal tie chord & top pitched rafter chord
    pipe(roofCanopy, [x, 13.7, -21.2], [x, 13.7, 5.2], 0.16, structure);
    pipe(roofCanopy, [x, 13.85, -21.2], [x, 15.65, -8.0], 0.2, flange);
    pipe(roofCanopy, [x, 15.65, -8.0], [x, 14.35, 5.2], 0.18, flange);

    // Pratt/Warren open web diagonals
    const nodesZ = [-21.2, -16.8, -12.4, -8.0, -3.6, 0.8, 5.2];
    const roofHeight = (z: number) =>
      z <= -8 ? 13.85 + ((z + 21.2) / 13.2) * 1.8 : 15.65 - ((z + 8.0) / 13.2) * 1.3;
    for (let i = 0; i < nodesZ.length; i++) {
      const z = nodesZ[i];
      const topY = roofHeight(z);
      pipe(roofCanopy, [x, 13.7, z], [x, topY, z], 0.09, structure);
      if (i < nodesZ.length - 1) {
        const nextZ = nodesZ[i + 1];
        pipe(roofCanopy, [x, 13.7, z], [x, roofHeight(nextZ), nextZ], 0.08, flange);
      }
    }
  }

  // Longitudinal purlins & sawtooth north-light monitor hood
  for (const [z, y] of [
    [-20.8, 13.92],
    [-14.4, 14.78],
    [-8.0, 15.68],
    [-1.6, 15.02],
    [4.8, 14.4],
  ] as const) {
    box(roofCanopy, [105, 0.14, 0.18], [0, y, z], flange);
  }
  const rearSlope = box(roofCanopy, [105.6, 0.16, 13.6], [0, 14.82, -14.6], siding);
  rearSlope.rotation.x = 0.135;
  // Sawtooth clerestory monitor vertical transom at z = -8
  box(roofCanopy, [105.4, 0.2, 0.28], [0, 15.82, -8.0], structure);
  for (let x = -51; x <= 51; x += 4.25) {
    box(roofCanopy, [0.07, 1.05, 0.12], [x, 15.22, -8.0], structure);
  }

  // Front charging-bay columns & parked twin-girder overhead crane
  for (const x of [-51, -34]) {
    box(roofCanopy, [0.48, 12.6, 0.48], [x, 6.95, 17.6], flange);
  }
  box(roofCanopy, [20, 0.54, 0.42], [-42.5, 11.1, 17.6], structure);
  for (const x of [-43.6, -41.8]) {
    box(roofCanopy, [0.58, 0.92, 37.6], [x, 12.25, -0.95], craneTone);
    box(roofCanopy, [0.76, 0.12, 37.8], [x, 12.76, -0.95], flange);
  }
  for (const z of [-19.5, 17.6]) {
    box(roofCanopy, [3.6, 0.44, 1.05], [-42.7, 11.72, z], structure);
  }
  box(roofCanopy, [2.5, 0.72, 2.1], [-42.7, 13.15, -8.8], structure);
  for (const x of [-43.05, -42.35]) {
    pipe(roofCanopy, [x, 12.85, -8.8], [x, 9.65, -8.8], 0.05, structure);
  }
  box(roofCanopy, [1.1, 0.44, 0.34], [-42.7, 9.5, -8.8], craneTone);
}

function drawPlinthCanvas(night: boolean, screen: boolean): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const base = night ? (screen ? [44, 59, 76] : [20, 29, 41]) : [238, 242, 246];
  const center = night ? (screen ? [54, 71, 90] : [29, 42, 58]) : [248, 250, 252];

  // Smooth architectural radial maquette vignette
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.06, size / 2, size / 2, size * 0.49);
  grad.addColorStop(0, `rgb(${center[0]}, ${center[1]}, ${center[2]})`);
  grad.addColorStop(0.68, `rgb(${Math.round((center[0] + base[0]) / 2)}, ${Math.round((center[1] + base[1]) / 2)}, ${Math.round((center[2] + base[2]) / 2)})`);
  grad.addColorStop(1, `rgb(${base[0]}, ${base[1]}, ${base[2]})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle precision architectural grid masked toward edges
  ctx.save();
  const step = size / 16;
  for (let i = 1; i < 16; i++) {
    const pos = i * step;
    const major = i % 4 === 0;
    ctx.strokeStyle = night
      ? major
        ? "rgba(136, 174, 214, 0.13)"
        : "rgba(136, 174, 214, 0.05)"
      : major
        ? "rgba(88, 114, 140, 0.13)"
        : "rgba(88, 114, 140, 0.055)";
    ctx.lineWidth = major ? 1.1 : 0.7;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }
  ctx.restore();

  // Soft outer fade ring so the grid dissolves seamlessly into the surrounding canvas
  const mask = ctx.createRadialGradient(size / 2, size / 2, size * 0.28, size / 2, size / 2, size * 0.49);
  mask.addColorStop(0, `rgba(${base[0]}, ${base[1]}, ${base[2]}, 0)`);
  mask.addColorStop(1, `rgba(${base[0]}, ${base[1]}, ${base[2]}, 1)`);
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  return canvas;
}

export function createShopFloor(initialNight: boolean, screen = false) {
  const lightTexture = new T.CanvasTexture(drawPlinthCanvas(false, false));
  const nightTexture = new T.CanvasTexture(drawPlinthCanvas(true, screen));
  for (const tex of [lightTexture, nightTexture]) {
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
  }

  const geometry = new T.PlaneGeometry(230, 230);
  const material = new T.MeshStandardMaterial({
    map: initialNight ? nightTexture : lightTexture,
    roughness: 0.94,
    metalness: 0.02,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.08;
  mesh.receiveShadow = true;

  return {
    mesh,
    setNight(night: boolean) {
      material.map = night ? nightTexture : lightTexture;
      material.needsUpdate = true;
    },
    dispose() {
      lightTexture.dispose();
      nightTexture.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}

// Fine-grained matte architectural porcelain/anodized texture and brushed machined shafts.
export function createMetalFinishes() {
  const width = 192;
  let seed = 8917;
  function grain() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function texture(machined: boolean, polished = false) {
    const bytes = new Uint8Array(width * width * 4);
    for (let y = 0; y < width; y++) {
      const band = machined ? (grain() - 0.5) * 14 : 0;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const micro = (grain() - 0.5) * (machined ? 7 : 6);
        // Two satin bands catch the light as the work rolls turn.
        const phase = x / width;
        const stripe = polished && (Math.abs(phase - 0.25) < 0.022 || Math.abs(phase - 0.75) < 0.022);
        const value = Math.max(0, Math.min(255, Math.round((machined ? 236 : 244) + band + micro - (stripe ? 92 : 0))));
        bytes[i] = value;
        bytes[i + 1] = value;
        bytes[i + 2] = Math.min(255, value + 2);
        bytes[i + 3] = 255;
      }
    }
    const tex = new T.DataTexture(bytes, width, width);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }
  const painted = texture(false), turned = texture(true);
  const lowerRoll = texture(true, true), upperRoll = lowerRoll.clone();
  return {
    painted,
    turned,
    lowerRoll,
    upperRoll,
    dispose() {
      painted.dispose();
      turned.dispose();
      lowerRoll.dispose();
      upperRoll.dispose();
    },
  };
}

// Baked contact shading on the existing platform. Only draw footprints for
// stations in this view, and rebuild the map only when that set changes.
export function createDeckFinish() {
  const canvas = document.createElement("canvas");
  const scale = 12;
  canvas.width = 94 * scale;
  canvas.height = 36 * scale;
  const ctx = canvas.getContext("2d")!;
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  ctx.setTransform(scale, 0, 0, scale, 49 * scale, 18 * scale);
  function contact(x: number, z: number, w: number, depth: number) {
    // Layered penumbra, independent of the directional shadow map.
    for (let i = 0; i < 12; i++) {
      const spread = (i / 11) ** 2 * 1.45;
      ctx.fillStyle = "rgba(10,25,46,0.064)";
      ctx.beginPath();
      ctx.roundRect(x - w / 2 - spread, z - depth / 2 - spread, w + spread * 2, depth + spread * 2, spread + 0.1);
      ctx.fill();
    }
  }
  function draw(groups: Map<string, T.Group>) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(-49, -18, 94, 36);
    ctx.fillStyle = "rgba(54,83,110,0.14)";
    for (let x = -44; x < 45; x += 6) ctx.fillRect(x, -18, 0.06, 36);
    for (let z = -12; z < 18; z += 6) ctx.fillRect(-49, z, 94, 0.06);
    for (const [code, { position: { x, z } }] of groups) {
      if (code.startsWith("RHF")) {
        contact(x, z, 14.6, 8);
        contact(x + 9, z, 4.4, 3.6);
        if (groups.has("RLT-01")) contact(-20.3, z / 2, 5.5, 10);
      } else if (code.startsWith("IDF")) contact(x, z - 0.6, 5.7, 5.3);
      else if (code === "RLT-01") contact(x, z, 16, 3.7);
      else if (code === "CLP-01") contact(x, z + 1.05, 11, 9.5);
      else if (code === "RM-01" || code === "FM-01") {
        contact(x, z, 13, 8.4);
        contact(x, z - 6, 4, 3.5);
      } else contact(x, z, 8, 5.5);
    }
    texture.needsUpdate = true;
  }
  return { texture, draw };
}

// A single transparent footprint replaces eight separate corner meshes.
export function createFocusMask() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "white";
  ctx.lineCap = "round";
  ctx.lineWidth = 6;
  ctx.shadowColor = "#ffffff99";
  ctx.shadowBlur = 10;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      ctx.setTransform(x, 0, 0, z, x < 0 ? canvas.width : 0, z < 0 ? canvas.height : 0);
      ctx.beginPath();
      ctx.moveTo(12, 64);
      ctx.lineTo(12, 24);
      ctx.quadraticCurveTo(12, 12, 24, 12);
      ctx.lineTo(82, 12);
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#ffffff22";
  ctx.beginPath();
  ctx.roundRect(12, 12, 488, 296, 12);
  ctx.fill();
  const texture = new T.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

export function impellerBlade() {
  const vane = new T.Shape();
  vane.moveTo(0.23, -0.08);
  vane.quadraticCurveTo(0.84, -0.06, 1.41, 0.48);
  vane.lineTo(1.24, 0.83);
  vane.quadraticCurveTo(0.85, 0.31, 0.23, 0.14);
  vane.closePath();
  return new T.ExtrudeGeometry(vane, { depth: 0.1, bevelEnabled: false, curveSegments: 6 });
}

export function waterFilm() {
  // Alpha varies along each stream. Wrapping both ends avoids a visible loop seam.
  const size = 128;
  const data = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const profile = Math.sin(Math.PI * x / 8) ** 4;
      const ripple = Math.sin((y / size * 4 + Math.floor(x / 8) * 0.38) * Math.PI * 2);
      // Three.js samples the green channel of an alpha map.
      data[2 * (y * size + x) + 1] = 24 + profile * (165 + 65 * ripple);
    }
  }
  const texture = new T.DataTexture(data, size, size, T.RGFormat);
  texture.wrapT = T.RepeatWrapping;
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function castHousing() {
  const s = new T.Shape();
  s.moveTo(-1.57, 0);
  s.lineTo(-1.57, 0.57);
  s.lineTo(-1.25, 0.77);
  s.lineTo(-1.25, 4.96);
  s.lineTo(-1.56, 5.31);
  s.lineTo(-1.56, 6.15);
  s.lineTo(-1.08, 6.62);
  s.lineTo(1.08, 6.62);
  s.lineTo(1.56, 6.15);
  s.lineTo(1.56, 5.31);
  s.lineTo(1.25, 4.96);
  s.lineTo(1.25, 0.77);
  s.lineTo(1.57, 0.57);
  s.lineTo(1.57, 0);
  s.closePath();
  const window = new T.Path();
  window.moveTo(-0.71, 0.67);
  window.lineTo(0.71, 0.67);
  window.lineTo(0.8, 4.95);
  window.lineTo(0.56, 5.25);
  window.lineTo(-0.56, 5.25);
  window.lineTo(-0.8, 4.95);
  window.closePath();
  s.holes.push(window);
  return new T.ExtrudeGeometry(s, {
    depth: 0.89,
    bevelEnabled: true,
    bevelSize: 0.09,
    bevelThickness: 0.08,
    bevelSegments: 2,
  });
}

export function fanCase() {
  const s = new T.Shape();
  s.moveTo(1.65, 1.12);
  s.lineTo(2.17, 2.99);
  s.lineTo(0.31, 3.32);
  s.lineTo(0.09, 2.37);
  s.bezierCurveTo(-2.65, 2.7, -3.15, -0.74, -1.55, -1.93);
  s.bezierCurveTo(0.34, -3.25, 2.92, -1.42, 1.65, 1.12);
  s.closePath();
  return new T.ExtrudeGeometry(s, {
    depth: 2.1,
    bevelEnabled: true,
    bevelSize: 0.1,
    bevelThickness: 0.08,
    bevelSegments: 2,
    curveSegments: 22,
  });
}
