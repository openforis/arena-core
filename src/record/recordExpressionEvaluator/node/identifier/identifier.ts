import { ExpressionVariable, ArenaIdentifierExpression } from '../../../../expression'
import { getGlobalObjectProperty, isForbiddenPropertyName } from '../../../../expression/javascript/global'
import { IdentifierEvaluator } from '../../../../expression/javascript/node/identifier'
import { ArenaRecordNode } from '../../../../node'
import { ArenaNodeDef, NodeDefs, NodeDefType } from '../../../../nodeDef'
import { Records } from '../../../records'
import { RecordNodeValues } from '../../../../node/nodeValues'
import { ArenaSurvey, Surveys } from '../../../../survey'
import { ArenaRecordExpressionContext } from '../../context'
import { NodesFinder } from './nodesFinder'
import { SystemError, SystemErrorKeys } from '../../../../error'
import { NodeValueExtractor } from '../../nodeValueExtractor'
import { ArenaRecord } from '../../../record'

const getNodesOrValues = (params: {
  survey: ArenaSurvey
  referencedNodes: ArenaRecordNode[]
  nodeDefReferenced: ArenaNodeDef<any>
  propName: string
  evaluateToNode?: boolean
}): any[] => {
  const { survey, nodeDefReferenced, referencedNodes, propName, evaluateToNode } = params
  const single = !nodeDefReferenced.props.multiple
  if (single) {
    if (referencedNodes.length === 0) {
      // do not throw error if node is missing, consider its value as null
      // throw new SystemError(SystemErrorKeys.expression.nodeNotFoundForNodeDef, { nodeDefName: propName })
      return []
    }
    if (referencedNodes.length > 1)
      throw new SystemError(SystemErrorKeys.expression.multipleNodesFoundForNodeDef, { nodeDefName: propName })
  }
  if (nodeDefReferenced.type === NodeDefType.entity || evaluateToNode) {
    // return nodes
    return referencedNodes
  }
  // return node values
  return referencedNodes.map((referencedNode) =>
    NodeValueExtractor.getNodeValue({ survey, node: referencedNode, nodeDef: nodeDefReferenced })
  )
}

const evaluateIdentifierOnNode = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  nodeObject: ArenaRecordNode
  evaluateToNode?: boolean
  propName: string
}) => {
  const { survey, record, nodeObject, evaluateToNode = false, propName } = params
  const { nodeDefUuid: nodeDefObjectUuid, value } = nodeObject
  if (!nodeDefObjectUuid) {
    throw new SystemError(SystemErrorKeys.expression.identifierNotFound, { name: propName })
  }

  const nodeDefObject = Surveys.getNodeDefByUuid({ survey, uuid: nodeDefObjectUuid })

  // node value prop (native)
  const valueProp = value?.[propName]
  if (valueProp !== undefined) {
    return valueProp
  }
  const nodeDefReferenced = Surveys.findNodeDefByName({ survey, name: propName })

  if (NodeDefs.isAttribute(nodeDefObject)) {
    // node value prop (Arena specific value property)
    if (RecordNodeValues.isValueProp({ nodeDef: nodeDefObject, prop: propName })) {
      return RecordNodeValues.getNodeValueProp({ nodeDef: nodeDefObject, node: nodeObject, prop: propName })
    }
    const parentNode = nodeObject.parentUuid ? Records.getNodeByUuid(nodeObject.parentUuid)(record) : undefined
    if (!nodeDefReferenced || !parentNode) {
      throw new SystemError(SystemErrorKeys.expression.invalidAttributeValuePropertyName, {
        attributeName: NodeDefs.getName(nodeDefObject),
        propName,
      })
    }
    // TODO workaround (added in December 2026), remove in some months (~mid 2027), once surveys using
    // this.sibling_attr in default values (before v3.2.3 "this" there was the parent entity) have been fixed:
    // the node def is looked up from the parent entity; NodeDefExpressionValidator already rejects these expressions
    return evaluateIdentifierOnNode({ ...params, nodeObject: parentNode })
  }

  if (!nodeDefReferenced) {
    throw new SystemError(SystemErrorKeys.expression.identifierNotFound, { name: propName })
  }

  if (nodeObject.nodeDefUuid === nodeDefReferenced.uuid) {
    // the referenced node is the current node itself
    return nodeObject
  }
  if (Surveys.isNodeDefAncestor({ nodeDefAncestor: nodeDefReferenced, nodeDefDescendant: nodeDefObject })) {
    return Records.getAncestor(nodeObject, nodeDefReferenced.uuid)(record)
  }
  // the referenced nodes can be siblings of the current node
  const referencedNodes = NodesFinder.findDescendants({ survey, record, nodeContext: nodeObject, nodeDefReferenced })
  const nodesOrValues = getNodesOrValues({ survey, referencedNodes, nodeDefReferenced, propName, evaluateToNode })
  return nodeDefReferenced.props.multiple ? nodesOrValues : nodesOrValues[0]
}

export class RecordIdentifierEvaluator extends IdentifierEvaluator<ArenaRecordExpressionContext> {
  evaluate(expressionNode: ArenaIdentifierExpression): Promise<any> {
    return Promise.resolve(this.evaluateValue(expressionNode))
  }

  private evaluateValue(expressionNode: ArenaIdentifierExpression): any {
    const { name: propName } = expressionNode

    if (propName === ExpressionVariable.CONTEXT) {
      return this.context.nodeContext
    }
    if (isForbiddenPropertyName(propName)) {
      throw new SystemError(SystemErrorKeys.expression.identifierNotFound, { name: propName })
    }

    const { survey, record, evaluateToNode, object: contextObject, item } = this.context

    if (contextObject?.nodeDefUuid) {
      // context object is a record node: its own properties (id, uuid, value...) are not accessible,
      // so that node defs named like them are always found (as in NodeDefIdentifierEvaluator)
      const globalProp = getGlobalObjectProperty(propName, contextObject)
      if (globalProp !== null) {
        return globalProp
      }
      return evaluateIdentifierOnNode({ survey, record, nodeObject: contextObject, evaluateToNode, propName })
    }

    // try to find identifier among global or native properties
    // (not-found is signaled without throwing; the try/catch only handles the rare case of an unknown member of a global object)
    try {
      const property = this.findGlobalOrNativeProperty(expressionNode)
      if (property) {
        return property.value
      }
    } catch {
      // ignore it
    }

    // identifier not found among global or native properties
    // identifier should be a node or a node value property

    if (item && item === contextObject) {
      // evaluating category or taxon item prop or extra prop
      return item.props?.[propName] ?? item.props?.extra?.[propName]
    }

    if (Array.isArray(contextObject)) {
      return contextObject.flatMap((contextNode) => {
        const evaluationResult = evaluateIdentifierOnNode({
          survey,
          record,
          nodeObject: contextNode,
          evaluateToNode,
          propName,
        })
        return Array.isArray(evaluationResult) ? evaluationResult : [evaluationResult]
      })
    }
    return evaluateIdentifierOnNode({ survey, record, nodeObject: contextObject, evaluateToNode, propName })
  }
}
