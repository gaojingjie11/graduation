import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig(({ mode }) => {
  if (mode !== "thesis") {
    throw new Error("本地副本仅启用 thesis 模式，请使用 npm run dev、npm run build 或 npm run preview。");
  }
  const proxy = {
    "/api/thesis": { target: "http://127.0.0.1:8092", changeOrigin: true },
    "/api/agent": { target: "http://127.0.0.1:8093", changeOrigin: true },
  };
  return {
    plugins: [vue()],
    optimizeDeps: {
      include: [
        "vue",
        "vue-router",
        "axios",
        "@element-plus/icons-vue",
        "echarts/core",
        "echarts/charts",
        "echarts/components",
        "echarts/renderers",
        "three",
        "three/examples/jsm/controls/OrbitControls.js",
        "three/examples/jsm/environments/RoomEnvironment.js",
        "markdown-it",
      ],
    },
    server: { host: "0.0.0.0", port: 5175, strictPort: true, proxy },
    preview: { host: "0.0.0.0", port: 4175, strictPort: true, proxy },
    build: {
      outDir: "dist-thesis",
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/three/")) return "three";
            if (id.includes("node_modules/echarts-gl") || id.includes("node_modules/claygl")) {
              return "echarts-gl";
            }
            if (id.includes("node_modules/zrender")) {
              return "zrender";
            }
            if (id.includes("node_modules/echarts")) {
              return "echarts";
            }
            if (id.includes("node_modules/element-plus") || id.includes("node_modules/@element-plus")) {
              return "element-plus";
            }
            if (id.includes("node_modules/")) {
              return "vendor";
            }
          },
        },
      },
    },
  };
});
