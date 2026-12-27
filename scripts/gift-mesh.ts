// Export the two pinned camera-gift scenes in head-tracker coordinates.
// Each .bin is little-endian u32 vertexCount, u32 indexCount, interleaved
// f32 [position.xyz, normal.xyz, uv.xy] vertices, then u16 triangle indices.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";

interface Scene {
  sha256: string;
  meshes: Record<string, [name: string, nodes: number[]]>;
  textures: Record<string, string>;
}

// Ordinals are specific to each verified package revision. Transform chains
// start at a mesh and end just before its dynamically tracked head pose.
const packages: Record<string, Scene> = {
  "24243": {
    sha256: "62269f1da094e7e44357e75b16bf5c0469aff5d4e44f43f7b46d7cd4f740c46e",
    meshes: {
      HeadOccluder: ["cap-occluder", []],
      "tiktok.002": ["cap", [8, 7]],
    },
    textures: { "cap.jpg": "texture/14359052189349494124-4867934000786521788.png" },
  },
  "90250": {
    sha256: "6ab32e535742474da5fa03882687a8336308f8696e503582c9bb56cc53d454ea",
    meshes: {
      occluder: ["hat-occluder", []],
      Mustache_Mustache_0_1: ["mustache", [9]],
      CowBoyHat_2: ["hat", [10]],
    },
    textures: {
      "hat.png": "image/gvdigrdt1649751221amprvjdl_1649665902.png",
      "mustache.png": "image/jjqabocg1649750775goacdttd_1649742784.png",
    },
  },
};

type Vec3 = [number, number, number];
type Quaternion = [number, number, number, number];
interface Transform {
  position: Vec3;
  scale: Vec3;
  rotation: Quaternion;
}

function vec3(bytes: Buffer, offset: number): Vec3 {
  return [bytes.readFloatLE(offset), bytes.readFloatLE(offset + 4), bytes.readFloatLE(offset + 8)];
}

function transforms(scene: Buffer) {
  // Each tagged transform stores position, scale and a quaternion in XYZW order.
  const marker = Buffer.alloc(8);
  marker.writeUInt32LE(0xaaf52b45);
  marker.writeUInt32LE(20, 4);
  const nodes: Transform[] = [];
  for (let i = scene.indexOf(marker); i >= 0; i = scene.indexOf(marker, i + marker.length)) {
    nodes.push({
      position: vec3(scene, i + 16),
      scale: vec3(scene, i + 44),
      rotation: [...vec3(scene, i + 72), scene.readFloatLE(i + 84)],
    });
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
function fields(data: Buffer, start: number) {
  const count = data.readUInt32LE(start + 8);
  const values = new Map<number, Buffer>();
  let offset = start + 12;
  for (let i = 0; i < count; i++) {
    const tag = data.readUInt32LE(offset);
    const size = data.readUInt32LE(offset + 4);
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
  const attrs = field(0xe167a5fc);
  const attributes = attrs.readUInt32LE(8);
  const expected = [
    [0, 0, 3],
    [6, 12, 2],
    [1, 20, 3],
  ];
  if (attributes < expected.length) throw Error("Incomplete mesh layout");
  let stride = 0;
  for (let i = 0; i < attributes; i++) {
    const start = 12 + i * 176;
    const layout = [20, 31, 37].map((index) => attrs.readUInt32LE(start + index * 4));
    if (i < expected.length && layout.some((n, j) => n !== expected[i][j]))
      throw Error("Unexpected position, UV or normal layout");
    stride = Math.max(stride, layout[1] + layout[2] * 4);
  }
  const vertices = field(0xd31fda6a).subarray(12);
  const vertexCount = vertices.length / stride;
  if (!Number.isInteger(vertexCount) || !vertexCount) throw Error("Incomplete vertex array");

  // These packages use one indexed triangle submesh.
  const submesh = fields(field(0xbd8ba9b4), 12);
  const array = submesh(0x4b568e0b);
  const count = array.readUInt32LE(8);
  const indices = array.subarray(12);
  if (!count || indices.length !== count * 2 || count % 3)
    throw Error("Expected 16-bit triangle indices");
  for (let i = 0; i < indices.length; i += 2) {
    if (indices.readUInt16LE(i) >= vertexCount) throw Error("Index outside vertex buffer");
  }

  const result = Buffer.alloc(8 + vertexCount * 32 + indices.length);
  result.writeUInt32LE(vertexCount);
  result.writeUInt32LE(count, 4);
  let write = 8;
  for (let offset = 0; offset < vertices.length; offset += stride) {
    let [x, y, z] = vec3(vertices, offset);
    const u = vertices.readFloatLE(offset + 12),
      v = vertices.readFloatLE(offset + 16);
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
      result.writeFloatLE(n, write);
      write += 4;
    }
  }
  indices.copy(result, write);
  return result;
}

export async function exportMeshes(source: string, output: string): Promise<void> {
  const files = new Map<string, Uint8Array>();
  for (const [effect, { sha256, meshes, textures }] of Object.entries(packages)) {
    const raw = await readFile(join(source, effect + ".zip"));
    if (createHash("sha256").update(raw).digest("hex") !== sha256)
      throw Error("Unsupported archive revision for effect " + effect);
    const images = new Set(Object.values(textures).map((path) => "AmazingFeature/" + path));
    const archive = unzipSync(raw, {
      filter: ({ name }) =>
        name === "AmazingFeature/main.scene" || name.endsWith(".mesh") || images.has(name),
    });
    const nodes = transforms(Buffer.from(archive["AmazingFeature/main.scene"]));
    const remaining = new Map(Object.entries(meshes));
    for (const [file, bytes] of Object.entries(archive)) {
      if (!file.endsWith(".mesh")) continue;
      const data = Buffer.from(bytes);
      if (data.indexOf("%SerializedFormat%@\n") !== 0) throw Error("Unrecognized mesh format");
      const field = fields(data, 76);
      const name = field(0x7c9b0c46).subarray(12).toString("utf8");
      const binding = remaining.get(name);
      if (!binding) throw Error("Unexpected mesh " + name);
      const [target, chain] = binding;
      files.set(
        target + ".bin",
        convert(
          field,
          chain.map((index) => nodes[index]),
        ),
      );
      remaining.delete(name);
    }
    if (remaining.size) throw Error("Missing meshes in effect " + effect);
    for (const [target, path] of Object.entries(textures)) {
      const texture = archive["AmazingFeature/" + path];
      if (!texture) throw Error("Missing texture " + target);
      files.set(target, texture);
    }
  }
  await mkdir(output, { recursive: true });
  for (const [name, data] of files) await writeFile(join(output, name), data);
}

if (import.meta.main) {
  const [source, output] = process.argv.slice(2);
  if (!source || !output)
    throw Error("Usage: bun scripts/gift-mesh.ts <archive directory> <output directory>");
  await exportMeshes(source, output);
}
