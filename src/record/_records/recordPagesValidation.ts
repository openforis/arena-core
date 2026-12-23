import { ArenaRecordNode } from '../../node'
import { ArenaNodeDefEntity, NodeDefs } from '../../nodeDef'
import { ArenaSurvey, Surveys } from '../../survey'
import { Validations } from '../../validation'
import { ArenaRecord } from '../record'
import { RecordValidations } from '../recordValidations'
import { getEntityCompletionStats } from './recordCompletion'
import { getCycle, getNodeByUuid, getNodesByDefUuid, getParent, getRoot } from './recordGetters'
import * as RecordNodesHierarchy from './recordNodesHierarchy'
import { ArenaUuid } from '../../common'

export type PageValidationStatus = {
  hasErrors: boolean
  hasWarnings: boolean
}

export type EntitySubtreeStatus = {
  hasErrors: boolean
  hasWarnings: boolean
  isComplete: boolean
}

export type PagesValidationProgress = {
  percent: number
  validCount: number
  totalCount: number
}

/**
 * Whether a node belongs under a page entity (itself or any descendant of that page).
 */
export const nodeBelongsToPage = (params: {
  node: ArenaRecordNode
  pageNodeDefUuid: ArenaUuid
  record: ArenaRecord
}): boolean => {
  const { node, pageNodeDefUuid, record } = params
  if (node.nodeDefUuid === pageNodeDefUuid) return true
  let ancestor = getParent(node)(record)
  while (ancestor) {
    if (ancestor.nodeDefUuid === pageNodeDefUuid) return true
    ancestor = getParent(ancestor)(record)
  }
  return false
}

/**
 * Whether a node belongs to this page only — not to a nested descendant page entity.
 * When descendantPageUuids is empty, all nodes under the page hierarchy are included.
 */
export const nodeBelongsToOwnPage = (params: {
  node: ArenaRecordNode
  pageNodeDefUuid: ArenaUuid
  descendantPageUuids: ArenaUuid[]
  record: ArenaRecord
}): boolean => {
  const { node, pageNodeDefUuid, descendantPageUuids, record } = params
  // descendant pages are found before the page itself, going up the ancestors
  let current: ArenaRecordNode | undefined = node
  while (current) {
    if (descendantPageUuids.includes(current.nodeDefUuid)) return false
    if (current.nodeDefUuid === pageNodeDefUuid) return true
    current = getParent(current)(record)
  }
  return false
}

/**
 * Child page-entity defs displayed in their own page under the given entity.
 */
export const getNodeDefChildrenInOwnPage = (params: {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDefEntity
  cycle: string
}): ArenaNodeDefEntity[] => {
  const { survey, nodeDef, cycle } = params
  return Surveys.getNodeDefChildren({ survey, nodeDef, includeAnalysis: true }).filter(
    (child): child is ArenaNodeDefEntity => {
      if (!NodeDefs.isEntity(child)) return false
      return NodeDefs.isDisplayInOwnPage(cycle)(child as ArenaNodeDefEntity)
    }
  )
}

/**
 * Collects all page-entity node defs in the survey cycle (root + nested own-pages).
 */
export const getPageNodeDefs = (params: { survey: ArenaSurvey; cycle: string }): ArenaNodeDefEntity[] => {
  const { survey, cycle } = params
  const root = Surveys.getNodeDefRoot({ survey }) as ArenaNodeDefEntity | undefined
  if (!root) return []

  const pages: ArenaNodeDefEntity[] = []
  const stack: ArenaNodeDefEntity[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    pages.push(current)
    stack.push(...getNodeDefChildrenInOwnPage({ survey, nodeDef: current, cycle }))
  }
  return pages
}

/**
 * Collects descendant page node def UUIDs under a page (not including the page itself).
 */
export const getDescendantPageNodeDefUuids = (params: {
  survey: ArenaSurvey
  cycle: string
  pageNodeDef: ArenaNodeDefEntity
}): ArenaUuid[] => {
  const { survey, cycle, pageNodeDef } = params
  const uuids: ArenaUuid[] = []
  const visit = (nodeDef: ArenaNodeDefEntity) => {
    const children = getNodeDefChildrenInOwnPage({ survey, nodeDef, cycle })
    for (const child of children) {
      uuids.push(child.uuid)
      visit(child)
    }
  }
  visit(pageNodeDef)
  return uuids
}

