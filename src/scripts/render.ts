const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  uv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Lights the trail as if it were a wet surface, its height given by how much slime is there. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
uniform sampler2D trail;
uniform float dark;
out vec4 color;

float at(ivec2 p) {
  ivec2 edge = textureSize(trail, 0) - 1;
  float t = texelFetch(trail, clamp(p, ivec2(0), edge), 0).r;
  return 1.0 - exp(-t * 0.42);
}

vec4 weights(float t) {
  float s = 1.0 - t;
  return vec4(s * s * s, 4.0 - 6.0 * t * t + 3.0 * t * t * t, 4.0 - 6.0 * s * s + 3.0 * s * s * s, t * t * t) / 6.0;
}
vec4 slopes(float t) {
  float s = 1.0 - t;
  return vec4(-s * s, 3.0 * t * t - 4.0 * t, 1.0 + 2.0 * t - 3.0 * t * t, t * t) * 0.5;
}

/** Cubic B-spline of the height (x) and its gradient (yz). */
vec3 surface(vec2 p) {
  p -= 0.5;
  ivec2 cell = ivec2(floor(p));
  vec2 f = fract(p);
  vec4 wx = weights(f.x), wy = weights(f.y), sx = slopes(f.x), sy = slopes(f.y);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    vec4 row = vec4(at(cell + ivec2(-1, j - 1)), at(cell + ivec2(0, j - 1)), at(cell + ivec2(1, j - 1)), at(cell + ivec2(2, j - 1)));
    float value = dot(row, wx);
    sum += vec3(value * wy[j], dot(row, sx) * wy[j], value * sy[j]);
  }
  return sum;
}

void main() {
  vec3 s = surface(uv * vec2(textureSize(trail, 0)));
  float h = s.x;
  vec3 normal = normalize(vec3(-s.yz * 3.2, 1.0));
  vec3 light = normalize(vec3(-0.45, -0.75, 0.62));
  float diffuse = clamp(dot(normal, light), 0.0, 1.0);
  float gloss = pow(clamp(dot(normal, normalize(light + vec3(0.0, 0.0, 1.0))), 0.0, 1.0), 48.0);
  float cover = smoothstep(0.05, 0.34, h);

  vec3 night = vec3(0.055, 0.058, 0.043);
  vec3 slime = mix(vec3(0.42, 0.24, 0.02), vec3(1.0, 0.80, 0.08), smoothstep(0.08, 0.75, h));
  slime *= 0.45 + 0.85 * diffuse;
  vec3 onDark = mix(night + vec3(0.10, 0.07, 0.0) * smoothstep(0.0, 0.1, h), slime, cover) + gloss * cover * vec3(0.75, 0.72, 0.55);

  vec3 yolk = vec3(0.985, 0.815, 0.10);
  vec3 ink = mix(vec3(0.20, 0.13, 0.02), vec3(0.055, 0.048, 0.035), smoothstep(0.1, 0.6, h));
  vec3 onLight = mix(yolk * (1.0 - 0.10 * smoothstep(0.0, 0.1, h)), ink, cover) + gloss * cover * vec3(0.55, 0.47, 0.25);

  color = vec4(mix(onLight, onDark, dark), 1.0);
}`;

/** Prepares a canvas for drawing trails, or returns null where WebGL 2 is missing. */
export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile");
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const dark = gl.getUniformLocation(program, "dark");

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
  }

  return (trail: Float32Array<ArrayBuffer>, width: number, height: number, isDark: boolean) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(dark, isDark ? 1 : 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, width, height, 0, gl.RED, gl.FLOAT, trail);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}
