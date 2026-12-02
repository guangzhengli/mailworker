import { runRepositoryConformance } from "@core/testing/conformance";
import {
  InMemoryApiKeys,
  InMemoryBlobs,
  InMemoryDeliveries,
  InMemoryIdentities,
  InMemoryInboxes,
  InMemoryMessages,
  InMemorySuppressions,
} from "@core/testing/in-memory";

runRepositoryConformance("in-memory", () => {
  const inboxes = new InMemoryInboxes();
  const messages = new InMemoryMessages(inboxes);
  return {
    inboxes,
    messages,
    labels: messages.labels,
    notes: messages.notes,
    deliveries: new InMemoryDeliveries(),
    identities: new InMemoryIdentities(),
    apiKeys: new InMemoryApiKeys(),
    suppressions: new InMemorySuppressions(),
    blobs: new InMemoryBlobs(),
  };
});
