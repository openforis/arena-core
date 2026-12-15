import { ArenaValidation, Validations } from '../validation'
import { ArenaUuid } from '../common'

const prefixValidationFieldChildrenCount = 'childrenCount_'

const isValidationChildrenCountKey = (validationFieldKey: string) =>
  validationFieldKey?.startsWith(prefixValidationFieldChildrenCount)

const getValidationChildrenCountKey = (params: { nodeParentUuid: ArenaUuid; nodeDefChildUuid: ArenaUuid }): string => {
  const { nodeParentUuid, nodeDefChildUuid } = params
  return `${prefixValidationFieldChildrenCount}${nodeParentUuid}_${nodeDefChildUuid}`
}

const extractValidationChildrenCountKeyParentUuid = (validationFieldKey: string): ArenaUuid =>
  validationFieldKey?.split('_')[1]

const extractValidationChildrenCountKeyNodeDefUuid = (validationFieldKey: string): ArenaUuid =>
  validationFieldKey?.split('_')[2]

const getValidationChildrenCount =
  (params: { nodeParentUuid: ArenaUuid; nodeDefChildUuid: ArenaUuid }) =>
  (validation: ArenaValidation): ArenaValidation => {
    const key = getValidationChildrenCountKey(params)
    return Validations.getFieldValidation(key)(validation)
  }

const getValidationNode =
  (params: { nodeUuid: ArenaUuid }) =>
  (validation: ArenaValidation): ArenaValidation => {
    const { nodeUuid } = params
    return Validations.getFieldValidation(nodeUuid)(validation)
  }

export const RecordValidations = {
  prefixValidationFieldChildrenCount,

  isValidationChildrenCountKey,
  extractValidationChildrenCountKeyParentUuid,
  extractValidationChildrenCountKeyNodeDefUuid,
  getValidationChildrenCountKey,
  getValidationChildrenCount,
  getValidationNode,
}
