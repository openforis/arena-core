import { ArenaAppInfo } from '../../app'
import { ArenaDictionary, TraverseMethod, ArenaUuid } from '../../common'
import { SystemError, SystemErrorKeys } from '../../error'
import { ArenaRecordNode, ArenaRecordNodePointer, RecordNodes, ArenaRecordNodesMap } from '../../node'
import { RecordNodeValues } from '../../node/nodeValues'
import {
  ArenaAnyNodeDef,
  ArenaNodeDef,
  ArenaNodeDefCode,
  ArenaNodeDefCodeProps,
  NodeDefs,
  NodeDefType,
} from '../../nodeDef'
import { defaultCycle, Surveys } from '../../survey'
import { ArenaSurvey, SurveyDependencyType } from '../../survey/survey'
import { Arrays, Queue } from '../../utils'
import { ArenaRecord, RECORD_STEP_DEFAULT, RecordNodesIndex } from '../record'
import { RecordStepAnalysisCode } from '../recordStep'
import { RecordNodesIndexReader } from './recordNodesIndexReader'
import { RecordNodesIndexUpdater } from './recordNodesIndexUpdater'
import * as RecordNodesHierarchy from './recordNodesHierarchy'
import { NodeDefSelfReferences } from './nodeDefSelfReferences'

export const getCycle = (record: ArenaRecord): string => record.cycle ?? defaultCycle

/**
 * Returns the info about the app that updated the record last (or the one that created it, if never updated with another app).
 */
export const getAppInfoLast = (record: ArenaRecord): ArenaAppInfo | undefined =>
  record.info?.modifiedWith ?? record.info?.createdWith

/**
 * Returns true if the specified app info (id, platform or version) differs from the one of the app that updated the record last.
 * Returns false if no app info is specified (e.g. update not done in an app).
 */
export const isAppInfoChanged =
  (appInfo: ArenaAppInfo | undefined) =>
  (record: ArenaRecord): boolean => {
    if (!appInfo) return false
    const appInfoLast = getAppInfoLast(record)
    if (!appInfoLast) return true
    return (
      appInfoLast.appId !== appInfo.appId ||
      (appInfoLast.platform ?? null) !== (appInfo.platform ?? null) ||
      appInfoLast.version !== appInfo.version
    )
  }

export const getNodes = (record: ArenaRecord): ArenaRecordNodesMap => record.nodes ?? {}

export const getNodesArray = (record: ArenaRecord): ArenaRecordNode[] => Object.values(getNodes(record))

/**
 * Returns the nodes index of the record or, if missing, a new index built from all the record nodes (not stored in the record).
 * To be used before updating the index: a partial index would be trusted by the getters.
 */
export const getNodesIndexOrBuild = (record: ArenaRecord): RecordNodesIndex =>
  record._nodesIndex ?? RecordNodesIndexUpdater.initializeIndex(record)

/**
 * Returns the node with the specified uuid, or undefined if not found.
 * Like the other node getters, it does not throw an error when the node is not found.
 */
export const getNodeByUuid =
  (uuid: ArenaUuid) =>
  (record: ArenaRecord): ArenaRecordNode | undefined =>
    record.nodes?.[uuid]

export const getNodesByUuids =
  (uuids: ArenaUuid[]) =>
  (record: ArenaRecord): ArenaRecordNode[] =>
    uuids.map((uuid: ArenaUuid) => record.nodes?.[uuid]) as ArenaRecordNode[]

/**
 * Returns the root node, or undefined if the record has no nodes.
 */
export const getRoot = (record: ArenaRecord): ArenaRecordNode | undefined => {
  const rootUuid = record._nodesIndex ? RecordNodesIndexReader.getNodeRootUuid(record._nodesIndex) : null
  if (rootUuid) {
    return getNodeByUuid(rootUuid)(record)
  }
  return getNodesArray(record).find((node) => !node.parentUuid)
}

export const getChildren =
  (parentNode: ArenaRecordNode, childDefUuid?: ArenaUuid) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    if (record._nodesIndex) {
      const childrenUuids = childDefUuid
        ? RecordNodesIndexReader.getNodeUuidsByParentAndChildDef({
            parentNodeUuid: parentNode.uuid,
            childDefUuid,
          })(record._nodesIndex)
        : RecordNodesIndexReader.getNodeUuidsByParent(parentNode.uuid)(record._nodesIndex)
      return getNodesByUuids(childrenUuids)(record)
    }
    return getNodesArray(record).filter(
      (node) => node.parentUuid === parentNode.uuid && (!childDefUuid || node.nodeDefUuid == childDefUuid)
    )
  }

