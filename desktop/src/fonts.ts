import { listSystemFonts } from "./api";

const CANDIDATE_SANS = [
  "PingFang SC", "PingFang TC", "Hiragino Sans GB", "Heiti SC", "STHeiti",
  "SF Pro Text", "SF Pro Display", "Helvetica Neue", "Helvetica", "Arial",
  "Avenir Next", "Avenir", "Optima", "Gill Sans", "Verdana", "Trebuchet MS", "Tahoma", "Lucida Grande",
  "Microsoft YaHei", "Segoe UI", "Noto Sans SC", "Source Han Sans SC", "HarmonyOS Sans SC",
  "MiSans", "Alibaba PuHuiTi", "LXGW WenKai", "Inter", "Poppins", "Commissioner", "Geist", "Roboto",
  "SimHei", "DengXian",
];
const CANDIDATE_SERIF = [
  "Songti SC", "STSong", "Kaiti SC", "STKaiti", "Georgia", "Times New Roman", "Times", "Palatino",
  "Baskerville", "Didot", "Hoefler Text", "Charter", "Iowan Old Style", "New York", "Cambria", "SimSun", "Noto Serif SC",
];
const CANDIDATE_MONO = [
  "SF Mono", "Menlo", "Monaco", "Courier New", "Courier", "Andale Mono", "Consolas", "Cascadia Code",
  "JetBrains Mono", "Fira Code", "Source Code Pro", "IBM Plex Mono", "Hack", "Roboto Mono", "Lucida Console",
  "Maple Mono", "Maple Mono NF", "Berkeley Mono", "Geist Mono", "Iosevka", "MesloLGS NF", "Sarasa Mono SC",
];

export interface FontOption {
  label: string;
  family: string; // CSS font-family 值
}

function makeDetector() {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const text = "mmmmmmmmmmlliWW 中文字体测试 0123";
  const measure = (font: string) => {
    if (!ctx) return 0;
    ctx.font = `72px ${font}`;
    return ctx.measureText(text).width;
  };
  const bases = ["monospace", "serif", "sans-serif"];
  const baseWidths = bases.map((b) => measure(b));
  return (name: string) =>
    bases.some((b, i) => measure(`"${name}", ${b}`) !== baseWidths[i]);
}

const q = (name: string) => `"${name}"`;

export interface FontCatalog {
  sans: FontOption[];
  mono: FontOption[];
}

let cached: FontCatalog | null = null;
let cachedSystem: FontCatalog | null = null;

export function detectFonts(): FontCatalog {
  if (cached) return cached;
  const has = makeDetector();
  const pick = (list: string[]): FontOption[] =>
    list.filter(has).map((n) => ({ label: n, family: q(n) }));
  cached = {
    sans: [...pick(CANDIDATE_SANS), ...pick(CANDIDATE_SERIF)],
    mono: pick(CANDIDATE_MONO),
  };
  return cached;
}

const MONO_HINT_RE = /mono|code|console|consolas|menlo|monaco|courier|hack|fira|jetbrains|meslo|iosevka|geist|sarasa/i;

/** 结合 Tauri 原生枚举的本机全部已安装字体，返回完整的界面/富文本与代码字体列表 */
export async function loadAllSystemFonts(): Promise<FontCatalog> {
  if (cachedSystem) return cachedSystem;
  const base = detectFonts();
  try {
    const installed = await listSystemFonts();
    if (installed.length === 0) return base;

    const seenSans = new Set(base.sans.map((f) => f.label));
    const seenMono = new Set(base.mono.map((f) => f.label));
    const extraSans: FontOption[] = [];
    const extraMono: FontOption[] = [];

    for (const name of installed) {
      if (!name || name.startsWith(".")) continue;
      if (MONO_HINT_RE.test(name)) {
        if (!seenMono.has(name)) {
          seenMono.add(name);
          extraMono.push({ label: name, family: q(name) });
        }
      }
      if (!seenSans.has(name)) {
        seenSans.add(name);
        extraSans.push({ label: name, family: q(name) });
      }
    }

    extraSans.sort((a, b) => a.label.localeCompare(b.label));
    extraMono.sort((a, b) => a.label.localeCompare(b.label));

    cachedSystem = {
      sans: [...base.sans, ...extraSans],
      mono: [...base.mono, ...extraMono],
    };
    return cachedSystem;
  } catch {
    return base;
  }
}

export const DEFAULT_SANS =
  '"Commissioner", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", Roboto, sans-serif';
export const DEFAULT_MONO =
  '"Source Code Pro", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 0.1;
export const clampZoom = (z: number) =>
  Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;
