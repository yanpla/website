import { carry, sameSize, type Layout } from "./layout";
import type { Frame } from "./worker";

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

/** Turns a trail into a surface: its height (x) and slope (yz). Runs once per simulated step. */
const SURFACE = `#version 300 es
precision highp float;
uniform highp sampler2D trail;
uniform ivec2 size;
out vec4 surface;

float at(ivec2 p) {
  return 1.0 - exp(-0.42 * texelFetch(trail, clamp(p, ivec2(0), size - 1), 0).r);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float slopeX = at(p + ivec2(1, 0)) - at(p - ivec2(1, 0));
  float slopeY = at(p + ivec2(0, 1)) - at(p - ivec2(0, 1));
  surface = vec4(at(p), slopeX * 0.5, slopeY * 0.5, 1.0);
}`;

/** The surface somewhere between two steps, still at one texel per cell. */
const BLEND = `#version 300 es
precision highp float;
uniform highp sampler2D before;
uniform highp sampler2D after;
uniform float phase;
out vec4 surface;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  surface = mix(texelFetch(before, p, 0), texelFetch(after, p, 0), phase);
}`;

/** Lights the surface as if it were wet. This runs for every pixel, so it has to be cheap. */
const LIGHT = `#version 300 es
precision highp float;
uniform highp sampler2D surface;
uniform vec2 size;
uniform vec4 view;
uniform float dark;
out vec4 color;

/** Cubic B-spline in four reads, each of which the GPU blends from four texels. */
vec3 smoothly(vec2 p) {
  p = clamp(p, vec2(0.5), size - 0.5) - 0.5;
  vec2 cell = floor(p), t = p - cell, s = 1.0 - t;
  vec2 w0 = s * s * s / 6.0;
  vec2 w1 = 2.0 / 3.0 - t * t * (1.0 - 0.5 * t);
  vec2 w3 = t * t * t / 6.0;
  vec2 far = 1.0 - w0 - w1;
  vec2 texel = 1.0 / vec2(textureSize(surface, 0));
  vec2 a = (cell - 0.5 + w1 / (w0 + w1)) * texel;
  vec2 b = (cell + 1.5 + w3 / far) * texel;
  return mix(
    mix(texture(surface, a).xyz, texture(surface, vec2(b.x, a.y)).xyz, far.x),
    mix(texture(surface, vec2(a.x, b.y)).xyz, texture(surface, b).xyz, far.x),
    far.y
  );
}

void main() {
  vec3 s = smoothly(gl_FragCoord.xy * view.xy + view.zw);
  float h = s.x;
  vec3 normal = normalize(vec3(-s.yz * 3.5, 1.0));
  const vec3 light = normalize(vec3(-0.45, -0.75, 0.62));
  const vec3 halfway = normalize(light + vec3(0.0, 0.0, 1.0));
  float diffuse = clamp(dot(normal, light), 0.0, 1.0);
  float cover = smoothstep(0.05, 0.34, h);
  float gloss = pow(clamp(dot(normal, halfway), 0.0, 1.0), 48.0) * cover;

  vec3 night = vec3(0.055, 0.058, 0.043);
  vec3 slime = mix(vec3(0.42, 0.24, 0.02), vec3(1.0, 0.80, 0.08), smoothstep(0.08, 0.75, h));
  slime *= 0.45 + 0.85 * diffuse;
  vec3 onDark = mix(night + vec3(0.10, 0.07, 0.0) * smoothstep(0.0, 0.1, h), slime, cover) + gloss * vec3(0.75, 0.72, 0.55);

  vec3 yolk = vec3(0.985, 0.815, 0.10);
  vec3 ink = mix(vec3(0.20, 0.13, 0.02), vec3(0.055, 0.048, 0.035), smoothstep(0.1, 0.6, h));
  vec3 onLight = mix(yolk * (1.0 - 0.10 * smoothstep(0.0, 0.1, h)), ink, cover) + gloss * vec3(0.55, 0.47, 0.25);

  color = vec4(mix(onLight, onDark, dark), 1.0);
}`;

