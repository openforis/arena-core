import { SystemError, SystemErrorKeys } from '../../../error'
import { Objects } from '../../../utils'
import { ArenaExpressionContext } from '../../context'
import { ArenaBinaryExpression, ExpressionNodeEvaluator } from '../../node'

const booleanOperators: { [operator: string]: (a: any, b: any) => boolean } = {
  // Short-circuiting operators (we coerce the output to bool)
  '||': (a, b) => Boolean(a || b),
  '&&': (a, b) => Boolean(a && b),
  // Normal boolean operators:
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
  // Only allow one kind of equalities.
  // some hidden dependencies on === and !==...
  // '===':  (a, b) => a === b,
  // '!==':  (a, b) => a !== b,
}

const arithmeticOperators: { [operator: string]: (a: number, b: number) => number } = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
  '**': (a, b) => a ** b,
  // Don't allow bitwise operators:
  // '|':   (a, b) => a | b,
  // '^':   (a, b) => a ^ b,
  // '&':   (a, b) => a & b,
  // Don't allow shifts either:
  // '<<':  (a, b) => a << b,
  // '>>':  (a, b) => a >> b,
  // '>>>': (a, b) => a >>> b,
}

const stringOperators: { [operatos: string]: (a: string, b: string) => string } = {
  '+': (a, b) => a + b,
}

const binaryOperators = {
  ...booleanOperators,
  ...arithmeticOperators,
}

const isNumber = (value: any) => !Objects.isNil(value) && value.constructor === Number
const isString = (value: any) => !Objects.isNil(value) && value.constructor === String

// a false (not null) left operand of && or a true left operand of || decides the result: the right one is not needed
const isResultDecidedByLeftOperand = (operator: string, leftResult: any): boolean =>
  (operator === '&&' && !Objects.isNil(leftResult) && !leftResult) || (operator === '||' && !!leftResult)

export class BinaryEvaluator<C extends ArenaExpressionContext> extends ExpressionNodeEvaluator<
  C,
  ArenaBinaryExpression
> {
  // when false, both operands of && and || are always evaluated (e.g. to find all the referenced node defs)
  protected shortCircuit = true

  async evaluate(expressionNode: ArenaBinaryExpression): Promise<any> {
    const { left, right, operator } = expressionNode

    const fn = binaryOperators[operator]
    if (!fn) {
      throw new SystemError(SystemErrorKeys.expression.booleanOperatorNotSupported, { operator })
    }

    const leftResult = await this.evaluator.evaluateNode(left, this.context)

    if (this.shortCircuit && isResultDecidedByLeftOperand(operator, leftResult)) {
      return Boolean(leftResult) // false for &&, true for ||
    }

    const rightResult = await this.evaluator.evaluateNode(right, this.context)

    // string operators
    if (operator in stringOperators) {
      if (isString(leftResult) || isString(rightResult)) {
        // string concatenation with null or undefined gives null (like arithmetic operations with null)
        if (Objects.isNil(leftResult) || Objects.isNil(rightResult)) {
          return null
        }
        const strFn = stringOperators[operator]
        return strFn(leftResult as string, rightResult as string)
      }
      // operator can be in arithmeticOperators (+), do not return anything now
    }

    // Arithmetic operators will always return nulls for any non-numeric inputs
    if (operator in arithmeticOperators) {
      if (isNumber(leftResult) && isNumber(rightResult)) {
        return fn(leftResult as number, rightResult as number)
      }
      return null
    }

    const nullCount = [leftResult, rightResult].filter((result) => result === null || result === undefined).length

    // Boolean operators:
    // Like ternary logic, but logical OR has special handling.
    // The expression is boolean if either value is not null.
    // Otherwise the result is null.
    // All other operators return null if either operand is null
    const isValid = (operator === '||' && nullCount < 2) || nullCount === 0

    return isValid ? fn(leftResult, rightResult) : null
  }
}
