import { ArenaObject, ArenaUuid } from '../common'

export interface ArenaChainNodeDefProps {
  active: boolean
}

export interface ArenaChainNodeDef extends ArenaObject<ArenaChainNodeDefProps> {
  chainUuid: ArenaUuid
  index: number
  nodeDefUuid: ArenaUuid
  script?: string
}
