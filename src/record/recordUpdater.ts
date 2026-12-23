import { SystemError, SystemErrorKeys } from '../error'
import { ArenaRecordNode, ArenaRecordNodePointer, ArenaRecordNodesMap } from '../node'
import { ArenaNodeDef, NodeDefs } from '../nodeDef'
import { ArenaSurvey, SurveyDependencyType, Surveys } from '../survey'
import { Dates, Objects } from '../utils'
import { Validations } from '../validation/validations'
import { RecordNodePointers } from './nodePointers'
import { withRecordDraft } from './_records/recordDraft'
import { ArenaRecord } from './record'
import { RecordNodesUpdater, RecordUpdateResult } from './recordNodesUpdater'
import { ArenaRecordNodeCreateParams, ArenaRecordNodesUpdateParams } from './recordNodesUpdater/recordNodesCreator'
import { Records } from './records'
import { RecordValidator } from './recordValidator'
import { ArenaUuid } from '../common'
import { updateUserDependentStates } from './recordUserDependentsUpdater'

const validationDependencyTypes = [
  SurveyDependencyType.validations,
  SurveyDependencyType.required,
  SurveyDependencyType.minCount,
  SurveyDependencyType.maxCount,
]

const getDependentValidationNodePointers = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  nodes: ArenaRecordNodesMap
}): ArenaRecordNodePointer[] => {
  const { survey, record, nodes } = params
  const uniquePointersByKey = new Map<string, ArenaRecordNodePointer>()
  for (const node of Object.values(nodes)) {
    for (const dependencyType of validationDependencyTypes) {
      const nodePointers = Records.getDependentNodePointers(survey, node, dependencyType)(record)
      for (const pointer of nodePointers) {
        const nodeCtxUuid = pointer.nodeCtx.uuid
        const nodeDefUuid = pointer.nodeDef.uuid
        const key = `${nodeCtxUuid ?? ''}:${nodeDefUuid ?? ''}`
        if (!uniquePointersByKey.has(key)) {
          uniquePointersByKey.set(key, pointer)
        }
      }
    }
  }
  return Array.from(uniquePointersByKey.values())
}

/**
 * If the record is being updated with an app different from the one that updated it last (see Records.isAppInfoChanged),
 * stores the app info in the record (info.modifiedWith) and returns the nodes whose expressions use the app info functions,
 * so they will be evaluated again.
 */
const _updateAppInfo = (params: ArenaRecordNodesUpdateParams): ArenaRecordNodesMap => {
  const { survey, record, appInfo } = params
  const appInfoDependentNodes: ArenaRecordNodesMap = {}
  if (!appInfo || !Records.isAppInfoChanged(appInfo)(record)) return appInfoDependentNodes

  record.info = { ...record.info, modifiedWith: appInfo }

  for (const nodeDef of Surveys.getAppInfoDependents({ survey })) {
    for (const node of Records.getNodesByDefUuid(nodeDef.uuid)(record)) {
      appInfoDependentNodes[node.uuid] = node
    }
  }
  return appInfoDependentNodes
}

/**
 * Validates the nodes updated (and their dependents) and merges their validation into the record validation.
 */
const _validateUpdatedNodes = async (
  params: ArenaRecordNodesUpdateParams & {
    updateResult: RecordUpdateResult
    additionalNodesToValidate?: ArenaRecordNodesMap
  }
): Promise<void> => {
  const { user, survey, categoryItemProvider, taxonProvider, areaOfInterestProvider, timezoneOffset, updateResult } =
    params
  const { record: updatedRecord, dateModifiedOnlyNodeUuids } = updateResult
  // nodes updated only in their date modified (ancestors of the modified nodes) are not validated again
  const updatedNodes: ArenaRecordNodesMap = {}
  for (const [nodeUuid, node] of Object.entries(updateResult.nodes)) {
    if (!dateModifiedOnlyNodeUuids.has(nodeUuid)) {
      updatedNodes[nodeUuid] = node
    }
  }

  const dependentValidationNodePointers = getDependentValidationNodePointers({
    survey,
    record: updatedRecord,
    nodes: updatedNodes,
  })

  const dependentValidationNodes = RecordNodePointers.getNodesMapFromNodePointers({
    record: updatedRecord,
    nodePointers: dependentValidationNodePointers,
  })

  const nodesToValidate = { ...updatedNodes, ...dependentValidationNodes, ...params.additionalNodesToValidate }

  const validationUpdatedNodes = await RecordValidator.validateNodes({
    user,
    survey,
    categoryItemProvider,
    taxonProvider,
    areaOfInterestProvider,
    timezoneOffset,
    record: updatedRecord,
    nodes: nodesToValidate,
  })

  const validation = Validations.mergeValidations(validationUpdatedNodes)(Validations.getValidation(updatedRecord))
  updatedRecord.validation = validation
  updateResult.validation = validation
}