/**
 * Returns the only child of the parent node with the specified node def, or undefined if not found.
 * Throws an error if more than one child is found.
 */
export const getChild =
  (parentNode: ArenaRecordNode, childDefUuid: ArenaUuid) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    const children = getChildren(parentNode, childDefUuid)(record)
    if (children.length > 1) {
      const errorParams = { childDefUuid, parentNodeUuid: parentNode.uuid, recordUuid: record.uuid }
      throw new SystemError(SystemErrorKeys.record.multipleNodesFound, errorParams)
    }
    return children[0]
  }

// called for every ancestor in the record update loops: keep it a plain lookup
const getParentNode = (record: ArenaRecord, node: ArenaRecordNode): ArenaRecordNode | undefined =>
  node.parentUuid ? record.nodes?.[node.parentUuid] : undefined

export const getParent =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): ArenaRecordNode | undefined =>
    getParentNode(record, node)

export const getNodesByDefUuid =
  (nodeDefUuid: ArenaUuid) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    if (record._nodesIndex) {
      const nodeUuids = RecordNodesIndexReader.getNodeUuidsByDef(nodeDefUuid)(record._nodesIndex)
      return getNodesByUuids(nodeUuids)(record)
    }
    return getNodesArray(record).filter((node) => node.nodeDefUuid === nodeDefUuid)
  }

const isNodeFlagTrue =
  (isChildFlagTrue: (parent: ArenaRecordNode, nodeDefUuid: ArenaUuid) => boolean) =>
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): boolean => {
    let child = node
    let parent = getParentNode(record, child)
    while (parent) {
      if (!isChildFlagTrue(parent, child.nodeDefUuid)) return false
      child = parent
      parent = getParentNode(record, child)
    }
    return true
  }

export const isNodeApplicable = isNodeFlagTrue((parent, nodeDefUuid) =>
  RecordNodes.isChildApplicable(parent, nodeDefUuid)
)
export const isNodeEditable = isNodeFlagTrue((parent, nodeDefUuid) => RecordNodes.isChildEditable(parent, nodeDefUuid))
export const isNodeVisible = isNodeFlagTrue((parent, nodeDefUuid) => RecordNodes.isChildVisible(parent, nodeDefUuid))

/**
 * Whether a value is required for the node: key or always required attribute, or attribute with a "required if"
 * condition met in its parent entity (evaluated condition stored in the parent node meta).
 */
export const isNodeRequired =
  (nodeDef: ArenaAnyNodeDef, node: ArenaRecordNode) =>
  (record: ArenaRecord): boolean => {
    if (NodeDefs.isKey(nodeDef) || NodeDefs.isRequired(nodeDef)) return true
    if (!NodeDefs.isRequiredIfDefined(nodeDef)) return false
    const parent = getParentNode(record, node)
    return !!parent && RecordNodes.isChildRequired(parent, nodeDef.uuid)
  }

export const getDependentCodeAttributes =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    if (record._nodesIndex) {
      const nodeUuids = RecordNodesIndexReader.getNodeCodeDependentUuids(node.uuid)(record._nodesIndex)
      return getNodesByUuids(nodeUuids)(record)
    }
    throw new SystemError(SystemErrorKeys.record.nodesIndexNotInitialized)
  }

export const getParentCodeAttribute =
  (parentNode: ArenaRecordNode, nodeDef: ArenaNodeDefCode) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    const parentCodeDefUuid = NodeDefs.getParentCodeDefUuid(nodeDef)
    if (!parentCodeDefUuid) return undefined

    const ancestors = getAncestorsAndSelf(parentNode)(record)
    for (const ancestor of ancestors) {
      const children = getChildren(ancestor, parentCodeDefUuid)(record)
      if (children.length === 1) {
        return children[0]
      }
    }
    return undefined
  }

// ancestors

/**
 * Visits the specified node and its ancestors, from the node up to the root: the visit stops when the visitor returns true.
 */
export const visitAncestorsAndSelf =
  (node: ArenaRecordNode, visitor: (node: ArenaRecordNode) => boolean | void) =>
  (record: ArenaRecord): void => {
    let currentNode: ArenaRecordNode | undefined = node
    while (currentNode) {
      if (visitor(currentNode)) return
      currentNode = getParentNode(record, currentNode)
    }
  }

