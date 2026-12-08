export type AppLocale = "system" | "zh-CN" | "en";
export type ResolvedLocale = "zh-CN" | "en";

export function resolveLocale(pref?: AppLocale): ResolvedLocale {
  if (pref === "zh-CN" || pref === "en") return pref;
  if (typeof navigator !== "undefined") {
    const lang = (navigator.language || "").toLowerCase();
    if (lang.startsWith("zh")) return "zh-CN";
    if (lang) return "en";
  }
  return "zh-CN";
}

export function tr(locale: ResolvedLocale, zh: string, en: string): string {
  return locale === "en" ? en : zh;
}
