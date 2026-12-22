import { ArenaUser } from '../auth'
import { ArenaDictionary, ArenaUuid } from '../common'
import { SystemError, SystemErrorKeys } from '../error'
import { ArenaLogger } from '../logger'
import { ArenaSurvey } from '../survey'
import { UUIDs } from '../utils'

import { ArenaJob } from './job'
import { ArenaJobContext } from './jobContext'
import { ArenaJobEvent, JobEventType } from './jobEvent'
import { ArenaJobSerialized } from './jobSerialized'
import { JobStatus } from './status'

export interface JobConstructor {
  new <C extends ArenaJobContext, R>(context: C, innerJobs?: JobBase<any>[]): JobBase<C, R>
  readonly prototype: JobBase<any, any>
}

/**
 * Client able to open a transaction (e.g. a pg-promise database): the job runs inside `client.tx(callback)`.
 */
export interface ArenaJobTxClient {
  tx(callback: (tx: any) => Promise<void>): Promise<unknown>
}

const PROGRESS_NOTIFICATION_THROTTLE_MILLIS = 1000

/**
 * Asynchronous task handler.
 *
 * Status workflow:
 * - pending
 * - running
 * - (end)
 * -- succeeded
 * -- failed
 * -- canceled
 *
 * Methods that can be overwritten by subclasses:
 * - shouldExecute (in tx)
 * - onStart (in tx)
 * - execute (in tx)
 * - beforeSuccess (in tx)
 * - generateResult (in tx)
 * - beforeEnd (in tx)
 * - onEnd (out of tx)
 * - getErrorInfo
 */
export abstract class JobBase<C extends ArenaJobContext, R = undefined> implements ArenaJob<R> {
  static readonly keysContext = {
    surveyId: 'surveyId',
    survey: 'survey',
    user: 'user',
  }

  readonly uuid: ArenaUuid
  readonly type: string
  status: JobStatus = JobStatus.pending
  startTime?: Date
  endTime?: Date
  total: number
  result: R | undefined = undefined
  errors: Record<string, any> = {}
  canceledByAdmin?: boolean

  protected logger: ArenaLogger
  protected context: C
  protected innerJobs: JobBase<C, any>[]
  protected currentInnerJobIndex = -1

  private _processed = 0
  private eventListener: ((event: ArenaJobEvent) => unknown) | undefined = undefined
  private progressThrottleTimeoutId: ReturnType<typeof setTimeout> | undefined = undefined
  private progressThrottleLastRunTime = 0
  private _stopOnInnerJobFailure = true
  // set as soon as cancel() is called (the canceled status is set only after beforeEnd has run)
  private cancelRequested = false
  private beforeEndCalled = false
  // inner job events are handled in sequence; executeJobs waits for them before going on
  private innerJobEventsQueue: Promise<void> = Promise.resolve()
  // true while the job is executing in its own transaction: onEnd must run out of it
  private executingInTransaction = false
  // status change event of a job ended while executing in its transaction (e.g. when an inner job fails)
  private deferredEndEvent: ArenaJobEvent | null = null

  public constructor(context: C, innerJobs: JobBase<C, any>[] = []) {
    this.context = { ...context }
    this.innerJobs = innerJobs

    this.uuid = UUIDs.v4()
    this.type = this.context.type ?? this.constructor.name
    this.total = innerJobs.length > 0 ? innerJobs.length : 1

    // Created last, so that createLogger() overrides can safely build the logger name out of
    // the job identity (e.g. arena's `Job <ClassName> (<uuid>)` log correlation id).
    this.logger = this.createLogger()
  }

  get processed(): number {
    return this._processed
  }

  set processed(value: number) {
    this._processed = value
    this.notifyProgress()
  }

  get stopOnInnerJobFailure(): boolean {
    return this._stopOnInnerJobFailure
  }

  set stopOnInnerJobFailure(value: boolean) {
    this._stopOnInnerJobFailure = value
  }

