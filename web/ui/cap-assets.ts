// The caller verifies the pinned archive before extraction. Only the selected
// meshes and textures are exported. No package code executes in the browser.
import { unzipSync } from "fflate";

interface Scene {
  meshes: Record<string, [name: string, nodes: number[]]>;
  textures: Record<string, string>;
}

type Vec3 = [number, number, number];
type Quaternion = [number, number, number, number];
interface Transform {
  position: Vec3;
  scale: Vec3;
  rotation: Quaternion;
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function vec3(data: DataView, offset: number): Vec3 {
  return [
    data.getFloat32(offset, true),
    data.getFloat32(offset + 4, true),
    data.getFloat32(offset + 8, true),
  ];
}

function transforms(scene: DataView) {
  // Each tagged transform stores position, scale and a quaternion in XYZW order.
  const nodes: Transform[] = [];
  for (let i = 0; i + 8 <= scene.byteLength; i++) {
    if (scene.getUint32(i, true) !== 0xaaf52b45 || scene.getUint32(i + 4, true) !== 20) continue;
    nodes.push({
      position: vec3(scene, i + 16),
      scale: vec3(scene, i + 44),
      rotation: [...vec3(scene, i + 72), scene.getFloat32(i + 84, true)],
    });
    i += 7;
  }
  return nodes;
}

function rotate([a, b, c]: Vec3, [x, y, z, w]: Quaternion): Vec3 {
  const u = 2 * (y * c - z * b),
    v = 2 * (z * a - x * c),
    t = 2 * (x * b - y * a);
  return [a + w * u + y * t - z * v, b + w * v + z * u - x * t, c + w * t + x * v - y * u];
}

// Each object has a type, version and field count followed by (tag, size, data).
function fields(data: Uint8Array, start: number) {
  const object = view(data);
  const count = object.getUint32(start + 8, true);
  const values = new Map<number, Uint8Array>();
  let offset = start + 12;
  for (let i = 0; i < count; i++) {
    const tag = object.getUint32(offset, true);
    const size = object.getUint32(offset + 4, true);
    offset += 8;
    if (offset + size > data.length) throw Error("Truncated mesh object");
    values.set(tag, data.subarray(offset, offset + size));
    offset += size;
  }
  return (tag: number) => {
    const bytes = values.get(tag);
    if (!bytes) throw Error("Missing mesh field 0x" + tag.toString(16));
    return bytes;
  };
}

function convert(field: ReturnType<typeof fields>, chain: Transform[]) {
  // Attribute descriptors contain the semantic, byte offset and float count.
  const attrs = view(field(0xe167a5fc));
  const attributes = attrs.getUint32(8, true);
  const expected = [
    [0, 0, 3],
    [6, 12, 2],
    [1, 20, 3],
  ];
  if (attributes < expected.length) throw Error("Incomplete mesh layout");
  let stride = 0;
  for (let i = 0; i < attributes; i++) {
    const start = 12 + i * 176;
    const layout = [20, 31, 37].map((index) => attrs.getUint32(start + index * 4, true));
    if (i < expected.length && layout.some((n, j) => n !== expected[i][j]))
      throw Error("Unexpected position, UV or normal layout");
    stride = Math.max(stride, layout[1] + layout[2] * 4);
  }
  const vertices = view(field(0xd31fda6a).subarray(12));
  const vertexCount = vertices.byteLength / stride;
  if (!Number.isInteger(vertexCount) || !vertexCount) throw Error("Incomplete vertex array");

  // These packages use one indexed triangle submesh.
  const submesh = fields(field(0xbd8ba9b4), 12);
  const array = submesh(0x4b568e0b);
  const count = view(array).getUint32(8, true);
  const indices = array.subarray(12);
  if (!count || indices.length !== count * 2 || count % 3)
    throw Error("Expected 16-bit triangle indices");
  const triangles = view(indices);
  for (let i = 0; i < indices.length; i += 2) {
    if (triangles.getUint16(i, true) >= vertexCount) throw Error("Index outside vertex buffer");
  }

  const result = new Uint8Array(8 + vertexCount * 32 + indices.length);
  const output = view(result);
  output.setUint32(0, vertexCount, true);
  output.setUint32(4, count, true);
  let write = 8;
  for (let offset = 0; offset < vertices.byteLength; offset += stride) {
    let [x, y, z] = vec3(vertices, offset);
    const u = vertices.getFloat32(offset + 12, true),
      v = vertices.getFloat32(offset + 16, true);
    let [nx, ny, nz] = vec3(vertices, offset + 20);
    for (const {
      position: [tx, ty, tz],
      scale: [sx, sy, sz],
      rotation,
    } of chain) {
      const [px, py, pz] = rotate([x * sx, y * sy, z * sz], rotation);
      x = px + tx;
      y = py + ty;
      z = pz + tz;
      [nx, ny, nz] = rotate([nx / sx, ny / sy, nz / sz], rotation);
    }
    const length = Math.hypot(nx, ny, nz);
    if (!length || !Number.isFinite(length)) throw Error("Invalid mesh normal");
    for (const n of [x, y, z, nx / length, ny / length, nz / length, u, v]) {
      output.setFloat32(write, n, true);
      write += 4;
    }
  }
  result.set(indices, write);
  return result;
}

// Each .bin is little-endian u32 vertexCount, u32 indexCount, interleaved
// f32 [position.xyz, normal.xyz, uv.xy] vertices, then u16 triangle indices.
export function extractScene(
  verifiedArchive: Uint8Array,
  { meshes, textures }: Scene,
): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const images = new Set(Object.values(textures).map((path) => "AmazingFeature/" + path));
  const archive = unzipSync(verifiedArchive, {
    filter: ({ name }) =>
      name === "AmazingFeature/main.scene" || name.endsWith(".mesh") || images.has(name),
  });
  const scene = archive["AmazingFeature/main.scene"];
  if (!scene) throw Error("Missing camera gift scene");
  const nodes = transforms(view(scene));
  const remaining = new Map(Object.entries(meshes));
  const decoder = new TextDecoder();
  const header = "%SerializedFormat%@\n";
  for (const [file, bytes] of Object.entries(archive)) {
    if (!file.endsWith(".mesh")) continue;
    if (decoder.decode(bytes.subarray(0, header.length)) !== header)
      throw Error("Unrecognized mesh format");
    const field = fields(bytes, 76);
    const name = decoder.decode(field(0x7c9b0c46).subarray(12));
    const binding = remaining.get(name);
    if (!binding) throw Error("Unexpected mesh " + name);
    const [target, chain] = binding;
    files[target + ".bin"] = convert(
      field,
      chain.map((index) => {
        const node = nodes[index];
        if (!node) throw Error("Missing transform for mesh " + name);
        return node;
      }),
    );
    remaining.delete(name);
  }
  if (remaining.size) throw Error("Missing meshes: " + [...remaining.keys()].join(", "));
  for (const [target, path] of Object.entries(textures)) {
    const texture = archive["AmazingFeature/" + path];
    if (!texture) throw Error("Missing texture " + target);
    files[target] = texture;
  }
  return files;
}

// Ordinals are specific to this package revision. Transform chains run
// from a mesh up to (but excluding) its dynamically tracked head pose.
export function extractCap(verifiedArchive: Uint8Array): Record<string, Uint8Array> {
  return extractScene(verifiedArchive, {
    meshes: {
      HeadOccluder: ["cap-occluder", []],
      "tiktok.002": ["cap", [8, 7]],
    },
    textures: { "cap.jpg": "texture/14359052189349494124-4867934000786521788.png" },
  });
}
