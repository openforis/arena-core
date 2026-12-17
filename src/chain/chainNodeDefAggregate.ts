import { ArenaObject, ArenaUuid } from '../common'
import { ArenaLabels } from '../language'

export interface ArenaChainNodeDefAggregateProps {
  alias: ArenaLabels
}

export interface ArenaChainNodeDefAggregate extends ArenaObject<ArenaChainNodeDefAggregateProps> {
  chainUuid: ArenaUuid
  nodeDefUuid: ArenaUuid
  formula: string
}
