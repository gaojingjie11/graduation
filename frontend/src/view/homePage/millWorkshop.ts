import * as T from "three";

type Position = [number, number, number];
interface Primitives {
  box(group: T.Group, size: Position, point: Position, color: string): T.Mesh;
  pipe(group: T.Group, from: Position, to: Position, diameter: number, color: string): void;
}

// Model only the rear elevation and a slice of the roof so the production floor stays accessible.
export function buildWorkshop(hall: T.Group, { box, pipe }: Primitives) {
  const structure = "#45565b",
    flange = "#627071",
    siding = "#767d79",
    glass = "#697f83";
  const bays = [-51, -34, -17, 0, 17, 34, 51];
  box(hall, [104, 4.4, 0.36], [0, 2.2, -22], "#655f54");
  box(hall, [104, 3.8, 0.32], [0, 6.3, -22], siding);
  box(hall, [104, 2.4, 0.2], [0, 9.4, -22], glass);
  for (let x = -51; x <= 51; x += 2.1) box(hall, [0.1, 2.5, 0.34], [x, 9.4, -21.92], structure);
  for (let x = -51; x <= 51; x += 0.64) box(hall, [0.06, 3.65, 0.14], [x, 6.3, -21.79], "#626b67");
  for (const y of [4.45, 8.2, 9.45, 10.65]) box(hall, [104, 0.17, 0.45], [0, y, -21.88], flange);
  for (const x of bays) {
    box(hall, [1.65, 0.65, 1.6], [x, 0.32, -20.7], "#77786e");
    box(hall, [0.18, 13.4, 0.94], [x, 6.95, -20.7], structure);
    for (const z of [-21.15, -20.25]) box(hall, [0.83, 13.4, 0.13], [x, 6.95, z], flange);
    box(hall, [1.12, 0.43, 2.6], [x, 10.7, -19.95], flange);
    pipe(hall, [x, 9.05, -20.6], [x, 10.52, -18.8], 0.27, structure);
    pipe(hall, [x, 13.55, -21], [x, 14.85, -15.8], 0.34, flange);
    pipe(hall, [x, 12, -20.6], [x, 14.65, -16], 0.18, structure);
  }
  for (const x of [-51, 34]) {
    pipe(hall, [x, 1.2, -20.8], [x + 17, 10.4, -20.8], 0.14, structure);
    pipe(hall, [x + 17, 1.2, -20.8], [x, 10.4, -20.8], 0.14, structure);
  }
  // Service doors interrupt the long sheet-metal wall at two structural bays.
  for (const x of [-25.5, 25.5]) {
    box(hall, [5.8, 5.25, 0.2], [x, 2.6, -21.57], "#434d49");
    for (let y = 0.25; y < 5.15; y += 0.3) box(hall, [5.58, 0.055, 0.09], [x, y, -21.4], "#747974");
    for (const post of [-3.04, 3.04]) box(hall, [0.2, 5.5, 0.34], [x + post, 2.74, -21.47], structure);
    box(hall, [6.36, 0.43, 0.56], [x, 5.45, -21.42], flange);
  }
  const roof = box(hall, [104, 0.23, 5.9], [0, 14.05, -18.65], "#66716c");
  roof.rotation.x = -0.23;
  box(hall, [104, 0.27, 0.24], [0, 14.8, -15.75], flange);
  // Crane runway and a parked twin-girder bridge over the charging end of the hall.
  box(hall, [103, 0.64, 0.42], [0, 11.17, -19.16], structure);
  box(hall, [103, 0.14, 0.74], [0, 11.52, -19.16], flange);
  for (const x of [-49, -32]) {
    box(hall, [0.64, 10.9, 0.64], [x, 5.45, 17], flange);
    box(hall, [1.45, 0.52, 1.42], [x, 0.26, 17], "#77786e");
  }
  box(hall, [18, 0.68, 0.52], [-40.5, 11.17, 17], structure);
  for (const x of [-43, -41.3]) {
    box(hall, [0.71, 1.03, 37.4], [x, 12.4, -1.05], "#9d7943");
    box(hall, [0.9, 0.14, 37.6], [x, 12.97, -1.05], "#b79962");
    for (let z = -18; z < 17; z += 3) box(hall, [0.81, 0.96, 0.09], [x, 12.41, z], "#806b47");
  }
  for (const z of [-19.1, 17]) box(hall, [4.1, 0.5, 1.15], [-42.2, 11.88, z], structure);
  box(hall, [2.8, 0.85, 2.3], [-42.2, 13.45, -9], structure);
  for (const x of [-42.6, -41.8]) pipe(hall, [x, 13.1, -9], [x, 9.55, -9], 0.055, "#33373a");
  box(hall, [1.25, 0.52, 0.35], [-42.2, 9.45, -9], "#897645");
}

