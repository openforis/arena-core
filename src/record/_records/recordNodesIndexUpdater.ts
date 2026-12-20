import { ArenaRecordNode, ArenaRecordNodesMap, RecordNodes } from '../../node'
import { Objects } from '../../utils'
import { ArenaMutationOptions } from '../../utils/mutationOptions'
import { ArenaRecord, RecordNodesIndex } from '../record'
import * as RecordNodesHierarchy from './recordNodesHierarchy'

const keys = {
  nodeRootUuid: 'nodeRootUuid',
  nodesByParentAndChildDef: 'nodesByParentAndChildDef',
  nodesByDef: 'nodesByDef',
  nodeCodeDependents: 'nodeCodeDependents',
}

// sorts the nodes by depth (found going up the parent uuids among the specified nodes), id or creation date
const sortNodesByDepthIdOrCreationDate = (nodesArray: ArenaRecordNode[], nodesByUuid: ArenaRecordNodesMap): void => {
  const getDepth = RecordNodesHierarchy.createNodeDepthGetter(nodesByUuid)
  nodesArray.sort((nodeA: ArenaRecordNode, nodeB: ArenaRecordNode): number => {
    if (!nodeA.parentUuid) return -1
    if (!nodeB.parentUuid) return 1
    const depthDiff = getDepth(nodeA) - getDepth(nodeB)
    if (depthDiff !== 0) return depthDiff
    if (nodeA.id && nodeB.id) return nodeA.id - nodeB.id
    if (nodeA.dateCreated && nodeB.dateCreated) return nodeA.dateCreated.localeCompare(nodeB.dateCreated)
    return 0
  })
}

/**
 * Mutable copy of a nodes index, used to apply many changes to it at once.
 * When sideEffect is false, every object along a modified path is copied only the first time it is modified
 * (copy on write): applying N changes costs one copy of each touched object instead of N copies.
 */
class NodesIndexDraft {
  readonly index: RecordNodesIndex
  private readonly sideEffect: boolean
  private readonly copiedObjects = new Set<object>()

  constructor(index: RecordNodesIndex, sideEffect: boolean) {
    this.sideEffect = sideEffect
    this.index = sideEffect ? index : this.markCopied({ ...index })
  }

  private markCopied<T extends object>(obj: T): T {
    this.copiedObjects.add(obj)
    return obj
  }

  private getWritableChild(parent: any, key: string, createIfMissing: boolean): any {
    const child = parent[key]
    if (child === undefined || child === null) {
      if (!createIfMissing) return undefined
      const childCreated = this.markCopied({})
      parent[key] = childCreated
      return childCreated
    }
    if (this.sideEffect || this.copiedObjects.has(child)) return child
    const childCopy = this.markCopied({ ...child })
    parent[key] = childCopy
    return childCopy
  }

  set(path: string[], value: any): void {
    let current: any = this.index
    for (let i = 0; i < path.length - 1; i++) {
      current = this.getWritableChild(current, path[i], true)
    }
    current[path.at(-1)!] = value
  }

  /**
   * Deletes the value at the specified path, then removes the objects along the path left empty.
   */
  delete(path: string[]): void {
    const containers: any[] = [this.index]
    let current: any = this.index
    for (let i = 0; i < path.length - 1; i++) {
      if (current[path[i]] === undefined) return
      current = this.getWritableChild(current, path[i], false)
      containers.push(current)
    }
    delete current[path.at(-1)!]
    for (let i = path.length - 2; i >= 0; i--) {
      if (!Objects.isEmpty(containers[i + 1])) break
      delete containers[i][path[i]]
    }
  }

  addNode(node: ArenaRecordNode): void {
    const { uuid: nodeUuid, nodeDefUuid, parentUuid } = node
    if (parentUuid) {
      // nodes by parent and child def uuid
      this.set([keys.nodesByParentAndChildDef, parentUuid, nodeDefUuid, nodeUuid], true)
    } else {
      // root entity index
      this.index.nodeRootUuid = nodeUuid
    }
    // nodes by def uuid
    this.set([keys.nodesByDef, nodeDefUuid, nodeUuid], true)
    // code dependents
    for (const ancestorCodeAttributeUuid of node.meta?.hCode ?? []) {
      this.set([keys.nodeCodeDependents, ancestorCodeAttributeUuid, nodeUuid], true)
    }
  }

