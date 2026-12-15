import { ArenaAppInfo } from '../app'
import { ArenaRecordNodesMap } from '../node'
import { ArenaValidation } from '../validation'
import { ArenaUuid } from '../common'

export const RECORD_STEP_DEFAULT = '1'

export const steps = ['entry', 'cleansing', 'analysis']

interface NodeUuidsPresence {
  [nodeUuid: ArenaUuid]: boolean
}

export interface RecordNodesIndex {
  /**
   * uuid of root entity
   */
  nodeRootUuid?: ArenaUuid
  /**
   * node uuids by parent entity uuid and child def uuid
   */
  nodesByParentAndChildDef?: { [parentUuid: ArenaUuid]: { [childDefUuid: ArenaUuid]: NodeUuidsPresence } }
  /**
   * node uuids by node def uuid
   */
  nodesByDef?: { [nodeDefUuid: ArenaUuid]: NodeUuidsPresence }
  /**
   * Code attribute uuids by ancenstor code attribute uuid
   */
  nodeCodeDependents?: { [ancestorCodeUuid: ArenaUuid]: NodeUuidsPresence }
}

export interface RecordInfo {
  createdWith?: ArenaAppInfo
  modifiedWith?: ArenaAppInfo
}

export interface ArenaRecord {
  cycle?: string
  dateCreated?: string
  dateModified?: string
  id?: number
  nodes?: ArenaRecordNodesMap
  ownerEmail?: string
  ownerName: string
  ownerRole?: string
  ownerUuid: ArenaUuid
  preview?: boolean
  step: string // in steps
  surveyId?: number
  surveyUuid?: ArenaUuid
  uuid: ArenaUuid
  validation?: ArenaValidation

  _nodesIndex?: RecordNodesIndex

  info?: RecordInfo
}