  protected get surveyId(): number | null {
    return this.context.surveyId ?? null
  }

  protected get user(): ArenaUser {
    return this.context.user
  }

  protected get userUuid(): ArenaUuid | undefined {
    return this.user?.uuid
  }

  protected get contextSurvey(): ArenaSurvey | undefined {
    return this.context.survey
  }

  /**
   * Returns the value of the specified context prop, or the default value (null if not specified) when not set.
   */
  protected getContextProp<K extends keyof C & string>(prop: K, defaultValue?: C[K] | null): C[K] | null
  /** Context prop not declared in the context type: the value is typed by the caller. */
  protected getContextProp<T = any, P extends string = string>(
    prop: P extends keyof C ? never : P,
    defaultValue?: T | null
  ): T | null
  protected getContextProp(prop: string, defaultValue: unknown = null): unknown {
    const value = (this.context as Record<string, unknown>)[prop]
    return value ?? defaultValue
  }

  protected setContext(context: Partial<C>): void {
    Object.assign(this.context, context)
  }

  protected deleteContextProps(...propNames: string[]): void {
    propNames.forEach((propName) => {
      delete (this.context as any)[propName]
    })
  }

  /**
   * Registers the listener notified of job events (status changes and progress).
   * Only one listener can be registered at a time; registering a new one replaces the previous one.
   * Errors thrown (or rejections returned) by the listener are logged and do not affect the job execution.
   */
  onEvent(listener: (event: ArenaJobEvent) => unknown): this {
    this.eventListener = listener
    return this
  }

  isPending(): boolean {
    return this.status === JobStatus.pending
  }

  isRunning(): boolean {
    return this.status === JobStatus.running
  }

  isSucceeded(): boolean {
    return this.status === JobStatus.succeeded
  }

  isFailed(): boolean {
    return this.status === JobStatus.failed
  }

  isCanceled(): boolean {
    return this.status === JobStatus.canceled
  }

  isEnded(): boolean {
    return [JobStatus.succeeded, JobStatus.failed, JobStatus.canceled].includes(this.status)
  }

  hasErrors(): boolean {
    return Object.keys(this.errors).length > 0
  }

  protected getCurrentInnerJob(): JobBase<C, any> | undefined {
    return this.innerJobs[this.currentInnerJobIndex]
  }

  protected combineInnerJobsResults(): Record<string, any> {
    const results: Record<string, any> = {}
    this.innerJobs.forEach((innerJob) => Object.assign(results, innerJob.result ?? {}))
    return results
  }

  protected combineInnerJobsErrors(): Record<string, any> {
    const errors: Record<string, any> = {}
    this.innerJobs.forEach((innerJob) => JobBase.mergeInnerJobErrors(errors, innerJob))
    return errors
  }

  /**
   * Adds the errors of the inner job to the specified errors.
   * Error keys already in use (e.g. the same item number used by two inner jobs) are prefixed with the inner job type
   * (and suffixed with a counter if still in use), so that no error gets overwritten.
   */
  private static mergeInnerJobErrors(errors: Record<string, any>, innerJob: JobBase<any, any>): void {
    Object.entries(innerJob.errors ?? {}).forEach(([key, error]) => {
      let uniqueKey = key
      if (uniqueKey in errors) {
        const prefixedKey = `${innerJob.type} ${key}`
        uniqueKey = prefixedKey
        let count = 2
        while (uniqueKey in errors) {
          uniqueKey = `${prefixedKey} (${count})`
          count += 1
        }
      }
      errors[uniqueKey] = error
    })
  }

