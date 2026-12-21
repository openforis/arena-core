interface RetryProcessorArgs<ProcessorResult> {
  processor: () => Promise<ProcessorResult>
  onSuccess: (result: ProcessorResult) => void
  onFail: (error: Error) => void
  maxTryings?: number
  /**
   * Delay (in milliseconds) before the first retry, doubled at every further retry (exponential backoff).
   * Defaults to 0 (immediate retry).
   */
  retryDelay?: number
}

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)))

export class RetryProcessor<ProcessorResult> {
  private readonly processor: () => Promise<ProcessorResult>
  private readonly onSuccess: (result: ProcessorResult) => void
  private readonly onFail: (error: Error) => void
  private readonly maxTryings: number
  private readonly retryDelay: number

  // State properties
  private currentTrying: number = 0
  private running: boolean = false
  // incremented by start() and stop(): results of the attempts of previous runs are ignored
  private runId: number = 0

  constructor({ processor, onSuccess, onFail, maxTryings = 2, retryDelay = 0 }: RetryProcessorArgs<ProcessorResult>) {
    this.processor = processor
    this.onSuccess = onSuccess
    this.onFail = onFail
    this.maxTryings = maxTryings
    this.retryDelay = retryDelay
  }

  protected reset() {
    this.currentTrying = 0
    this.running = false
    this.runId += 1
  }

  protected processNext(): void {
    const { runId } = this
    this.currentTrying += 1

    // processor called inside an async function: a synchronous throw becomes a rejection
    // onSuccess runs outside the retried chain: if it throws, the processor must not run again
    const runProcessor = async (): Promise<ProcessorResult> => this.processor()
    runProcessor().then(
      (result) => {
        if (runId === this.runId) this.handleSuccess(result)
      },
      (error) => {
        if (runId === this.runId) this.handleProcessorError(toError(error), runId)
      }
    )
  }

  private handleSuccess(result: ProcessorResult): void {
    try {
      this.onSuccess(result)
    } catch (error) {
      this.onFail(toError(error))
    }
  }

  private handleProcessorError(error: Error, runId: number): void {
    if (this.currentTrying >= this.maxTryings) {
      this.onFail(error)
      return
    }
    const delay = this.retryDelay * 2 ** (this.currentTrying - 1)
    if (delay <= 0) {
      this.processNext()
      return
    }
    setTimeout(() => {
      if (runId === this.runId) {
        this.processNext()
      } else if (!this.running) {
        // stopped while waiting for the retry: report the last error (not when started again)
        this.onFail(error)
      }
    }, delay)
  }

  // Public methods
  start(): void {
    this.currentTrying = 0
    this.running = true
    this.runId += 1
    this.processNext()
  }

  stop(): void {
    this.reset()
  }
}
