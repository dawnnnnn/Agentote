import { Atom, Sparkles, Terminal } from "lucide-react";
import type { AgentKind } from "../types";

export function agentColor(agent: AgentKind): string {
  switch (agent) {
    case "claude":
      return "var(--claude)";
    case "codex":
      return "var(--codex)";
    case "antigravity":
      return "var(--agy)";
  }
}

export function agentLabel(agent: AgentKind): string {
  switch (agent) {
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    case "antigravity":
      return "Antigravity";
  }
}

export function AgentIcon({ agent, size = 14 }: { agent: AgentKind; size?: number }) {
  const color = agentColor(agent);
  if (agent === "claude") return <Sparkles size={size} color={color} />;
  if (agent === "codex") return <Terminal size={size} color={color} />;
  return <Atom size={size} color={color} />;
}
