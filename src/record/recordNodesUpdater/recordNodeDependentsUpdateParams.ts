import { ArenaRecordNode } from '../../node'
import { ArenaRecordNodesUpdateParams } from './recordNodesCreator'
import { RecordUpdateResult } from './recordUpdateResult'

/**
 * Params of the updaters of the dependents of a node.
 * The record is always writable (sideEffect or record draft, see withRecordDraft): it is modified in place by the updaters,
 * so it is the same object (params.record === updateResult.record) during the whole update.
 */
export interface RecordNodeDependentsUpdateParams extends ArenaRecordNodesUpdateParams {
  node: ArenaRecordNode
}

/**
 * Updates the dependents of a node, adding the nodes updated to the specified result.
 */
export type RecordNodeDependentsUpdater = (
  params: RecordNodeDependentsUpdateParams,
  updateResult: RecordUpdateResult
) => Promise<void>
