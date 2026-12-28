import { ArenaAnyNodeDef, ArenaNodeDefEntity, NodeDefType } from '../../../nodeDef'
import { ArenaNodeDefExpression, NodeDefExpressionFactory } from '../../../nodeDef/nodeDef'
import { NodeDefBuilder } from './nodeDefBuilder'

export class NodeDefAttributeBuilder extends NodeDefBuilder {
  constructor(name: string, type: NodeDefType = NodeDefType.text) {
    super(name, type)
  }

  build(params: { nodeDefParent?: ArenaNodeDefEntity } = {}): { [uuid: string]: ArenaAnyNodeDef } {
    const { nodeDefParent } = params
    const def: ArenaAnyNodeDef = this.createNodeDef({ nodeDefParent })
    return { [def.uuid]: def }
  }

  key(): this {
    this.props.key = true
    return this
  }

  qualifier(): this {
    this.props.qualifier = true
    return this
  }

  autoIncrementalKey(): this {
    this.props.autoIncrementalKey = true
    return this
  }

  readOnly(): this {
    this.props.readOnly = true
    return this
  }

  excludeInClone(): this {
    this.propsAdvanced.excludedInClone = true
    return this
  }

  defaultValue(expression: string): this {
    this.propsAdvanced.defaultValues = [NodeDefExpressionFactory.createInstance({ expression })]
    return this
  }

  defaultValues(...expressions: (string | ArenaNodeDefExpression)[]): this {
    this.propsAdvanced.defaultValues = expressions.map((expression) =>
      typeof expression === 'string' ? NodeDefExpressionFactory.createInstance({ expression }) : expression
    )
    return this
  }

  defaultValueEvaluatedOnlyOneTime(): this {
    this.propsAdvanced.defaultValueEvaluatedOneTime = true
    return this
  }

  validationExpressions(...expressions: (string | ArenaNodeDefExpression)[]): this {
    this.propsAdvanced.validations ??= {}
    this.propsAdvanced.validations.expressions = expressions.map((expression) =>
      typeof expression === 'string' ? NodeDefExpressionFactory.createInstance({ expression }) : expression
    )
    return this
  }
}