  async cancel(options: { canceledByAdmin?: boolean } = {}): Promise<void> {
    const { canceledByAdmin = false } = options
    if (this.isEnded()) return

    this.cancelRequested = true

    const currentInnerJob = this.getCurrentInnerJob()
    if (currentInnerJob && !currentInnerJob.isEnded()) {
      // inner job running or about to start (pending):
      // the parent job status will be set to canceled when handling the canceled event of the inner job
      await currentInnerJob.cancel({ canceledByAdmin })
      return
    }
    // no inner job running (job without inner jobs, or between two inner jobs)
    this.canceledByAdmin = canceledByAdmin
    // release the resources (temp files/directories, streams) allocated before the cancellation
    await this.runBeforeEnd()
    await this.setStatus(JobStatus.canceled)
  }

  /**
   * Returns true when the job has been canceled (or is no longer running).
   * Long-running subclasses can check it to stop processing items (e.g. in a loop) as soon as the job is canceled.
   */
  protected isCancelRequestedOrNotRunning(): boolean {
    return this.cancelRequested || !this.isRunning()
  }

  /**
   * Runs beforeEnd only once (it can be called by cancel() and when the job execution ends).
   */
  private async runBeforeEnd(): Promise<void> {
    if (this.beforeEndCalled) return
    this.beforeEndCalled = true
    await this.beforeEnd()
  }

  async start(client: ArenaJobTxClient | null = null): Promise<void> {
    // canceled before being started: nothing to execute
    if (this.cancelRequested || this.isEnded()) return

    this.logDebug('start')

    try {
      await this.executeInOwnTransaction(client)
      if (!this.isCancelRequestedOrNotRunning()) {
        await this.setStatus(JobStatus.succeeded)
      }
    } catch (error: any) {
      // a job can fail while still pending (e.g. the transaction cannot be opened, or onStart fails)
      if (!this.cancelRequested && !this.isFailed() && !this.isCanceled()) {
        this.logError(error.stack ?? error)
        const { key, params } = this.getErrorInfo(error)
        this.addError({ error: { valid: false, errors: [{ key, params }] } })
        await this.setStatus(JobStatus.failed)
      }
    } finally {
      this.context.tx = undefined
    }
  }

  private async executeInOwnTransaction(client: ArenaJobTxClient | null): Promise<void> {
    this.executingInTransaction = true
    try {
      if (client) {
        await client.tx(async (tx: any) => {
          this.context.tx = tx
          await this.executeInTransaction()
        })
      } else {
        await this.executeInTransaction()
      }
    } finally {
      this.executingInTransaction = false
      // the job ended while executing (e.g. an inner job failed, or it was canceled): onEnd runs now, out of the
      // transaction (onEnd can use other connections, e.g. to delete data locked by the transaction)
      await this.endDeferred()
    }
  }

  private async executeInTransaction(): Promise<void> {
    try {
      // canceled while the transaction was being opened: it must not be set as running again
      if (this.cancelRequested) return

      await this.onStart()

      const shouldExecute = await this.shouldExecute()
      if (shouldExecute) {
        if (this.innerJobs.length > 0) {
          await this.executeJobs()
        } else {
          await this.execute()
        }
        if (!this.isCancelRequestedOrNotRunning()) {
          await this.beforeSuccess()
        }
      }
    } finally {
      // runs only if not already run by cancel()
      await this.runBeforeEnd()
      this.context.tx = undefined
    }

    if (this.isCancelRequestedOrNotRunning()) {
      this.throwError(SystemErrorKeys.job.canceledOrErrorsFound)
    }
  }

  /**
   * Generates a plain JSON-serializable representation of the job, including its inner jobs.
   */
  toJSON(): ArenaJobSerialized<R> {
    const { errors, processed, result, status, total, type, userUuid, uuid } = this

    return {
      uuid,
      type,
      userUuid,
      surveyId: this.surveyId,
      innerJobs: this.innerJobs.map((job) => job.toJSON()),
      currentInnerJobIndex: this.currentInnerJobIndex,

      status,
      pending: this.isPending(),
      running: this.isRunning(),
      succeeded: this.isSucceeded(),
      canceled: this.isCanceled(),
      failed: this.isFailed(),
      ended: this.isEnded(),

      total,
      processed,
      progressPercent: this.calculateProgressPercent(),
      elapsedMillis: this.calculateElapsedMillis(),

      errors: this.isFailed() ? errors : undefined,
      result: this.isSucceeded() ? result : undefined,
    }
  }

