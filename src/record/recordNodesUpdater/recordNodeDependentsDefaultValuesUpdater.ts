import { SystemErrorKeys } from '../../error'
import { ArenaRecordNode, ArenaRecordNodePointer, RecordNodes } from '../../node'
import { ArenaNodeDef, NodeDefs } from '../../nodeDef'
import { Surveys } from '../../survey'
import { ArenaSurvey, SurveyDependencyType } from '../../survey/survey'
import { Dates, Objects } from '../../utils'
import { ArenaRecord } from '../record'
import { RecordExpressionEvaluator } from '../recordExpressionEvaluator'
import { Records } from '../records'
import { RecordExpressionValueConverter } from './recordExpressionValueConverter'
import { RecordNodeDependentsUpdateParams } from './recordNodeDependentsUpdateParams'
import { isAppInfoMissing, throwError } from './recordNodesDependentsUpdaterCommons'
import { expressionUsesThis } from '../../expression/javascript/parser/expressionNodesFinder'
import { RecordUpdateResult } from './recordUpdateResult'

const expressionEvaluator = new RecordExpressionEvaluator()

/**
 * Default value should be reset when a node becomes not applicable, but only if the default value was applied or if the node def is read only (therefore the value can only be set by default value expression)
 */
const shouldResetDefaultValue = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  node: ArenaRecordNode
}): boolean => {
  const { survey, record, node } = params
  const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid })
  return (
    !Records.isNodeApplicable(node)(record) &&
    !RecordNodes.isValueBlank(node) &&
    (RecordNodes.isDefaultValueApplied(node) || NodeDefs.isReadOnly(nodeDef))
  )
}

const canApplyDefaultValue = (params: {
  record: ArenaRecord
  node: ArenaRecordNode
  nodeDef: ArenaNodeDef<any>
}): boolean => {
  const { record, node, nodeDef } = params
  return (
    Records.isNodeApplicable(node)(record) &&
    (RecordNodes.isValueBlank(node) ||
      (!NodeDefs.isDefaultValueEvaluatedOneTime(nodeDef) &&
        (RecordNodes.isDefaultValueApplied(node) || NodeDefs.isReadOnly(nodeDef))))
  )
}

const updateDefaultValueInNode = (params: {
  survey: ArenaSurvey
  updateResult: RecordUpdateResult
  nodeToUpdate: ArenaRecordNode
  nodeDef: ArenaNodeDef<any>
  exprValue: any
  sideEffect: boolean
  dateModified?: string
}): void => {
  const { survey, updateResult, nodeToUpdate, nodeDef, exprValue, sideEffect, dateModified: dateModifiedParam } = params
  const dateModified = dateModifiedParam ?? Dates.nowFormattedForStorage()
  if (shouldResetDefaultValue({ survey, record: updateResult.record, node: nodeToUpdate })) {
    const nodeUpdated = RecordNodes.mergeNodes(nodeToUpdate, {
      value: null,
      meta: { defaultValueApplied: false },
      updated: true,
      dateModified,
    })
    updateResult.addNodeWithValueUpdated(nodeUpdated, { sideEffect })
    return
  }
  if (!canApplyDefaultValue({ record: updateResult.record, nodeDef, node: nodeToUpdate })) {
    return
  }

  // 2. if node value is not changed, do nothing
  if (Objects.isEqual(nodeToUpdate.value, exprValue)) {
    return
  }

  // 3. update node value and meta
  const defaultValueApplied = !Objects.isEmpty(exprValue)

  // the value is replaced, not merged: props of the previous value (e.g. vernacularNameUuid) must not be kept
  const nodeUpdated: ArenaRecordNode = {
    ...RecordNodes.mergeNodes(nodeToUpdate, {
      meta: { defaultValueApplied },
      updated: true,
      dateModified,
    }),
    value: exprValue,
  }
  updateResult.addNodeWithValueUpdated(nodeUpdated, { sideEffect })
}

