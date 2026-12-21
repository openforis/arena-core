import { findFunctionCallNames } from '../expression/javascript/parser/expressionNodesFinder'
import { ArenaRecordNode, ArenaRecordNodesMap, ArenaRecordNodeUpdateOptions, RecordNodes } from '../node'
import { ArenaAnyNodeDef, ArenaNodeDefExpression, NodeDefs } from '../nodeDef'
import { Surveys } from '../survey'
import { updateNodePointerApplicability } from './recordNodesUpdater/recordNodeDependentsApplicableUpdater'
import { calculateBooleanValueNext } from './recordNodesUpdater/recordNodeDependentsBooleanUpdater'
import { ArenaRecordNodesUpdateParams } from './recordNodesUpdater/recordNodesCreator'
import { RecordUpdateResult } from './recordNodesUpdater/recordUpdateResult'
import { Records } from './records'
import { ArenaUuid } from '../common'

// functions whose result depends on the user editing the record
const userDependentFunctionNames = ['userEmail', 'userIsRecordOwner', 'userName', 'userProp']

const usesUserDependentFunctions = (expressions: ArenaNodeDefExpression[]): boolean =>
  expressions.some((expression) =>
    [expression.expression, expression.applyIf].some((expr) => {
      // cheap check first: called every time a record is opened
      if (!expr?.includes('user')) return false
      const calledFunctionNames = findFunctionCallNames(expr)
      return userDependentFunctionNames.some((functionName) => calledFunctionNames.has(functionName))
    })
  )

type BooleanState = {
  getExpressions: (nodeDef: ArenaAnyNodeDef) => ArenaNodeDefExpression[]
  getValuePrev: (parentNode: ArenaRecordNode, nodeDefUuid: ArenaUuid) => boolean
  assocValue: (
    parentNode: ArenaRecordNode,
    nodeDefUuid: ArenaUuid,
    value: boolean,
    options: ArenaRecordNodeUpdateOptions
  ) => ArenaRecordNode
}

// functions (not references) because of circular imports: NodeDefs is not defined yet when this module is loaded
// (applicability is updated by updateNodePointerApplicability: descendants and enumerated entities must be updated too)
const booleanStates: BooleanState[] = [
  {
    getExpressions: (nodeDef) => NodeDefs.getVisibleIf(nodeDef),
    getValuePrev: (parentNode, nodeDefUuid) => RecordNodes.isChildVisible(parentNode, nodeDefUuid),
    assocValue: (parentNode, nodeDefUuid, value, options) =>
      RecordNodes.assocChildVisible(parentNode, nodeDefUuid, value, options),
  },
  {
    getExpressions: (nodeDef) => NodeDefs.getEditableIf(nodeDef),
    getValuePrev: (parentNode, nodeDefUuid) => RecordNodes.isChildEditable(parentNode, nodeDefUuid),
    assocValue: (parentNode, nodeDefUuid, value, options) =>
      RecordNodes.assocChildEditable(parentNode, nodeDefUuid, value, options),
  },
  {
    getExpressions: (nodeDef) => NodeDefs.getRequiredIf(nodeDef),
    getValuePrev: (parentNode, nodeDefUuid) => RecordNodes.isChildRequired(parentNode, nodeDefUuid),
    assocValue: (parentNode, nodeDefUuid, value, options) =>
      RecordNodes.assocChildRequired(parentNode, nodeDefUuid, value, options),
  },
]

type UpdateParams = ArenaRecordNodesUpdateParams & {
  updateResult: RecordUpdateResult
  nodeDef: ArenaAnyNodeDef
  parentNodes: ArenaRecordNode[]
}

