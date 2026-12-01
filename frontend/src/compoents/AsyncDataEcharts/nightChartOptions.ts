import type { EChartsOption } from "echarts";

// Canvas charts cannot resolve CSS variables directly; translate light palette stops
// and arbitrary slate-blue RGBA alphas cleanly into the dark-mode palette.
const nightColors: Readonly<Record<string, string>> = {
  "#3b6284": "#8abce8",
  "#47769a": "#8abce8",
  "#3b62841c": "#8abce830",
  "#3b628400": "#8abce800",
  "#adc5db": "#35516d",
  "#668db0": "#5c8bb8",
  "#2f5373": "#94c6f0",
  "#c57438": "#edaf7c",
  "#d95f24": "#edaf7c",
  "#b94c19": "#efbd97",
  "#985628": "#efbd97",
  "#a85f2a": "#efbd97",
  "#b58242": "#d8a875",
  "#b84948": "#f49491",
  "#c44949": "#f49491",
  "#c83636": "#f49491",
  "#6e7d8f": "#a4b5c6",
  "#7b8898": "#9ab0c7",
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
  "#f7f9fb": "#202e3f",
  "#edf3f8": "#213449",
  "#ffffff": "#1a2533",
  "#fff": "#1a2533",
};

const accentRgbaPattern = /^rgba\(\s*59\s*,\s*98\s*,\s*132\s*,\s*([0-9.]+)\s*\)$/i;
const inkRgbaPattern = /^rgba\(\s*21\s*,\s*33\s*,\s*50\s*,\s*([0-9.]+)\s*\)$/i;

function mapColorString(raw: string): string {
  const direct = nightColors[raw];
  if (direct) return direct;
  const accentMatch = raw.match(accentRgbaPattern);
  if (accentMatch) {
    const alpha = Math.min(1, Number(accentMatch[1]) * 1.25);
    return `rgba(138, 188, 232, ${Number(alpha.toFixed(3))})`;
  }
  const inkMatch = raw.match(inkRgbaPattern);
  if (inkMatch) {
    return `rgba(6, 12, 20, ${inkMatch[1]})`;
  }
  return raw;
}

function translateColors(value: unknown, key?: string): unknown {
  if (typeof value === "string") return mapColorString(value);
  if (Array.isArray(value)) {
    if (key === "data" && value.every((item) => item === null || Array.isArray(item) || typeof item !== "object")) {
      return value;
    }
    return value.map((item) => translateColors(item));
  }
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value).map(([name, entry]) => [
        name,
        name === "backgroundColor" && entry === "#152132"
          ? "#172231"
          : name === "backgroundColor" && entry === "#ffffff"
            ? "#1a2533"
            : translateColors(entry, name),
      ]),
    );
  }
  return value;
}

export function nightChartOptions(option: EChartsOption): EChartsOption {
  return { ...(translateColors(option) as EChartsOption), darkMode: true };
}