  removeNode(node: ArenaRecordNode): void {
    const { uuid: nodeUuid, parentUuid, nodeDefUuid } = node
    if (parentUuid) {
      this.delete([keys.nodesByParentAndChildDef, parentUuid, nodeDefUuid, nodeUuid])
    } else {
      delete this.index.nodeRootUuid
    }
    this.delete([keys.nodesByDef, nodeDefUuid, nodeUuid])
    // code dependents
    for (const ancestorCodeAttributeUuid of RecordNodes.getHierarchyCode(node)) {
      this.delete([keys.nodeCodeDependents, ancestorCodeAttributeUuid, nodeUuid])
    }
    this.delete([keys.nodeCodeDependents, nodeUuid])
  }
}

/**
 * Adds the specified nodes to the index.
 * When sortNodes is true, they are sorted by depth first: allNodes (e.g. all the record nodes, default: the specified nodes)
 * is used to find their depth going up the parent uuids.
 */
const addNodes =
  (
    nodes: ArenaRecordNodesMap,
    options: ArenaMutationOptions & { sortNodes?: boolean; allNodes?: ArenaRecordNodesMap } = {}
  ) =>
  (index: RecordNodesIndex): RecordNodesIndex => {
    const { sideEffect = false, sortNodes = false, allNodes = nodes } = options
    const draft = new NodesIndexDraft(index, sideEffect)
    const nodesArray = Object.values(nodes)
    if (sortNodes) {
      sortNodesByDepthIdOrCreationDate(nodesArray, allNodes)
    }
    for (const node of nodesArray) {
      draft.addNode(node)
    }
    return draft.index
  }

const addNode =
  (node: ArenaRecordNode) =>
  (index: RecordNodesIndex): RecordNodesIndex =>
    addNodes({ [node.uuid]: node })(index)

const initializeIndex = (record: ArenaRecord): RecordNodesIndex =>
  addNodes(record.nodes ?? {}, { sideEffect: true, sortNodes: true })({})

const removeNodes =
  (nodes: ArenaRecordNode[], options: ArenaMutationOptions = {}) =>
  (index: RecordNodesIndex): RecordNodesIndex => {
    const { sideEffect = false } = options
    const draft = new NodesIndexDraft(index, sideEffect)
    for (const node of nodes) {
      draft.removeNode(node)
    }
    return draft.index
  }

const removeNode =
  (node: ArenaRecordNode, options: ArenaMutationOptions = {}) =>
  (index: RecordNodesIndex): RecordNodesIndex =>
    removeNodes([node], options)(index)

const _copyDeep = (value: any): any => {
  if (value === null || typeof value !== 'object') return value
  const copy: any = {}
  for (const [key, child] of Object.entries(value)) {
    copy[key] = _copyDeep(child)
  }
  return copy
}

// deep copy: the copy can then be modified with sideEffect=true without modifying the original index
const copyIndex = (index: RecordNodesIndex): RecordNodesIndex => _copyDeep(index)

const _isSameHierarchyCode = (nodeA: ArenaRecordNode, nodeB: ArenaRecordNode): boolean => {
  const hCodeA = nodeA.meta?.hCode ?? []
  const hCodeB = nodeB.meta?.hCode ?? []
  return hCodeA.length === hCodeB.length && hCodeA.every((uuid, index) => uuid === hCodeB[index])
}

/**
 * Returns true if the index entries of the specified node would not change when the node replaces the previous version of it.
 */
const isNodeIndexUnchanged = (params: {
  index: RecordNodesIndex
  node: ArenaRecordNode
  nodePrev?: ArenaRecordNode
}): boolean => {
  const { index, node, nodePrev } = params
  if (!nodePrev) return false
  const { uuid, parentUuid, nodeDefUuid } = node
  if (parentUuid !== nodePrev.parentUuid || nodeDefUuid !== nodePrev.nodeDefUuid) return false
  if (!_isSameHierarchyCode(node, nodePrev)) return false
  if (!index.nodesByDef?.[nodeDefUuid]?.[uuid]) return false
  return parentUuid
    ? !!index.nodesByParentAndChildDef?.[parentUuid]?.[nodeDefUuid]?.[uuid]
    : index.nodeRootUuid === uuid
}

export const RecordNodesIndexUpdater = {
  addNode,
  addNodes,
  copyIndex,
  initializeIndex,
  isNodeIndexUnchanged,
  removeNode,
  removeNodes,
}
