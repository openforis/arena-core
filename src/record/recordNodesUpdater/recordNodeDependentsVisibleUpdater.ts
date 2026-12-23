import { RecordNodes } from '../../node'
import { NodeDefs } from '../../nodeDef'
import { SurveyDependencyType } from '../../survey/survey'
import { RecordNodeDependentsUpdater } from './recordNodeDependentsUpdateParams'
import { updateSelfAndDependentsBoolean } from './recordNodeDependentsBooleanUpdater'

export const updateSelfAndDependentsVisible: RecordNodeDependentsUpdater = (params, updateResult) =>
  updateSelfAndDependentsBoolean({
    params,
    updateResult,
    dependencyType: SurveyDependencyType.visible,
    getExpressions: ({ nodeDef }) => NodeDefs.getVisibleIf(nodeDef),
    getValuePrev: (nodeCtx, nodeDefUuid) => RecordNodes.isChildVisible(nodeCtx, nodeDefUuid),
    assocValue: (nodeCtx, nodeDefUuid, value, options) =>
      RecordNodes.assocChildVisible(nodeCtx, nodeDefUuid, value, options),
  })
