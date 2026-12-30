import { createApp, h, ref, Transition } from "vue";
import { createRouter, createWebHistory, RouterView } from "vue-router";
import {
  ElAlert,
  ElAside,
  ElAvatar,
  ElButton,
  ElContainer,
  ElDatePicker,
  ElDrawer,
  ElDropdown,
  ElDropdownItem,
  ElDropdownMenu,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElHeader,
  ElIcon,
  ElInput,
  ElLoading,
  ElMain,
  ElMenu,
  ElMenuItem,
  ElOption,
  ElOptionGroup,
  ElPagination,
  ElRadio,
  ElSelect,
  ElSwitch,
  ElTabPane,
  ElTable,
  ElTableColumn,
  ElTabs,
  ElTag,
  provideGlobalConfig,
} from "element-plus";
import zhCN from "element-plus/es/locale/lang/zh-cn";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/avatar/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/container/style/css";
import "element-plus/es/components/date-picker/style/css";
import "element-plus/es/components/drawer/style/css";
import "element-plus/es/components/dropdown/style/css";
import "element-plus/es/components/dropdown-item/style/css";
import "element-plus/es/components/dropdown-menu/style/css";
import "element-plus/es/components/empty/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/icon/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/menu/style/css";
import "element-plus/es/components/menu-item/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/radio-button/style/css";
import "element-plus/es/components/radio-group/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/switch/style/css";
import "element-plus/es/components/tab-pane/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tabs/style/css";
import "element-plus/es/components/tag/style/css";
import "element-plus/theme-chalk/dark/css-vars.css";
import { activeSession, bootstrapSession, canOpenPage, getSession, permission, readToken, type Session } from "./api/thesis";
import { clearChunkReloadMarker, recoverFromChunkLoadError } from "./utils/chunkRecovery";
import "./view/thesis/workbench.css";

const elementPlugins = [
  ElAlert,
  ElAside,
  ElAvatar,
  ElButton,
  ElContainer,
  ElDatePicker,
  ElDrawer,
  ElDropdown,
  ElDropdownItem,
  ElDropdownMenu,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElHeader,
  ElIcon,
  ElInput,
  ElLoading,
  ElMain,
  ElMenu,
  ElMenuItem,
  ElOption,
  ElOptionGroup,
  ElPagination,
  ElRadio,
  ElSelect,
  ElSwitch,
  ElTabPane,
  ElTable,
  ElTableColumn,
  ElTabs,
  ElTag,
];

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/login", component: () => import("./view/login.vue") },
    { path: "/register", component: () => import("./view/login.vue"), meta: { title: "账号注册" } },
    { path: "/change-password", redirect: "/profile" },
    { path: "/visualization", component: () => import("./view/thesis/Visualization.vue"), meta: { title: "可视化大屏" } },
    {
      path: "/",
      component: () => import("./view/layOut/index.vue"),
      children: [
        { path: "", redirect: "/homePage" },
        { path: "homePage", component: () => import("./view/homePage/index.vue"), meta: { title: "运行总览" } },
        { path: "replay", component: () => import("./view/thesis/ReplayTheater.vue"), meta: { title: "时空回放" } },
        { path: "agent", component: () => import("./view/thesis/AgentWorkbench.vue"), meta: { title: "AI 分析" } },
        { path: "device", component: () => import("./view/device/index.vue"), meta: { title: "设备档案" } },
        { path: "device/:code", component: () => import("./view/thesis/DeviceTwin.vue"), meta: { title: "设备数字孪生" } },
        { path: "dataCenter", component: () => import("./view/dataCenter/index.vue"), meta: { title: "采样分析" } },
        { path: "alerts/:id?", component: () => import("./view/thesis/Alerts.vue"), meta: { title: "告警中心" } },
        { path: "operations", component: () => import("./view/thesis/OperationsWorkspace.vue"), meta: { title: "运维协同" } },
        { path: "profile", component: () => import("./view/thesis/PersonalCenter.vue"), meta: { title: "个人中心" } },
        { path: "audit-bench", component: () => import("./view/thesis/AuditBench.vue"), meta: { title: "审计与性能" } },
        { path: "security", component: () => import("./view/thesis/SecurityWorkspace.vue"), meta: { title: "加密与凭证" } },
        { path: "system", component: () => import("./view/thesis/AccessManagement.vue"), meta: { title: "系统管理" } },
        { path: "no-access", component: () => import("./view/thesis/AccessDenied.vue"), meta: { title: "访问权限" } },
        { path: ":pathMatch(.*)*", redirect: "/homePage" },
      ],
    },
  ],
});

const legacyDeviceCodes: ReadonlyMap<string, string> = new Map([
  ["KILN-01", "RHF-01"],
  ["KILN-02", "RHF-02"],
  ["FAN-01", "IDF-01"],
]);

