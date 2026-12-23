import { ArenaRecordNode, ArenaRecordNodesMap, RecordNodeValues, RecordNodes } from '../node'
import { RecordNodeKeys, RecordNodeMetaKeys } from '../node/node'
import { ArenaNodeDefCode, NodeDefType, NodeDefs } from '../nodeDef'
import { ArenaSurvey, Surveys } from '../survey'
import { Dates, Objects, UUIDs } from '../utils'
import { ArenaValidation } from '../validation'
import { ArenaRecord } from './record'
import { RecordFixer } from './recordFixer'
import { RecordValidations } from './recordValidations'
import { Records } from './records'
import { withRecordDraftSync } from './_records/recordDraft'
import { RecordNodesIndexUpdater } from './_records/recordNodesIndexUpdater'
import * as RecordNodesHierarchy from './_records/recordNodesHierarchy'

type OldUuidToNewUuidMap = {
  [key: string]: string
}

const assignNewUuidsToNodes = (params: {
  record: ArenaRecord
  sideEffect: boolean
}): { newNodeUuidsByOldUuid: OldUuidToNewUuidMap; newFileUuidsByOldUuid: OldUuidToNewUuidMap } => {
  const { record, sideEffect } = params

  // generate a new uuid for each node
  const newNodeUuidsByOldUuid: OldUuidToNewUuidMap = {}
  const newFileUuidsByOldUuid: OldUuidToNewUuidMap = {}

  // sort nodes by depth before removing the id, to preserve their hierarchy
  const getDepth = RecordNodesHierarchy.createNodeDepthGetter(record.nodes ?? {})
  const nodesArray = Records.getNodesArray(record).sort(
    (nodeA: ArenaRecordNode, nodeB: ArenaRecordNode): number => getDepth(nodeA) - getDepth(nodeB)
  )

  const nodesUpdated: ArenaRecordNodesMap = {}
  const dateCreated = Dates.nowFormattedForStorage()

  // new uuids generated in advance: meta.hCode can reference nodes cloned later (e.g. sibling code attributes)
  for (const node of nodesArray) {
    newNodeUuidsByOldUuid[node.uuid] = UUIDs.v4()
  }

  // update nodes recordUuid and properties (it does side effect on nodes)
  nodesArray.forEach((node) => {
    let nodeUpdated = sideEffect ? node : { ...node }
    nodeUpdated.recordUuid = record.uuid
    nodeUpdated.dateCreated = nodeUpdated.dateModified = dateCreated

    const oldUuid = node.uuid
    const newUuid = newNodeUuidsByOldUuid[oldUuid]
    nodeUpdated.uuid = newUuid
    // consider every node as just created node
    delete nodeUpdated.id
    nodeUpdated.created = true // this flag will be used by the RDB generator)

    // update internal node uuids, code hierarchy, file uuid (if any)
    const parentUuid = node.parentUuid
    if (parentUuid) {
      nodeUpdated.parentUuid = newNodeUuidsByOldUuid[parentUuid]
    }
    const hierarchyCode = RecordNodes.getHierarchyCode(node)
    if (hierarchyCode.length > 0) {
      nodeUpdated = Objects.assocPath({
        obj: nodeUpdated,
        path: [RecordNodeKeys.meta, RecordNodeMetaKeys.hCode],
        value: hierarchyCode.map((ancestorCodeUuid) => newNodeUuidsByOldUuid[ancestorCodeUuid]),
        sideEffect,
      })
    }
    // assign new file uuid (file should be cloned elsewhere)
    const fileUuid = RecordNodeValues.getFileUuid(node)
    if (fileUuid) {
      const newFileUuid = UUIDs.v4()
      nodeUpdated = Objects.assocPath({
        obj: nodeUpdated,
        path: [RecordNodeKeys.value, RecordNodeValues.ValuePropsFile.fileUuid],
        value: newFileUuid,
      })
      newFileUuidsByOldUuid[fileUuid] = newFileUuid
    }

    nodesUpdated[newUuid] = nodeUpdated
  })

  record.nodes = nodesUpdated

  return { newNodeUuidsByOldUuid, newFileUuidsByOldUuid }
}

