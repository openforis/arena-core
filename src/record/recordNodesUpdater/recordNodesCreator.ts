import { ArenaUser } from '../../auth'
import { SystemError, SystemErrorKeys } from '../../error'
import { ArenaCategoryItem } from '../../category'
import { ArenaRecordNode, RecordNodeFactory, RecordNodes } from '../../node'
import { RecordNodeValues } from '../../node/nodeValues'
import { ArenaNodeDef, ArenaNodeDefCode, ArenaNodeDefEntity, NodeDefType, NodeDefs } from '../../nodeDef'
import { ArenaCategoryItemProvider } from '../../nodeDefExpressionEvaluator/categoryItemProvider'
import { ArenaSurvey } from '../../survey'
import { getNodeDefChildren, getNodeDefEnumerator } from '../../survey/surveys/nodeDefs'
import { getAncestorCodeAttributes, getChildren, getCycle } from '../_records/recordGetters'
import { getEnumeratingCategoryItems } from '../_records/recordUtils'
import { getEnumeratingItemsAllowedCodes } from './recordEnumeratingItemsExpressionEvaluator'
import { ArenaRecordExpressionEvaluationContext } from './recordExpressionEvaluationContext'
import { RecordUpdateResult } from './recordUpdateResult'

export type ArenaRecordNodesUpdateParams = ArenaRecordExpressionEvaluationContext & {
  dateModified?: string
  clearNonApplicableValues?: boolean
}

export type ArenaRecordNodeCreateParams = ArenaRecordNodesUpdateParams & {
  parentNode?: ArenaRecordNode
  nodeDef: ArenaNodeDef<any>
  createMultipleEntities?: boolean
}

const getNodesToInsertCount = (params: {
  parentNode: ArenaRecordNode | undefined
  nodeDef: ArenaNodeDef<any>
}): number => {
  const { nodeDef, parentNode } = params
  if (!parentNode || NodeDefs.isSingle(nodeDef)) return 1
  if (nodeDef.type === NodeDefType.code) return 0 // never create nodes for multiple code attributes

  if (NodeDefs.isMultipleEntity(nodeDef) && !NodeDefs.isAutoCreateMinCountItems(nodeDef)) return 0

  const minCount = RecordNodes.getChildrenMinCount({ parentNode, nodeDef })
  if (Number.isNaN(minCount) || minCount <= 0) return 0
  return minCount
}

export const createEnumeratedEntityNode = async (params: {
  user: ArenaUser
  survey: ArenaSurvey
  parentNode: ArenaRecordNode
  nodeDef: ArenaNodeDefEntity
  enumeratorDef: ArenaNodeDefCode
  categoryItem: ArenaCategoryItem
  updateResult: RecordUpdateResult
  sideEffect?: boolean
}): Promise<void> => {
  const { user, survey, parentNode, nodeDef, enumeratorDef, categoryItem, updateResult, sideEffect } = params
  const { record } = updateResult

  const entity = await addNodeAndDescendants({ user, survey, record, parentNode, nodeDef, sideEffect }, updateResult)

  const enumeratorNode = getChildren(entity, enumeratorDef.uuid)(record)[0]
  if (!enumeratorNode) {
    throw new SystemError(SystemErrorKeys.record.enumeratorNodeNotFound, {
      recordUuid: record.uuid,
      entityDef: NodeDefs.getName(nodeDef),
      enumerator: NodeDefs.getName(enumeratorDef),
    })
  }
  enumeratorNode.value = RecordNodeValues.newCodeValue({ itemUuid: categoryItem.uuid })
  enumeratorNode.meta = { ...enumeratorNode.meta, defaultValueApplied: true }
  enumeratorNode.refData = { categoryItem }
}

