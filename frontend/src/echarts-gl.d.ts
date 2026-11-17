declare module "echarts-gl";
declare module "echarts-gl/lib/chart/map3D";

declare module "echarts-gl/lib/util/graphicGL" {
  const graphicGL: { Shader: { import(source: string): void } };
  export default graphicGL;
}

declare module "echarts-gl/lib/util/shader/displayShadow.glsl.js" {
  const source: string;
  export default source;
}