function evaluateRouteGuard(to: { path: string; fullPath: string; query: Record<string, unknown> }, session: Session) {
  if (!canOpenPage(to.path, session)) {
    if (to.path === "/homePage") {
      if (session.permissions.includes(permission.manage)) return "/system";
      // Freshly registered accounts can maintain their identity and request access
      // before an administrator grants the first device role.
      if (session.granularAccess && session.permissions.includes(permission.accessRequest) &&
          !session.permissions.includes(permission.assets)) return "/profile";
    }
    return { path: "/no-access", query: { next: to.fullPath } };
  }
  if (to.path === "/visualization") {
    const action = to.query.view === "history" ? permission.telemetry : to.query.view === "alarms" ? permission.alarms : undefined;
    if (action && !session.permissions.includes(action)) return { path: to.path, replace: true };
  }
  return true;
}

router.beforeEach(async (to) => {
  if (!readToken()) {
    await bootstrapSession();
  }
  if (to.path === "/login" || to.path === "/register") return readToken() ? "/homePage" : true;
  if (!readToken()) return { path: "/login", query: { next: to.fullPath } };
  if (to.path !== "/no-access" || !to.query.unavailable) {
    try {
      // On history returns, finish revalidation before restoring any page state.
      const returning = window.history.state?.readingId && window.history.state.current === to.fullPath;
      const cached = returning ? undefined : activeSession.value;
      const session = cached ?? await getSession(true);
      const decision = evaluateRouteGuard(to, session);
      if (cached) {
        // Revalidate in background so sidebar & page animations start at 0ms without network lag
        void getSession(true)
          .then((fresh) => {
            const current = router.currentRoute.value;
            const redirect = evaluateRouteGuard(current, fresh);
            if (redirect !== true) void router.replace(redirect);
          })
          .catch(() => {
            if (!readToken()) {
              void router.replace({ path: "/login", query: { next: router.currentRoute.value.fullPath, expired: "1" } });
            }
          });
      }
      if (decision !== true) return decision;
    } catch {
      return readToken()
        ? { path: "/no-access", query: { next: to.fullPath, unavailable: "1" } }
        : { path: "/login", query: { next: to.fullPath, expired: "1" } };
    }
  }
  if (to.path === "/dataCenter" && typeof to.query.code === "string") {
    const code = legacyDeviceCodes.get(to.query.code);
    if (code) return { path: to.path, query: { ...to.query, code }, hash: to.hash, replace: true };
  }
});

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
const LAST_PLATFORM_PATH_KEY = "industrial-last-platform-path";
const shellTransition = ref<"shell-push" | "shell-pop" | "shell-fade">("shell-fade");

function shellKey(path: string): string {
  if (path === "/visualization") return "visualization";
  if (path === "/login" || path === "/register") return "login";
  return "workspace";
}

router.afterEach((to, _from, failure) => {
  if (!failure) {
    clearChunkReloadMarker();
    const pageTitle = typeof to.meta.title === "string" ? to.meta.title : "";
    document.title = pageTitle ? `${pageTitle} · 工业智能平台` : "工业智能平台";
  }
});

router.beforeResolve((to, from) => {
  if (!from.matched.length) {
    shellTransition.value = "shell-fade";
    return;
  }
  const fromKey = shellKey(from.path);
  const toKey = shellKey(to.path);
  if (fromKey === toKey) return;
  if (fromKey === "workspace" && toKey === "visualization") {
    shellTransition.value = "shell-push";
    if (from.path !== "/no-access") {
      try {
        sessionStorage.setItem(LAST_PLATFORM_PATH_KEY, from.fullPath);
      } catch {
        /* ignore storage failures */
      }
    }
  } else if (fromKey === "visualization" && toKey === "workspace") {
    shellTransition.value = "shell-pop";
  } else {
    shellTransition.value = "shell-fade";
  }
});

window.addEventListener("thesis-session-expired", () => {
  const current = router.currentRoute.value;
  if (current.path === "/login" || current.path === "/register") return;
  void router.replace({ path: "/login", query: { next: current.fullPath, expired: "1" } });
});

const RootApp = {
  setup() {
    return () =>
      h(RouterView, null, {
        default: ({ Component, route }: { Component?: unknown; route: { path: string } }) =>
          h(
            Transition,
            { name: shellTransition.value, mode: "out-in" },
            () => (Component ? h(Component as never, { key: shellKey(route.path) }) : null),
          ),
      });
  },
};

const app = createApp(RootApp).use(router);
for (const plugin of elementPlugins) {
  app.use(plugin as never);
}
provideGlobalConfig({ locale: zhCN }, app as never, true);
app.mount("#app");
