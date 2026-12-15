import { ArenaRecordNode, ArenaRecordNodePointer, ArenaRecordNodeUpdateOptions } from '../../node'
import { ArenaNodeDefExpression } from '../../nodeDef'
import { SurveyDependencyType } from '../../survey/survey'
import { RecordExpressionEvaluator } from '../recordExpressionEvaluator'
import { getDependentNodePointersByType, getNodeCurrent, isAppInfoMissing } from './recordNodesDependentsUpdaterCommons'
import { RecordNodeDependentsUpdateParams } from './recordNodeDependentsUpdateParams'
import { RecordUpdateResult } from './recordUpdateResult'
import { ArenaUuid } from '../../common'

const expressionEvaluator = new RecordExpressionEvaluator()

type UpdateSelfAndDependentsBooleanParams = {
  params: RecordNodeDependentsUpdateParams
  dependencyType: SurveyDependencyType
  getExpressions: (nodePointer: ArenaRecordNodePointer) => ArenaNodeDefExpression[]
  getValuePrev: (nodeCtx: ArenaRecordNode, nodeDefUuid: ArenaUuid) => boolean
  assocValue: (
    nodeCtx: ArenaRecordNode,
    nodeDefUuid: ArenaUuid,
    value: boolean,
    options: ArenaRecordNodeUpdateOptions
  ) => ArenaRecordNode
  includeNewEntitySelf?: boolean
}

export const calculateBooleanValueNext = async ({
  params,
  updateResult,
  nodePointer,
  nodeCtx,
  getExpressions,
  getValuePrev,
}: {
  params: RecordNodeDependentsUpdateParams
  updateResult: RecordUpdateResult
  nodePointer: ArenaRecordNodePointer
  nodeCtx: ArenaRecordNode
  getExpressions: (nodePointer: ArenaRecordNodePointer) => ArenaNodeDefExpression[]
  getValuePrev: (nodeCtx: ArenaRecordNode, nodeDefUuid: ArenaUuid) => boolean
}): Promise<boolean | undefined> => {
  const { nodeDef: nodeDefNodePointer } = nodePointer
  const { uuid: nodeDefUuid } = nodeDefNodePointer

  if (isAppInfoMissing({ survey: params.survey, appInfo: params.appInfo, nodeDef: nodeDefNodePointer }))
    return undefined

  const valuePrev = getValuePrev(nodeCtx, nodeDefUuid)
  const expressionsToEvaluate = getExpressions(nodePointer)
  if (expressionsToEvaluate.length === 0) {
    if (valuePrev) {
      // skip nodes already having the value true and no expressions, as they will keep it
      return undefined
    }
    // used during survey publishing: node def could have had expression(s) that were removed,
    // and the value could have been false, but now it should be true, as there are no more expressions
    return true
  }

  const exprEval = await expressionEvaluator.evalApplicableExpression({
    ...params,
    record: updateResult.record,
    nodeCtx,
    nodeCurrent: getNodeCurrent({ record: updateResult.record, nodeCtx, nodeDef: nodeDefNodePointer }),
    expressions: expressionsToEvaluate,
  })
  return exprEval?.value || false
}

export const updateSelfAndDependentsBoolean = async ({
  params,
  dependencyType,
  getExpressions,
  getValuePrev,
  assocValue,
  includeNewEntitySelf = true,
}: UpdateSelfAndDependentsBooleanParams): Promise<RecordUpdateResult> => {
  const { survey, record, node, sideEffect = false, dateModified } = params
  const updateResult = new RecordUpdateResult({ record })

  const nodePointersToUpdate = getDependentNodePointersByType({
    survey,
    record,
    node,
    dependencyType,
    includeSelfWhenSourceIsAttribute: true,
    includeNewEntitySelf,
    includeNewEntityChildPointers: true,
  })

  // NOTE: don't do it in parallel, same nodeCtx metadata could be overwritten
  for (const nodePointer of nodePointersToUpdate) {
    const { nodeCtx: nodeCtxNodePointer, nodeDef: nodeDefNodePointer } = nodePointer

    const nodeCtxUuid = nodeCtxNodePointer.uuid
    const nodeDefUuid = nodeDefNodePointer.uuid

    const nodeCtx = updateResult.getNodeByUuid(nodeCtxUuid) ?? nodeCtxNodePointer

    const valuePrev = getValuePrev(nodeCtx, nodeDefUuid)
    const calculateParams = { params, updateResult, nodePointer, nodeCtx, getExpressions, getValuePrev }
    const value = await calculateBooleanValueNext(calculateParams) // NOSONAR

    if (value === undefined || valuePrev === value) {
      continue
    }

    const nodeCtxUpdated = assocValue(nodeCtx, nodeDefUuid, value, { sideEffect, dateModified })
    updateResult.addNode(nodeCtxUpdated, { sideEffect })
  }

  return updateResult
}