  private async executeJobs(): Promise<void> {
    this.logDebug(`- ${this.total} inner jobs found`)

    for (let i = 0; i < this.innerJobs.length; i++) {
      // canceled between two inner jobs: the next ones must not be started
      if (this.cancelRequested) break

      this.logDebug(`- executing inner job ${i + 1}`)
      this.currentInnerJobIndex = i
      const currentInnerJob = this.innerJobs[i]
      if (currentInnerJob.context) {
        Object.assign(this.context, currentInnerJob.context)
      }
      currentInnerJob.context = this.context
      currentInnerJob.onEvent((event) => {
        // handle the inner job events in sequence; errors are logged (they would be unhandled rejections otherwise)
        this.innerJobEventsQueue = this.innerJobEventsQueue
          .then(() => this.onInnerJobEvent(event))
          .catch((error) => this.logError(error?.stack ?? error))
      })

      // The inner job shares this very context object, and its own start()/executeInTransaction()
      // clear `context.tx` when they terminate: without saving and restoring it here, the first
      // inner job would wipe the parent's transaction handle, leaving every following inner job
      // (and the parent's own beforeSuccess()/beforeEnd()) running outside of the transaction.
      // start() never throws (it swallows/records errors internally), so a plain restore is enough.
      const parentTx = this.context.tx
      await currentInnerJob.start(parentTx)
      this.context.tx = parentTx
      // the inner job events (e.g. canceled, failed) update the status of this job
      await this.innerJobEventsQueue

      if (this.cancelRequested || this.isCanceled() || currentInnerJob.isCanceled()) {
        break
      }
      if (currentInnerJob.isSucceeded()) {
        this.incrementProcessedItems()
      } else if (this.stopOnInnerJobFailure) {
        break
      }
    }
    if (
      !this.stopOnInnerJobFailure &&
      !this.cancelRequested &&
      this.innerJobs.some((innerJob) => innerJob.isFailed())
    ) {
      // set only after all inner jobs have run: setting it at the first failure would end this job (onEnd) too early
      await this.runBeforeEnd()
      await this.setStatus(JobStatus.failed)
    }

    this.logDebug(`- ${this.processed} inner jobs processed successfully`)
  }

  /**
   * Runs the job's own work when it has no inner jobs. Default implementation is a no-op, so
   * subclasses that only supply inner jobs (and never override this) don't need to. It also means
   * a subclass can safely call `super.execute()` defensively without knowing whether any ancestor
   * overrides it - if this were `abstract` instead, TypeScript would compile away any runtime
   * property for it entirely, so `super.execute()` would throw the moment no ancestor overrides it
   * (confirmed in production: a subclass whose immediate parent didn't override `execute()` crashed
   * with "(intermediate value).execute is not a function" the instant it called `super.execute()`).
   */
  protected async execute(): Promise<void> {
    // to be extended by subclasses
  }

  /**
   * Determines whether the job should actually run.
   * When it returns false, "execute" (or the inner jobs) will be skipped, but the job will still succeed.
   */
  protected shouldExecute(): Promise<boolean> {
    return Promise.resolve(true)
  }

  protected incrementProcessedItems(incrementBy = 1): void {
    this.processed += incrementBy
  }

  protected async setStatus(status: JobStatus): Promise<void> {
    this.logDebug(`set status: ${status}`)
    this.status = status

    const event: ArenaJobEvent = {
      type: JobEventType.statusChange,
      status,
      total: this.total,
      processed: this.processed,
    }
    if (status === JobStatus.failed) {
      event.errors = this.errors
    }

    if (this.isEnded() && this.executingInTransaction) {
      // onEnd (and the event notifying the end) run when the transaction has ended
      this.deferredEndEvent = event
      return
    }
    await this.end(event)
  }

