import { Dates, Queue } from '../../utils'

import { ArenaDictionary, ArenaUuid } from '../../common'
import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { NodeDefCountType, NodeDefs } from '../../nodeDef'
import { ArenaSurvey, SurveyDependencyType, Surveys } from '../../survey'
import { withRecordDraft } from '../_records/recordDraft'
import {
  getDependentNodePointers,
  getDescendantsOrSelf,
  getNodeByUuid,
  getNodesByDefUuid,
} from '../_records/recordGetters'
import { RecordNodePointers } from '../nodePointers'
import { ArenaRecord } from '../record'
import { updateSelfAndDependentsApplicable } from './recordNodeDependentsApplicableUpdater'
import { updateDependentCodeAttributes } from './recordNodeDependentsCodeAttributesUpdater'
import { updateDependentsCount } from './recordNodeDependentsCountUpdater'
import {
  updateSelfAndDependentsDefaultValues,
  updateSelfDefaultValue,
} from './recordNodeDependentsDefaultValuesUpdater'
import { updateSelfAndDependentsEditable } from './recordNodeDependentsEditableUpdater'
import { updateDependentEnumeratedEntities } from './recordNodeDependentsEnumeratedEntitiesUpdater'
import { updateDependentEnumeratingItemsEntities } from './recordNodeDependentsEnumeratingItemsUpdater'
import { updateSelfAndDependentsFileNames } from './recordNodeDependentsFileNamesEvaluator'
import { RecordNodeDependentsUpdateParams, RecordNodeDependentsUpdater } from './recordNodeDependentsUpdateParams'
import { updateSelfAndDependentsRequired } from './recordNodeDependentsRequiredUpdater'
import { updateSelfAndDependentsVisible } from './recordNodeDependentsVisibleUpdater'
import { ArenaRecordNodesUpdateParams } from './recordNodesCreator'
import { RecordUpdateResult } from './recordUpdateResult'

/**
 * Nodes can be visited maximum 2 times during the update of the dependent nodes, to avoid loops in the evaluation.
 * The first time the applicability can depend on attributes with default values not applied yet.
 * The second time the applicability expression can be evaluated correctly.
 */
const MAX_DEPENDENTS_VISITING_TIMES = 2

/**
 * Updaters applied (in this order) to every visited node and to its dependents.
 */
const dependentsUpdaters: RecordNodeDependentsUpdater[] = [
  (params, updateResult) => updateDependentsCount(params, updateResult, NodeDefCountType.min),
  (params, updateResult) => updateDependentsCount(params, updateResult, NodeDefCountType.max),
  updateSelfAndDependentsApplicable,
  updateSelfAndDependentsDefaultValues,
  updateSelfAndDependentsEditable,
  updateSelfAndDependentsRequired,
  updateSelfAndDependentsVisible,
  updateDependentCodeAttributes,
  updateDependentEnumeratedEntities,
  updateDependentEnumeratingItemsEntities,
  updateSelfAndDependentsFileNames,
]

/**
 * Updaters applied to the nodes added only because the applicability of an ancestor changed
 * (see RecordUpdateResult.applicabilityOnlyNodeUuids): their value is unchanged, so their dependents don't change.
 */
const applicabilityOnlyUpdaters: RecordNodeDependentsUpdater[] = [updateSelfDefaultValue]

const getNodeUpdaters = (applicabilityOnly: boolean): RecordNodeDependentsUpdater[] =>
  applicabilityOnly ? applicabilityOnlyUpdaters : dependentsUpdaters

// nodes of the onUpdate dependents (always included in every record update)
const getOnUpdateDependentNodes = (survey: ArenaSurvey, record: ArenaRecord): ArenaRecordNode[] =>
  Surveys.getOnUpdateDependents({ survey }).flatMap((dependentDef) => getNodesByDefUuid(dependentDef.uuid)(record))

/**
 * True if the node modification changes the date modified of its ancestors:
 * nodes created or deleted, and attributes (whose value changed); entities updated only in their meta
 * (e.g. children applicability) are excluded.
 */
const isModificationPropagatedToAncestors = (survey: ArenaSurvey, node: ArenaRecordNode): boolean => {
  if (node.created || node.deleted) return true
  const nodeDef = Surveys.findNodeDefByUuid({ survey, uuid: node.nodeDefUuid })
  return !!nodeDef && !NodeDefs.isEntity(nodeDef)
}

