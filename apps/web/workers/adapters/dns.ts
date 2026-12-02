import type { DnsResolver } from "@mailworker/core";

const ENDPOINT = "https://cloudflare-dns.com/dns-query";

export class DohResolver implements DnsResolver {
  async txt(name: string): Promise<string[]> {
    return (await this.query(name, "TXT")).map((value) =>
      value.split(/"\s*"/g).join("").replace(/^"|"$/g, ""),
    );
  }

  async mx(name: string): Promise<string[]> {
    return (await this.query(name, "MX"))
      .map((value) => {
        // `10 mx.example.com.` — preference, then host.
        const match = /^(\d+)\s+(\S+?)\.?$/.exec(value.trim());
        return match === null ? null : { preference: Number(match[1]), host: match[2]! };
      })
      .filter((entry): entry is { preference: number; host: string } => entry !== null)
      .sort((a, b) => a.preference - b.preference)
      .map((entry) => entry.host);
  }

  private async query(name: string, type: "TXT" | "MX"): Promise<string[]> {
    try {
      const url = new URL(ENDPOINT);
      url.searchParams.set("name", name);
      url.searchParams.set("type", type);

      const response = await fetch(url, { headers: { accept: "application/dns-json" } });
      if (!response.ok) return [];

      const body = (await response.json()) as { Answer?: { type: number; data: string }[] };
      return (body.Answer ?? []).map((answer) => answer.data);
    } catch {
      return [];
    }
  }
}
