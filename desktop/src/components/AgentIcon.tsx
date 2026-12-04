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

  // Anthropic / Claude starburst icon
  if (agent === "claude") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2.1"
        strokeLinecap="round"
        style={{ flexShrink: 0 }}
      >
        <line x1="12" y1="2.5" x2="12" y2="21.5" />
        <line x1="3.8" y1="7.2" x2="20.2" y2="16.8" />
        <line x1="20.2" y1="7.2" x2="3.8" y2="16.8" />
        <line x1="6.8" y1="3.6" x2="17.2" y2="20.4" />
        <line x1="17.2" y1="3.6" x2="6.8" y2="20.4" />
        <line x1="2.5" y1="12" x2="21.5" y2="12" />
      </svg>
    );
  }

  // OpenAI / Codex interlocking knot icon
  if (agent === "codex") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0 }}
      >
        <path d="M12 2.75a4.25 4.25 0 0 1 3.68 2.13l4.12 7.13a4.25 4.25 0 0 1 0 4.25l-1.8 3.12a4.25 4.25 0 0 1-5.8 1.56L7.4 18.17" />
        <path d="M12 21.25a4.25 4.25 0 0 1-3.68-2.13L4.2 12a4.25 4.25 0 0 1 0-4.25l1.8-3.12a4.25 4.25 0 0 1 5.8-1.56l4.8 2.77" />
        <polygon points="12,8.4 15.1,10.2 15.1,13.8 12,15.6 8.9,13.8 8.9,10.2" />
      </svg>
    );
  }

  // Antigravity (AGY) delta-orbit / 4-point star icon
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <path d="M12 3L4.5 20.5c2.2-2.6 4.7-4 7.5-4s5.3 1.4 7.5 4L12 3z" />
      <path d="M8.5 13.5c1.8-1.2 5.2-1.2 7 0" />
    </svg>
  );
}