/**
 * Sets the date modified of the ancestors of the specified node (if not set already).
 * @returns The ancestors updated.
 */
const updateAncestorsDateModified = (params: {
  node: ArenaRecordNode
  updateResult: RecordUpdateResult
  dateModified: string
  sideEffect: boolean
}): ArenaRecordNode[] => {
  const { node, updateResult, dateModified, sideEffect } = params
  const ancestorsUpdated: ArenaRecordNode[] = []
  // ancestors found going up the parent uuids, in the update result or in the record
  let ancestorUuid = node.parentUuid
  while (ancestorUuid) {
    const ancestor = updateResult.getNodeByUuid(ancestorUuid) ?? getNodeByUuid(ancestorUuid)(updateResult.record)
    if (!ancestor) break
    const parentUuid = ancestor.parentUuid
    if (ancestor.deleted || ancestor.dateModified === dateModified) {
      ancestorUuid = parentUuid
      continue
    }

    const ancestorAlreadyUpdated = !!updateResult.getNodeByUuid(ancestorUuid)
    const ancestorUpdated = sideEffect ? ancestor : { ...ancestor }
    ancestorUpdated.dateModified = dateModified
    ancestorUpdated.updated = true
    updateResult.addNode(ancestorUpdated, { sideEffect })
    if (!ancestorAlreadyUpdated) {
      updateResult.dateModifiedOnlyNodeUuids.add(ancestorUuid)
    }
    ancestorsUpdated.push(ancestorUpdated)
    ancestorUuid = parentUuid
  }
  return ancestorsUpdated
}

/**
 * Returns the nodes whose expressions use the dates of the specified entity (nodeDateCreated, nodeDateModified),
 * e.g. the attributes in the entity with the expression "nodeDateModified(parent(this))".
 */
const getNodeDatesDependentNodes = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  entity: ArenaRecordNode
}): ArenaRecordNode[] => {
  const { survey, record, entity } = params
  const dependentDefs = Surveys.getNodeDefDependents({
    survey,
    nodeDefUuid: entity.nodeDefUuid,
    dependencyType: SurveyDependencyType.nodeDates,
  })
  if (dependentDefs.length === 0) return []

  const result: ArenaRecordNode[] = []
  for (const dependentDef of dependentDefs) {
    if (dependentDef.meta.h.includes(entity.nodeDefUuid)) {
      // dependent def is a descendant of the entity def: only the dependent nodes in the entity are affected
      result.push(...getDescendantsOrSelf(entity, dependentDef)(record))
    } else {
      const nodePointers = getDependentNodePointers(
        survey,
        entity,
        SurveyDependencyType.nodeDates,
        false,
        (nodePointer) => nodePointer.nodeDef.uuid === dependentDef.uuid
      )(record)
      result.push(...RecordNodePointers.getNodesFromNodePointers({ record, nodePointers }))
    }
  }
  return result
}

type NodesDependentsUpdateParams = ArenaRecordNodesUpdateParams & {
  nodes: ArenaRecordNodesMap
  nodesToEvaluate?: ArenaRecordNodesMap
  applicabilityOnlyNodeUuids?: Set<ArenaUuid>
}

