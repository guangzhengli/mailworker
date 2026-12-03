import type {
  Caller,
  DispatchRequest,
  DispatchResult,
  LoopbackMessage,
  LoopbackSink,
  MailTransport,
} from "@mailworker/core";

export class LoopbackTransport implements MailTransport {
  async dispatch(_ctx: Caller, message: DispatchRequest): Promise<DispatchResult> {
    return {
      ok: true,
      // Derived from our own Message-ID rather than randomly: it has to be
      // stable and unique, and this is already both.
      providerMessageId: `loopback-${message.messageId}`,
      accepted: [...message.to, ...message.cc, ...message.bcc],
      queued: [],
      rejected: [],
    };
  }
}

export class ModeAwareTransport implements MailTransport {
  constructor(
    private readonly live: MailTransport,
    private readonly loopback: MailTransport,
  ) {}

  async dispatch(ctx: Caller, message: DispatchRequest): Promise<DispatchResult> {
    const transport = message.simulated ? this.loopback : this.live;
    return await transport.dispatch(ctx, message);
  }
}

export class LateBoundLoopback implements LoopbackSink {
  private sink: LoopbackSink["deliver"] | null = null;

  bind(sink: LoopbackSink["deliver"]): void {
    this.sink = sink;
  }

  async deliver(ctx: Caller, message: LoopbackMessage): Promise<void> {
    if (this.sink === null) return;
    await this.sink(ctx, message);
  }
}

/** A test environment with nowhere to loop back to — the default outside the Worker. */
export class NoLoopback implements LoopbackSink {
  async deliver(_ctx: Caller, _message: LoopbackMessage): Promise<void> {}
}
