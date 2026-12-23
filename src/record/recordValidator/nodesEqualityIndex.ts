import { ArenaRecordNode } from '../../node'

/**
 * Nodes indexed by the equality key of their value (or of their key values, for entities):
 * nodes with the same equality key are equal; nodes whose equality key cannot be built (see getValueEqualityKey)
 * must be compared one by one.
 * It avoids comparing every node with all its siblings when looking for duplicates.
 */
export type NodesEqualityIndex = {
  nodesByEqualityKey: Map<string, ArenaRecordNode[]>
  nodesWithoutEqualityKey: ArenaRecordNode[]
}

export const createNodesEqualityIndex = (
  nodes: ArenaRecordNode[],
  getEqualityKey: (node: ArenaRecordNode) => string | undefined
): NodesEqualityIndex => {
  const nodesByEqualityKey = new Map<string, ArenaRecordNode[]>()
  const nodesWithoutEqualityKey: ArenaRecordNode[] = []
  for (const node of nodes) {
    const equalityKey = getEqualityKey(node)
    const nodesWithSameKey = equalityKey === undefined ? nodesWithoutEqualityKey : nodesByEqualityKey.get(equalityKey)
    if (nodesWithSameKey) {
      nodesWithSameKey.push(node)
    } else {
      nodesByEqualityKey.set(equalityKey!, [node])
    }
  }
  return { nodesByEqualityKey, nodesWithoutEqualityKey }
}

/**
 * Returns true if one of the indexed nodes is a duplicate of the node with the specified equality key.
 * @param params.isSibling - True if the indexed node can be a duplicate (e.g. it is not the node itself).
 * @param params.isEqual - Compares the values, called only when the indexed node has no equality key.
 */
export const hasDuplicates = (params: {
  index: NodesEqualityIndex
  equalityKey: string
  isSibling: (node: ArenaRecordNode) => boolean
  isEqual: (node: ArenaRecordNode) => boolean
}): boolean => {
  const { index, equalityKey, isSibling, isEqual } = params
  return (
    !!index.nodesByEqualityKey.get(equalityKey)?.some(isSibling) ||
    index.nodesWithoutEqualityKey.some((node) => isSibling(node) && isEqual(node))
  )
}
