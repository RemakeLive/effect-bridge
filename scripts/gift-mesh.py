#!/usr/bin/env python3
"""Export the two pinned LIVE gifts in head-tracker coordinates.

Each little-endian .bin contains u32 vertexCount, u32 indexCount, interleaved
f32 [position.xyz, normal.xyz, uv.xy] vertices, then u16 triangle indices.
UVs retain their original bottom-left origin. Texture bytes are copied verbatim.
"""

import argparse
import hashlib
import io
import math
import re
import struct
import zipfile
from pathlib import Path


# The scene transform ordinals below apply only to these package revisions.
# Lists run from mesh to tracker, stopping before the tracked pose itself.
PACKAGES = {
    "24243": (
        "62269f1da094e7e44357e75b16bf5c0469aff5d4e44f43f7b46d7cd4f740c46e",
        {
            "HeadOccluder": ("cap-occluder", ()),
            "tiktok.002": ("cap", (8, 7)),  # tiktok.002, SkeletonAndRenderRoot
        },
        {"cap.jpg": "texture/14359052189349494124-4867934000786521788.png"},
    ),
    "90250": (
        "6ab32e535742474da5fa03882687a8336308f8696e503582c9bb56cc53d454ea",
        {
            "occluder": ("hat-occluder", ()),
            "Mustache_Mustache_0_1": ("mustache", (9,)),
            "CowBoyHat_2": ("hat", (10,)),
        },
        {
            "hat.png": "image/gvdigrdt1649751221amprvjdl_1649665902.png",
            "mustache.png": "image/jjqabocg1649750775goacdttd_1649742784.png",
        },
    ),
}


def transforms(scene):
    # Transform records store position, scale and XYZW rotation as tagged fields.
    marker = struct.pack("<II", 0xAAF52B45, 20)
    for match in re.finditer(re.escape(marker), scene):
        pos = match.start()
        translation = struct.unpack_from("<3f", scene, pos + 16)
        scale = struct.unpack_from("<3f", scene, pos + 44)
        rotation = struct.unpack_from("<4f", scene, pos + 72)
        yield translation, scale, rotation


def rotate(vector, q):
    x, y, z, w = q
    a, b, c = vector
    u, v, t = 2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)
    return (
        a + w * u + y * t - z * v,
        b + w * v + z * u - x * t,
        c + w * t + x * v - y * u,
    )


def object_fields(data, pos):
    # Each object starts with its type, version and field count.
    _, _, count = struct.unpack_from("<3I", data, pos)
    pos += 12
    fields = {}
    for _ in range(count):
        tag, size = struct.unpack_from("<II", data, pos)
        pos += 8
        fields[tag] = data[pos : pos + size]
        pos += size
    return fields


def convert(fields, chain):
    # Attribute descriptors contain the semantic, byte offset and float count.
    attrs = fields[0xE167A5FC]
    count = struct.unpack_from("<I", attrs, 8)[0]
    layout = []
    for i in range(count):
        descriptor = struct.unpack_from("<44I", attrs, 12 + i * 176)
        layout.append((descriptor[20], descriptor[31], descriptor[37]))
    if layout[:3] != [(0, 0, 3), (6, 12, 2), (1, 20, 3)]:
        raise ValueError("Unexpected position, UV or normal layout")
    stride = max(offset + width * 4 for _, offset, width in layout)
    vertices = fields[0xD31FDA6A][12:]
    vertex_count = len(vertices) // stride

    # Each array has a 12-byte header. These meshes have one triangle submesh.
    submesh = object_fields(fields[0xBD8BA9B4], 12)
    index_array = submesh[0x4B568E0B]
    count = struct.unpack_from("<I", index_array, 8)[0]
    indices = index_array[12:]
    if len(indices) != count * 2 or count % 3:
        raise ValueError("Expected a 16-bit triangle list")
    if max(i for (i,) in struct.iter_unpack("<H", indices)) >= vertex_count:
        raise ValueError("Index outside vertex buffer")

    output = bytearray(struct.pack("<II", vertex_count, count))
    for offset in range(0, len(vertices), stride):
        x, y, z, u, v, nx, ny, nz = struct.unpack_from("<8f", vertices, offset)
        for translation, (sx, sy, sz), rotation in chain:
            p = rotate((x * sx, y * sy, z * sz), rotation)
            x, y, z = (a + b for a, b in zip(p, translation))
            nx, ny, nz = rotate((nx / sx, ny / sy, nz / sz), rotation)
        length = math.hypot(nx, ny, nz)
        output.extend(struct.pack("<8f", x, y, z, nx / length, ny / length, nz / length, u, v))
    return output + indices


def export(source):
    files = {}
    for effect, (digest, meshes, textures) in PACKAGES.items():
        path = source / f"{effect}.zip"
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f"Unsupported archive revision: {path}")
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            scene = list(transforms(archive.read("AmazingFeature/main.scene")))
            for path in archive.namelist():
                if path.endswith(".mesh"):
                    data = archive.read(path)
                    if not data.startswith(b"%SerializedFormat%@\n"):
                        raise ValueError("Unrecognized mesh format")
                    fields = object_fields(data, 76)
                    name = fields[0x7C9B0C46][12:].decode()
                    target, nodes = meshes[name]
                    files[f"{target}.bin"] = convert(fields, [scene[i] for i in nodes])
            for target, path in textures.items():
                files[target] = archive.read("AmazingFeature/" + path)
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory with 24243.zip and 90250.zip")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    assets = export(args.source)
    args.output.mkdir(parents=True, exist_ok=True)
    for filename, contents in assets.items():
        (args.output / filename).write_bytes(contents)
