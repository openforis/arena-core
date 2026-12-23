import { withRecordDraft } from '../_records/recordDraft'
import { addDescendants, addNodeAndDescendants, ArenaRecordNodeCreateParams } from './recordNodesCreator'
import { updateNodesDependents } from './recordNodesUpdater'
import { updateRequiredFlags } from './recordNodeDependentsRequiredUpdater'
import { RecordUpdateResult } from './recordUpdateResult'

export { RecordUpdateResult }
export type { ArenaRecordExpressionEvaluationContext } from './recordExpressionEvaluationContext'
export type { ArenaRecordNodeCreateParams, ArenaRecordNodesUpdateParams } from './recordNodesCreator'

const createNodes =
  (addNodes: (params: ArenaRecordNodeCreateParams, updateResult: RecordUpdateResult) => Promise<unknown>) =>
  (paramsIn: ArenaRecordNodeCreateParams): Promise<RecordUpdateResult> =>
    withRecordDraft(paramsIn, async (params) => {
      const updateResult = new RecordUpdateResult({ record: params.record })
      await addNodes(params, updateResult)
      return updateResult
    })

export const RecordNodesUpdater = {
  /** Low-level: adds the descendants of a node to the record without updating dependents and validation (see RecordUpdater.createDescendants) */
  addDescendants: createNodes(addDescendants),
  /** Low-level: adds a node and its descendants to the record without updating dependents and validation (see RecordUpdater.createNodeAndDescendants) */
  addNodeAndDescendants: createNodes(addNodeAndDescendants),
  updateNodesDependents,
  /** Recomputes the "required if" flags of the specified node defs (e.g. after a survey publish); validation is not updated */
  updateRequiredFlags,
}
