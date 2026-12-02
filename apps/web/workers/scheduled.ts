import { DEFAULT_SWEEP_LIMIT } from "@mailworker/core";
import { createContainer } from "@web/workers/container";
import { everyEnvironment, systemCaller } from "@web/workers/environment";

export async function scheduled(
  event: ScheduledController,
  env: Env,
  ctx: ExecutionContext,
): Promise<void> {
  const container = createContainer(env);

  ctx.waitUntil(maintainAll(container, event.cron, new Date(event.scheduledTime)));
}

async function maintainAll(
  container: ReturnType<typeof createContainer>,
  cron: string,
  scheduledAt: Date,
): Promise<void> {
  for (const accountId of await everyEnvironment(container)) {
    // A distinct subject from `system:email` and `system:queue`: when a message
    // is gone, the audit trail has to say which of the three erased it.
    const caller = await systemCaller(container, accountId, "system:cron");
    const dispatch = await container.services.delivery.reconcileDispatchOutbox(caller);

    if (scheduledAt.getUTCMinutes() === 0) {
      const result = await container.services.mailbox.sweepExpired(caller);
      console.log(
        JSON.stringify({
          event: "retention.sweep",
          cron,
          accountId,
          ...result,
          // A full page means the sweep hit its cap and there is more waiting.
          backlogRemaining: result.examined >= DEFAULT_SWEEP_LIMIT,
        }),
      );
    }
    console.log(
      JSON.stringify({
        event: "dispatch.reconcile",
        cron,
        accountId,
        ...dispatch,
      }),
    );
  }
}