const nodeIsUnderEntity = (params: { node: ArenaRecordNode; entityUuid: ArenaUuid; record: ArenaRecord }): boolean => {
  const { node, entityUuid, record } = params
  if (node.uuid === entityUuid) return true
  return RecordNodesHierarchy.isDescendantOf(node, entityUuid, record.nodes ?? {})
}

/**
 * Node a record validation field refers to. Fields of the children count validations (file min count, inline multiple
 * min/max, etc.) are keyed as `childrenCount_{parentUuid}_{childDefUuid}`: they refer to the parent node.
 */
const getValidationFieldNode = (
  record: ArenaRecord,
  fieldKey: string
): { node?: ArenaRecordNode; childDefUuid?: ArenaUuid } => {
  if (!RecordValidations.isValidationChildrenCountKey(fieldKey)) return { node: getNodeByUuid(fieldKey)(record) }

  const childDefUuid = RecordValidations.extractValidationChildrenCountKeyNodeDefUuid(fieldKey)
  if (!childDefUuid) return {}
  const parentUuid = RecordValidations.extractValidationChildrenCountKeyParentUuid(fieldKey)
  return { node: getNodeByUuid(parentUuid)(record), childDefUuid }
}

/**
 * Aggregates the error/warning flags of the record validation fields accepted by the specified function,
 * which receives the node validated or, for the children count validations, the parent node and the child def uuid.
 */
const getValidationStatus = (
  record: ArenaRecord,
  isIncluded: (node: ArenaRecordNode, childDefUuid?: ArenaUuid) => boolean
): PageValidationStatus => {
  let hasErrors = false
  let hasWarnings = false

  for (const [fieldKey, validation] of Object.entries(Validations.getFieldValidations(record.validation))) {
    if (hasErrors && hasWarnings) break
    // cheap check first: does this field change the status?
    const addsErrors: boolean = !hasErrors && Validations.hasErrors(validation)
    const addsWarnings: boolean = !hasWarnings && Validations.hasWarnings(validation)
    if (!addsErrors && !addsWarnings) continue

    const { node, childDefUuid } = getValidationFieldNode(record, fieldKey)
    if (node && isIncluded(node, childDefUuid)) {
      hasErrors = hasErrors || addsErrors
      hasWarnings = hasWarnings || addsWarnings
    }
  }
  return { hasErrors, hasWarnings }
}

/**
 * Min/max counts of page entities belong to the navigation of the nested pages, not to the fields of the parent page
 * (missing sub-page instances should not paint the parent page red).
 */
const isPageEntityCount = (childDefUuid: ArenaUuid | undefined, pageUuids: ArenaUuid[]): boolean =>
  !!childDefUuid && pageUuids.includes(childDefUuid)

/**
 * Aggregates error/warning flags for a page.
 * When descendantPageUuids is non-empty, nested page entities are excluded (own-page scope).
 * When scopeEntityUuid is set, only validations for nodes under that entity instance are included.
 */
export const getPageValidationStatus = (params: {
  pageNodeDefUuid: ArenaUuid
  descendantPageUuids?: ArenaUuid[]
  record: ArenaRecord
  scopeEntityUuid?: ArenaUuid
}): PageValidationStatus => {
  const { pageNodeDefUuid, descendantPageUuids = [], record, scopeEntityUuid } = params
  return getValidationStatus(
    record,
    (node, childDefUuid) =>
      !isPageEntityCount(childDefUuid, descendantPageUuids) &&
      nodeBelongsToOwnPage({ node, pageNodeDefUuid, descendantPageUuids, record }) &&
      (!scopeEntityUuid || nodeIsUnderEntity({ node, entityUuid: scopeEntityUuid, record }))
  )
}

const isEntityFilled = (params: { survey: ArenaSurvey; record: ArenaRecord; entity: ArenaRecordNode }): boolean => {
  const { total, filled } = getEntityCompletionStats(params)
  return total > 0 && filled === total
}

/**
 * Validation and completion status for one entity instance and its descendant pages.
 * Returns null when the node is missing or is not an entity.
 */
