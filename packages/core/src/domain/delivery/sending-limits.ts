export const SENDING_LIMITS = {
  /** 5 MiB total message size, including attachments. */
  MAX_MESSAGE_BYTES: 5 * 1024 * 1024,
  /** 25 MiB when every recipient is a verified destination address. */
  MAX_MESSAGE_BYTES_VERIFIED: 25 * 1024 * 1024,
  /** 50 across to + cc + bcc. */
  MAX_RECIPIENTS: 50,
  /** 16 KiB for all custom headers combined. */
  MAX_HEADER_BYTES: 16 * 1024,
  MAX_ATTACHMENTS: 20,
  MAX_BATCH: 100,
} as const;
