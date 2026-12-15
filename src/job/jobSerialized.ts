import { JobStatus } from './status'
import { ArenaUuid } from '../common'

/**
 * Plain JSON-serializable representation of a job, produced by JobBase#toJSON.
 */
export interface ArenaJobSerialized<R = undefined> {
  uuid: ArenaUuid
  type: string
  userUuid: ArenaUuid | undefined
  surveyId: number | null
  innerJobs: ArenaJobSerialized<any>[]
  currentInnerJobIndex: number

  // Status
  status: JobStatus
  pending: boolean
  running: boolean
  succeeded: boolean
  canceled: boolean
  failed: boolean
  ended: boolean

  // Progress
  total: number
  processed: number
  progressPercent: number
  elapsedMillis: number

  // Output
  errors?: Record<string, any>
  result?: R
}
