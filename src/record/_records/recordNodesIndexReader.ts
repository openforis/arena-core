import { RecordNodesIndex } from '../record'
import { ArenaUuid } from '../../common'

const getNodeRootUuid = (index: RecordNodesIndex): ArenaUuid | undefined => index.nodeRootUuid

const getNodeUuidsByDef =
  (nodeDefUuid: ArenaUuid) =>
  (index: RecordNodesIndex): string[] =>
    Object.keys(index.nodesByDef?.[nodeDefUuid] ?? {})

const getNodeUuidsByParentAndChildDef =
  (params: { parentNodeUuid: ArenaUuid; childDefUuid: ArenaUuid }) =>
  (index: RecordNodesIndex): string[] => {
    const { parentNodeUuid, childDefUuid } = params
    return Object.keys(index.nodesByParentAndChildDef?.[parentNodeUuid]?.[childDefUuid] ?? {})
  }

const getNodeUuidsByParent =
  (parentNodeUuid: ArenaUuid) =>
  (index: RecordNodesIndex): string[] => {
    const nodesPresenceByChildDefUuid = index.nodesByParentAndChildDef?.[parentNodeUuid] ?? {}
    return Object.values(nodesPresenceByChildDefUuid).flatMap((nodesPresence) => Object.keys(nodesPresence))
  }

const getNodeCodeDependentUuids =
  (nodeUuid: ArenaUuid) =>
  (index: RecordNodesIndex): string[] =>
    Object.keys(index.nodeCodeDependents?.[nodeUuid] ?? {})

export const RecordNodesIndexReader = {
  getNodeRootUuid,
  getNodeUuidsByDef,
  getNodeUuidsByParentAndChildDef,
  getNodeUuidsByParent,
  getNodeCodeDependentUuids,
}
