// The installer bakes the scene transforms. The browser supplies a
// tracked rotation, depth pass and simple lighting in place of AmazingEngine.
import { image } from "./media.js";

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
uniform mat4 pose;
uniform float roll, padding;
uniform vec3 nose;
out vec2 tex;
out vec3 N;
void main() {
    mat3 rotation = mat3(normalize(pose[0].xyz),normalize(pose[1].xyz),normalize(pose[2].xyz));
    vec3 p = rotation * (position - nose);
    // The compositor already rotates the whole layer by the eye line.
    float c=cos(roll),s=sin(roll);
    p.xy=mat2(c,s,-s,c)*p.xy;
    // Orthographic fit in a 3.5-face-width square, in scene units.
    float scale=2./(padding*3.5*14.5);
    gl_Position=vec4(p.xy*scale,-p.z/60.,1.);
    N=rotation*normal;
    tex=vec2(uv.x,1.-uv.y);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 N;
in vec2 tex;
uniform sampler2D albedo;
uniform float alpha;
uniform float exposure;
out vec4 color;
void main() {
    vec4 base=texture(albedo,tex);
    vec3 n=normalize(N);
    vec3 light=normalize(vec3(-.35,.7,.8));
    float diffuse=.74+.43*max(dot(n,light),0.);
    float spec=pow(max(0.,dot(n,normalize(light+vec3(0.,0.,1.)))),20.);
    color=vec4(base.rgb*exposure*diffuse+.13*spec,base.a*alpha);
}`;

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export type GiftModel = (
  pose: number[] | null,
  roll: number,
  elapsed: number | null,
  duration: number,
  padding: number,
) => HTMLCanvasElement;

export interface GiftScene {
  model(id: string): Promise<GiftModel>;
  close(): void;
}

let shared: GiftScene | undefined;
const defaultDirectory = "./live-gifts/";

export function createScene(
  root = new URL(defaultDirectory, import.meta.url).href,
  resolveFile: (name: string) => string = (name) => root + name,
): GiftScene {
  // Reuse one context and cache the five static geometry buffers across events.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 768;
  const context = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: false,
    depth: true,
    antialias: true,
  });
  if (!context) throw Error("WebGL 2 is required for camera gifts.");
  const gl = context;
  const program = gl.createProgram();
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw Error("Could not allocate gift shader");
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? "Gift shader compilation failed");
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? "Gift shader linking failed");
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    pose: uniform("pose"),
    nose: uniform("nose"),
    roll: uniform("roll"),
    padding: uniform("padding"),
    alpha: uniform("alpha"),
    exposure: uniform("exposure"),
  };
  let closed = false;
  const meshes = new Map<string, Promise<() => void>>();
  async function load(name: string) {
    const depth = name.endsWith("-occluder");
    const [response, tex] = await Promise.all([
      fetch(resolveFile(name + ".bin")),
      depth ? null : image(resolveFile(name + (name === "cap" ? ".jpg" : ".png"))),
    ]);
    if (!response.ok) throw Error("Missing " + name + " mesh. Prepare media with bun run gifts.");
    const data = await response.arrayBuffer();
    if (closed) throw Error("Gift scene is closed");
    const [vertices, count] = new Uint32Array(data, 0, 2);
    if (!count || !vertices || data.byteLength !== 8 + 32 * vertices + 2 * count)
      throw Error("Invalid gift mesh");
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data, 8, vertices * 8), gl.STATIC_DRAW);
    for (const [i, len, offset] of [
      [0, 3, 0],
      [1, 3, 12],
      [2, 2, 24],
    ] as const) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, len, gl.FLOAT, false, 32, offset);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ELEMENT_ARRAY_BUFFER,
      new Uint16Array(data, 8 + 32 * vertices, count),
      gl.STATIC_DRAW,
    );
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (tex) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tex);
    else
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(4),
      );
    gl.generateMipmap(gl.TEXTURE_2D);
    return () => {
      gl.colorMask(!depth, !depth, !depth, !depth);
      gl.bindVertexArray(vao);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1f(uniforms.exposure, name === "hat" ? 2.25 : name === "mustache" ? 1.55 : 1.14);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    };
  }
  async function model(id: string): Promise<GiftModel> {
    const cap = id === "6104";
    if (!cap && id !== "6427") throw Error("Unsupported 3D gift");
    const parts = cap ? ["cap-occluder", "cap"] : ["hat-occluder", "hat", "mustache"];
    const draw = await Promise.all(
      parts.map((name) => {
        const cached = meshes.get(name);
        if (cached) return cached;
        const pending = load(name).catch((error: unknown) => {
          meshes.delete(name);
          throw error;
        });
        meshes.set(name, pending);
        return pending;
      }),
    );
    let updates = 0;
    return (pose, roll, elapsed, duration, padding) => {
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // Nose tips on each package's head occluder, paired with landmark 1.
      gl.uniform3f(uniforms.nose, 0, cap ? -1.8 : -2.652, 5.875);
      gl.uniformMatrix4fv(uniforms.pose, false, pose ?? identity);
      gl.uniform1f(uniforms.roll, roll);
      gl.uniform1f(uniforms.padding, padding);
      // FadeInOut and GraphSystem use different clocks in the source scenes.
      if (elapsed === null || elapsed === 0) updates = 0;
      const opacity =
        elapsed === null
          ? 1
          : cap
            ? Math.max(0, Math.min(1, elapsed / 300, (duration - elapsed) / 300))
            : Math.min(1, ++updates / 10);
      gl.uniform1f(uniforms.alpha, opacity);
      for (const paint of draw) paint();
      return canvas;
    };
  }
  return {
    model,
    close() {
      if (closed) return;
      closed = true;
      meshes.clear();
      // This context belongs only to the offscreen scene. The main canvas
      // remains available to the host after disposal.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

export function giftModel(id: string): Promise<GiftModel> {
  shared ??= createScene();
  return shared.model(id);
}