export const createEnumeratedEntityNodes = async (params: {
  user: ArenaUser
  survey: ArenaSurvey
  parentNode: ArenaRecordNode
  nodeDef: ArenaNodeDefEntity
  updateResult: RecordUpdateResult
  categoryItemProvider?: ArenaCategoryItemProvider
  sideEffect?: boolean
}): Promise<boolean> => {
  const { user, survey, parentNode, nodeDef, updateResult, categoryItemProvider } = params

  const enumeratorDef = getNodeDefEnumerator({ survey, entityDef: nodeDef })
  if (!enumeratorDef) return false

  const allowedCodes = await getEnumeratingItemsAllowedCodes({
    survey,
    user,
    record: updateResult.record,
    entityDef: nodeDef,
    parentNode,
  })

  const categoryItems = await getEnumeratingCategoryItems({
    survey,
    enumeratorDef,
    parentNode,
    categoryItemProvider,
    allowedCodes,
  })(updateResult.record)
  if (categoryItems.length === 0) return false

  for (const categoryItem of categoryItems) {
    // sequential: each iteration updates the record
    await createEnumeratedEntityNode({ ...params, enumeratorDef, categoryItem }) // NOSONAR
  }
  return true
}

const createChildNodesBasedOnMinCount = async (
  params: ArenaRecordNodeCreateParams,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { parentNode, nodeDef, createMultipleEntities = true } = params

  if (NodeDefs.isMultipleEntity(nodeDef) && NodeDefs.isEnumerate(nodeDef)) {
    if (await createEnumeratedEntityNodes({ ...params, parentNode: parentNode!, updateResult })) {
      return
    }
  }

  const nodesToInsertCount = getNodesToInsertCount({ parentNode, nodeDef })
  if (
    nodesToInsertCount === 0 ||
    (NodeDefs.isMultipleEntity(nodeDef) &&
      (!createMultipleEntities || (parentNode && !RecordNodes.isChildApplicable(parentNode, nodeDef.uuid))))
  ) {
    return // do nothing
  }
  for (let index = 0; index < nodesToInsertCount; index++) {
    // sequential: each iteration updates the record
    await addNodeAndDescendants(params, updateResult) // NOSONAR
  }
}

/**
 * Adds the descendants of a node to the record (writable: sideEffect or record draft, see withRecordDraft)
 * and to the specified result.
 */
export const addDescendants = async (
  params: ArenaRecordNodeCreateParams,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { survey, record, nodeDef } = params
  if (!NodeDefs.isEntity(nodeDef)) return

  // node defs not in the record cycle have no nodes
  const childDefs = getNodeDefChildren({ survey, nodeDef }).filter(NodeDefs.isInCycle(getCycle(record)))

  // Add only child single nodes (it allows to apply default values)
  for (const childDef of childDefs) {
    // sequential: each iteration updates the record
    await createChildNodesBasedOnMinCount({ ...params, nodeDef: childDef }, updateResult) // NOSONAR
  }
}

/**
 * Adds a node and its descendants to the record (writable: sideEffect or record draft, see withRecordDraft)
 * and to the specified result.
 * @returns The node created.
 */
export const addNodeAndDescendants = async (
  params: ArenaRecordNodeCreateParams,
  updateResult: RecordUpdateResult
): Promise<ArenaRecordNode> => {
  const { survey, record, parentNode, nodeDef, sideEffect = false } = params

  const node = RecordNodeFactory.createInstance({
    nodeDefUuid: nodeDef.uuid,
    recordUuid: record.uuid,
    parentNode,
    surveyUuid: survey.uuid,
  })
  if (parentNode && nodeDef.type === NodeDefType.code && NodeDefs.getParentCodeDefUuid(nodeDef as ArenaNodeDefCode)) {
    // meta.hCode indexes the node as dependent of its ancestor code attributes (cleared when they change)
    const ancestorCodeAttributes = getAncestorCodeAttributes(survey, parentNode, nodeDef as ArenaNodeDefCode)(record)
    node.meta = { ...node.meta, hCode: ancestorCodeAttributes.map((codeAttribute) => codeAttribute.uuid) }
  }
  updateResult.addNode(node, { sideEffect })

  await addDescendants({ ...params, parentNode: node }, updateResult)
  return node
}
