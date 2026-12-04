// 系统字体检测：WebKit 无法枚举本机字体，这里用候选列表 + canvas 宽度比对检测是否已安装。
const CANDIDATE_SANS = [
  "PingFang SC", "PingFang TC", "Hiragino Sans GB", "Heiti SC", "STHeiti", "Helvetica Neue", "Helvetica", "Arial",
  "Avenir Next", "Avenir", "Optima", "Gill Sans", "Verdana", "Trebuchet MS", "Tahoma", "Lucida Grande",
  "Microsoft YaHei", "Segoe UI", "Noto Sans SC", "Source Han Sans SC", "Inter", "Roboto", "SimHei", "DengXian",
];
const CANDIDATE_SERIF = [
  "Songti SC", "STSong", "Kaiti SC", "Georgia", "Times New Roman", "Times", "Palatino", "Baskerville", "Didot",
  "Hoefler Text", "Charter", "Iowan Old Style", "Cambria", "SimSun", "Noto Serif SC",
];
const CANDIDATE_MONO = [
  "SF Mono", "Menlo", "Monaco", "Courier New", "Courier", "Andale Mono", "Consolas", "Cascadia Code",
  "JetBrains Mono", "Fira Code", "Source Code Pro", "IBM Plex Mono", "Hack", "Roboto Mono", "Lucida Console",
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

export const DEFAULT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", Roboto, sans-serif';
export const DEFAULT_MONO =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 0.1;
export const clampZoom = (z: number) =>
  Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;