const _updateNodesDependents = async (params: NodesDependentsUpdateParams): Promise<RecordUpdateResult> => {
  const { survey, record, nodes, nodesToEvaluate, applicabilityOnlyNodeUuids, sideEffect = false } = params
  // the same date modified is used for all the nodes modified (it lets the propagation to the ancestors end)
  const dateModified = params.dateModified ?? Dates.nowFormattedForStorage()
  // always copy: the nodes passed (e.g. the deleted nodes) must not collect the dependent nodes visited
  const initialNodesToVisit = { ...nodesToEvaluate, ...nodes }

  const onUpdateDependentNodes = getOnUpdateDependentNodes(survey, record)
  for (const node of onUpdateDependentNodes) {
    initialNodesToVisit[node.uuid] = node
  }

  const updateResult = new RecordUpdateResult({ record, nodes: initialNodesToVisit, applicabilityOnlyNodeUuids })
  // the nodes modified and the onUpdate dependents are visited with all the updaters
  for (const node of [...Object.values(nodes), ...onUpdateDependentNodes]) {
    updateResult.applicabilityOnlyNodeUuids.delete(node.uuid)
  }

  const nodeUuidsToVisit = new Queue(Object.keys(initialNodesToVisit))

  const hasNodeDatesDependencies =
    Object.keys(survey.dependencyGraph?.[SurveyDependencyType.nodeDates] ?? {}).length > 0

  // the dependents of the entities whose date modified changed (e.g. "nodeDateModified(parent(this))") are visited
  // as sources ("self" evaluation): the entities themselves are not visited, they are not modified in their content
  const visitNodeDatesDependents = (entities: ArenaRecordNode[]): void => {
    if (!hasNodeDatesDependencies) return
    for (const entity of entities) {
      for (const dependentNode of getNodeDatesDependentNodes({ survey, record: updateResult.record, entity })) {
        // included in the result (like the onUpdate dependents) so their validation is updated too
        updateResult.nodes[dependentNode.uuid] ??= dependentNode
        nodeUuidsToVisit.enqueue(dependentNode.uuid)
      }
    }
  }

  const updateAncestorsOfModifiedNodes = (modifiedNodes: ArenaRecordNode[]): void => {
    const entitiesUpdated: ArenaRecordNode[] = []
    for (const modifiedNode of modifiedNodes) {
      if (isModificationPropagatedToAncestors(survey, modifiedNode)) {
        entitiesUpdated.push(
          ...updateAncestorsDateModified({ node: modifiedNode, updateResult, dateModified, sideEffect })
        )
      } else if (!modifiedNode.deleted) {
        // entity updated in its meta (e.g. children applicability): its date modified changed
        entitiesUpdated.push(modifiedNode)
      }
    }
    visitNodeDatesDependents(entitiesUpdated)
  }
  updateAncestorsOfModifiedNodes(Object.values(nodes))

  // Avoid loops: visit the same node maximum 2 times (the second time the applicability could have been changed)
  const visitedCountByUuid: ArenaDictionary<number> = {}

  while (!nodeUuidsToVisit.isEmpty()) {
    const nodeUuid = nodeUuidsToVisit.dequeue()!

    const visitedCount = visitedCountByUuid[nodeUuid] ?? 0

    if (visitedCount < MAX_DEPENDENTS_VISITING_TIMES) {
      const applicabilityOnly = updateResult.applicabilityOnlyNodeUuids.has(nodeUuid)
      const visitResult = new RecordUpdateResult({ record })
      const updaterParams: RecordNodeDependentsUpdateParams = {
        ...params,
        dateModified,
        node: updateResult.getNodeByUuid(nodeUuid),
      }
      for (const dependentsUpdater of getNodeUpdaters(applicabilityOnly)) {
        // updaters must run sequentially: each one works on the record (and node) updated by the previous ones
        updaterParams.node = visitResult.getNodeByUuid(nodeUuid) ?? updaterParams.node
        await dependentsUpdater(updaterParams, visitResult) // NOSONAR
      }
      updateResult.merge(visitResult)

      // Mark updated nodes to visit
      nodeUuidsToVisit.enqueueItems(Object.keys(visitResult.nodes))
      updateAncestorsOfModifiedNodes(Object.values(visitResult.nodes))

      // Mark node as visited (applicability only visits update only the node itself: they cannot cause loops)
      visitedCountByUuid[nodeUuid] = visitedCount + Number(!applicabilityOnly)
    }
  }

  return updateResult
}

/**
 * Updates the dependents of the specified nodes (applicability, default values, calculations, etc.).
 * The date modified of the ancestors of the modified nodes is updated too (see isModificationPropagatedToAncestors).
 * @param params.nodes - Nodes created, updated or deleted.
 * @param params.nodesToEvaluate - Nodes not modified whose dependents must be updated (e.g. the app info dependents).
 * @param params.applicabilityOnlyNodeUuids - Nodes to evaluate added only because the applicability of an ancestor
 * changed (see RecordUpdateResult.applicabilityOnlyNodeUuids).
 */
export const updateNodesDependents = (params: NodesDependentsUpdateParams): Promise<RecordUpdateResult> =>
  withRecordDraft(params, _updateNodesDependents)
