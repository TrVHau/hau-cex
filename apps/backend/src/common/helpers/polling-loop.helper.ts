/**
 * Lightweight background polling loop with graceful shutdown wait,
 * shared across OutboxPollerService, BlockchainListenerWorker, and DepositConfirmationWorker.
 */
export class PollingLoop {
  private running = false;
  private loopPromise: Promise<void> | null = null;

  get isRunning(): boolean {
    return this.running;
  }

  start(
    step: () => Promise<number | boolean | void>,
    options: {
      intervalMs: number;
      onError: (err: unknown) => void;
      immediateOnWork?: boolean;
    },
  ): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = (async () => {
      while (this.running) {
        let waitMs = options.intervalMs;
        try {
          const hadWork = await step();
          if (options.immediateOnWork && hadWork) waitMs = 0;
        } catch (err) {
          options.onError(err);
        }
        if (!this.running) break;
        if (waitMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
        }
      }
    })();
  }

  async stop(timeoutMs = 3000): Promise<void> {
    this.running = false;
    await Promise.race([
      this.loopPromise ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }
}
