import { describe, test, expect, beforeAll } from '@jest/globals'

import { SurveyBuilder, SurveyObjectBuilders } from '../../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../../tests/builder/recordBuilder'

const { category, categoryItem, codeDef, entityDef, integerDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

import { RecordNodesUpdater } from '../recordNodesUpdater'
import { createTestAdminUser } from '../../tests/data'
import { TestUtils } from '../../tests/testUtils'
import { ArenaUser } from '../../auth'
import { Records } from './../records'
import { Surveys } from '../../survey'
import { ArenaCategoryItem, CategoryItemFactory } from '../../category'
import { ArenaCategoryItemProvider } from '../../nodeDefExpressionEvaluator/categoryItemProvider'
import { ExtraPropDataType } from '../../extraProp'
import { RecordNodeValues } from '../../node/nodeValues'

let user: ArenaUser

describe('Record nodes updater - dependent code attributes', () => {
  beforeAll(async () => {
    user = createTestAdminUser()
  }, 10000)

  test('Dependent code attributes of a cleared attribute whose applicability changed are cleared too', async () => {
    const categoryName = 'hierarchical_category'
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        codeDef('code_1', categoryName),
        codeDef('code_2', categoryName).parentCodeAttribute('code_1').applyIf("code_1 == '1'"),
        codeDef('code_3', categoryName).parentCodeAttribute('code_2')
      )
    )
      .categories(
        category(categoryName)
          .levels('level_1', 'level_2', 'level_3')
          .items(categoryItem('1').items(categoryItem('1a').items(categoryItem('1a1'))), categoryItem('2'))
      )
      .build()
    const getItemUuid = (...codePaths: string[]) => TestUtils.getCategoryItem({ survey, categoryName, codePaths }).uuid

    const record = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('code_1', { itemUuid: getItemUuid('1') }),
        attribute('code_2', { itemUuid: getItemUuid('1', '1a') }),
        attribute('code_3', { itemUuid: getItemUuid('1', '1a', '1a1') })
      )
    ).build()

    const sourceNode = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.code_1' })
    const sourceNodeUpdated = { ...sourceNode, value: RecordNodeValues.newCodeValue({ itemUuid: getItemUuid('2') }) }
    const updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: Records.addNode(sourceNodeUpdated)(record),
      nodes: { [sourceNode.uuid]: sourceNodeUpdated },
    })

    for (const name of ['code_2', 'code_3']) {
      const node = TestUtils.getNodeByPath({ survey, record: updateResult.record, path: `root_entity.${name}` })
      expect(node.value).toBeNull()
    }
  })

  test('Dependent code attributes value reset', async () => {
    const categoryName = 'hierarchical_category'

    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        codeDef('parent_code', 'hierarchical_category'),
        codeDef('dependent_code', 'hierarchical_category').parentCodeAttribute('parent_code')
      )
    )
      .categories(
        category(categoryName)
          .levels('level_1', 'level_2')
          .items(
            categoryItem('1').items(categoryItem('1a')),
            categoryItem('2').items(categoryItem('2a'), categoryItem('2b'), categoryItem('2c')),
            categoryItem('3').items(categoryItem('3a'))
          )
      )
      .build()

    const item1a = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['1', '1a'] })

    const record = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('parent_code', '1'),
        attribute('dependent_code', { itemUuid: item1a.uuid })
      )
    ).build()

    // check initial value of dependent node
    const dependentNodePath = 'root_entity.dependent_code'
    const dependentNode = TestUtils.getNodeByPath({
      survey,
      record,
      path: dependentNodePath,
    })
    expect(dependentNode).not.toBeNull()
    expect(dependentNode.value).toEqual({ itemUuid: item1a.uuid })

    // update source node value to a different top-level item, invalidating the dependent's current item
    const item2 = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['2'] })
    const nodeToUpdate = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.parent_code' })
    const nodeUpdated = { ...nodeToUpdate, value: RecordNodeValues.newCodeValue({ itemUuid: item2.uuid }) }
    const recordUpdated = Records.addNode(nodeUpdated)(record)

    const updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordUpdated,
      nodes: { [nodeToUpdate.uuid]: nodeUpdated },
      dateModified: '2100-01-01T00:00:00.000Z',
    })
    expect(updateResult).not.toBeNull()

    // check nodes being updated (root entity updated in its date modified)
    expect(
      Object.values(updateResult.nodes)
        .map((updatedNode) => Surveys.getNodeDefByUuid({ survey, uuid: updatedNode.nodeDefUuid }).props.name)
        .sort()
    ).toEqual(['dependent_code', 'parent_code', 'root_entity'])

    // check that dependent node value has been reset
    const dependentNodeUpdated = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: dependentNodePath,
    })
    expect(dependentNodeUpdated).not.toBeNull()
    expect(dependentNodeUpdated.value).toBeNull()
    expect(updateResult.clearedDefUuids).toEqual(new Set([dependentNodeUpdated.nodeDefUuid]))
  })

  test('Dependent code attribute value preserved when parent node is revisited without an actual value change', async () => {
    // Reproduces publish-time record checks, which can re-visit every node of a node def whose
    // definition changed (e.g. only its validations) without any of its nodes' values actually changing.
    const categoryName = 'hierarchical_category'

    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        codeDef('parent_code', 'hierarchical_category'),
        codeDef('dependent_code', 'hierarchical_category').parentCodeAttribute('parent_code')
      )
    )
      .categories(
        category(categoryName)
          .levels('level_1', 'level_2')
          .items(
            categoryItem('1').items(categoryItem('1a')),
            categoryItem('2').items(categoryItem('2a'), categoryItem('2b'), categoryItem('2c'))
          )
      )
      .build()

    const item1a = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['1', '1a'] })

    const record = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('parent_code', '1'),
        attribute('dependent_code', { itemUuid: item1a.uuid })
      )
    ).build()

    const dependentNodePath = 'root_entity.dependent_code'

    // re-visit the parent node without changing its value (its node def changed, not this node's value)
    const nodeToRevisit = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.parent_code' })
    const nodeRevisited = { ...nodeToRevisit }

    const updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record,
      nodes: { [nodeRevisited.uuid]: nodeRevisited },
    })
    expect(updateResult).not.toBeNull()
    expect(updateResult.clearedDefUuids.size).toBe(0)

    const dependentNodeAfter = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: dependentNodePath,
    })
    expect(dependentNodeAfter).not.toBeNull()
    expect(dependentNodeAfter.value).toEqual({ itemUuid: item1a.uuid })
  })

  test('Dependent code attribute belonging to a "big" category (not in the survey ref data index) is validated through the categoryItemProvider', async () => {
    const categoryName = 'hierarchical_category'

    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        codeDef('parent_code', 'hierarchical_category'),
        codeDef('dependent_code', 'hierarchical_category').parentCodeAttribute('parent_code')
      )
    )
      .categories(
        category(categoryName)
          .levels('level_1', 'level_2')
          .items(categoryItem('1').items(categoryItem('1a')), categoryItem('2').items(categoryItem('2a')))
      )
      .build()

    const item1 = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['1'] })
    const item2 = TestUtils.getCategoryItem({ survey, categoryName, codePaths: ['2'] })
    const categoryUuid = Surveys.getCategoryByName({ survey, categoryName })!.uuid
    const dependentDef = Surveys.getNodeDefByName({ survey, name: 'dependent_code' })

    // A "big" category item that only the categoryItemProvider knows about (e.g. loaded from an
    // external reference data source) - deliberately not part of the survey's own ref data index, so
    // Surveys.getCategoryItemByUuid alone cannot resolve it.
    const bigItem: ArenaCategoryItem = CategoryItemFactory.createInstance({
      levelUuid: item1.levelUuid!,
      parentUuid: item1.uuid,
      props: { code: '1z' },
    })
    const categoryItemProvider: ArenaCategoryItemProvider = {
      getItemByCodePaths: async () => undefined,
      getItems: async () => [],
      getItemByUuid: async ({ categoryUuid: categoryUuidParam, itemUuid }) =>
        categoryUuidParam === categoryUuid && itemUuid === bigItem.uuid ? bigItem : undefined,
    }

    const record = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('parent_code', '1'),
        attribute('dependent_code', { itemUuid: bigItem.uuid })
      )
    ).build()

    const dependentNodePath = 'root_entity.dependent_code'

    // Phase 1: parent node revisited without an actual value change - the big item is still a valid
    // child of item1, but only the categoryItemProvider can confirm that. Should NOT be cleared.
    const nodeToRevisit = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.parent_code' })
    const revisitResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record,
      nodes: { [nodeToRevisit.uuid]: { ...nodeToRevisit } },
      categoryItemProvider,
    })
    expect(revisitResult.clearedDefUuids.size).toBe(0)
    const dependentNodeAfterRevisit = TestUtils.getNodeByPath({
      survey,
      record: revisitResult.record,
      path: dependentNodePath,
    })
    expect(dependentNodeAfterRevisit.value).toEqual({ itemUuid: bigItem.uuid })

    // Phase 2: parent value genuinely changes to a different top-level item - the big item (a child of
    // item1) is no longer valid under item2, and the categoryItemProvider is what makes that detectable.
    const nodeUpdated = { ...nodeToRevisit, value: RecordNodeValues.newCodeValue({ itemUuid: item2.uuid }) }
    const recordUpdated = Records.addNode(nodeUpdated)(revisitResult.record)
    const updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordUpdated,
      nodes: { [nodeUpdated.uuid]: nodeUpdated },
      categoryItemProvider,
    })
    expect(updateResult.clearedDefUuids).toEqual(new Set([dependentDef!.uuid]))
    const dependentNodeAfterChange = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: dependentNodePath,
    })
    expect(dependentNodeAfterChange.value).toBeNull()
  })

  test('Hierarchical read-only code attributes evaluation', async () => {
    const categoryName = 'admin_unit'

    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        codeDef('identifier', 'sampling_point_data').key(),
        codeDef('region', categoryName)
          .readOnly()
          .defaultValue(`categoryItemProp('sampling_point_data', 'region_code', identifier)`),
        codeDef('province', categoryName)
          .parentCodeAttribute('region')
          .readOnly()
          .defaultValue(`categoryItemProp('sampling_point_data', 'province_code', identifier)`),
        codeDef('city', categoryName)
          .parentCodeAttribute('province')
          .readOnly()
          .defaultValue(`categoryItemProp('sampling_point_data', 'city_code', identifier)`)
      )
    )
      .categories(
        category('sampling_point_data')
          .levels('cluster')
          .extraProps({
            location: { key: 'location', dataType: ExtraPropDataType.geometryPoint },
            region_code: { key: 'region_code', dataType: ExtraPropDataType.text },
            province_code: { key: 'province_code', dataType: ExtraPropDataType.text },
            city_code: { key: 'city_code', dataType: ExtraPropDataType.text },
          })
          .items(
            categoryItem('11').extra({
              location: 'SRID=EPSG:4326;POINT(12.89463 42.00048)',
              region_code: '2',
              province_code: '2_b',
              city_code: '2_b_2',
            }),
            categoryItem('12').extra({
              location: 'SRID=EPSG:4326;POINT(12.99463 42.00048)',
              region_code: '3',
              province_code: '3_a',
              city_code: '3_a_1',
            }),
            categoryItem('13').extra({ location: 'SRID=EPSG:4326;POINT(13.09463 42.00048)' })
          ),
        category(categoryName)
          .levels('level_1', 'level_2', 'level_3')
          .items(
            categoryItem('1').items(categoryItem('1_a')),
            categoryItem('2').items(
              categoryItem('2_a').items(categoryItem('2_a_1'), categoryItem('2_a_2'), categoryItem('2_a_3')),
              categoryItem('2_b').items(categoryItem('2_b_1'), categoryItem('2_b_2')),
              categoryItem('2_c').items(
                categoryItem('2_c_1'),
                categoryItem('2_c_2'),
                categoryItem('2_c_3'),
                categoryItem('2_c_4')
              )
            ),
            categoryItem('3').items(
              categoryItem('3_a').items(categoryItem('3_a_1'), categoryItem('3_a_2')),
              categoryItem('3_b').items(categoryItem('3_b_1'), categoryItem('3_b_2'))
            )
          )
      )
      .build()

    let record = new RecordBuilder(
      user,
      survey,
      entity('root_entity', attribute('identifier'), attribute('region'), attribute('province'), attribute('city'))
    ).build()

    const getItemUuid = (categoryName: string, codePaths: string[]): string => {
      const category = Surveys.getCategoryByName({ survey, categoryName })
      const item = Surveys.getCategoryItemByCodePaths({ survey, categoryUuid: category!.uuid, codePaths })
      return item!.uuid
    }
    const expectCodeToBe = (params: { path: string; itemCodes: string[] }) => {
      const { path, itemCodes } = params
      const codeAttr = TestUtils.getNodeByPath({ survey, record, path })
      expect(codeAttr).not.toBeNull()
      const itemUuid = getItemUuid(categoryName, itemCodes)
      expect(codeAttr.value.itemUuid).toBe(itemUuid)
    }
    const updateSourceValue = async (value: string) => {
      const nodeToUpdate = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.identifier' })

      const samplingPointDataItemUuid = getItemUuid('sampling_point_data', [value])
      const nodeUpdated = {
        ...nodeToUpdate,
        value: RecordNodeValues.newCodeValue({ itemUuid: samplingPointDataItemUuid }),
      }
      const recordUpdated = Records.addNode(nodeUpdated)(record)

      const updateResult = await RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: recordUpdated,
        nodes: { [nodeToUpdate.uuid]: nodeUpdated },
      })
      expect(updateResult).not.toBeNull()
      expect(updateResult.clearedDefUuids.size).toBe(0)

      record = updateResult.record
    }

    await updateSourceValue('11')
    expectCodeToBe({ path: 'root_entity.region', itemCodes: ['2'] })
    expectCodeToBe({ path: 'root_entity.province', itemCodes: ['2', '2_b'] })
    expectCodeToBe({ path: 'root_entity.city', itemCodes: ['2', '2_b', '2_b_2'] })

    await updateSourceValue('12')
    expectCodeToBe({ path: 'root_entity.region', itemCodes: ['3'] })
    expectCodeToBe({ path: 'root_entity.province', itemCodes: ['3', '3_a'] })
    expectCodeToBe({ path: 'root_entity.city', itemCodes: ['3', '3_a', '3_a_1'] })
  })
})
