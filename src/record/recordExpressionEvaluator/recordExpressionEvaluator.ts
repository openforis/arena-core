import { ArenaCategoryItem } from '../../category'
import { ExpressionNodeType, JavascriptExpressionEvaluator } from '../../expression'
import { ArenaRecordNode } from '../../node'
import { ArenaNodeDefExpression, NodeDefs } from '../../nodeDef'
import { Surveys } from '../../survey'
import { ArenaTaxon } from '../../taxonomy'
import { Objects } from '../../utils'
import { Records } from '../records'
import { ArenaRecordExpressionContext } from './context'
import { recordExpressionFunctions } from './functions'
import { RecordIdentifierEvaluator } from './node/identifier'
import { RecordThisEvaluator } from './node/thisEvaluator'
import type { RecordExpressionEvaluationParams } from '../recordNodesUpdater/recordExpressionEvaluationContext'

type ExpressionEvaluateParams = RecordExpressionEvaluationParams

type ApplicableExpressionEvaluateParams = ExpressionEvaluateParams & {
  nodeCtx: ArenaRecordNode
  nodeCurrent?: ArenaRecordNode | null
  expressions: ArenaNodeDefExpression[]
}

type ExpressionEvaluated = { expression: ArenaNodeDefExpression; value: any }

export class RecordExpressionEvaluator extends JavascriptExpressionEvaluator<ArenaRecordExpressionContext> {
  constructor() {
    super(recordExpressionFunctions, {
      [ExpressionNodeType.Identifier]: RecordIdentifierEvaluator,
      [ExpressionNodeType.This]: RecordThisEvaluator,
    })
  }

  /**
   * Evaluates the expression in the context of the specified node (the node itself if entity, its parent if attribute).
   * @param params.nodeCurrent - Node referenced by "this" (default: the specified node); when evaluating the expressions
   * of a node def in the context of its parent entity, it's the node of the node def (null if not available).
   */
  async evalExpression(
    params: ExpressionEvaluateParams & {
      node: ArenaRecordNode
      nodeCurrent?: ArenaRecordNode | null
      query: string
      item?: ArenaCategoryItem | ArenaTaxon
    }
  ): Promise<any> {
    const { survey, record, node, query, item } = params
    const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid })
    const nodeContext = NodeDefs.isEntity(nodeDef) ? node : Records.getParent(node)(record)
    if (!nodeContext) return null
    const nodeCurrent = params.nodeCurrent === undefined ? node : (params.nodeCurrent ?? undefined)
    const context: ArenaRecordExpressionContext = {
      ...params,
      nodeContext,
      nodeCurrent,
      object: nodeContext,
      item,
    }
    return this.evaluate(query, context)
  }

  private async _isExpressionApplicable(
    params: ApplicableExpressionEvaluateParams,
    expression: ArenaNodeDefExpression
  ): Promise<boolean> {
    const { applyIf } = expression
    return (
      Objects.isEmpty(applyIf) || !!(await this.evalExpression({ ...params, node: params.nodeCtx, query: applyIf! }))
    )
  }

  private async _evalApplicableExpression(
    params: ApplicableExpressionEvaluateParams,
    expression: ArenaNodeDefExpression
  ): Promise<ExpressionEvaluated> {
    const value = await this.evalExpression({ ...params, node: params.nodeCtx, query: expression.expression ?? '' })
    return { expression, value }
  }

  async evalApplicableExpressions(
    params: ApplicableExpressionEvaluateParams & { stopAtFirstFound?: boolean }
  ): Promise<ExpressionEvaluated[]> {
    const { expressions, stopAtFirstFound = false } = params
    const applicableExpressions: ArenaNodeDefExpression[] = []
    for (const expression of expressions) {
      if (await this._isExpressionApplicable(params, expression)) {
        applicableExpressions.push(expression)
        if (stopAtFirstFound) break
      }
    }
    return Promise.all(applicableExpressions.map((expression) => this._evalApplicableExpression(params, expression)))
  }

  /**
   * Evaluates the first applicable expression; returns null if there are none.
   */
  async evalApplicableExpression(params: ApplicableExpressionEvaluateParams): Promise<ExpressionEvaluated | null> {
    for (const expression of params.expressions) {
      if (await this._isExpressionApplicable(params, expression)) {
        return this._evalApplicableExpression(params, expression)
      }
    }
    return null
  }
}
