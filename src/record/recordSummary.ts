import { ArenaUuid } from '../common'
/**
 * Item of the record summaries list returned by the server (key and summary attribute values by node def name).
 */
export type ArenaRecordSummary = {
  uuid: ArenaUuid
  cycle: string
  dateCreated?: string
  dateModified?: string
  ownerUuid?: ArenaUuid
  ownerName?: string
  // number in some server responses
  step?: string | number
  readOnly?: boolean
  keysObj?: Record<string, unknown>
  summaryAttributesObj?: Record<string, unknown>
}