const updateApplicability = async (params: UpdateParams): Promise<void> => {
  const { updateResult, nodeDef, parentNodes, sideEffect = false } = params
  if (!usesUserDependentFunctions(NodeDefs.getApplicable(nodeDef))) return

  for (const parentNode of parentNodes) {
    const nodeCtx = updateResult.getNodeByUuid(parentNode.uuid) ?? parentNode
    // sequential: each iteration updates the record
    await updateNodePointerApplicability({
      params: { ...params, record: updateResult.record, node: nodeCtx },
      updateResult,
      nodePointer: { nodeCtx, nodeDef },
      recordUpdateOptions: { sideEffect },
    }) // NOSONAR
  }
}

const updateBooleanState = async (params: UpdateParams & { booleanState: BooleanState }): Promise<void> => {
  const { updateResult, nodeDef, parentNodes, booleanState, sideEffect = false, dateModified } = params
  const { getExpressions, getValuePrev, assocValue } = booleanState
  if (!usesUserDependentFunctions(getExpressions(nodeDef))) return

  // nodes added to the record all together: adding them one by one would copy the record nodes at every node
  const nodesUpdated: ArenaRecordNodesMap = {}
  for (const parentNode of parentNodes) {
    const nodeCtx = updateResult.getNodeByUuid(parentNode.uuid) ?? parentNode
    const value = await calculateBooleanValueNext({
      params: { ...params, node: nodeCtx },
      updateResult,
      nodePointer: { nodeCtx, nodeDef },
      nodeCtx,
      getExpressions: (nodePointer) => getExpressions(nodePointer.nodeDef),
      getValuePrev,
    }) // NOSONAR
    if (value === undefined || value === getValuePrev(nodeCtx, nodeDef.uuid)) continue

    nodesUpdated[nodeCtx.uuid] = assocValue(nodeCtx, nodeDef.uuid, value, { sideEffect, dateModified })
    // children validated again (e.g. required)
    for (const child of Records.getChildren(nodeCtx, nodeDef.uuid)(updateResult.record)) {
      updateResult.nodes[child.uuid] ??= child
    }
  }
  if (Object.keys(nodesUpdated).length > 0) {
    updateResult.addNodes(nodesUpdated, { sideEffect })
  }
}

/**
 * Evaluates again, for the given user, the applicability, visibility, editability and required flags
 * whose expressions use the user dependent functions (userEmail, userIsRecordOwner, userName, userProp),
 * storing them in the parent nodes meta. The returned nodes (nodes updated, their descendants and the attributes
 * with user dependent default values) must be evaluated with RecordNodesUpdater.updateNodesDependents and validated.
 */
export const updateUserDependentStates = async (params: ArenaRecordNodesUpdateParams): Promise<RecordUpdateResult> => {
  const { survey } = params
  const updateResult = new RecordUpdateResult({ record: params.record })

  // Evaluates the expressions directly in every parent node: the dependency graph cannot be used, user dependent
  // expressions may reference no node, and an existing entity used as seed of RecordNodesUpdater.updateNodesDependents
  // doesn't get its own applicability/visibility/editability evaluated again.
  for (const nodeDef of Surveys.getNodeDefsArray(survey)) {
    const parentDef = Surveys.getNodeDefParent({ survey, nodeDef })
    if (!parentDef) continue
    const parentNodes = Records.getNodesByDefUuid(parentDef.uuid)(updateResult.record)
    const updateParams = { ...params, updateResult, nodeDef, parentNodes }
    await updateApplicability(updateParams) // NOSONAR
    for (const booleanState of booleanStates) {
      await updateBooleanState({ ...updateParams, booleanState }) // NOSONAR
    }
    // default values evaluated again by updateNodesDependents (values entered by the user are skipped)
    if (
      !NodeDefs.isDefaultValueEvaluatedOneTime(nodeDef) &&
      usesUserDependentFunctions(NodeDefs.getDefaultValues(nodeDef))
    ) {
      for (const node of Records.getNodesByDefUuid(nodeDef.uuid)(updateResult.record)) {
        updateResult.nodes[node.uuid] ??= node
      }
    }
  }
  return updateResult
}
