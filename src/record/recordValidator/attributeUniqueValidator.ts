import { ArenaRecordNode, RecordNodes, RecordNodeValues } from '../../node'
import { getValueEqualityKey } from '../../node/nodeValues'
import { ArenaAnyNodeDef, NodeDefs } from '../../nodeDef'
import { ArenaSurvey, Surveys } from '../../survey'
import { ArenaValidationResult, ValidationResultFactory, ValidationSeverity } from '../../validation'
import { ArenaRecord } from '../record'
import { Records } from '../records'
import { ArenaUuid } from '../../common'

/**
 * Attributes with the same def in sibling entities (same grandparent), indexed by the equality key of their value:
 * attributes with the same equality key have equal values; attributes whose equality key cannot be built (see getValueEqualityKey)
 * are compared with every attribute.
 */
type SiblingAttributesIndex = {
  attributesByEqualityKey: Map<string, ArenaRecordNode[]>
  attributesWithoutEqualityKey: ArenaRecordNode[]
}

/**
 * Cache of sibling attributes indexes (by grandparent entity and attribute def uuid) used during a single validation run
 * (the record doesn't change): without it, validating S sibling attributes would compare each value with all the S sibling values.
 */
export type UniqueAttributesCache = Map<string, SiblingAttributesIndex>

export const createUniqueAttributesCache = (): UniqueAttributesCache => new Map()

const _getSiblingAttributesIndex = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  grandParentEntity: ArenaRecordNode
  parentEntityDefUuid: ArenaUuid
  nodeDef: ArenaAnyNodeDef
  cache: UniqueAttributesCache
}): SiblingAttributesIndex => {
  const { survey, record, grandParentEntity, parentEntityDefUuid, nodeDef, cache } = params
  const indexKey = `${grandParentEntity.uuid}_${nodeDef.uuid}`
  const cachedIndex = cache.get(indexKey)
  if (cachedIndex) return cachedIndex

  const index: SiblingAttributesIndex = { attributesByEqualityKey: new Map(), attributesWithoutEqualityKey: [] }
  for (const parentEntity of Records.getChildren(grandParentEntity, parentEntityDefUuid)(record)) {
    for (const attribute of Records.getChildren(parentEntity, nodeDef.uuid)(record)) {
      const equalityKey = getValueEqualityKey({ survey, nodeDef, value: attribute.value })
      if (equalityKey === undefined) {
        index.attributesWithoutEqualityKey.push(attribute)
        continue
      }
      const attributesWithSameKey = index.attributesByEqualityKey.get(equalityKey) ?? []
      attributesWithSameKey.push(attribute)
      index.attributesByEqualityKey.set(equalityKey, attributesWithSameKey)
    }
  }
  cache.set(indexKey, index)
  return index
}

const _isAttributeDuplicate = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  attribute: ArenaRecordNode
  nodeDef: ArenaAnyNodeDef
  uniqueAttributesCache?: UniqueAttributesCache
}): boolean => {
  const { survey, attribute, record, nodeDef, uniqueAttributesCache: cache } = params
  // blank values are never considered duplicates
  if (RecordNodes.isValueBlank(attribute)) return false

  const isDuplicateOf = (sibling: ArenaRecordNode): boolean =>
    RecordNodeValues.isValueEqual({ survey, nodeDef, value: sibling.value, valueSearch: attribute.value })

  const equalityKey = cache ? getValueEqualityKey({ survey, nodeDef, value: attribute.value }) : undefined
  const parentEntity = Records.getParent(attribute)(record)
  const grandParentEntity = parentEntity ? Records.getParent(parentEntity)(record) : undefined
  if (!cache || equalityKey === undefined || !parentEntity || !grandParentEntity) {
    // compare the value with the one of every sibling attribute
    const nodeSiblings = Records.getAttributeSiblings(attribute, nodeDef)(record)
    return nodeSiblings.some(isDuplicateOf)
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
  const isInSiblingEntity = (sibling: ArenaRecordNode): boolean => sibling.parentUuid !== parentEntity.uuid
  return (
    !!index.attributesByEqualityKey.get(equalityKey)?.some(isInSiblingEntity) ||
    index.attributesWithoutEqualityKey.some((sibling) => isInSiblingEntity(sibling) && isDuplicateOf(sibling))
  )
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
    uniqueAttributesCache?: UniqueAttributesCache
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
