import { ArenaRecordNode, ArenaRecordNodesMap, RecordNodeFactory, RecordNodes } from '../node'
import { ArenaNodeDef, ArenaNodeDefCode, NodeDefs, NodeDefType } from '../nodeDef'
import { ArenaSurvey, Surveys } from '../survey'
import { Objects } from '../utils'
import { withRecordDraftSync } from './_records/recordDraft'
import type { ArenaRecord } from './record'
import { RecordUpdateResult } from './recordNodesUpdater'
import { Records } from './records'
import { ArenaUuid } from '../common'

const fixCodeAttribute = (params: {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDefCode
  record: ArenaRecord
  node: ArenaRecordNode
  sideEffect: boolean
}): ArenaRecordNode => {
  const { survey, nodeDef, record, node, sideEffect } = params
  if (!NodeDefs.getParentCodeDefUuid(nodeDef) || Objects.isNotEmpty(RecordNodes.getHierarchyCode(node))) {
    // nodeDef is not a code attribute or meta.hCode already populated: do nothing
    return node
  }
  const parentNode = Records.getParent(node)(record)
  if (!parentNode) {
    // missing parent node; node parentUuid could be invalid
    return node
  }
  // populate meta.hCode with ancestor code attribute node uuids
  const hCode = Records.getAncestorCodeAttributes(
    survey,
    parentNode,
    nodeDef
  )(record).map((codeAttribute) => codeAttribute.uuid)
  const nodeUpdated = sideEffect ? node : { ...node }
  nodeUpdated.meta = { ...nodeUpdated.meta, hCode }
  return nodeUpdated
}

const insertMissingSingleNode = (params: {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDef<any>
  record: ArenaRecord
  parentNode: ArenaRecordNode
  sideEffect: boolean
}): ArenaRecordNode | null => {
  const { survey, nodeDef, record, parentNode, sideEffect } = params
  if (!NodeDefs.isSingle(nodeDef)) {
    // multiple node: don't insert it
    return null
  }
  const nodeDefUuid = nodeDef.uuid
  const children = Records.getChildren(parentNode, nodeDef.uuid)(record)
  if (!Objects.isEmpty(children)) {
    // single node already inserted
    return null
  }
  // insert missing single node
  const recordUuid = record.uuid
  let node = RecordNodeFactory.createInstance({ nodeDefUuid, recordUuid, parentNode })

  if (nodeDef.type === NodeDefType.code) {
    node = fixCodeAttribute({ survey, nodeDef: nodeDef as ArenaNodeDefCode, record, node, sideEffect })
  }
  return node
}

const insertMissingSingleNodes = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  sideEffect: boolean
}): RecordUpdateResult => {
  const { survey, record, sideEffect } = params
  const updateResult = new RecordUpdateResult({ record })
  const cycle = Records.getCycle(record)
  Surveys.visitNodeDefs({
    survey,
    visitor: (nodeDef) => {
      const parentDefUuid = nodeDef.parentUuid
      // node defs not in the record cycle have no nodes
      if (parentDefUuid && NodeDefs.isInCycle(cycle)(nodeDef)) {
        // add the nodes inserted for this node def all at once (node defs are visited parents first)
        const nodesInserted: ArenaRecordNodesMap = {}
        const parentNodes = Records.getNodesByDefUuid(parentDefUuid)(updateResult.record)
        for (const parentNode of parentNodes) {
          const node = insertMissingSingleNode({ survey, nodeDef, record: updateResult.record, parentNode, sideEffect })
          if (node) {
            nodesInserted[node.uuid] = node
          }
        }
        if (Objects.isNotEmpty(nodesInserted)) {
          updateResult.addNodes(nodesInserted, { sideEffect })
        }
      }
    },
  })
  return updateResult
}

const deleteNodesByDefUuid = (params: { record: ArenaRecord; nodeDefUuid: ArenaUuid; sideEffect: boolean }) => {
  const { record, nodeDefUuid, sideEffect } = params
  const updateResult = new RecordUpdateResult({ record })

  const recordUpdateOptions = { sideEffect }

  const nodesToDelete = Records.getNodesByDefUuid(nodeDefUuid)(updateResult.record)
  // cleanup child applicability; add the updated parent nodes all at once
  const parentNodesUpdated: ArenaRecordNodesMap = {}
  for (const nodeToDelete of nodesToDelete) {
    const parentNode = Records.getParent(nodeToDelete)(updateResult.record)
    if (parentNode && !parentNodesUpdated[parentNode.uuid] && !RecordNodes.isChildApplicable(parentNode, nodeDefUuid)) {
      parentNodesUpdated[parentNode.uuid] = RecordNodes.dissocChildApplicability(parentNode, nodeDefUuid)
    }
  }
  if (Objects.isNotEmpty(parentNodesUpdated)) {
    updateResult.record = Records.addNodes(parentNodesUpdated, recordUpdateOptions)(updateResult.record)
  }
  const nodeUuidsToDelete = nodesToDelete.map((node) => node.uuid)
  const nodesDeleteUpdateResult = Records.removeNodes(nodeUuidsToDelete, recordUpdateOptions)(updateResult.record)
  updateResult.merge(nodesDeleteUpdateResult)

  return updateResult
}

const _fixRecord = (params: { survey: ArenaSurvey; record: ArenaRecord; sideEffect?: boolean }): RecordUpdateResult => {
  const { survey, record, sideEffect = false } = params
  const result = new RecordUpdateResult({ record })

  // 1. delete nodes with non existing node defs (and their descendants), once per missing node def
  const missingNodeDefUuids = new Set<ArenaUuid>()
  for (const { nodeDefUuid } of Records.getNodesArray(record)) {
    if (!Surveys.findNodeDefByUuid({ survey, uuid: nodeDefUuid })) {
      missingNodeDefUuids.add(nodeDefUuid)
    }
  }
  for (const nodeDefUuid of missingNodeDefUuids) {
    result.merge(deleteNodesByDefUuid({ record: result.record, nodeDefUuid, sideEffect }))
  }

  // 2. fix the remaining nodes (read from the updated record, without the deleted nodes); add them all at once
  const nodesUpdated: ArenaRecordNodesMap = {}
  for (const node of Records.getNodesArray(result.record)) {
    const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid })
    // remove status flags
    let nodeUpdated = RecordNodes.removeStatusFlags({ node, sideEffect })

    if (nodeDef.type === NodeDefType.code) {
      nodeUpdated = fixCodeAttribute({
        survey,
        nodeDef: nodeDef as ArenaNodeDefCode,
        record: result.record,
        node: nodeUpdated,
        sideEffect,
      })
    }
    nodesUpdated[nodeUpdated.uuid] = nodeUpdated
  }
  const recordWithNodesUpdated = Records.addNodes(nodesUpdated, { sideEffect })(result.record)
  result.merge(new RecordUpdateResult({ record: recordWithNodesUpdated, nodes: nodesUpdated }))

  const missingNodesUpdateResult = insertMissingSingleNodes({ survey, record: result.record, sideEffect })
  result.merge(missingNodesUpdateResult)
  return result
}

/**
 * Fix a record by:
 * - inserting missing single nodes
 * - deleting nodes with non existing node defs
 * - removing status flags (created, deleted, updated) from all nodes
 */
const fixRecord = (params: { survey: ArenaSurvey; record: ArenaRecord; sideEffect?: boolean }): RecordUpdateResult =>
  withRecordDraftSync(params, _fixRecord)

export const RecordFixer = {
  fixRecord,
  insertMissingSingleNodes,
}
