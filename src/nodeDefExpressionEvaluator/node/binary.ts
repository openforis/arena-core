import { BinaryEvaluator } from '../../expression/javascript/node/binary'
import { NodeDefExpressionContext } from '../context'

export class NodeDefBinaryEvaluator extends BinaryEvaluator<NodeDefExpressionContext> {
  // validate and find the node defs referenced in both operands of && and ||
  protected shortCircuit = false
}
