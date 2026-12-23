import { ArenaUuid } from '../../common'
import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { ArenaMutationOptions } from '../../utils/mutationOptions'
import { ArenaRecord, RecordNodesIndex } from '../record'
import * as RecordNodesHierarchy from './recordNodesHierarchy'

// sorts the nodes by depth (found going up the parent uuids among the specified nodes), id or creation date
export const sortNodesByDepthIdOrCreationDate = (
  nodesArray: ArenaRecordNode[],
  nodesByUuid: ArenaRecordNodesMap
): void => {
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

const NO_HIERARCHY_CODE: readonly ArenaUuid[] = []

// not copied (as RecordNodes.getHierarchyCode does): called for every node
const getHierarchyCode = (node: ArenaRecordNode): readonly ArenaUuid[] => node.meta?.hCode ?? NO_HIERARCHY_CODE

type IndexContainer = { [key: string]: any }

// Object.keys would create an array with all the keys (e.g. all the nodes with the same node def)
const _hasNoKeys = (container: IndexContainer): boolean => {
  for (const _key in container) return false // NOSONAR
  return true
}

/**
 * Applies many changes to a nodes index.
 * When sideEffect is false, the index passed is not modified (copy on write): every object of the index is copied only
 * the first time it is modified, the objects not modified are shared with the index passed.
 */
export class RecordNodesIndexWriter {
  readonly index: RecordNodesIndex
  // objects created or copied by this writer: they can be modified in place (undefined with sideEffect: all of them can)
  private readonly ownObjects?: Set<IndexContainer>

  constructor(index: RecordNodesIndex, options: ArenaMutationOptions = {}) {
    if (options.sideEffect) {
      this.index = index
    } else {
      this.index = { ...index }
      this.ownObjects = new Set()
    }
  }

  private getWritableChild(parent: IndexContainer, key: string): IndexContainer {
    const child = parent[key]
    if (child && (!this.ownObjects || this.ownObjects.has(child))) return child
    const childCreated = { ...child }
    this.ownObjects?.add(childCreated)
    parent[key] = childCreated
    return childCreated
  }

  addNode(node: ArenaRecordNode): void {
    const { uuid, nodeDefUuid, parentUuid } = node
    const { index } = this
    if (parentUuid) {
      const childrenByParent = this.getWritableChild(index, 'nodesByParentAndChildDef')
      const childrenByDef = this.getWritableChild(childrenByParent, parentUuid)
      this.getWritableChild(childrenByDef, nodeDefUuid)[uuid] = true
    } else {
      index.nodeRootUuid = uuid
    }
    this.getWritableChild(this.getWritableChild(index, 'nodesByDef'), nodeDefUuid)[uuid] = true

    for (const ancestorCodeUuid of getHierarchyCode(node)) {
      const dependentsByCode = this.getWritableChild(index, 'nodeCodeDependents')
      this.getWritableChild(dependentsByCode, ancestorCodeUuid)[uuid] = true
    }
  }

  addNodes(nodes: ArenaRecordNode[]): void {
    for (const node of nodes) {
      this.addNode(node)
    }
  }

  removeNodes(nodes: ArenaRecordNode[]): void {
    const { index } = this
    // containers modified, with their position in the index (parents always before their children)
    const containersModified = new Map<IndexContainer, { parent: IndexContainer; key: string }>()

    const getModifiedChild = (parent: IndexContainer | undefined, key: string): IndexContainer | undefined => {
      if (!parent?.[key]) return undefined
      const child = this.getWritableChild(parent, key)
      if (!containersModified.has(child)) {
        containersModified.set(child, { parent, key })
      }
      return child
    }
    const deleteKey = (container: IndexContainer | undefined, key: string): void => {
      if (container) delete container[key]
    }

    for (const node of nodes) {
      const { uuid, parentUuid, nodeDefUuid } = node
      if (parentUuid) {
        const childrenByDef = getModifiedChild(getModifiedChild(index, 'nodesByParentAndChildDef'), parentUuid)
        deleteKey(getModifiedChild(childrenByDef, nodeDefUuid), uuid)
      } else {
        delete index.nodeRootUuid
      }
      deleteKey(getModifiedChild(getModifiedChild(index, 'nodesByDef'), nodeDefUuid), uuid)

      const dependentsByCode = getModifiedChild(index, 'nodeCodeDependents')
      for (const ancestorCodeUuid of getHierarchyCode(node)) {
        deleteKey(getModifiedChild(dependentsByCode, ancestorCodeUuid), uuid)
      }
      deleteKey(dependentsByCode, uuid)
    }

    // remove the containers left empty, children first; done only once at the end:
    // checking if a container with many keys is empty after every deletion would be quadratic
    for (const [container, { parent, key }] of Array.from(containersModified).reverse()) {
      if (_hasNoKeys(container) && parent[key] === container) {
        delete parent[key]
      }
    }
  }
}

/**
 * Adds the specified nodes to the index.
 */
const addNodes =
  (nodes: ArenaRecordNodesMap, options: ArenaMutationOptions = {}) =>
  (index: RecordNodesIndex): RecordNodesIndex => {
    const writer = new RecordNodesIndexWriter(index, options)
    writer.addNodes(Object.values(nodes))
    return writer.index
  }

const initializeIndex = (record: ArenaRecord): RecordNodesIndex => {
  const nodes = record.nodes ?? {}
  const nodesArray = Object.values(nodes)
  sortNodesByDepthIdOrCreationDate(nodesArray, nodes)
  const writer = new RecordNodesIndexWriter({}, { sideEffect: true })
  writer.addNodes(nodesArray)
  return writer.index
}

const removeNodes =
  (nodes: ArenaRecordNode[], options: ArenaMutationOptions = {}) =>
  (index: RecordNodesIndex): RecordNodesIndex => {
    const writer = new RecordNodesIndexWriter(index, options)
    writer.removeNodes(nodes)
    return writer.index
  }

const removeNode =
  (node: ArenaRecordNode, options: ArenaMutationOptions = {}) =>
  (index: RecordNodesIndex): RecordNodesIndex =>
    removeNodes([node], options)(index)

const _isSameHierarchyCode = (nodeA: ArenaRecordNode, nodeB: ArenaRecordNode): boolean => {
  const hCodeA = getHierarchyCode(nodeA)
  const hCodeB = getHierarchyCode(nodeB)
  if (hCodeA === hCodeB) return true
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
  addNodes,
  initializeIndex,
  isNodeIndexUnchanged,
  removeNode,
  removeNodes,
}
