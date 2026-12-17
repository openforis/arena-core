import { ArenaFactory, ArenaUuid } from '../common'
import { Dates, UUIDs } from '../utils'
import { ArenaRecordNode } from './node'

export type NodeFactoryParams = {
  nodeDefUuid: ArenaUuid
  recordUuid: ArenaUuid
  parentNode?: ArenaRecordNode
  surveyUuid?: ArenaUuid
  value?: any
}

export const RecordNodeFactory: ArenaFactory<ArenaRecordNode, NodeFactoryParams> = {
  createInstance: (params: NodeFactoryParams): ArenaRecordNode => {
    const { nodeDefUuid, recordUuid, parentNode, surveyUuid, value } = params
    const now = Dates.nowFormattedForStorage()

    return {
      created: true,
      dateCreated: now,
      dateModified: now,
      meta: {},
      nodeDefUuid,
      parentUuid: parentNode?.uuid,
      recordUuid,
      surveyUuid,
      value,
      uuid: UUIDs.v4(),
    }
  },
}
