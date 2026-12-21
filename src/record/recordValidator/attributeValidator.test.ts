import { describe, test, expect, beforeAll } from '@jest/globals'

import { SurveyBuilder, SurveyObjectBuilders } from '../../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../../tests/builder/recordBuilder'
import { createTestAdminUser } from '../../tests/data'
import { TestUtils } from '../../tests/testUtils'
import { ArenaUser } from '../../auth'
import { ArenaCategoryItem, CategoryItemFactory } from '../../category'
import { ArenaCategoryItemProvider } from '../../nodeDefExpressionEvaluator/categoryItemProvider'
import { ExtraPropDataType } from '../../extraProp'
import { LanguageCode } from '../../language'
import { Surveys } from '../../survey'
import { Validations, ValidationSeverity } from '../../validation'
import { RecordValidations } from '../recordValidations'
import { RecordValidator } from './index'

const { category, categoryItem, codeDef, entityDef, integerDef, textDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

let user: ArenaUser

describe('Attribute validator - validation expressions', () => {
  beforeAll(async () => {
    user = createTestAdminUser()
  }, 10000)

  test('categoryItemProp on an item of a "big" category (not in the survey ref data index) uses the categoryItemProvider', async () => {
    const categoryName = 'sampling_point'

    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'plot',
        codeDef('plot_id', categoryName)
          .key()
          .validationExpressions(`categoryItemProp('${categoryName}', 'lot', this) == contract_lot`),
        textDef('contract_lot')
      )
    )
      .categories(
        category(categoryName)
          .extraProps({ lot: { key: 'lot', dataType: ExtraPropDataType.text } })
          .items(categoryItem('1').extra({ lot: '4' }))
      )
      .build()

    const categoryUuid = Surveys.getCategoryByName({ survey, categoryName })!.uuid
    const item1 = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['1'] })

    // item known only by the categoryItemProvider (e.g. fetched from the DB)
    const bigItem: ArenaCategoryItem = CategoryItemFactory.createInstance({
      levelUuid: item1.levelUuid!,
      props: { code: '2', extra: { lot: '5' } },
    })
    const categoryItemProvider: ArenaCategoryItemProvider = {
      getItemByCodePaths: async ({ categoryUuid: categoryUuidParam, codePaths }) =>
        categoryUuidParam === categoryUuid && codePaths.join() === '2' ? bigItem : undefined,
      getItems: async () => [],
      getItemByUuid: async ({ itemUuid }) => (itemUuid === bigItem.uuid ? bigItem : undefined),
    }

    const record = new RecordBuilder(
      user,
      survey,
      entity('plot', attribute('plot_id', { itemUuid: bigItem.uuid }), attribute('contract_lot', '5'))
    ).build()

    const plotIdNode = TestUtils.getNodeByPath({ survey, record, path: 'plot.plot_id' })
    // ref data attached to the node, as when the record is fetched from the DB
    plotIdNode.refData = { categoryItem: bigItem }

    const validation = await RecordValidator.validateNodes({
      user,
      survey,
      record,
      nodes: { [plotIdNode.uuid]: plotIdNode },
      categoryItemProvider,
    })
    const plotIdValidation = RecordValidations.getValidationNode({ nodeUuid: plotIdNode.uuid })(validation)
    expect(Validations.isValid(plotIdValidation)).toBe(true)
  })

  test('validation expressions are evaluated with all the evaluation params (e.g. lang)', async () => {
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'plot',
        integerDef('plot_id').key(),
        integerDef('trees').validationExpressions(`numberToWords(this) == 'dix'`)
      )
    ).build()

    const record = new RecordBuilder(
      user,
      survey,
      entity('plot', attribute('plot_id', 1), attribute('trees', 10))
    ).build()
    const treesNode = TestUtils.getNodeByPath({ survey, record, path: 'plot.trees' })

    const validateTrees = async (lang: LanguageCode) => {
      const validation = await RecordValidator.validateNodes({
        user,
        survey,
        record,
        nodes: { [treesNode.uuid]: treesNode },
        lang,
      })
      return Validations.isValid(RecordValidations.getValidationNode({ nodeUuid: treesNode.uuid })(validation))
    }
    expect(await validateTrees(LanguageCode.fr)).toBe(true)
    expect(await validateTrees(LanguageCode.en)).toBe(false)
  })

  test('a failed error validation is reported even when a warning validation fails first', async () => {
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'plot',
        integerDef('plot_id').key(),
        integerDef('dbh').validationExpressions(
          { uuid: 'w', expression: 'dbh < 10', severity: ValidationSeverity.warning },
          { uuid: 'e', expression: 'dbh < 100', severity: ValidationSeverity.error }
        )
      )
    ).build()

    const record = new RecordBuilder(
      user,
      survey,
      entity('plot', attribute('plot_id', 1), attribute('dbh', 500))
    ).build()
    const dbhNode = TestUtils.getNodeByPath({ survey, record, path: 'plot.dbh' })

    const validation = await RecordValidator.validateNodes({
      user,
      survey,
      record,
      nodes: { [dbhNode.uuid]: dbhNode },
    })
    const dbhValidation = RecordValidations.getValidationNode({ nodeUuid: dbhNode.uuid })(validation)
    const valueValidation = Validations.getFieldValidation('value')(dbhValidation)
    expect(valueValidation.errors?.[0]?.messages?.en).toBe('dbh < 100')
    expect(valueValidation.warnings ?? []).toHaveLength(0)
  })

  describe('custom validation messages', () => {
    const validateTrees = async (messages: { [lang: string]: string }) => {
      const survey = await new SurveyBuilder(
        user,
        entityDef(
          'plot',
          integerDef('plot_id').key(),
          integerDef('trees').validationExpressions({ uuid: 'expr', expression: 'this < 10', messages })
        )
      ).build()
      survey.props.languages = [LanguageCode.en, LanguageCode.fr, LanguageCode.es]

      const record = new RecordBuilder(
        user,
        survey,
        entity('plot', attribute('plot_id', 1), attribute('trees', 10))
      ).build()
      const treesNode = TestUtils.getNodeByPath({ survey, record, path: 'plot.trees' })

      const validation = await RecordValidator.validateNodes({
        user,
        survey,
        record,
        nodes: { [treesNode.uuid]: treesNode },
      })
      const treesValidation = RecordValidations.getValidationNode({ nodeUuid: treesNode.uuid })(validation)
      return Validations.getFieldValidation('value')(treesValidation).errors?.[0]?.messages
    }

    test('message missing in a language falls back to the one in the default language', async () => {
      const messages = await validateTrees({ en: 'Too many trees', fr: 'Trop d’arbres' })
      expect(messages).toEqual({ en: 'Too many trees', fr: 'Trop d’arbres', es: 'Too many trees' })
    })

    test('message missing in the default language falls back to the expression', async () => {
      const messages = await validateTrees({ fr: 'Trop d’arbres' })
      expect(messages).toEqual({ en: 'this < 10', fr: 'Trop d’arbres', es: 'this < 10' })
    })
  })
})
