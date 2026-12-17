import { findFunctionCallNames } from '../expression/javascript/parser/expressionNodesFinder'
import { ArenaRecordNode, ArenaRecordNodesMap, RecordNodes } from '../node'
import { ArenaAnyNodeDef, ArenaNodeDefExpression, NodeDefs } from '../nodeDef'
import { Surveys } from '../survey'
import { ArenaRecord } from './record'
import { RecordExpressionEvaluator } from './recordExpressionEvaluator'
import { RecordNodesUpdater } from './recordNodesUpdater'
import { getNodeCurrent } from './recordNodesUpdater/recordNodesDependentsUpdaterCommons'
import { ArenaRecordNodesUpdateParams } from './recordNodesUpdater/recordNodesCreator'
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
  assocValue: (parentNode: ArenaRecordNode, nodeDefUuid: ArenaUuid, value: boolean) => ArenaRecordNode
}

// functions (not references) because of circular imports: NodeDefs is not defined yet when this module is loaded
const booleanStates: BooleanState[] = [
  {
    getExpressions: (nodeDef) => NodeDefs.getApplicable(nodeDef),
    assocValue: (parentNode, nodeDefUuid, value) => RecordNodes.assocChildApplicability(parentNode, nodeDefUuid, value),
  },
  {
    getExpressions: (nodeDef) => NodeDefs.getVisibleIf(nodeDef),
    assocValue: (parentNode, nodeDefUuid, value) => RecordNodes.assocChildVisible(parentNode, nodeDefUuid, value),
  },
  {
    getExpressions: (nodeDef) => NodeDefs.getEditableIf(nodeDef),
    assocValue: (parentNode, nodeDefUuid, value) => RecordNodes.assocChildEditable(parentNode, nodeDefUuid, value),
  },
]

const expressionEvaluator = new RecordExpressionEvaluator()

// Evaluates the expressions directly in every parent node and stores the result in its meta: the dependency graph
// cannot be used, user dependent expressions may reference no node, and an existing entity used as seed of
// RecordNodesUpdater.updateNodesDependents doesn't get its own applicability/visibility/editability evaluated again.
const updateBooleanState = async (
  params: ArenaRecordNodesUpdateParams & { nodeDef: ArenaAnyNodeDef; booleanState: BooleanState }
): Promise<ArenaRecord> => {
  const { survey, nodeDef, booleanState } = params
  const expressions = booleanState.getExpressions(nodeDef)
  if (!usesUserDependentFunctions(expressions)) return params.record

  const parentDef = Surveys.getNodeDefParent({ survey, nodeDef })
  if (!parentDef) return params.record

  let record = params.record
  for (const parentNode of Records.getNodesByDefUuid(parentDef.uuid)(record)) {
    const exprEval = await expressionEvaluator.evalApplicableExpression({
      ...params,
      record,
      nodeCtx: parentNode,
      nodeCurrent: getNodeCurrent({ record, nodeCtx: parentNode, nodeDef }),
      expressions,
    })
    const value = Boolean(exprEval?.value)
    record = Records.addNode(booleanState.assocValue(parentNode, nodeDef.uuid, value))(record)
  }
  return record
}

// default values evaluated more than once: updateNodesDependents evaluates them again for existing attributes too,
// skipping the values entered by the user
const updateDefaultValues = async (
  params: ArenaRecordNodesUpdateParams & { nodeDefs: ArenaAnyNodeDef[] }
): Promise<ArenaRecord> => {
  const { record, nodeDefs } = params
  const nodes: ArenaRecordNodesMap = {}
  for (const nodeDef of nodeDefs) {
    if (NodeDefs.isDefaultValueEvaluatedOneTime(nodeDef)) continue
    if (!usesUserDependentFunctions(NodeDefs.getDefaultValues(nodeDef))) continue
    for (const node of Records.getNodesByDefUuid(nodeDef.uuid)(record)) {
      nodes[node.uuid] = node
    }
  }
  if (Object.keys(nodes).length === 0) return record

  const { record: recordUpdated } = await RecordNodesUpdater.updateNodesDependents({ ...params, nodes })
  return recordUpdated
}

/**
 * Evaluates again, for the given user, the applicability, visibility, editability and default values of the nodes
 * whose expressions use the user dependent functions (userEmail, userIsRecordOwner, userName, userProp).
 * The record stores the state computed for the user who last edited it: to be called when the record is opened by a
 * (possibly different) user.
 */
export const updateUserDependents = async (params: ArenaRecordNodesUpdateParams): Promise<ArenaRecord> => {
  const { survey } = params
  let record = params.record
  const nodeDefs = Surveys.getNodeDefsArray(survey)

  for (const booleanState of booleanStates) {
    for (const nodeDef of nodeDefs) {
      record = await updateBooleanState({ ...params, record, nodeDef, booleanState })
    }
  }
  // last: default values are applied only to applicable nodes
  return updateDefaultValues({ ...params, record, nodeDefs })
}
