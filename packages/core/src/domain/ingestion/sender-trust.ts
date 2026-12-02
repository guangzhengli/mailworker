import type { SenderAuth, TrustReason } from "@core/domain/mailbox/sender-auth";

export interface TrustAssessment {
  readonly trusted: boolean;
  /** Machine-readable reasons, for logs and for the API response. */
  readonly reasons: readonly TrustReason[];
}

export const SenderTrust = {
  assess(auth: SenderAuth): TrustAssessment {
    const reasons: TrustReason[] = [];

    let trusted = false;
    if (auth.dmarc === "pass") {
      trusted = true;
      reasons.push("dmarc_pass");
    } else if (auth.spf === "pass" && auth.dkim === "pass") {
      trusted = true;
      reasons.push("spf_dkim_pass");
    } else if (auth.dmarc === "fail") {
      reasons.push("dmarc_fail");
    } else {
      reasons.push("unauthenticated_sender");
    }

    return { trusted, reasons };
  },
} as const;
