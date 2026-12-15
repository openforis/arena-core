import { ArenaLabels } from '../language'
import { ArenaUuid } from '../common'

export enum DataQueryMode {
  raw = 'raw',
  aggregate = 'aggregate',
}

export interface ArenaDataQuery {
  mode: DataQueryMode
  filter?: string
  sort?: string
  entityDefUuid?: ArenaUuid
  attributeDefUuids?: ArenaUuid[]
  dimensions?: string[]
  measures?: string[]
  filterRecordUuids?: ArenaUuid[]
}

export interface ArenaDataQuerySummaryProps {
  name?: string
  labels?: ArenaLabels
  descriptions?: ArenaLabels
}

export interface ArenaDataQuerySummary {
  content?: ArenaDataQuery
  dateCreated?: string
  dateModified?: string
  id?: number
  props?: ArenaDataQuerySummaryProps
  uuid?: ArenaUuid
}
