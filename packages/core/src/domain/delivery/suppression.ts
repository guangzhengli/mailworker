import type { EmailAddress } from "@core/domain/email-address";

export type SuppressionReason = "hard_bounce" | "soft_bounce" | "complaint" | "manual";

export interface SuppressionEntry {
  readonly address: EmailAddress;
  readonly reason: SuppressionReason;
  /** `cf_sync` when mirrored from Cloudflare's account list, `local` when ours. */
  readonly source: "cf_sync" | "local";
  readonly createdAt: Date;
}