const updateDefaultValuesInNodes = async (
  params: RecordNodeDependentsUpdateParams,
  nodePointer: ArenaRecordNodePointer,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { survey, record, timezoneOffset, categoryItemProvider, sideEffect = false } = params

  const { nodeCtx, nodeDef } = nodePointer

  if (nodeCtx.deleted || isAppInfoMissing({ survey, appInfo: params.appInfo, nodeDef })) return

  const dependentNodes = Records.getChildren(nodeCtx, nodeDef.uuid)(record)
  const expressionsToEvaluate = NodeDefs.getDefaultValues(nodeDef)

  const updateNodes = (nodesToUpdate: ArenaRecordNode[], exprValue: any): void => {
    for (const nodeToUpdate of nodesToUpdate) {
      updateDefaultValueInNode({
        survey,
        updateResult,
        nodeToUpdate,
        nodeDef,
        exprValue,
        sideEffect,
        dateModified: params.dateModified,
      })
    }
  }

  if (expressionsToEvaluate.length === 0) {
    if (Surveys.isNodeDefEnumerator({ survey, nodeDef })) {
      // if node def is enumerator, its default value is generated using the category items, not with default value expressions
      // so the default value should not be reset or updated using default value expressions
      return
    }
    // no default expressions to evaluate; check if there are dependent nodes with default value applied, as their default value should be removed
    // (if there are none, no update is needed)
    updateNodes(dependentNodes.filter(RecordNodes.isDefaultValueApplied), null)
    return
  }

  // if there are default value expressions, all dependent nodes should be evaluated, as their default value could change
  if (dependentNodes.length === 0) return

  // non applicable nodes get no default value (they are only reset): their expressions are not evaluated
  const evaluateDefaultValue = async (
    nodesToUpdate: ArenaRecordNode[],
    nodeCurrent: ArenaRecordNode | null
  ): Promise<any> => {
    if (!nodesToUpdate.some((node) => Records.isNodeApplicable(node)(updateResult.record))) return null
    try {
      // evaluate applicable default value expression
      const exprEval = await expressionEvaluator.evalApplicableExpression({
        ...params,
        nodeCtx,
        nodeCurrent,
        expressions: expressionsToEvaluate,
      })
      const exprEvalValue = exprEval?.value
      return Objects.isEmpty(exprEvalValue)
        ? null
        : await RecordExpressionValueConverter.toNodeValue({
            survey,
            record,
            nodeDef,
            nodeParent: nodeCtx,
            valueExpr: exprEvalValue,
            timezoneOffset,
            categoryItemProvider,
          })
    } catch (error) {
      return throwError({
        error,
        errorKey: SystemErrorKeys.record.updateSelfAndDependentsDefaultValues,
        expressionType: SurveyDependencyType.defaultValues,
        survey,
        nodeDef,
        expressionsToEvaluate,
      })
    }
  }

  const usesThis = expressionsToEvaluate.some(
    (expression) => expressionUsesThis(expression.expression) || expressionUsesThis(expression.applyIf)
  )
  if (NodeDefs.isMultiple(nodeDef) && usesThis) {
    // "this" refers to each node: evaluate the expressions for every node
    for (const dependentNode of dependentNodes) {
      // sequential: each iteration updates the record
      const exprValue = await evaluateDefaultValue([dependentNode], dependentNode) // NOSONAR
      updateNodes([dependentNode], exprValue)
    }
  } else {
    // the same value applies to all the nodes ("this" is the node itself, if the node def is single)
    const nodeCurrent = NodeDefs.isMultiple(nodeDef) ? null : (dependentNodes[0] ?? null)
    const exprValue = await evaluateDefaultValue(dependentNodes, nodeCurrent)
    updateNodes(dependentNodes, exprValue)
  }
}

// attributes with empty values or with default values applied (attributes with user defined values are excluded)
const isDefaultValueUpdatable =
  (survey: ArenaSurvey, record: ArenaRecord) =>
  (nodePointer: ArenaRecordNodePointer): boolean => {
    const { nodeCtx, nodeDef } = nodePointer
    if (!NodeDefs.isAttribute(nodeDef)) return false

    return Records.getChildren(
      nodeCtx,
      nodeDef.uuid
    )(record).some(
      (referencedNode) =>
        shouldResetDefaultValue({ survey, record, node: referencedNode }) ||
        canApplyDefaultValue({ record, node: referencedNode, nodeDef })
    )
  }

/**
 * Applies or resets the default value of the node itself, without updating its dependents
 * (e.g. when only the applicability of an ancestor changed).
 */
export const updateSelfDefaultValue = async (
  params: RecordNodeDependentsUpdateParams,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { survey, record, node } = params
  const parentNode = Records.getParent(node)(record)
  if (!parentNode) return

  const nodePointer = { nodeCtx: parentNode, nodeDef: Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid }) }
  if (isDefaultValueUpdatable(survey, record)(nodePointer)) {
    await updateDefaultValuesInNodes(params, nodePointer, updateResult)
  }
}

export const updateSelfAndDependentsDefaultValues = async (
  params: RecordNodeDependentsUpdateParams,
  updateResult: RecordUpdateResult
): Promise<void> => {
  const { survey, record, node } = params

  // 1. get dependent node pointers (including itself) whose default value can be updated
  const nodePointersFilterFn = isDefaultValueUpdatable(survey, record)

  const nodePointersToUpdate = Records.getDependentNodePointers(
    survey,
    node,
    SurveyDependencyType.defaultValues,
    true,
    nodePointersFilterFn
  )(record)

  // 2. update expr to node and dependent nodes
  for (const nodePointer of nodePointersToUpdate) {
    // sequential: each iteration updates the record
    await updateDefaultValuesInNodes(params, nodePointer, updateResult) // NOSONAR
  }
}
