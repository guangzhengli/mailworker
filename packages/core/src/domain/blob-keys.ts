export const BlobKeys = {
  rawMessage(accountId: string, messageId: string): string {
    return `raw/${accountId}/${messageId}.eml`;
  },
  messageBody(accountId: string, messageId: string): string {
    return `body/${accountId}/${messageId}.json`;
  },
  attachment(accountId: string, messageId: string, attachmentId: string): string {
    return `att/${accountId}/${messageId}/${attachmentId}`;
  },
  deliveryPayload(accountId: string, deliveryId: string): string {
    return `out/${accountId}/${deliveryId}.json`;
  },
} as const;