  private async end(event: ArenaJobEvent): Promise<void> {
    if (this.isEnded()) {
      this.logDebug('onEnd...')
      await this.onEnd()
      this.logDebug(`onEnd run. Job completed in ${this.elapsedTimePrettyFormat}`)
    }

    this.notifyEvent(event)
  }

  private async endDeferred(): Promise<void> {
    const event = this.deferredEndEvent
    if (!event) return
    this.deferredEndEvent = null
    await this.end(event)
  }

  /**
   * Inner job event handler.
   */
  protected async onInnerJobEvent(event: ArenaJobEvent): Promise<void> {
    const { status } = event
    if (status === JobStatus.canceled) {
      this.canceledByAdmin = this.getCurrentInnerJob()?.canceledByAdmin ?? false
      // beforeEnd must run before onEnd (it runs only once: it won't run again when the execution ends)
      await this.runBeforeEnd()
      return this.setStatus(status)
    }
    if (status === JobStatus.failed) {
      // report the errors of the failed inner job in the failed event (and in the errors) of this job
      const currentInnerJob = this.getCurrentInnerJob()
      if (currentInnerJob) {
        JobBase.mergeInnerJobErrors(this.errors, currentInnerJob)
      }
      // when not stopping on inner job failures, this job is set as failed after all the inner jobs have run
      if (this.stopOnInnerJobFailure) {
        await this.runBeforeEnd()
        await this.setStatus(status)
      }
      return
    }
    if (status === JobStatus.running) {
      this.notifyEvent({
        type: JobEventType.progress,
        status: this.status,
        total: this.total,
        processed: this.processed,
      })
      return
    }
    this.logDebug(`Unknown inner job status: ${status}`)
  }

  /**
   * Called when the job just has been started.
   */
  protected async onStart(): Promise<void> {
    this.startTime = new Date()
    await this.setStatus(JobStatus.running)
  }

  /**
   * Called before beforeEnd only if the status will change to 'success'.
   * Default implementation stores the value returned by generateResult() via setResult().
   * It runs INSIDE the current db transaction.
   */
  protected async beforeSuccess(): Promise<void> {
    this.setResult(await this.generateResult())
  }

  /**
   * Computes the value beforeSuccess() will store as this job's result.
   * Default implementation returns whatever is already in `this.result`
   * (e.g. accumulated via earlier setResult() calls during execute()).
   */
  protected generateResult(): Promise<R | undefined> {
    return Promise.resolve(this.result)
  }

  /**
   * Updates this job's result. When both the current and incoming values are plain objects,
   * they are merged (Object.assign); otherwise the incoming value replaces the current one.
   * This keeps it safe for subclasses whose result is a primitive (e.g. a plain number) as
   * well as ones that build an object result incrementally across multiple setResult() calls.
   */
  protected setResult(result: R | undefined): void {
    if (result && typeof result === 'object' && this.result && typeof this.result === 'object') {
      Object.assign(this.result, result)
    } else {
      this.result = result
    }
  }

  /**
   * Called before onEnd. Useful for flushing resources used by the job before it terminates completely.
   * It runs INSIDE the current db transaction.
   */
  protected beforeEnd(): Promise<void> {
    this.logDebug('Cleanup')
    return Promise.resolve()
  }

  /**
   * Called when the job status changes to success, failed or canceled
   * (it runs OUTSIDE of the current db transaction)
   */
  protected onEnd(): Promise<void> {
    this.endTime = new Date()
    this.cancelNotifyProgress()
    return Promise.resolve()
  }

  protected addError(error: any, errorKey?: string): void {
    const key = errorKey ?? String(this.processed + 1)
    this.errors[key] = error
  }

  protected throwError(errorKey: string, params?: ArenaDictionary<any>): void {
    // SystemError: getErrorInfo will report the translatable key instead of a generic error
    throw new SystemError(errorKey, params)
  }

