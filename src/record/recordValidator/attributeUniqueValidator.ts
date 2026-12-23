import { ArenaRecordNode, RecordNodes, RecordNodeValues } from '../../node'
import { getValueEqualityKey } from '../../node/nodeValues'
import { ArenaAnyNodeDef, NodeDefs } from '../../nodeDef'
import { ArenaSurvey, Surveys } from '../../survey'
import { ArenaValidationResult, ValidationResultFactory, ValidationSeverity } from '../../validation'
import { ArenaRecord } from '../record'
import { Records } from '../records'
import { ArenaUuid } from '../../common'
import { createNodesEqualityIndex, hasDuplicates, NodesEqualityIndex } from './nodesEqualityIndex'

/**
 * Cache of the indexes of the sibling attributes (same def, in sibling entities) by equality key of their value.
 * They are cached by grandparent entity and attribute def uuid, and used during a single validation run
 * (the record doesn't change): without it, validating S sibling attributes would compare each value with all the S sibling values.
 */
export type UniqueAttributesCache = Map<string, NodesEqualityIndex>

export const createUniqueAttributesCache = (): UniqueAttributesCache => new Map()

const _getSiblingAttributesIndex = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  grandParentEntity: ArenaRecordNode
  parentEntityDefUuid: ArenaUuid
  nodeDef: ArenaAnyNodeDef
  cache: UniqueAttributesCache
}): NodesEqualityIndex => {
  const { survey, record, grandParentEntity, parentEntityDefUuid, nodeDef, cache } = params
  const indexKey = `${grandParentEntity.uuid}_${nodeDef.uuid}`
  const cachedIndex = cache.get(indexKey)
  if (cachedIndex) return cachedIndex

  const siblingAttributes = Records.getChildren(
    grandParentEntity,
    parentEntityDefUuid
  )(record).flatMap((parentEntity) => Records.getChildren(parentEntity, nodeDef.uuid)(record))
  const index = createNodesEqualityIndex(siblingAttributes, (attribute) =>
    getValueEqualityKey({ survey, nodeDef, value: attribute.value })
  )
  cache.set(indexKey, index)
  return index
}

const _isAttributeDuplicate = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  attribute: ArenaRecordNode
  nodeDef: ArenaAnyNodeDef
  uniqueAttributesCache: UniqueAttributesCache
}): boolean => {
  const { survey, attribute, record, nodeDef, uniqueAttributesCache: cache } = params
  // blank values are never considered duplicates
  if (RecordNodes.isValueBlank(attribute)) return false

  const isEqual = (sibling: ArenaRecordNode): boolean =>
    RecordNodeValues.isValueEqual({ survey, nodeDef, value: sibling.value, valueSearch: attribute.value })

  const equalityKey = getValueEqualityKey({ survey, nodeDef, value: attribute.value })
  const parentEntity = Records.getParent(attribute)(record)
  const grandParentEntity = parentEntity ? Records.getParent(parentEntity)(record) : undefined
  if (equalityKey === undefined || !parentEntity || !grandParentEntity) {
    // compare the value with the one of every sibling attribute
    const nodeSiblings = Records.getAttributeSiblings(attribute, nodeDef)(record)
    return nodeSiblings.some(isEqual)
  }
  // look up the sibling attributes with the same value in the index (built once for all the siblings)
  const index = _getSiblingAttributesIndex({
    survey,
    record,
    grandParentEntity,
    parentEntityDefUuid: parentEntity.nodeDefUuid,
    nodeDef,
    cache,
  })
  // attributes in the same parent entity are not siblings
  const isSibling = (node: ArenaRecordNode): boolean => node.parentUuid !== parentEntity.uuid
  return hasDuplicates({ index, equalityKey, isSibling, isEqual })
}

const isNodeDefToBeValidated = (params: { survey: ArenaSurvey; nodeDef: ArenaAnyNodeDef }): boolean => {
  const { survey, nodeDef } = params
  const nodeDefValidations = NodeDefs.getValidations(nodeDef)
  if (!nodeDefValidations?.unique) return false

  const nodeDefParent = Surveys.getNodeDefParent({ survey, nodeDef })
  if (!nodeDefParent || NodeDefs.isRoot(nodeDefParent)) {
    // uniqueness at record level evaluated elsewhere
    return false
  }
  return true
}

export const validateAttributeUnique =
  (params: {
    survey: ArenaSurvey
    record: ArenaRecord
    nodeDef: ArenaAnyNodeDef
    uniqueAttributesCache: UniqueAttributesCache
  }) =>
  (_propName: string, node: ArenaRecordNode): Promise<ArenaValidationResult> => {
    const { survey, record, nodeDef, uniqueAttributesCache } = params

    if (
      isNodeDefToBeValidated({ survey, nodeDef }) &&
      _isAttributeDuplicate({ survey, record, attribute: node, nodeDef, uniqueAttributesCache })
    ) {
      return Promise.resolve(
        ValidationResultFactory.createInstance({
          valid: false,
          severity: ValidationSeverity.error,
          key: 'record.attribute.uniqueDuplicate',
        })
      )
    }

    return Promise.resolve(ValidationResultFactory.createInstance())
  }

export const AttributeUniqueValidator = {
  validateAttributeUnique,
}
