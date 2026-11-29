import { ArenaRecordNode, ArenaRecordNodePointer, ArenaRecordNodesMap } from '../node'
import { ArenaRecord } from './record'
import { Records } from './records'

const getNodesFromNodePointers = (params: {
  record: ArenaRecord
  nodePointers: ArenaRecordNodePointer[]
}): ArenaRecordNode[] => {
  const { record, nodePointers } = params

  return nodePointers.flatMap((nodePointer) =>
    Records.getChildren(nodePointer.nodeCtx, nodePointer.nodeDef.uuid)(record)
  )
}

const getNodesMapFromNodePointers = (params: {
  record: ArenaRecord
  nodePointers: ArenaRecordNodePointer[]
}): ArenaRecordNodesMap => {
  const nodes = getNodesFromNodePointers(params)
  const nodesMap: ArenaRecordNodesMap = {}
  for (const node of nodes) {
    nodesMap[node.uuid] = node
  }
  return nodesMap
}

export const RecordNodePointers = {
  getNodesFromNodePointers,
  getNodesMapFromNodePointers,
}