type RecordUpdateParams<P> = P & { dateModified: string }

/**
 * Runs a record update on a draft of the record (see withRecordDraft): the record nodes are copied only once,
 * and every step of the update can modify the record in place.
 * The same date modified (now, if not specified) is used for all the nodes modified in the update.
 */
const updateRecord = <P extends ArenaRecordNodesUpdateParams, R>(
  params: P,
  update: (params: RecordUpdateParams<P>) => Promise<R>
): Promise<R> =>
  withRecordDraft({ ...params, dateModified: params.dateModified ?? Dates.nowFormattedForStorage() }, update)

const _onRecordNodesCreateOrUpdate = async (
  params: RecordUpdateParams<ArenaRecordNodesUpdateParams> & {
    nodes: ArenaRecordNodesMap
    additionalNodesToValidate?: ArenaRecordNodesMap
  }
): Promise<RecordUpdateResult> => {
  const nodesToEvaluate = _updateAppInfo(params)
  const updateResult = await RecordNodesUpdater.updateNodesDependents({ ...params, nodesToEvaluate })
  await _validateUpdatedNodes({ ...params, updateResult })
  updateResult.record.dateModified = params.dateModified
  return updateResult
}

const createDescendants = (paramsIn: ArenaRecordNodeCreateParams): Promise<RecordUpdateResult> =>
  updateRecord(paramsIn, async (params) => {
    const { nodes } = await RecordNodesUpdater.addDescendants(params)
    return _onRecordNodesCreateOrUpdate({ ...params, nodes })
  })

const createNodeAndDescendants = (paramsIn: ArenaRecordNodeCreateParams): Promise<RecordUpdateResult> =>
  updateRecord(paramsIn, async (params) => {
    const { nodes } = await RecordNodesUpdater.addNodeAndDescendants(params)
    return _onRecordNodesCreateOrUpdate({ ...params, nodes })
  })

const createRootEntity = async (
  params: ArenaRecordNodesUpdateParams & {
    createMultipleEntities?: boolean
  }
): Promise<RecordUpdateResult> => {
  const { survey, createMultipleEntities = true } = params

  return createNodeAndDescendants({ ...params, nodeDef: Surveys.getNodeDefRoot({ survey }), createMultipleEntities })
}

const updateAttributeValue = (
  paramsIn: ArenaRecordNodesUpdateParams & {
    attributeUuid: ArenaUuid
    // its shape depends on the attribute type (see ArenaRecordNodeValue)
    value: unknown
  }
): Promise<RecordUpdateResult> =>
  updateRecord(paramsIn, async (params) => {
    const { attributeUuid, record, value, dateModified, sideEffect = false } = params
    const attribute = Records.getNodeByUuid(attributeUuid)(record)
    if (!attribute) throw new SystemError(SystemErrorKeys.record.nodeNotFound, { uuid: attributeUuid })

    let attributeUpdated = sideEffect ? attribute : { ...attribute }
    attributeUpdated.value = value
    attributeUpdated.dateModified = dateModified
    // reset defaultValueApplied flag
    attributeUpdated = Objects.dissocPath({ obj: attributeUpdated, path: ['meta', 'defaultValueApplied'], sideEffect })

    Records.addNode(attributeUpdated, { sideEffect })(record)

    return _onRecordNodesCreateOrUpdate({ ...params, nodes: { [attributeUuid]: attributeUpdated } })
  })

/**
 * Returns the key and unique attributes of the siblings of the specified entities:
 * they could have been duplicates of the ones being deleted, so they must be validated again.
 */
const getEntityKeyOrUniqueAttributes = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  entity: ArenaRecordNode
  uniqueAttributeDefs: ArenaNodeDef<any>[]
}): ArenaRecordNode[] => {
  const { survey, record, entity, uniqueAttributeDefs } = params
  return [
    ...Records.getEntityKeyNodes(survey, entity)(record),
    ...uniqueAttributeDefs.flatMap((uniqueDef) => Records.getChildren(entity, uniqueDef.uuid)(record)),
  ].filter(Boolean)
}