  protected getErrorInfo(error: any): { key: string; params: Record<string, any> } {
    if (error instanceof SystemError) {
      return { key: `appErrors:${error.key}`, params: error.params }
    }
    return { key: 'appErrors:generic', params: { text: error.toString() } }
  }

  protected abstract createLogger(): ArenaLogger

  protected logDebug(...msgs: any[]): void {
    this.logger.debug(...msgs)
  }

  protected logInfo(...msgs: any[]): void {
    this.logger.info(...msgs)
  }

  protected logWarn(...msgs: any[]): void {
    this.logger.warn(...msgs)
  }

  protected logError(...msgs: any[]): void {
    this.logger.error(...msgs)
  }

  private get elapsedTimePrettyFormat(): string {
    const elapsedTime = this.calculateElapsedMillis()
    const elapsedMins = Math.floor(elapsedTime / 1000 / 60)
    const elapsedSeconds = String(Math.floor(elapsedTime / 1000) % 60).padStart(2, '0')
    const elapsedMillis = String(elapsedTime % 1000).padStart(3, '0')
    return `${elapsedMins}:${elapsedSeconds}.${elapsedMillis}`
  }

  private calculatePartialProgress(): number {
    if (this.isSucceeded()) return 100
    if (this.total > 0) return Math.floor((100 * this.processed) / this.total)
    return 0
  }

  private calculateProgressPercent(): number {
    const partialProgress = this.calculatePartialProgress()
    const currentInnerJob = this.getCurrentInnerJob()
    if (
      !currentInnerJob ||
      this.currentInnerJobIndex < 0 ||
      partialProgress === 100 ||
      this.processed > this.currentInnerJobIndex
    ) {
      return partialProgress
    }
    return partialProgress + Math.floor(currentInnerJob.calculateProgressPercent() / this.total)
  }

  private calculateElapsedMillis(): number {
    if (!this.startTime) return 0
    return (this.endTime ?? new Date()).getTime() - this.startTime.getTime()
  }

  /**
   * Notifies a progress event to the registered listener, throttled so that fast-changing
   * progress does not flood consumers (e.g. web socket clients).
   */
  private notifyProgress(): void {
    // onEnd has already cleared the throttle: no progress events after the job has ended
    if (this.isEnded()) return

    const run = (): void => {
      this.progressThrottleTimeoutId = undefined
      this.progressThrottleLastRunTime = Date.now()
      this.notifyEvent({
        type: JobEventType.progress,
        status: this.status,
        total: this.total,
        processed: this.processed,
      })
    }

    if (this.progressThrottleTimeoutId) return

    const elapsed = Date.now() - this.progressThrottleLastRunTime
    if (!this.progressThrottleLastRunTime || elapsed >= PROGRESS_NOTIFICATION_THROTTLE_MILLIS) {
      run()
    } else {
      this.progressThrottleTimeoutId = setTimeout(run, PROGRESS_NOTIFICATION_THROTTLE_MILLIS - elapsed)
    }
  }

  /**
   * Cancels any pending throttled progress notification and resets the throttle state.
   */
  private cancelNotifyProgress(): void {
    if (this.progressThrottleTimeoutId) {
      clearTimeout(this.progressThrottleTimeoutId)
      this.progressThrottleTimeoutId = undefined
    }
    this.progressThrottleLastRunTime = 0
  }

  /**
   * Notifies the event to the registered listener.
   * Listener errors are only logged: they would otherwise fail the job or, when thrown inside the progress
   * throttle timeout, crash the process.
   */
  private notifyEvent(event: ArenaJobEvent): void {
    const listener = this.eventListener
    if (!listener) return
    try {
      Promise.resolve(listener(event)).catch((error) => this.logListenerError(error))
    } catch (error) {
      this.logListenerError(error)
    }
  }

  private logListenerError(error: any): void {
    this.logError(`error in job event listener: ${error?.stack ?? error}`)
  }
}
