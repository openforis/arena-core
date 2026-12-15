import { NodeValueComposite } from './nodeValueComposite'
import { ArenaUuid } from '../../common'

export interface ArenaRecordNodeValueCode extends NodeValueComposite {
  itemUuid: ArenaUuid
}