/** Prepares a canvas for drawing trails, or returns null where the browser can't. */
export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  // Either one allows drawing into half floats
  if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float"))
    return null;

  function compile(fragment: string) {
    const program = gl!.createProgram();
    for (const [type, source] of [
      [gl!.VERTEX_SHADER, VERTEX],
      [gl!.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl!.createShader(type)!;
      gl!.shaderSource(shader, source);
      gl!.compileShader(shader);
      gl!.attachShader(program, shader);
    }
    gl!.linkProgram(program);
    return program;
  }
  const programs = [SURFACE, BLEND, LIGHT].map(compile);
  for (const program of programs) {
    if (gl.getProgramParameter(program, gl.LINK_STATUS) || gl.isContextLost()) continue;
    const logs = gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader));
    throw new Error(logs.join("\n") || "Shaders failed to link");
  }
  const [surface, blend, light] = programs;
  const uniform = (program: WebGLProgram, name: string) => gl.getUniformLocation(program, name);
  const [sizeOfTrail, phaseOf] = [uniform(surface, "size"), uniform(blend, "phase")];
  const [size, view, dark] = ["size", "view", "dark"].map((name) => uniform(light, name));
  gl.useProgram(blend);
  gl.uniform1i(uniform(blend, "after"), 1);

  function createTexture(format: GLenum, filter: GLenum, [width, height]: number[]) {
    const texture = gl!.createTexture();
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.texStorage2D(gl!.TEXTURE_2D, 1, format, width, height);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, filter);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, filter);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    return texture;
  }
  function createTarget(room: number[]) {
    const texture = createTexture(gl!.RGBA16F, gl!.LINEAR, room);
    const framebuffer = gl!.createFramebuffer();
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, framebuffer);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, texture, 0);
    return { texture, framebuffer };
  }
  type Target = ReturnType<typeof createTarget>;

  /** What the textures have room for. They only grow, so most resizes don't allocate any. */
  let room = [0, 0];
  let trail: WebGLTexture;
  let before: Target;
  let after: Target;
  let between: Target;
  /** The dish of the latest step, and whether there is a step in the same dish to blend from. */
  let layout: Layout | undefined;
  let blends = false;

  function makeRoom({ width, height }: Layout) {
    if (width <= room[0] && height <= room[1]) return;
    if (room[0]) {
      gl!.deleteTexture(trail);
      for (const { texture, framebuffer } of [before, after, between]) {
        gl!.deleteTexture(texture);
        gl!.deleteFramebuffer(framebuffer);
      }
    }
    room = [Math.max(room[0], width), Math.max(room[1], height)].map(
      (n) => Math.ceil(n / 128) * 128,
    );
    trail = createTexture(gl!.R32F, gl!.NEAREST, room);
    [before, after, between] = [createTarget(room), createTarget(room), createTarget(room)];
  }

  /** The visible part of the canvas, in pixels. */
  let across = 0;
  let down = 0;

  function pass(program: WebGLProgram, target: Target, { width, height }: Layout) {
    gl!.useProgram(program);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, target.framebuffer);
    gl!.viewport(0, 0, width, height);
  }
  function paint(...textures: WebGLTexture[]) {
    textures.forEach((texture, unit) => {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      gl!.bindTexture(gl!.TEXTURE_2D, texture);
    });
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  return {
    /**
     * Fits the canvas to its parent, which is measured in CSS pixels and has to clip it. The canvas
     * itself only grows, because replacing it at every step of a resize is slow.
     */
    resize(width: number, height: number, density: number) {
      across = Math.round(width * density);
      down = Math.round(height * density);
      const grow = (now: number, wanted: number) =>
        wanted <= now ? now : now ? Math.ceil(wanted / 256) * 256 : wanted;
      const [wide, tall] = [grow(canvas.width, across), grow(canvas.height, down)];
      if (wide !== canvas.width) canvas.width = wide;
      if (tall !== canvas.height) canvas.height = tall;
      canvas.style.width = `${wide / density}px`;
      canvas.style.height = `${tall / density}px`;
    },

    /** Takes in the next step. */
    add(frame: Frame) {
      const { width, height } = frame.layout;
      blends = !!layout && sameSize(layout, frame.layout);
      layout = frame.layout;
      makeRoom(layout);
      [before, after] = [after, before];
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, trail);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.FLOAT, frame.trail);
      pass(surface, after, layout);
      gl.uniform2i(sizeOfTrail, width, height);
      paint(trail);
    },

    /**
     * Draws the moment between the last two steps, as it looks in the dish of `now`. That can be a
     * newer one than the mould knows about, in which case this shows where it's about to end up.
     */
    draw(now: Layout, phase: number, isDark: boolean) {
      if (!layout) {
        const background = isDark ? [0.055, 0.058, 0.043] : [0.985, 0.815, 0.1];
        gl.clearColor(background[0], background[1], background[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return;
      }
      let shown = after;
      if (blends && phase < 1) {
        shown = between;
        pass(blend, between, layout);
        gl.uniform1f(phaseOf, phase);
        paint(before.texture, after.texture);
      }
      gl.useProgram(light);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, canvas.height - down, across, down);
      const { stretch, x, y } = carry(layout, now);
      const cellsAcross = now.width / across / stretch;
      const cellsDown = now.height / down / stretch;
      gl.uniform2f(size, layout.width, layout.height);
      gl.uniform4f(
        view,
        cellsAcross,
        -cellsDown,
        -x / stretch,
        canvas.height * cellsDown - y / stretch,
      );
      gl.uniform1f(dark, isDark ? 1 : 0);
      paint(shown.texture);
    },
  };
}
