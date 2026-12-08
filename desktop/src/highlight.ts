export type HighlightLang =
  | "typescript"
  | "javascript"
  | "python"
  | "rust"
  | "go"
  | "swift"
  | "json"
  | "css"
  | "html"
  | "yaml"
  | "toml"
  | "sql"
  | "shell"
  | "text";

const EXT_LANG: Record<string, HighlightLang> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  rs: "rust",
  go: "go",
  swift: "swift",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "css",
  less: "css",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  sql: "sql",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
};

export function detectLanguage(filePath: string): HighlightLang {
  const name = filePath.split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "text";
  const ext = name.slice(dot + 1).toLowerCase();
  return EXT_LANG[ext] ?? "text";
}

const KEYWORDS: Record<string, Set<string>> = {
  typescript: new Set([
    "import", "export", "from", "default", "const", "let", "var", "function", "return",
    "if", "else", "for", "while", "do", "switch", "case", "break", "continue", "try",
    "catch", "finally", "throw", "new", "class", "extends", "implements", "interface",
    "type", "enum", "async", "await", "typeof", "keyof", "in", "of", "as", "is", "true",
    "false", "null", "undefined", "void", "never", "any", "unknown", "boolean", "string",
    "number", "readonly", "private", "public", "protected", "static",
  ]),
  javascript: new Set([
    "import", "export", "from", "default", "const", "let", "var", "function", "return",
    "if", "else", "for", "while", "do", "switch", "case", "break", "continue", "try",
    "catch", "finally", "throw", "new", "class", "extends", "async", "await", "typeof",
    "in", "of", "true", "false", "null", "undefined", "void", "this", "super",
  ]),
  python: new Set([
    "import", "from", "as", "def", "class", "return", "if", "elif", "else", "for",
    "while", "break", "continue", "try", "except", "finally", "raise", "with", "yield",
    "async", "await", "pass", "lambda", "in", "is", "not", "and", "or", "True", "False",
    "None", "self",
  ]),
  rust: new Set([
    "use", "mod", "pub", "fn", "let", "mut", "const", "static", "struct", "enum",
    "impl", "trait", "for", "in", "while", "loop", "if", "else", "match", "return",
    "break", "continue", "async", "await", "move", "ref", "where", "type", "as",
    "true", "false", "Some", "None", "Ok", "Err", "self", "Self", "crate",
  ]),
  go: new Set([
    "package", "import", "func", "var", "const", "type", "struct", "interface", "map",
    "chan", "if", "else", "for", "range", "switch", "case", "default", "break",
    "continue", "return", "go", "defer", "select", "true", "false", "nil",
  ]),
  swift: new Set([
    "import", "struct", "class", "enum", "protocol", "extension", "func", "var", "let",
    "if", "else", "guard", "switch", "case", "default", "for", "in", "while", "repeat",
    "return", "break", "continue", "throw", "throws", "try", "catch", "async", "await",
    "private", "fileprivate", "internal", "public", "open", "static", "self", "Self",
    "true", "false", "nil", "some", "any", "mutating", "init", "deinit",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
    "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "AS",
    "AND", "OR", "NOT", "NULL", "ORDER", "BY", "GROUP", "HAVING", "LIMIT", "DISTINCT",
    "select", "from", "where", "insert", "into", "values", "update", "set", "delete",
    "create", "table", "join", "on", "as", "and", "or", "not", "null", "order", "by",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case",
    "esac", "function", "return", "local", "export", "source", "echo", "exit", "true", "false",
  ]),
  json: new Set(["true", "false", "null"]),
  yaml: new Set(["true", "false", "null", "yes", "no"]),
  toml: new Set(["true", "false"]),
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildTokenRegex(lang: HighlightLang): RegExp {
  if (lang === "html") {
    return /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)|(\s[A-Za-z_:][\w:.-]*(?==))|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/?>)/g;
  }
  if (lang === "css") {
    return /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg)?\b)|(--[\w-]+)|(@[a-z-]+)|([a-z-]+(?=\s*:))/g;
  }
  if (lang === "python" || lang === "shell" || lang === "yaml" || lang === "toml") {
    return /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
  }
  if (lang === "sql") {
    return /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
  }
  if (lang === "json") {
    return /("(?:\\.|[^"\\])*"(?=\s*:))|("(?:\\.|[^"\\])*")|(\b-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b(?:true|false|null)\b)/g;
  }
  // C-like: typescript, javascript, rust, go, swift
  return /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
}

export function highlightLine(line: string, lang: HighlightLang): string {
  if (lang === "text" || !line) return escapeHtml(line);

  const re = buildTokenRegex(lang);
  const kwSet = KEYWORDS[lang];
  let out = "";
  let lastIdx = 0;

  for (const m of line.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > lastIdx) {
      out += escapeHtml(line.slice(lastIdx, idx));
    }
    const full = m[0];
    if (lang === "html") {
      if (m[1]) out += `<span class="tok-comment">${escapeHtml(full)}</span>`;
      else if (m[2] || m[5]) out += `<span class="tok-tag">${escapeHtml(full)}</span>`;
      else if (m[3]) out += `<span class="tok-attr">${escapeHtml(full)}</span>`;
      else if (m[4]) out += `<span class="tok-string">${escapeHtml(full)}</span>`;
      else out += escapeHtml(full);
    } else if (lang === "css") {
      if (m[1]) out += `<span class="tok-comment">${escapeHtml(full)}</span>`;
      else if (m[2]) out += `<span class="tok-string">${escapeHtml(full)}</span>`;
      else if (m[3] || m[4]) out += `<span class="tok-number">${escapeHtml(full)}</span>`;
      else if (m[5] || m[6] || m[7]) out += `<span class="tok-attr">${escapeHtml(full)}</span>`;
      else out += escapeHtml(full);
    } else if (lang === "json") {
      if (m[1]) out += `<span class="tok-attr">${escapeHtml(full)}</span>`;
      else if (m[2]) out += `<span class="tok-string">${escapeHtml(full)}</span>`;
      else if (m[3]) out += `<span class="tok-number">${escapeHtml(full)}</span>`;
      else if (m[4]) out += `<span class="tok-keyword">${escapeHtml(full)}</span>`;
      else out += escapeHtml(full);
    } else {
      if (m[1]) out += `<span class="tok-comment">${escapeHtml(full)}</span>`;
      else if (m[2]) out += `<span class="tok-string">${escapeHtml(full)}</span>`;
      else if (m[3]) out += `<span class="tok-number">${escapeHtml(full)}</span>`;
      else if (m[4]) {
        if (kwSet?.has(full)) {
          out += `<span class="tok-keyword">${escapeHtml(full)}</span>`;
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(full)) {
          out += `<span class="tok-type">${escapeHtml(full)}</span>`;
        } else {
          out += escapeHtml(full);
        }
      } else {
        out += escapeHtml(full);
      }
    }
    lastIdx = idx + full.length;
  }

  if (lastIdx < line.length) {
    out += escapeHtml(line.slice(lastIdx));
  }
  return out;
}
