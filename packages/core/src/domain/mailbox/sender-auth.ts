export type AuthResult =
  | "pass"
  | "fail"
  | "softfail"
  | "neutral"
  | "none"
  | "temperror"
  | "permerror"
  | "unknown";

const KNOWN_RESULTS = new Set<string>([
  "pass",
  "fail",
  "softfail",
  "neutral",
  "none",
  "temperror",
  "permerror",
]);

export interface SenderAuth {
  readonly spf: AuthResult;
  readonly dkim: AuthResult;
  readonly dmarc: AuthResult;
}

export const UNKNOWN_SENDER_AUTH: SenderAuth = {
  spf: "unknown",
  dkim: "unknown",
  dmarc: "unknown",
};

export type TrustReason =
  | "dmarc_pass"
  | "spf_dkim_pass"
  | "unauthenticated_sender"
  | "dmarc_fail";

export const SenderAuth = {
  parseResult(input: string | null | undefined): AuthResult {
    if (input === null || input === undefined) return "unknown";
    const value = input.trim().toLowerCase();
    return KNOWN_RESULTS.has(value) ? (value as AuthResult) : "unknown";
  },

  fromHeader(header: string | null | undefined): SenderAuth {
    if (!header) return UNKNOWN_SENDER_AUTH;
    const read = (method: "spf" | "dkim" | "dmarc"): AuthResult => {
      const match = new RegExp(`(?:^|[;\\s])${method}\\s*=\\s*([a-zA-Z]+)`).exec(header);
      return SenderAuth.parseResult(match?.[1]);
    };
    return { spf: read("spf"), dkim: read("dkim"), dmarc: read("dmarc") };
  },
} as const;
