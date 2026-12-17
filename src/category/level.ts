import { ArenaObject, ArenaUuid } from '../common'

export interface ArenaCategoryLevelProps {
  name?: string
}

export interface ArenaCategoryLevel extends ArenaObject<ArenaCategoryLevelProps> {
  categoryUuid?: ArenaUuid
  id?: number
  index?: number
}
