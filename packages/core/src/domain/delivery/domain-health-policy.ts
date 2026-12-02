export type CheckStatus = "pass" | "warn" | "fail" | "unknown";

export interface Check {
  readonly name: string;
  readonly status: CheckStatus;
  /** What is wrong, or what was found. Written for a person reading a terminal. */
  readonly detail: string;
  /** The next action, when there is one. */
  readonly fix?: string;
}

export interface DomainDnsRecords {
  readonly mx: readonly string[];
  /** TXT at the apex — where SPF lives. */
  readonly txt: readonly string[];
  /** TXT at `_dmarc.<domain>`. */
  readonly dmarc: readonly string[];
  /** TXT at `<selector>._domainkey.<domain>`, when a selector is known. */
  readonly dkim: readonly string[];
}

export const DomainHealthPolicy = {
  mx(records: readonly string[]): Check {
    if (records.length === 0) {
      return {
        name: "MX",
        status: "fail",
        detail: "No MX records. Nothing will ever be delivered to this domain.",
        fix: "Enable Email Routing on the zone, which creates the MX records for you.",
      };
    }
    const cloudflare = records.filter((host) => /(^|\.)mx\.cloudflare\.net\.?$/i.test(host));
    if (cloudflare.length === 0) {
      return {
        name: "MX",
        status: "fail",
        detail: `MX points elsewhere: ${records.join(", ")}. Mail is going to another provider.`,
        fix: "Point MX at Cloudflare Email Routing, or use a subdomain for Mailworker.",
      };
    }
    return {
      name: "MX",
      status: "pass",
      detail: `${cloudflare.length} Cloudflare MX record(s).`,
    };
  },

  spf(txt: readonly string[]): Check {
    const records = txt.filter((value) => value.toLowerCase().startsWith("v=spf1"));
    if (records.length === 0) {
      return {
        name: "SPF",
        status: "fail",
        detail: "No SPF record. Receivers have nothing authorizing us to send as this domain.",
        fix: 'Add a TXT record: "v=spf1 include:_spf.mx.cloudflare.net ~all"',
      };
    }
    if (records.length > 1) {
      return {
        name: "SPF",
        status: "fail",
        detail: `${records.length} SPF records. RFC 7208 makes receivers treat that as permerror.`,
        fix: "Merge them into one TXT record.",
      };
    }
    const record = records[0]!;
    if (!/include:_spf\.mx\.cloudflare\.net/i.test(record)) {
      return {
        name: "SPF",
        status: "warn",
        detail: `SPF exists but does not include Cloudflare: ${record}`,
        fix: "Add `include:_spf.mx.cloudflare.net` to the existing record.",
      };
    }
    return { name: "SPF", status: "pass", detail: record };
  },

  dmarc(txt: readonly string[]): Check {
    const record = txt.find((value) => value.toLowerCase().startsWith("v=dmarc1"));
    if (record === undefined) {
      return {
        name: "DMARC",
        status: "fail",
        detail: "No DMARC record. Gmail and Yahoo require one for bulk senders.",
        fix: 'Add a TXT record at _dmarc: "v=DMARC1; p=none; rua=mailto:you@example.com"',
      };
    }
    if (/p=none/i.test(record)) {
      return {
        name: "DMARC",
        status: "warn",
        detail: `Policy is p=none, which asks receivers to do nothing: ${record}`,
        fix: "Once reports look clean, move to p=quarantine and then p=reject.",
      };
    }
    return { name: "DMARC", status: "pass", detail: record };
  },

  dkim(selector: string | null, txt: readonly string[]): Check {
    if (selector === null) {
      return {
        name: "DKIM",
        status: "unknown",
        detail: "No selector configured, so there is nothing to look up.",
        fix: "Cloudflare publishes DKIM when the sending domain is verified.",
      };
    }
    const record = txt.find((value) => /(^|;)\s*v=DKIM1/i.test(value) || value.includes("p="));
    if (record === undefined) {
      return {
        name: "DKIM",
        status: "fail",
        detail: `No DKIM record at ${selector}._domainkey.`,
        fix: "Re-run sending-domain verification in the Cloudflare dashboard.",
      };
    }
    return { name: "DKIM", status: "pass", detail: `${selector}._domainkey is published.` };
  },

  sendingStatus(status: string): Check {
    if (status === "verified") {
      return { name: "Sending", status: "pass", detail: "Domain is verified for sending." };
    }
    return {
      name: "Sending",
      status: status === "pending" ? "warn" : "fail",
      detail:
        `Sending domain is ${status}. Until it is verified, Cloudflare only accepts ` +
        "mail to addresses already verified on the account.",
      fix: "Complete sending-domain onboarding, then re-run `mailworker doctor`.",
    };
  },

  /** The worst status present. What the CLI turns into an exit code. */
  worst(checks: readonly Check[]): CheckStatus {
    if (checks.some((check) => check.status === "fail")) return "fail";
    if (checks.some((check) => check.status === "warn")) return "warn";
    if (checks.some((check) => check.status === "unknown")) return "unknown";
    return "pass";
  },
} as const;