export function createShopFloor(dark: boolean) {
  // A repeatable concrete surface with trowel marks and slab joints, in floor coordinates.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let seed = 317;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pixels = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const grain = random() * 7;
      const value = (dark ? 88 : 147) + grain;
      pixels.data[i] = value + 2;
      pixels.data[i + 1] = value + 3;
      pixels.data[i + 2] = value;
      pixels.data[i + 3] = 255;
    }
  ctx.putImageData(pixels, 0, 0);
  ctx.fillStyle = "rgba(35,39,36,.37)";
  ctx.fillRect(0, 0, 1.4, 256);
  ctx.fillRect(0, 0, 256, 1.4);
  for (let i = 0; i < 100; i++) {
    const x = random() * 256,
      y = random() * 256;
    ctx.strokeStyle = "rgba(38,37,32,.09)";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + random() * 19, y + random() * 2);
    ctx.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(30, 30);
  texture.anisotropy = 4;
  const geometry = new T.PlaneGeometry(240, 240);
  const material = new T.MeshStandardMaterial({ map: texture, roughness: 0.96, metalness: 0.02 });
  const mesh = new T.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.08;
  mesh.receiveShadow = true;
  return {
    mesh,
    dispose() {
      texture.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}

// Shared seamless textures for cast/painted surfaces and turned shafts. The metal's base colour
// stays on the material so an unpainted bearing and a painted housing respond to light differently.
export function createMetalFinishes() {
  const width = 192;
  let seed = 8917;
  function grain() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function field(count: number) {
    const values = Array.from({ length: count * count }, grain);
    return (x: number, y: number) => {
      const sx = (x / width) * count,
        sy = (y / width) * count;
      const i = Math.floor(sx),
        j = Math.floor(sy),
        a = sx - i,
        b = sy - j;
      const at = (u: number, v: number) => values[(v % count) * count + (u % count)];
      return (
        (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
      );
    };
  }
  const cloud = field(6),
    pits = field(24);
  function texture(machined: boolean) {
    const bytes = new Uint8Array(width * width * 4);
    for (let y = 0; y < width; y++) {
      const turningMark = grain() * 17;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4,
          wear = cloud(x, y),
          pit = pits(x, y);
        const light = machined ? 211 + turningMark + grain() * 12 : 187 + 26 * wear + 15 * pit + 10 * grain();
        const oxide = machined ? 0 : Math.max(0, 0.39 - wear) * 54;
        bytes[i] = light + oxide * 0.44;
        bytes[i + 1] = light - oxide * 0.35;
        bytes[i + 2] = light - oxide * 0.72;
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
  const painted = texture(false),
    turned = texture(true);
  return {
    painted,
    turned,
    dispose() {
      painted.dispose();
      turned.dispose();
    },
  };
}
export function castHousing() {
  const s = new T.Shape();
  // Side elevation of a windowed mill housing, including the feet and the screw-down shoulder.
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
  window.moveTo(-0.71, 1.23);
  window.lineTo(0.71, 1.23);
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