/**
 * Returns the first node satisfying the predicate among the specified node and its ancestors (from the node up to the root).
 */
export const findAncestor =
  (node: ArenaRecordNode, predicate: (node: ArenaRecordNode) => boolean) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    let result: ArenaRecordNode | undefined = undefined
    visitAncestorsAndSelf(node, (visitedNode) => {
      if (predicate(visitedNode)) {
        result = visitedNode
        return true
      }
      return false
    })(record)
    return result
  }

/**
 * Returns the specified node, if it has the specified node def, or its ancestor with that node def; undefined if not found.
 */
export const getAncestor =
  (node: ArenaRecordNode, ancestorDefUuid: ArenaUuid) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    let ancestor: ArenaRecordNode | undefined = node
    while (ancestor && ancestor.nodeDefUuid !== ancestorDefUuid) {
      ancestor = getParentNode(record, ancestor)
    }
    return ancestor
  }

/**
 * Returns the list of ancestors from the given node to the root entity
 */
export const getAncestorsAndSelf =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): Array<ArenaRecordNode> => {
    const ancestors: Array<ArenaRecordNode> = []
    let currentNode: ArenaRecordNode | undefined = node
    while (currentNode) {
      ancestors.push(currentNode)
      currentNode = getParentNode(record, currentNode)
    }
    return ancestors
  }

// descendants

export const getDescendantsOrSelf =
  (node: ArenaRecordNode, nodeDefDescendant: ArenaNodeDef<any>) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    if (nodeDefDescendant.uuid === node.nodeDefUuid) return [node]

    const nodeDefDescendantFullHierarchy = [...nodeDefDescendant.meta.h, nodeDefDescendant.uuid]

    // 1. get the descendant node defs uuids starting from node nodeDefUuid (not inclusive) down to the specified nodeDefDescendant uuid
    const descendantNodeDefUuids = nodeDefDescendantFullHierarchy.slice(
      nodeDefDescendantFullHierarchy.indexOf(node.nodeDefUuid) + 1
    )
    // 2. for every level in the hierarchy, find the children having the nodeDefUuid equal to the current one
    let currentAncestors = [node]
    let currentDescendants: ArenaRecordNode[] = []
    for (const currentDescendantDefUuid of descendantNodeDefUuids) {
      for (const currentAncestor of currentAncestors) {
        for (const child of getChildren(currentAncestor, currentDescendantDefUuid)(record)) {
          currentDescendants.push(child)
        }
      }
      currentAncestors = currentDescendants
      currentDescendants = []
    }
    return currentAncestors // currentAncestors is equal to the currentDescendants of the last level
  }

/**
 * Returns the first descendant (or the node itself) with the specified node def, or undefined if not found.
 */
export const getDescendant =
  (node: ArenaRecordNode, nodeDefDescendant: ArenaNodeDef<any>) =>
  (record: ArenaRecord): ArenaRecordNode | undefined =>
    getDescendantsOrSelf(node, nodeDefDescendant)(record)[0]

/**
 * Returns the uuids of the ancestors of the specified node (root first), found going up the parent uuids.
 */
export const getAncestorUuids =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): string[] =>
    RecordNodesHierarchy.getAncestorUuids(node, record.nodes ?? {})

/**
 * Returns true if the specified node is a descendant of the ancestor node, found going up the parent uuids.
 */
export const isNodeDescendantOf =
  (node: ArenaRecordNode, ancestor: ArenaRecordNode) =>
  (record: ArenaRecord): boolean =>
    RecordNodesHierarchy.isDescendantOf(node, ancestor.uuid, record.nodes ?? {})

/**
 * Returns the specified nodes sorted by depth (ancestors first), found going up the parent uuids in the record.
 * The specified array is not modified.
 */
export const sortNodesByDepth =
  (nodes: ArenaRecordNode[]) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    const getDepth = RecordNodesHierarchy.createNodeDepthGetter(record.nodes ?? {})
    return [...nodes].sort((nodeA, nodeB) => getDepth(nodeA) - getDepth(nodeB))
  }