const assignNewUuidsToValidation = (params: {
  validation: ArenaValidation
  newNodeUuidsByOldUuid: OldUuidToNewUuidMap
  sideEffect: boolean
}): ArenaValidation => {
  const { validation, newNodeUuidsByOldUuid, sideEffect } = params

  const validationFields = validation?.fields
  if (!validationFields) return validation

  const validationFieldsUpdated = sideEffect ? validationFields : { ...validationFields }

  Object.entries(validationFields).forEach(([oldFieldKey, validationField]) => {
    let newFieldKey
    if (oldFieldKey.startsWith(RecordValidations.prefixValidationFieldChildrenCount)) {
      const oldParentUuid = oldFieldKey.substring(
        RecordValidations.prefixValidationFieldChildrenCount.length,
        oldFieldKey.lastIndexOf('_')
      )
      const newParentUuid = newNodeUuidsByOldUuid[oldParentUuid]
      newFieldKey = oldFieldKey.replace(oldParentUuid, newParentUuid)
    } else {
      newFieldKey = newNodeUuidsByOldUuid[oldFieldKey]
    }
    if (newFieldKey) {
      validationFieldsUpdated[newFieldKey] = validationField
    }
    delete validationFieldsUpdated[oldFieldKey]
  })
  return Objects.assoc({
    obj: validation,
    prop: 'fields',
    value: validationFieldsUpdated,
    sideEffect,
  })
}

const assignNewUuids = (params: {
  record: ArenaRecord
  sideEffect: boolean
}): { newNodeUuidsByOldUuid: OldUuidToNewUuidMap; newFileUuidsByOldUuid: OldUuidToNewUuidMap } => {
  const { record, sideEffect } = params
  record.uuid = UUIDs.v4()

  const result = assignNewUuidsToNodes({ record, sideEffect })

  if (record.validation) {
    record.validation = assignNewUuidsToValidation({
      validation: record.validation,
      newNodeUuidsByOldUuid: result.newNodeUuidsByOldUuid,
      sideEffect,
    })
  }
  record._nodesIndex = RecordNodesIndexUpdater.initializeIndex(record)

  return result
}

const removeExcludedNodes = (params: { survey: ArenaSurvey; record: ArenaRecord; sideEffect: boolean }): void => {
  const { survey, record, sideEffect } = params
  const cycle = record.cycle!
  // all the node defs are visited (not only the ones in the cycle): nodes of the ones not in the cycle must be removed
  Surveys.visitDescendantsAndSelfNodeDef({
    survey,
    nodeDef: Surveys.getNodeDefRoot({ survey }),
    visitor: (nodeDef) => {
      const hasAncestorCodeDefExcludedInClone =
        nodeDef.type === NodeDefType.code &&
        Surveys.getNodeDefAncestorCodes({ survey, nodeDef: nodeDef as ArenaNodeDefCode }).some(
          NodeDefs.isExcludedInClone
        )

      if (
        !NodeDefs.isInCycle(cycle)(nodeDef) ||
        NodeDefs.isExcludedInClone(nodeDef) ||
        hasAncestorCodeDefExcludedInClone
      ) {
        const nodesToDelete = Records.getNodesByDefUuid(nodeDef.uuid)(record)
        if (nodesToDelete.length > 0) {
          Records.removeNodes(
            nodesToDelete.map((node) => node.uuid),
            { sideEffect }
          )(record)
        }
      }
    },
  })
}

type CloneParams = { survey: ArenaSurvey; record: ArenaRecord; cycleTo: string; sideEffect?: boolean }

const cloneRecord = (paramsIn: CloneParams) =>
  withRecordDraftSync(paramsIn, (params) => {
    // the record can be modified in place (not its nodes, unless sideEffect is true)
    const { survey, record, cycleTo, sideEffect = false } = params

    record.cycle = cycleTo
    record.dateCreated = record.dateModified = Dates.nowFormattedForStorage()
    delete record.id

    // delete nodes not included in clone
    removeExcludedNodes({ survey, record, sideEffect })
    RecordFixer.insertMissingSingleNodes({ survey, record, sideEffect })

    const { newNodeUuidsByOldUuid, newFileUuidsByOldUuid } = assignNewUuids({ record, sideEffect })

    return { record, newNodeUuidsByOldUuid, newFileUuidsByOldUuid }
  })

export const RecordCloner = {
  cloneRecord,
}
