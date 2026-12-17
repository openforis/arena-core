import { ArenaCategoryItem } from '../category'
import { ArenaTaxon } from '../taxonomy'
import { ArenaUuid } from '../common'

export enum RecordNodeKeys {
  meta = 'meta',
  value = 'value',
}

export enum RecordNodeMetaKeys {
  hCode = 'hCode',
}

export interface ArenaRecordNodeMeta {
  /**
   * Applicability of the node children (by definition UUID). If not defined, the children are applicable by default.
   */
  childApplicability?: { [uuid: ArenaUuid]: boolean }
  /**
   * Whether the node children (by definition UUID) are editable (true) or read-only (false).
   * If not defined, the children are editable by default.
   */
  cEdit?: { [uuid: ArenaUuid]: boolean }
  /**
   * Whether the node children (by definition UUID) are required because their "required if" condition is met (true).
   * If not defined, the children are not required by a condition (only true values are stored).
   */
  cReq?: { [uuid: ArenaUuid]: boolean }
  /**
   * Maximum number of children (by definition UUID) for the node.
   */
  childrenMaxCount?: { [uuid: ArenaUuid]: number }
  /**
   * Minimum number of children (by definition UUID) for the node.
   */
  childrenMinCount?: { [uuid: ArenaUuid]: number }
  /**
   * Whether the node children (by definition UUID) are visible (true) or hidden (false).
   * If not defined, the children are visible by default.
   */
  cVis?: { [uuid: ArenaUuid]: boolean }
  /**
   * Hierarchy of code attribute ancestor UUIDs (according to the parent code defs specified).
   */
  hCode?: ArenaUuid[]
  /**
   * True if the value has been auto-filled from the node default value
   */
  defaultValueApplied?: boolean
  /**
   * True if the value has been auto-filled from the user group qualifier
   */
  qualifierValueApplied?: boolean
}

export interface ArenaRecordNodeRefData {
  categoryItem?: ArenaCategoryItem
  taxon?: ArenaTaxon
}

export interface ArenaRecordNode<V = any> {
  dateCreated?: string
  dateModified?: string
  id?: number
  meta?: ArenaRecordNodeMeta
  nodeDefUuid: ArenaUuid
  parentUuid?: ArenaUuid
  recordUuid: ArenaUuid
  refData?: ArenaRecordNodeRefData
  uuid: ArenaUuid
  value?: V
  placeholder?: boolean
  surveyUuid?: ArenaUuid

  // transient status variables
  /**
   * Record node has been created but not persisted yet.
   */
  created?: boolean
  /**
   * Record node has been deleted.
   */
  deleted?: boolean
  /**
   * Record node has been modified but not persisted yet.
   */
  updated?: boolean
}

export interface ArenaRecordNodesMap {
  [uuid: ArenaUuid]: ArenaRecordNode
}