export const visitDescendantsAndSelf =
  (
    node: ArenaRecordNode,
    visitor: (node: ArenaRecordNode) => boolean | void,
    traverseMethod: TraverseMethod = TraverseMethod.bfs
  ) =>
  (record: ArenaRecord): void => {
    if (traverseMethod === TraverseMethod.bfs) {
      const queue = new Queue<ArenaRecordNode>()

      queue.enqueue(node)

      while (!queue.isEmpty()) {
        const visitedNode = queue.dequeue()!

        if (visitor(visitedNode)) {
          // stop if visitor returns true
          return
        }

        const children = getChildren(visitedNode)(record)
        queue.enqueueItems(children)
      }
    } else {
      const stack = []

      stack.push(node)

      while (stack.length > 0) {
        const visitedNode = stack.pop() as ArenaRecordNode

        if (visitor(visitedNode)) {
          // stop if visitor returns true
          return
        }

        const children = getChildren(visitedNode)(record)

        // add children to stack in reverse order
        for (let index = children.length - 1; index >= 0; index--) {
          const child = children[index]
          stack.push(child)
        }
      }
    }
  }

export const findDescendantOrSelf =
  (node: ArenaRecordNode, predicate: (node: ArenaRecordNode) => boolean) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    let found = undefined

    visitDescendantsAndSelf(node, (currentNode) => {
      if (predicate(currentNode)) {
        found = currentNode
        return true
      }
      return false
    })(record)
    return found
  }

const getClosestAncestorNode =
  (
    node: ArenaRecordNode,
    nodeDef: ArenaAnyNodeDef,
    dependentDef: ArenaAnyNodeDef,
    dependencyType: SurveyDependencyType
  ) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    // 1a if dependent def is the same as node def, potentially all nodes with
    // nodeDefUuid === dependentDef.uuid in record could be dependent of nodeDef;
    // consider the root node as the closest ancestor node,
    // unless the node def references itself only among the children of its parent entity (e.g. validation "dbh > 0")
    if (nodeDef.uuid === dependentDef.uuid) {
      return NodeDefSelfReferences.isSelfReferenceLocal({ nodeDef, dependencyType })
        ? getParent(node)(record)
        : getRoot(record)
    }
    // 1 find common ancestor def
    const commonAncestorDefUuid = Arrays.last(Arrays.intersection(nodeDef.meta.h, dependentDef.meta.h))
    if (!commonAncestorDefUuid) return undefined

    // 2 get ancestor node with common parent def
    return getAncestor(node, commonAncestorDefUuid)(record)
  }

type KeyDefs = ArenaAnyNodeDef[]

/**
 * Returns the key nodes of the entity, indexed by key def uuid; keyDefs, when specified, are used instead of the
 * entity def keys in the cycle.
 */
export const getEntityKeyNodesByDefUuid =
  (survey: ArenaSurvey, entity: ArenaRecordNode, cycle?: string, keyDefs?: KeyDefs) =>
  (record: ArenaRecord): ArenaRecordNodesMap => {
    const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: entity.nodeDefUuid })
    const nodeDefKeys = keyDefs ?? Surveys.getNodeDefKeys({ survey, cycle, nodeDef })
    return nodeDefKeys.reduce((acc: ArenaRecordNodesMap, nodeDefKey) => {
      const nodeKey = getDescendant(entity, nodeDefKey)(record)
      // missing key nodes are kept as undefined entries
      acc[nodeDefKey.uuid] = nodeKey as ArenaRecordNode
      return acc
    }, {})
  }

export const getEntityKeyNodes =
  (survey: ArenaSurvey, entity: ArenaRecordNode, cycle?: string, keyDefs?: KeyDefs) =>
  (record: ArenaRecord): ArenaRecordNode[] =>
    Object.values(getEntityKeyNodesByDefUuid(survey, entity, cycle, keyDefs)(record))

export const getEntityKeyValuesByDefUuid =
  (survey: ArenaSurvey, entity: ArenaRecordNode, cycle?: string, keyDefs?: KeyDefs) =>
  (record: ArenaRecord): ArenaDictionary<any> => {
    const keyNodesByDefUuid = getEntityKeyNodesByDefUuid(survey, entity, cycle, keyDefs)(record)
    return Object.entries(keyNodesByDefUuid).reduce((acc: ArenaDictionary<any>, [uuid, keyNode]) => {
      acc[uuid] = keyNode?.value
      return acc
    }, {})
  }

export const getEntityKeyValues =
  (survey: ArenaSurvey, entity: ArenaRecordNode, cycle?: string, keyDefs?: KeyDefs) =>
  (record: ArenaRecord): any[] =>
    Object.values(getEntityKeyValuesByDefUuid(survey, entity, cycle, keyDefs)(record))

export const getEntitySiblings =
  (entity: ArenaRecordNode, includeSelf = false) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    const parentEntity = getParent(entity)(record)
    if (!parentEntity) return []
    const siblingEntities = getChildren(parentEntity, entity.nodeDefUuid)(record)
    return includeSelf ? siblingEntities : siblingEntities.filter((sibling) => !RecordNodes.areEqual(sibling, entity))
  }

