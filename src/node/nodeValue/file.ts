import { NodeValueComposite } from './nodeValueComposite'
import { ArenaUuid } from '../../common'

export interface ArenaRecordNodeValueFile extends NodeValueComposite {
  fileName?: string
  fileNameCalculated?: string
  fileSize?: number
  fileUuid: ArenaUuid
}
