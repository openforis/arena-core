import { ArenaAppInfo } from '../app'
import { ArenaUuid } from '../common'

export type SurveyExportInfo = {
  uuid: ArenaUuid
  name: string
}

export type ArenaDataExportOptions = {
  backup?: boolean
  includeData?: boolean
  includeResultAttributes?: boolean
  includeActivityLog?: boolean
}

export enum ArenaExportType {
  /** Survey (with records when exported as backup) */
  survey = 'survey',
  /** Records only (e.g. records selected in the records list or exported from Arena Mobile) */
  records = 'records',
  /** Survey package downloaded by Arena Mobile (survey with reference data and survey files) */
  mobileSurvey = 'mobileSurvey',
}

export type ArenaExportInfo = {
  appInfo: ArenaAppInfo
  dateExported: string // ISO string
  exportedByUserUuid: ArenaUuid
  exportType?: ArenaExportType
  survey: SurveyExportInfo
  options?: ArenaDataExportOptions
}
