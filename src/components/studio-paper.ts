import { ShaderMount, colorPanelsFragmentShader, getShaderColorFromString } from "@paper-design/shaders";

// One transparent, bounded layer. The JPG and the paper illustration remain
// visible on machines without a GPU, including reduced-motion/print views.
export function mountPaper(el: HTMLElement, colors: string[]) {
  // The desktop protocol requires a nonce for style elements. The canvas
  // layout is in studio-motion.css so the library needn't inject CSS.
  const nonce = document.querySelector<HTMLMetaElement>('meta[name="style-nonce"]')?.content;
  if (nonce && !document.querySelector("style[data-paper-shader]")) {
    const marker = document.createElement("style");
    marker.nonce = nonce;
    marker.setAttribute("data-paper-shader", "");
    document.head.append(marker);
  }
  const uniforms = (values: string[]) => ({
    u_colors: values.map(c => getShaderColorFromString(c)), u_colorsCount: values.length,
  });
  const shader = new ShaderMount(el, colorPanelsFragmentShader, {
    ...uniforms(colors), u_colorBack: [0, 0, 0, 0],
    u_density: 2.3, u_edges: true, u_length: 1.75, u_angle1: .26, u_angle2: -.18,
    u_blur: .025, u_fadeIn: .28, u_fadeOut: .35, u_gradient: .88,
    u_scale: 1.4, u_rotation: -18, u_offsetX: .03, u_offsetY: 0,
    u_fit: 1, u_originX: .5, u_originY: .5, u_worldWidth: 0, u_worldHeight: 0,
  }, { alpha: true, antialias: false, powerPreference: "low-power" },
  0, 6800, 1, 360000);

  return {
    palette: (values: string[]) => shader.setUniforms(uniforms(values)),
    play: (active: boolean) => shader.setSpeed(active ? .31 : 0),
    dispose: () => shader.dispose(),
  };
}
