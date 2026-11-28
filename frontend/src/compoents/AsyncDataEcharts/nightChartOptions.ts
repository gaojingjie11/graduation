import type { EChartsOption } from "echarts";

// Canvas charts cannot resolve the CSS variables used by the surrounding UI.
const nightColors: Readonly<Record<string, string>> = {
  "#3b6284": "#8abce8",
  "#47769a": "#8abce8",
  "#3b62841c": "#8abce830",
  "#3b628400": "#8abce800",
  "rgba(59, 98, 132, 0.14)": "#8abce829",
  "rgba(59, 98, 132, 0.01)": "#8abce803",
  "rgba(59, 98, 132, 0.58)": "#8abce899",
  "#c57438": "#edaf7c",
  "#d95f24": "#edaf7c",
  "#985628": "#efbd97",
  "#a85f2a": "#efbd97",
  "#b58242": "#d8a875",
  "#b84948": "#f49491",
  "#c44949": "#f49491",
  "#c83636": "#f49491",
  "#6e7d8f": "#a4b5c6",
  "#5a6a82": "#adbed0",
  "#152132": "#d5e4f2",
  "#1b2530": "#e7eff7",
  "#cdd7e2": "#42566b",
  "#ced9e8": "#42566b",
  "#dfe5ec": "#36495d",
  "#edf1f6": "#2a3d51",
  "#e5ecf5": "#2a3d51",
  "#e7edf3": "#2a3d51",
  "#e8eef6": "#2a3d51",
  "#f7f9fb": "#202d3d",
  "#edf3f8": "#25384b",
  "#2f5373": "#91c5ef",
};

function translateColors(value: unknown, key?: string): unknown {
  if (typeof value === "string") return nightColors[value] ?? value;
  if (Array.isArray(value)) {
    // Keep large time-series and heatmap sample arrays intact.
    if (key === "data" && value.every((item) => item === null || Array.isArray(item) || typeof item !== "object")) return value;
    return value.map((item) => translateColors(item));
  }
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [
      name,
      name === "backgroundColor" && entry === "#152132"
        ? "#172231"
        : name === "backgroundColor" && entry === "#ffffff"
          ? "#1a2533"
          : translateColors(entry, name),
    ]));
  }
  return value;
}

export function nightChartOptions(option: EChartsOption): EChartsOption {
  return { ...(translateColors(option) as EChartsOption), darkMode: true };
}
