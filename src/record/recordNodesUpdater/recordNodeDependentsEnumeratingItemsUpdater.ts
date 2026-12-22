import { ArenaRecordNode, ArenaRecordNodePointer, RecordNodes, RecordNodeValues } from '../../node'
import { ArenaNodeDefEntity, NodeDefs } from '../../nodeDef'
import { ArenaSurvey, Surveys } from '../../survey'
import { SurveyDependencyType } from '../../survey/survey'
import { getChild, getChildren, getRoot } from '../_records/recordGetters'
import { ArenaRecord } from '../record'
import { Records } from '../records'
import { getEnumeratingCategoryItems } from '../_records/recordUtils'
import { getEnumeratingItemsAllowedCodes } from './recordEnumeratingItemsExpressionEvaluator'
import { RecordNodeDependentsUpdateParams } from './recordNodeDependentsUpdateParams'
import { createEnumeratedEntityNode } from './recordNodesCreator'
import { removeNodes } from './recordNodesDeleter'
import { RecordUpdateResult } from './recordUpdateResult'
import { ArenaUuid } from '../../common'

const getEnumeratingItemsNodePointers = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  node: ArenaRecordNode
}): ArenaRecordNodePointer[] => {
  const { survey, record, node } = params
  const nodePointers = Records.getDependentNodePointers(survey, node, SurveyDependencyType.enumeratingItems)(record)

  if (nodePointers.length > 0 || !node.deleted) {
    return nodePointers
  }

  const dependentDefs = Surveys.getNodeDefDependents({
    survey,
    nodeDefUuid: node.nodeDefUuid,
    dependencyType: SurveyDependencyType.enumeratingItems,
  })
  const root = getRoot(record)
  if (!root) {
    return nodePointers
  }

  for (const dependentDef of dependentDefs) {
    if (
      !NodeDefs.isEntity(dependentDef) ||
      !NodeDefs.getEnumeratingItemsExpression(dependentDef as ArenaNodeDefEntity)
    ) {
      continue
    }
    const parentDef = Surveys.getNodeDefParent({ survey, nodeDef: dependentDef })
    if (!parentDef) continue

    const contextNodes = Records.getDescendantsOrSelf(root, parentDef)(record)
    for (const contextNode of contextNodes) {
      nodePointers.push({ nodeCtx: contextNode, nodeDef: dependentDef })
    }
  }

  return nodePointers
}

export const syncEnumeratingItemsEntities = async (
  params: RecordNodeDependentsUpdateParams & {
    parentNode: ArenaRecordNode
    entityDef: ArenaNodeDefEntity
    updateResult: RecordUpdateResult
  }
): Promise<void> => {
  const { survey, user, parentNode, entityDef, categoryItemProvider, updateResult, sideEffect } = params
  const recordUpdateOptions = { sideEffect }
  const existingEntities = getChildren(parentNode, entityDef.uuid)(updateResult.record)
  const applicable = RecordNodes.isChildApplicable(parentNode, entityDef.uuid)

  const deleteExistingEntities = () => {
    const existingEntityUuids = existingEntities.map((node) => node.uuid)
    const nodesDeleteUpdatedResult = removeNodes(existingEntityUuids, recordUpdateOptions)(updateResult.record)
    updateResult.merge(nodesDeleteUpdatedResult)
  }

  if (!applicable) {
    if (existingEntities.length > 0) {
      deleteExistingEntities()
    }
    return
  }

  const enumeratorDef = Surveys.getNodeDefEnumerator({ survey, entityDef })
  if (!enumeratorDef) return

  const allowedCodes = await getEnumeratingItemsAllowedCodes({
    survey,
    user,
    record: updateResult.record,
    entityDef,
    parentNode,
  })

  const categoryItems = await getEnumeratingCategoryItems({
    survey,
    enumeratorDef,
    parentNode,
    categoryItemProvider,
    allowedCodes,
  })(updateResult.record)

  const targetItemUuids = new Set(categoryItems.map((item) => item.uuid))
  const existingItemUuids = new Set<ArenaUuid>()

  for (const existingEntity of existingEntities) {
    const existingEnumerator = getChild(existingEntity, enumeratorDef.uuid)(updateResult.record)
    const itemUuid = existingEnumerator ? RecordNodeValues.getItemUuid(existingEnumerator) : undefined
    if (!itemUuid || !targetItemUuids.has(itemUuid)) {
      const nodesDeleteUpdatedResult = removeNodes([existingEntity.uuid], recordUpdateOptions)(updateResult.record)
      updateResult.merge(nodesDeleteUpdatedResult)
    } else {
      existingItemUuids.add(itemUuid)
    }
  }

  for (const categoryItem of categoryItems) {
    if (!existingItemUuids.has(categoryItem.uuid)) {
      const createParams = {
        user,
        survey,
        parentNode,
        nodeDef: entityDef,
        enumeratorDef,
        categoryItem,
        updateResult,
        sideEffect,
      }
      // create entities sequentially: every iteration updates the record
      await createEnumeratedEntityNode(createParams) // NOSONAR
    }
  }
}

export const updateDependentEnumeratingItemsEntities = async (
  params: RecordNodeDependentsUpdateParams
): Promise<RecordUpdateResult> => {
  const { survey, record, node } = params

  const updateResult = new RecordUpdateResult({ record })

  const nodePointers = getEnumeratingItemsNodePointers({ survey, record, node })

  for (const nodePointer of nodePointers) {
    const { nodeCtx: parentNode, nodeDef } = nodePointer
    if (!NodeDefs.isEntity(nodeDef)) continue

    const entityDef = nodeDef as ArenaNodeDefEntity
    if (!NodeDefs.isEnumerate(entityDef)) continue
    if (!NodeDefs.getEnumeratingItemsExpression(entityDef)) continue

    // sequential: each iteration updates the record
    await syncEnumeratingItemsEntities({ ...params, parentNode, entityDef, updateResult }) // NOSONAR
  }

  return updateResult
}
