import { ArenaNodeDef, ArenaNodeDefProps, NodeDefType } from '../nodeDef'
import { ArenaUuid } from '../../common'

export interface ArenaNodeDefTaxonProps extends ArenaNodeDefProps {
  taxonomyUuid: ArenaUuid
  vernacularNameSelectionKept?: boolean
  vernacularNameAlwaysIncludedIfSingle?: boolean
}

export type ArenaNodeDefTaxon = ArenaNodeDef<NodeDefType.taxon, ArenaNodeDefTaxonProps>
