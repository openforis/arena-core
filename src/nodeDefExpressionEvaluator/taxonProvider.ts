import { ArenaSurvey } from '../survey'
import { ArenaTaxon } from '../taxonomy'
import { ArenaUuid } from '../common'

export interface ArenaTaxonProvider {
  getTaxonByCode: (params: {
    survey: ArenaSurvey
    taxonomyUuid: ArenaUuid
    taxonCode: string
    draft: boolean
  }) => Promise<ArenaTaxon | undefined>
  getTaxonByUuid: (params: {
    survey: ArenaSurvey
    taxonomyUuid: ArenaUuid
    taxonUuid: ArenaUuid
    draft: boolean
  }) => Promise<ArenaTaxon | undefined>
}
