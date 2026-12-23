import { RecordNodes } from '../../node'
import { NodeDefs } from '../../nodeDef'
import { SurveyDependencyType } from '../../survey/survey'
import { RecordNodeDependentsUpdater } from './recordNodeDependentsUpdateParams'
import { updateSelfAndDependentsBoolean } from './recordNodeDependentsBooleanUpdater'

export const updateSelfAndDependentsEditable: RecordNodeDependentsUpdater = (params, updateResult) =>
  updateSelfAndDependentsBoolean({
    params,
    updateResult,
    dependencyType: SurveyDependencyType.editable,
    getExpressions: ({ nodeDef }) => NodeDefs.getEditableIf(nodeDef),
    getValuePrev: (nodeCtx, nodeDefUuid) => RecordNodes.isChildEditable(nodeCtx, nodeDefUuid),
    assocValue: (nodeCtx, nodeDefUuid, value, options) =>
      RecordNodes.assocChildEditable(nodeCtx, nodeDefUuid, value, options),
  })
