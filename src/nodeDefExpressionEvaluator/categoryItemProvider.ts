import { ArenaCategoryItem } from '../category'
import { ArenaSurvey } from '../survey'
import { ArenaUuid } from '../common'

export interface ArenaCategoryItemProvider {
  getItemByCodePaths: (params: {
    survey: ArenaSurvey
    categoryUuid: ArenaUuid
    codePaths: string[]
    draft?: boolean
  }) => Promise<ArenaCategoryItem | undefined>
  getItemByUuid: (params: {
    survey: ArenaSurvey
    categoryUuid: ArenaUuid
    itemUuid: ArenaUuid
    draft?: boolean
  }) => Promise<ArenaCategoryItem | undefined>
  getItems: (params: {
    survey: ArenaSurvey
    categoryUuid: ArenaUuid
    parentItemUuid?: ArenaUuid
    draft?: boolean
  }) => Promise<ArenaCategoryItem[]>
}