const getSiblingKeyOrUniqueAttributes = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  nodeUuids: ArenaUuid[]
}): ArenaRecordNodesMap => {
  const { survey, record, nodeUuids } = params
  const nodeUuidsSet = new Set(nodeUuids)
  const result: ArenaRecordNodesMap = {}
  for (const nodeUuid of nodeUuids) {
    const node = Records.getNodeByUuid(nodeUuid)(record)
    const parentNode = node ? Records.getParent(node)(record) : undefined
    const nodeDef = node ? Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid }) : undefined
    if (!parentNode || !nodeDef || !NodeDefs.isEntity(nodeDef)) continue

    const uniqueAttributeDefs = Surveys.getNodeDefChildren({ survey, nodeDef }).filter(
      (childDef) => NodeDefs.getValidations(childDef)?.unique
    )
    const siblings = Records.getChildren(parentNode, nodeDef.uuid)(record).filter((s) => !nodeUuidsSet.has(s.uuid))
    for (const sibling of siblings) {
      for (const attribute of getEntityKeyOrUniqueAttributes({
        survey,
        record,
        entity: sibling,
        uniqueAttributeDefs,
      })) {
        result[attribute.uuid] = attribute
      }
    }
  }
  return result
}

const deleteNodes = (
  paramsIn: ArenaRecordNodesUpdateParams & {
    nodeUuids: ArenaUuid[]
  }
): Promise<RecordUpdateResult> =>
  updateRecord(paramsIn, async (params) => {
    const { survey, nodeUuids, record, sideEffect = false } = params

    // found before removing the nodes: the deleted nodes are no longer reachable from their siblings afterwards
    const additionalNodesToValidate = getSiblingKeyOrUniqueAttributes({ survey, record, nodeUuids })

    const { nodesDeleted } = Records.removeNodes(nodeUuids, { sideEffect })(record)

    const result = await _onRecordNodesCreateOrUpdate({ ...params, nodes: nodesDeleted, additionalNodesToValidate })
    result.nodesDeleted = nodesDeleted
    return result
  })

const deleteNode = async (
  params: ArenaRecordNodesUpdateParams & { nodeUuid: ArenaUuid }
): Promise<RecordUpdateResult> => {
  const { nodeUuid } = params
  return deleteNodes({ ...params, nodeUuids: [nodeUuid] })
}

/**
 * Evaluates again the expressions using the app info functions (appId, appIdLabel, appPlatform, appVersion)
 * if the record is being edited with an app different from the one that updated it last
 * (different app id, platform or version, see Records.isAppInfoChanged); does nothing otherwise.
 * To be called when the record is opened for editing (the same check is done in every record update).
 */
const updateAppInfoDependents = async (params: ArenaRecordNodesUpdateParams): Promise<RecordUpdateResult> => {
  const { record, appInfo } = params
  if (!Records.isAppInfoChanged(appInfo)(record)) {
    return new RecordUpdateResult({ record })
  }
  return updateRecord(params, (paramsUpdate) => _onRecordNodesCreateOrUpdate({ ...paramsUpdate, nodes: {} }))
}

/**
 * Evaluates again, for the given user, the applicability, visibility, editability, required flags and default values
 * of the nodes whose expressions use the user dependent functions (userEmail, userIsRecordOwner, userName, userProp),
 * then updates their dependents and validation.
 * The record stores the state computed for the user who last edited it: to be called when the record is opened by a
 * (possibly different) user.
 */
const updateUserDependents = (paramsIn: ArenaRecordNodesUpdateParams): Promise<ArenaRecord> =>
  updateRecord(paramsIn, async (params) => {
    const { nodes: nodesToEvaluate, applicabilityOnlyNodeUuids } = await updateUserDependentStates(params)
    if (Objects.isEmpty(nodesToEvaluate)) return paramsIn.record

    // nodes evaluated, not modified: the record is not marked as modified unless dependent values change
    const updateResult = await RecordNodesUpdater.updateNodesDependents({
      ...params,
      nodes: {},
      nodesToEvaluate,
      applicabilityOnlyNodeUuids,
    })
    await _validateUpdatedNodes({ ...params, updateResult })
    return updateResult.record
  })

export const RecordUpdater = {
  /** Creates the descendants of a node and updates dependents (applicability, default values, calculations...) and validation */
  createDescendants,
  /** Creates a node and its descendants and updates dependents (applicability, default values, calculations...) and validation */
  createNodeAndDescendants,
  createRootEntity,
  updateAttributeValue,
  /** Deletes the node and its descendants and updates dependents (applicability, default values, calculations...) and validation */
  deleteNode,
  /** Deletes the nodes and their descendants and updates dependents (applicability, default values, calculations...) and validation */
  deleteNodes,
  updateAppInfoDependents,
  /** Evaluates again, for the given user, the state of the nodes whose expressions use userProp, userName... */
  updateUserDependents,
}
