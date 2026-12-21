import { describe, test, expect, beforeAll, jest } from '@jest/globals'

import { RecordNodeValues } from '../../node'
import { ArenaSurvey, Surveys } from '../../survey'
import { RecordBuilder, RecordNodeBuilders } from '../../tests/builder/recordBuilder'
import { SurveyBuilder, SurveyObjectBuilders } from '../../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../../tests/data'
import { TestUtils } from '../../tests/testUtils'
import { Validations } from '../../validation'
import { AttributeUniqueValidator, createUniqueAttributesCache } from './attributeUniqueValidator'
import { RecordValidator } from './index'

const { entityDef, integerDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

const user = createTestAdminUser()
let survey: ArenaSurvey

const buildRecord = (plotNumValues: (number | null)[]) =>
  new RecordBuilder(
    user,
    survey,
    entity(
      'cluster',
      attribute('cluster_id', 1),
      ...plotNumValues.map((value) => entity('plot', attribute('plot_num', value)))
    )
  ).build()

const validatePlotNum = async (plotNumValues: (number | null)[]) => {
  const record = buildRecord(plotNumValues)
  const nodeDef = Surveys.getNodeDefByName({ survey, name: 'plot_num' })
  const node = TestUtils.getNodeByPath({ survey, record, path: 'cluster.plot[0].plot_num' })
  return AttributeUniqueValidator.validateAttributeUnique({ survey, record, nodeDef })('value', node)
}

describe('AttributeUniqueValidator', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      user,
      entityDef('cluster', integerDef('cluster_id').key(), entityDef('plot', integerDef('plot_num')).multiple())
    ).build()
    const plotNumDef = Surveys.getNodeDefByName({ survey, name: 'plot_num' })
    plotNumDef.propsAdvanced = { ...plotNumDef.propsAdvanced, validations: { unique: true } }
  })

  test('duplicate values are not valid', async () => {
    const result = await validatePlotNum([1, 1])
    expect(result.valid).toBe(false)
    expect(result.key).toBe('record.attribute.uniqueDuplicate')
  })

  test('different values are valid', async () => {
    const result = await validatePlotNum([1, 2])
    expect(result.valid).toBe(true)
  })

  test('blank values are not considered duplicates', async () => {
    const result = await validatePlotNum([null, null])
    expect(result.valid).toBe(true)
  })
  test('validating the record with the cache gives the same result without comparing every value with all the siblings', async () => {
    const plotsCount = 200
    // duplicates: plot[i] and plot[i + 100] (i > 0); blank values in plot[0] and plot[100]
    const plotNumValues = Array.from({ length: plotsCount }, (_p, index) => (index % 100 === 0 ? null : index % 100))
    const record = buildRecord(plotNumValues)
    const nodeDef = Surveys.getNodeDefByName({ survey, name: 'plot_num' })
    const plotNumNodes = plotNumValues.map((_value, index) =>
      TestUtils.getNodeByPath({ survey, record, path: `cluster.plot[${index}].plot_num` })
    )
    const isValueEqualSpy = jest.spyOn(RecordNodeValues, 'isValueEqual')
    try {
      const validation = await RecordValidator.validateRecord({ user, survey, record })
      const plotNumValidValues = plotNumNodes.map((node) => Validations.getFieldValidation(node.uuid)(validation).valid)
      expect(plotNumValidValues).toEqual(plotNumValues.map((value) => value === null))
      // unique check comparisons: 39800 when comparing every value with all the sibling values
      const uniqueCheckComparisons = isValueEqualSpy.mock.calls.filter(
        ([params]) => params.nodeDef.uuid === nodeDef.uuid && !params.parentNode
      )
      expect(uniqueCheckComparisons.length).toBeLessThanOrEqual(plotsCount)
    } finally {
      isValueEqualSpy.mockRestore()
    }

    // same result with and without the cache
    const uniqueAttributesCache = createUniqueAttributesCache()
    for (const node of plotNumNodes) {
      const resultWithoutCache = await AttributeUniqueValidator.validateAttributeUnique({ survey, record, nodeDef })(
        'value',
        node
      )
      const resultWithCache = await AttributeUniqueValidator.validateAttributeUnique({
        survey,
        record,
        nodeDef,
        uniqueAttributesCache,
      })('value', node)
      expect(resultWithCache).toEqual(resultWithoutCache)
    }
  })
})
