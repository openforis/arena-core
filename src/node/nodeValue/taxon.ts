import { NodeValueComposite } from './nodeValueComposite'
import { ArenaUuid } from '../../common'

export interface ArenaRecordNodeValueTaxon extends NodeValueComposite {
  taxonUuid: ArenaUuid
  code?: string
  scientificName?: string
  vernacularName?: string
  vernacularNameUuid?: ArenaUuid
}