export const getEntitySubtreeStatus = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  entityUuid: ArenaUuid
  cycle?: string
}): EntitySubtreeStatus | null => {
  const { survey, record, entityUuid } = params
  const entity = getNodeByUuid(entityUuid)(record)
  if (!entity) return null

  const entityDef = Surveys.getNodeDefByUuid({ survey, uuid: entity.nodeDefUuid })
  if (!NodeDefs.isEntity(entityDef)) return null

  const cycle = params.cycle ?? getCycle(record)
  const descendantPageUuids = getDescendantPageNodeDefUuids({
    survey,
    cycle,
    pageNodeDef: entityDef as ArenaNodeDefEntity,
  })
  // every node of the entity belongs to its page or to one of the descendant pages
  const { hasErrors, hasWarnings } = getValidationStatus(
    record,
    (node, childDefUuid) =>
      !isPageEntityCount(childDefUuid, descendantPageUuids) && nodeIsUnderEntity({ node, entityUuid, record })
  )
  const isComplete = !hasErrors && !hasWarnings && isEntityFilled({ survey, record, entity })

  return { hasErrors, hasWarnings, isComplete }
}

/**
 * Aggregates subtree status across instances of a multiple page entity.
 * When `scopeEntityUuid` is set, only instances under that ancestor entity are included
 * (needed for nested multiples, e.g. Tree under the currently selected Plot).
 * Empty instance lists return a non-complete status with no validation flags.
 */
export const getMultiplePageEntitiesStatus = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  pageNodeDefUuid: ArenaUuid
  cycle?: string
  /** When set, only instances under this ancestor entity are aggregated. */
  scopeEntityUuid?: ArenaUuid
}): EntitySubtreeStatus => {
  const { survey, record, pageNodeDefUuid, scopeEntityUuid } = params
  const instances = getNodesByDefUuid(pageNodeDefUuid)(record).filter((instance) =>
    scopeEntityUuid ? nodeIsUnderEntity({ node: instance, entityUuid: scopeEntityUuid, record }) : true
  )

  if (instances.length === 0) {
    return { hasErrors: false, hasWarnings: false, isComplete: false }
  }

  const pageNodeDef = Surveys.getNodeDefByUuid({ survey, uuid: pageNodeDefUuid })
  if (!NodeDefs.isEntity(pageNodeDef)) {
    return { hasErrors: false, hasWarnings: false, isComplete: false }
  }

  const cycle = params.cycle ?? getCycle(record)
  const descendantPageUuids = getDescendantPageNodeDefUuids({
    survey,
    cycle,
    pageNodeDef: pageNodeDef as ArenaNodeDefEntity,
  })
  const instanceUuids = new Set(instances.map((instance) => instance.uuid))
  const isUnderInstance = (node: ArenaRecordNode): boolean => {
    let current: ArenaRecordNode | undefined = node
    while (current) {
      if (instanceUuids.has(current.uuid)) return true
      current = getParent(current)(record)
    }
    return false
  }
  // status calculated for all the instances together: checking them one by one would visit all the validations every time
  const { hasErrors, hasWarnings } = getValidationStatus(
    record,
    (node, childDefUuid) => !isPageEntityCount(childDefUuid, descendantPageUuids) && isUnderInstance(node)
  )
  const isComplete =
    !hasErrors && !hasWarnings && instances.every((entity) => isEntityFilled({ survey, record, entity }))

  return { hasErrors, hasWarnings, isComplete }
}

/**
 * Whether the page has validation errors on its own fields (excluding nested page entities).
 */
export const pageHasOwnErrors = (params: {
  pageNodeDefUuid: ArenaUuid
  descendantPageUuids: ArenaUuid[]
  record: ArenaRecord
}): boolean => getPageValidationStatus(params).hasErrors

/**
 * Progress of pages without own-field validation errors over all survey pages.
 * Warnings do not reduce the score (matches Arena sidebar red-icon signal).
 */
export const getRecordPagesValidationProgress = (params: {
  survey: ArenaSurvey
  record: ArenaRecord
  cycle?: string
}): PagesValidationProgress | null => {
  const { survey, record } = params
  if (!getRoot(record)) return null

  const cycle = params.cycle ?? getCycle(record)
  const pageNodeDefs = getPageNodeDefs({ survey, cycle })
  const totalCount = pageNodeDefs.length
  if (totalCount === 0) return null

  let validCount = 0
  for (const pageNodeDef of pageNodeDefs) {
    const pageNodeDefUuid = pageNodeDef.uuid
    const descendantPageUuids = getDescendantPageNodeDefUuids({ survey, cycle, pageNodeDef })
    if (!pageHasOwnErrors({ pageNodeDefUuid, descendantPageUuids, record })) {
      validCount += 1
    }
  }

  const percent = Math.round((validCount / totalCount) * 100)
  return { percent, validCount, totalCount }
}
