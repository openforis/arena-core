import { ArenaUuid } from '../../common'
import { ArenaRecordNode, ArenaRecordNodePointer, RecordNodes, ArenaRecordNodesMap } from '../../node'
import { ArenaNodeDefEntity, NodeDefs } from '../../nodeDef'
import { Surveys } from '../../survey'
import { ArenaSurvey, SurveyDependencyType } from '../../survey/survey'
import { ArenaRecord } from '../record'
import { Records, ArenaRecordUpdateOptions } from '../records'
import { calculateBooleanValueNext } from './recordNodeDependentsBooleanUpdater'
import { createOrDeleteEnumeratedEntities } from './recordNodeDependentsEnumeratedEntitiesUpdater'
import { syncEnumeratingItemsEntities } from './recordNodeDependentsEnumeratingItemsUpdater'
import { addNodeAndDescendants } from './recordNodesCreator'
import { removeNodes } from './recordNodesDeleter'
import { getDependentNodePointersByType } from './recordNodesDependentsUpdaterCommons'
import { RecordNodeDependentsUpdateParams } from './recordNodeDependentsUpdateParams'
import { RecordUpdateResult } from './recordUpdateResult'

const extractNodePointersToUpdate = (params: { survey: ArenaSurvey; record: ArenaRecord; node: ArenaRecordNode }) => {
  const { survey, record, node } = params

  const nodePointersToUpdate = getDependentNodePointersByType({
    survey,
    record,
    node,
    dependencyType: SurveyDependencyType.applicable,
    includeSelfWhenSourceIsAttribute: true,
    includeNewEntityChildPointers: true,
  })
  return nodePointersToUpdate
}

const calculateApplicableNext = (params: {
  params: RecordNodeDependentsUpdateParams
  nodePointer: ArenaRecordNodePointer
  nodeCtx: ArenaRecordNode
}): Promise<boolean | undefined> =>
  calculateBooleanValueNext({
    ...params,
    getExpressions: (nodePointer) => NodeDefs.getApplicable(nodePointer.nodeDef),
    getValuePrev: RecordNodes.isChildApplicable,
  })

const updateDescendantsApplicability = ({
  updateResult,
  nodeCtxChild,
  applicable,
  params,
  recordUpdateOptions,
}: {
  updateResult: RecordUpdateResult
  nodeCtxChild: ArenaRecordNode
  applicable: boolean
  params: RecordNodeDependentsUpdateParams
  recordUpdateOptions: ArenaRecordUpdateOptions
}): void => {
  const { survey, sideEffect = false, clearNonApplicableValues = false, dateModified } = params

  // only values entered by the user are reported as cleared (they need a confirmation)
  let userValuesCleared = false

  const nodesUpdated: ArenaRecordNodesMap = {}
  // nodes whose value is not cleared: their dependents don't change
  const applicabilityOnlyNodeUuids: ArenaUuid[] = []

  Records.visitDescendantsAndSelf(nodeCtxChild, (nodeDescendant): boolean => {
    const nodeDescendantCleared = clearNonApplicableValues && !applicable && RecordNodes.isValueNotBlank(nodeDescendant)
    // values set by expressions (default values, read only attributes) are applied again when applicable: not reported
    // (evaluated before clearing the value: with sideEffect the node is modified in place)
    const nodeDescendantDef = Surveys.getNodeDefByUuid({ survey, uuid: nodeDescendant.nodeDefUuid })
    const userValueCleared =
      nodeDescendantCleared && !NodeDefs.isReadOnly(nodeDescendantDef) && RecordNodes.hasUserInputValue(nodeDescendant)
    // Clear value if becoming non-applicable and parameter is enabled
    const nodeDescendantUpdated = nodeDescendantCleared
      ? RecordNodes.assocValue(nodeDescendant, null, { sideEffect, dateModified })
      : nodeDescendant
    nodesUpdated[nodeDescendantUpdated.uuid] = nodeDescendantUpdated
    if (nodeDescendantCleared) {
      // it could have been marked before in this result, when an ancestor became applicable
      updateResult.applicabilityOnlyNodeUuids.delete(nodeDescendant.uuid)
    } else {
      applicabilityOnlyNodeUuids.push(nodeDescendant.uuid)
    }
    if (userValueCleared) {
      updateResult.addClearedDefUuid(nodeDescendant.nodeDefUuid)
      userValuesCleared = true
    }
    return false
  })(updateResult.record)

  updateResult.addApplicabilityOnlyNodeUuids(applicabilityOnlyNodeUuids)
  updateResult.addNodes(nodesUpdated, recordUpdateOptions)

  // if a multiple entity became not applicable and it's empty, delete it instead of just marking descendants as not applicable
  if (!applicable && clearNonApplicableValues) {
    const { uuid: nodeCtxChildUuid, nodeDefUuid: nodeCtxChildDefUuid } = nodeCtxChild
    const nodeCtxChildDef = Surveys.getNodeDefByUuid({ survey, uuid: nodeCtxChildDefUuid })
    if (NodeDefs.isMultipleEntity(nodeCtxChildDef) && Records.isNodeEmpty(nodeCtxChild)(updateResult.record)) {
      const deleteResult = removeNodes([nodeCtxChildUuid], recordUpdateOptions)(updateResult.record)
      updateResult.merge(deleteResult)
      if (userValuesCleared) {
        updateResult.addClearedDefUuid(nodeCtxChildDefUuid)
      }
    }
  }
}

