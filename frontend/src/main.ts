import { createApp } from "vue";
import App from "./App.vue";
import router from "./router/index";
import { createPinia } from "pinia";
import piniaPluginPersistedstate from "pinia-plugin-persistedstate";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import * as ElementPlusIconsVue from "@element-plus/icons-vue";
import zhCN from "element-plus/dist/locale/zh-cn.mjs";
import {
  clearChunkReloadMarker,
  recoverFromChunkLoadError,
} from "./utils/chunkRecovery";
// import "echarts-gl";

window.addEventListener("vite:preloadError", (event) => {
  const preloadEvent = event as Event & { payload?: unknown };
  if (recoverFromChunkLoadError(preloadEvent.payload)) {
    event.preventDefault();
  }
});

router.onError((error, to) => {
  const targetUrl = new URL(router.resolve(to).href, window.location.href).href;
  recoverFromChunkLoadError(error, targetUrl);
});

router.afterEach((_to, _from, failure) => {
  if (!failure) {
    clearChunkReloadMarker();
  }
});

const pinia = createPinia();
pinia.use(piniaPluginPersistedstate);
const app = createApp(App);
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}
app.use(router);
app.use(pinia);
app.use(ElementPlus, {
  locale: zhCN,
});

app.mount("#app");
