import { beforeAll, describe, expect, test } from '@jest/globals'

import { ArenaSurvey, Surveys } from '../survey'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { NodeDefExpressionEvaluator } from './evaluator'

const { entityDef, integerDef } = SurveyObjectBuilders

const user = createTestAdminUser()
let survey: ArenaSurvey

const findReferencedNames = async (expression: string): Promise<(string | undefined)[]> => {
  const nodeDef = Surveys.getNodeDefByName({ survey, name: 'plot_calc' })
  const uuids = await new NodeDefExpressionEvaluator().findReferencedNodeDefUuids({ expression, user, survey, nodeDef })
  return [...uuids].map((uuid) => Surveys.getNodeDefByUuid({ survey, uuid }).props.name).sort()
}

describe('NodeDefExpressionEvaluator.findReferencedNodeDefUuids', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      user,
      entityDef('cluster', integerDef('cluster_id').key(), integerDef('plot_id'), integerDef('plot_calc'))
    ).build()
  }, 10000)

  test('valid expression', async () => {
    expect(await findReferencedNames('cluster_id + plot_id')).toEqual(['cluster_id', 'plot_id'])
  })

  test('logical operators: node defs referenced in the right operand are found too', async () => {
    expect(await findReferencedNames('false && plot_id > 0')).toEqual(['plot_id'])
    expect(await findReferencedNames('cluster_id || plot_id')).toEqual(['cluster_id', 'plot_id'])
  })

  test('evaluation error: the node defs referenced before the error are kept', async () => {
    expect(await findReferencedNames('cluster_id + not_existing_attribute')).toEqual(['cluster_id'])
  })
})
