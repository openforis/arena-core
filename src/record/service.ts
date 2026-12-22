import { ArenaUser } from '../auth'
import { ArenaService, ArenaUuid } from '../common'
import { ArenaRecord } from './record'

export interface ArenaRecordService extends ArenaService {
  // ==== CREATE
  create(options: { socketId: string; record: ArenaRecord; surveyId: number; user: ArenaUser }): Promise<ArenaRecord>

  // ==== READ
  count(options: { cycle: string; surveyId: number }): Promise<number>

  get(options: { recordUuid: ArenaUuid; surveyId: number }): Promise<ArenaRecord>

  getMany(options: { cycle: string; limit: number; offset: number; surveyId: number }): Promise<ArenaRecord[]>

  getManyByUuids(options: { surveyId: number; uuids: ArenaUuid[] }): Promise<ArenaRecord[]>

  // ==== UPDATE
  update(options: { recordUuid: ArenaUuid; step: string; surveyId: number; user: ArenaUser }): Promise<ArenaRecord>

  checkIn(options: {
    draft?: boolean
    recordUuid: ArenaUuid
    socketId: string
    surveyId: number
    user: ArenaUser
  }): Promise<ArenaRecord>

  checkOut(options: { recordUuid: ArenaUuid; socketId: string; surveyId: number; user: ArenaUser }): void

  // ==== DELETE
  delete(options: { recordUuid: ArenaUuid; socketId: string; surveyId: number; user: ArenaUser }): void
}