export const getAttributeSiblings =
  (node: ArenaRecordNode, nodeDef: ArenaAnyNodeDef) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    const parentEntity = getParent(node)(record)
    if (!parentEntity) return []
    const siblingParentEntities = getEntitySiblings(parentEntity)(record)
    return siblingParentEntities.reduce((siblingsAcc: ArenaRecordNode[], siblingEntity) => {
      for (const sibling of getChildren(siblingEntity, nodeDef.uuid)(record)) {
        siblingsAcc.push(sibling)
      }
      return siblingsAcc
    }, [])
  }

export const getNodeIndex = (node: ArenaRecordNode) => (record: ArenaRecord) => {
  const parentEntity = getParent(node)(record)
  if (!parentEntity) return 0 // root entity
  const siblings = getChildren(parentEntity, node.nodeDefUuid)(record)
  // compared by uuid: the specified node can be a copy of the one in the record (e.g. an updated version of it)
  return siblings.findIndex((sibling) => sibling.uuid === node.uuid)
}

export const findEntityByKeyValues =
  (
    survey: ArenaSurvey,
    cycle: string,
    parentEntity: ArenaRecordNode,
    entityDefUuid: ArenaUuid,
    keyValuesByDefUuid: ArenaDictionary<any>
  ) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    const entityDef = Surveys.getNodeDefByUuid({ survey, uuid: entityDefUuid })
    const siblingEntities = getChildren(parentEntity, entityDefUuid)(record)
    if (NodeDefs.isSingle(entityDef)) {
      return siblingEntities[0]
    }
    const keyDefs = Surveys.getNodeDefKeys({ survey, cycle, nodeDef: entityDef })

    return siblingEntities.find((siblingEntity) => {
      const siblingEntityKeyValuesByDefUuid = getEntityKeyValuesByDefUuid(
        survey,
        siblingEntity,
        undefined,
        keyDefs
      )(record)
      return keyDefs.every((keyDef) => {
        const keyValue = siblingEntityKeyValuesByDefUuid[keyDef.uuid]
        const keyValueSearch = keyValuesByDefUuid[keyDef.uuid]
        return RecordNodeValues.isValueEqual({
          survey,
          nodeDef: keyDef,
          value: keyValue,
          valueSearch: keyValueSearch,
        })
      })
    })
  }

export const findEntityWithSameKeysInAnotherRecord =
  (survey: ArenaSurvey, cycle: string, entityUuid: ArenaUuid, recordOther: ArenaRecord) =>
  (record: ArenaRecord): ArenaRecordNode | undefined => {
    const entity = getNodeByUuid(entityUuid)(record)
    if (!entity) return undefined

    let otherRecordCurrentParentEntity = getRoot(recordOther)
    if (!otherRecordCurrentParentEntity) return undefined

    const entityAncestorsAndSelf = getAncestorsAndSelf(entity)(record)
    const ancestorDefUuidsAndKeys = entityAncestorsAndSelf.map((ancestor) => ({
      entityDefUuid: ancestor.nodeDefUuid,
      keyValuesByDefUuid: getEntityKeyValuesByDefUuid(survey, ancestor)(record),
    }))

    const ancestorDefUuidsAndKeysToVisit = [...ancestorDefUuidsAndKeys].reverse()

    for (let index = 1; otherRecordCurrentParentEntity && index < ancestorDefUuidsAndKeysToVisit.length; index++) {
      const { entityDefUuid, keyValuesByDefUuid } = ancestorDefUuidsAndKeysToVisit[index]
      otherRecordCurrentParentEntity = findEntityByKeyValues(
        survey,
        cycle,
        otherRecordCurrentParentEntity,
        entityDefUuid,
        keyValuesByDefUuid
      )(recordOther)
    }
    return otherRecordCurrentParentEntity
  }

