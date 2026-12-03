export class Notifier {
  constructor(private readonly barkUrl?: string) {}

  async notify(opts: {
    title: string;
    body: string;
    group?: string;
    level?: "active" | "timeSensitive" | "passive";
  }): Promise<void> {
    if (!this.barkUrl) return;
    try {
      const base = this.barkUrl.replace(/\/$/, "");
      await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: opts.title,
          body: opts.body,
          group: opts.group ?? "AgentDeck",
          level: opts.level ?? "timeSensitive",
        }),
      });
    } catch (err) {
      console.warn("[Notifier] Failed to send Bark push:", err);
    }
  }
}