const createMissingApplicableMultipleEntities = async ({
  params,
  updateResult,
  parentNode,
  nodeDef,
}: {
  params: RecordNodeDependentsUpdateParams
  updateResult: RecordUpdateResult
  parentNode: ArenaRecordNode
  nodeDef: ArenaNodeDefEntity
}): Promise<void> => {
  if (!NodeDefs.isAutoCreateMinCountItems(nodeDef)) return

  const minCount = RecordNodes.getChildrenMinCount({ parentNode, nodeDef })
  if (Number.isNaN(minCount) || minCount <= 0) return

  const existingChildren = Records.getChildren(parentNode, nodeDef.uuid)(updateResult.record)
  const missingCount = Math.max(0, minCount - existingChildren.length)

  for (let index = 0; index < missingCount; index++) {
    // create nodes sequentially: every iteration works on the record updated by the previous one
    await addNodeAndDescendants({ ...params, parentNode, nodeDef }, updateResult) // NOSONAR
  }
}

/**
 * Evaluates the applicability of the node pointer and, if changed, updates the descendants (and the enumerated entities).
 */
export const updateNodePointerApplicability = async ({
  params,
  updateResult,
  nodePointer,
  recordUpdateOptions,
}: {
  params: RecordNodeDependentsUpdateParams
  updateResult: RecordUpdateResult
  nodePointer: ArenaRecordNodePointer
  recordUpdateOptions: ArenaRecordUpdateOptions
}): Promise<void> => {
  const { nodeCtx: nodeCtxNodePointer, nodeDef: nodeDefNodePointer } = nodePointer

  const nodeCtxUuid = nodeCtxNodePointer.uuid
  const nodeDefUuid = nodeDefNodePointer.uuid

  // nodeCtx could have been updated in a previous iteration
  const nodeCtx = updateResult.getNodeByUuid(nodeCtxUuid) ?? nodeCtxNodePointer

  const applicablePrev = RecordNodes.isChildApplicable(nodeCtx, nodeDefUuid)
  const applicable = await calculateApplicableNext({
    params,
    nodePointer,
    nodeCtx,
  })
  if (applicable === undefined) {
    return
  }

  if (applicable && NodeDefs.isMultipleEntity(nodeDefNodePointer)) {
    await createMissingApplicableMultipleEntities({
      params,
      updateResult,
      parentNode: nodeCtx,
      nodeDef: nodeDefNodePointer as ArenaNodeDefEntity,
    })
  }

  // 4. persist updated applicability if changed, and return updated nodes
  if (applicablePrev === applicable) {
    return
  }
  // Applicability changed

  // update node and add it to nodes updated
  const nodeCtxUpdated = RecordNodes.assocChildApplicability(nodeCtx, nodeDefUuid, applicable, {
    dateModified: params.dateModified,
  })
  updateResult.addNode(nodeCtxUpdated, recordUpdateOptions)

  let nodeCtxChildren = Records.getChildren(nodeCtx, nodeDefUuid)(updateResult.record)

  if (NodeDefs.isMultipleEntity(nodeDefNodePointer) && NodeDefs.isEnumerate(nodeDefNodePointer as ArenaNodeDefEntity)) {
    const entityDef = nodeDefNodePointer as ArenaNodeDefEntity
    if (NodeDefs.getEnumeratingItemsExpression(entityDef)) {
      await syncEnumeratingItemsEntities({
        ...params,
        parentNode: nodeCtxUpdated,
        entityDef,
        updateResult,
      })
    } else {
      await createOrDeleteEnumeratedEntities({
        ...params,
        parentNode: nodeCtxUpdated,
        entityDef,
        updateResult,
      })
    }
    nodeCtxChildren = Records.getChildren(nodeCtx, nodeDefUuid)(updateResult.record)
  }
  for (const nodeCtxChild of nodeCtxChildren) {
    // add nodeCtxChild and its descendants to nodesUpdated
    updateDescendantsApplicability({
      updateResult,
      nodeCtxChild,
      applicable,
      params,
      recordUpdateOptions,
    })
  }
}

export const updateSelfAndDependentsApplicable = async (
  params: RecordNodeDependentsUpdateParams,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { survey, record, node, sideEffect = false } = params

  const recordUpdateOptions: ArenaRecordUpdateOptions = { sideEffect }

  // 1. fetch dependent nodes
  const nodePointersToUpdate = extractNodePointersToUpdate({ survey, record, node })

  // 2. update expr to node and dependent nodes
  // NOTE: don't do it in parallel, same nodeCtx metadata could be overwritten
  for (const nodePointer of nodePointersToUpdate) {
    await updateNodePointerApplicability({ params, updateResult, nodePointer, recordUpdateOptions }) // NOSONAR
  }
}