export const getDependentNodePointers =
  (
    survey: ArenaSurvey,
    node: ArenaRecordNode,
    dependencyType: SurveyDependencyType,
    includeSelf = false,
    filterFn: ((nodePointer: ArenaRecordNodePointer) => boolean) | null = null
  ) =>
  (record: ArenaRecord): ArenaRecordNodePointer[] => {
    const nodeDefUuid = node.nodeDefUuid
    const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: nodeDefUuid })
    const dependentDefs = Surveys.getNodeDefDependents({ survey, nodeDefUuid, dependencyType })
    const nodePointers: Array<ArenaRecordNodePointer> = []

    const addToNodePointers = (nodePointer: ArenaRecordNodePointer): void => {
      if (filterFn === null || filterFn(nodePointer)) {
        nodePointers.push(nodePointer)
      }
    }

    for (const dependentDef of dependentDefs) {
      // 1 find common ancestor node
      const commonAncestorNode = getClosestAncestorNode(node, nodeDef, dependentDef, dependencyType)(record)
      if (!commonAncestorNode) continue

      const nodeDefDependentParent = Surveys.getNodeDefParent({ survey, nodeDef: dependentDef })
      if (!nodeDefDependentParent) throw new SystemError(SystemErrorKeys.record.dependencyOnRootFound)

      // 2 find descendant nodes of common parent node with nodeDefUuid = dependentDef uuid
      const dependentContextNodes = getDescendantsOrSelf(commonAncestorNode, nodeDefDependentParent)(record)

      for (const dependentContextNode of dependentContextNodes) {
        addToNodePointers({
          nodeCtx: dependentContextNode,
          nodeDef: dependentDef,
        })
      }
    }
    if (includeSelf) {
      const parentNode = getParent(node)(record)
      if (parentNode) {
        addToNodePointers({
          nodeCtx: parentNode,
          nodeDef,
        })
      }
    }

    return nodePointers
  }

/**
 * Returns the code attributes the specified code attribute depends on, from the top level one to the parent one.
 */
export const getAncestorCodeAttributes =
  (survey: ArenaSurvey, parentNode: ArenaRecordNode, nodeDef: ArenaNodeDefCode) =>
  (record: ArenaRecord): ArenaRecordNode[] => {
    const ancestorCodeAttributes = []
    let currentParentCodeAttribute = getParentCodeAttribute(parentNode, nodeDef)(record)
    while (currentParentCodeAttribute) {
      ancestorCodeAttributes.unshift(currentParentCodeAttribute)
      const ancestorCodeDef = Surveys.getNodeDefByUuid({
        survey,
        uuid: currentParentCodeAttribute.nodeDefUuid,
      }) as ArenaNodeDefCode
      currentParentCodeAttribute = getParentCodeAttribute(parentNode, ancestorCodeDef)(record)
    }
    return ancestorCodeAttributes
  }

export const getAncestorCodePath =
  (survey: ArenaSurvey, parentNode: ArenaRecordNode, nodeDef: ArenaNodeDef<NodeDefType.code, ArenaNodeDefCodeProps>) =>
  (record: ArenaRecord): string[] =>
    getAncestorCodeAttributes(
      survey,
      parentNode,
      nodeDef
    )(record).map((codeAttribute) => {
      const codeItemUuid = RecordNodeValues.getItemUuid(codeAttribute)
      if (!codeItemUuid) return ''
      // items of big categories are not in the survey ref data: they can be in the node ref data
      const item =
        codeAttribute.refData?.categoryItem ?? Surveys.getCategoryItemByUuid({ survey, itemUuid: codeItemUuid })
      return item?.props.code ?? ''
    })

export const getCategoryItemUuid =
  (
    survey: ArenaSurvey,
    nodeDef: ArenaNodeDef<NodeDefType.code, ArenaNodeDefCodeProps>,
    parentNode: ArenaRecordNode,
    code: string
  ) =>
  (record: ArenaRecord): string | undefined => {
    const categoryUuid = nodeDef.props.categoryUuid

    const codePaths = [...getAncestorCodePath(survey, parentNode, nodeDef)(record), code]

    const item = Surveys.getCategoryItemByCodePaths({ survey, categoryUuid, codePaths })

    return item?.uuid
  }

export const isNodeFilledByUser =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): boolean =>
    !!findDescendantOrSelf(node, (visitedNode) => RecordNodes.hasUserInputValue(visitedNode))(record)

export const isNodeEmpty =
  (node: ArenaRecordNode) =>
  (record: ArenaRecord): boolean =>
    !isNodeFilledByUser(node)(record)

export const isEmpty = (record: ArenaRecord): boolean => {
  const rootNode = getRoot(record)
  return rootNode ? isNodeEmpty(rootNode)(record) : true
}

export const getStep = (record: ArenaRecord): string => record.step ?? RECORD_STEP_DEFAULT

export const isInAnalysisStep = (record: ArenaRecord): boolean => getStep(record) === RecordStepAnalysisCode
