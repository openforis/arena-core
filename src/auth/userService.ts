import { ArenaUser } from '../auth'
import { ArenaService, ArenaUuid } from '../common'

export interface ArenaUserService extends ArenaService {
  // ==== CREATE
  create(options: {
    user: ArenaUser
    surveyId: number
    surveyCycleKey: string
    userToInviteParam: string
    urlServer: string
    repeatInvitation?: boolean
  }): Promise<ArenaUser>

  // ==== READ
  count(options: { user: ArenaUser; surveyId: number }): Promise<number>

  get(options: { userUuid: ArenaUuid } | { email: string; password?: string }): Promise<ArenaUser | null>
  getMany(options: { surveyId: number; limit?: number; offset?: number; user: ArenaUser }): Promise<Array<ArenaUser>>
  getProfilePicture(options: { userUuid: ArenaUuid }): Promise<string>

  // ==== UPDATE
  update(options: { user: ArenaUser; surveyId: number; userToUpdate: ArenaUser; filePath?: string }): Promise<ArenaUser>
  updateUserPrefs(options: { userToUpdate: ArenaUser }): Promise<ArenaUser>

  // ==== DELETE
  delete(options: { surveyId: number; user: ArenaUser; userUuid: ArenaUuid }): Promise<void>
}
