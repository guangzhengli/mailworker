import { createDeliveryService, type DeliveryDeps } from "@core/application/delivery-service";
import { createIdentityService, type IdentityDeps } from "@core/application/identity-service";
import {
  createIngestionService,
  type IngestionDeps,
} from "@core/application/ingestion-service";
import { createMailboxService, type MailboxDeps } from "@core/application/mailbox-service";

export * from "@core/application/delivery-service";
export * from "@core/application/identity-service";
export * from "@core/application/ingestion-service";
export * from "@core/application/mailbox-service";

export interface CoreDeps extends MailboxDeps, IngestionDeps, DeliveryDeps, IdentityDeps {}

export function createServices(deps: CoreDeps) {
  return {
    identity: createIdentityService(deps),
    mailbox: createMailboxService(deps),
    ingestion: createIngestionService(deps),
    delivery: createDeliveryService(deps),
  };
}

export type Services = ReturnType<typeof createServices>;
