import { nextTick, readonly, ref } from "vue";

type Theme = "light" | "dark";
type ThemeDocument = Document & {
  startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> };
};

const storageKey = "industrial-workbench-theme";
const themeDocument = document as ThemeDocument;
const root = document.documentElement;
const theme = ref<Theme>(root.classList.contains("dark") ? "dark" : "light");
export const workbenchTheme = readonly(theme);

function applyTheme(next: Theme) {
  root.classList.toggle("dark", next === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0e151f" : "#e9eef4");
  theme.value = next;
}

window.addEventListener("storage", (event) => {
  if (event.key === storageKey && (event.newValue === "light" || event.newValue === "dark")) applyTheme(event.newValue);
});

let switching = false;

export async function setWorkbenchTheme(next: Theme, origin: HTMLElement) {
  if (switching || next === theme.value) return;
  const update = async () => {
    applyTheme(next);
    try { localStorage.setItem(storageKey, next); } catch { /* The current tab can still switch. */ }
    await nextTick();
  };
  if (!themeDocument.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    await update();
    return;
  }

  const rect = origin.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  switching = true;
  root.style.setProperty("--theme-origin", `${x}px ${y}px`);
  root.style.setProperty("--theme-radius", `${radius}px`);
  root.classList.add("theme-reveal");
  try {
    await themeDocument.startViewTransition(update).finished;
  } catch {
    if (theme.value !== next) await update();
  } finally {
    root.classList.remove("theme-reveal");
    root.style.removeProperty("--theme-origin");
    root.style.removeProperty("--theme-radius");
    switching = false;
  }
}
