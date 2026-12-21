import { describe, test, expect, jest } from '@jest/globals'

import { ArenaSurvey, Surveys } from '../survey'

import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../tests/builder/recordBuilder'
import { createTestAdminUser } from '../tests/data'
import { TestUtils } from '../tests/testUtils'

const { category, categoryItem, codeDef, entityDef, integerDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

import { ArenaRecord } from './record'
import { RecordFixer } from './recordFixer'
import { Records } from './records'
import { RecordUpdater } from './recordUpdater'
import { RecordNodes } from '../node'
import * as RecordUpdaterFunctions from './_records/recordUpdater'

const user = createTestAdminUser()
let survey: ArenaSurvey
let record: ArenaRecord

const deleteNodeDef = (params: { survey: ArenaSurvey; parentUuid: string; uuid: string }) => {
  const { survey, parentUuid, uuid } = params
  delete survey.nodeDefs?.[uuid]
  delete survey.nodeDefsIndex?.childDefUuidPresenceByParentUuid?.[parentUuid]?.[uuid]
}

describe('Record fixer', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        integerDef('cluster_attr').applyIf('cluster_id > 10'),
        entityDef('plot', integerDef('plot_id').key(), integerDef('plot_attr')).multiple()
      )
    ).build()

    record = new RecordBuilder(
      user,
      survey,
      entity(
        'cluster',
        attribute('cluster_id', 5),
        attribute('cluster_attr', 100),
        entity('plot', attribute('plot_id', 1), attribute('plot_attr', 10)),
        entity('plot', attribute('plot_id', 2), attribute('plot_attr', 20)),
        entity('plot', attribute('plot_id', 3), attribute('plot_attr', 30))
      )
    ).build()
  }, 10000)

  test('node definition removed => record nodes removed', async () => {
    // prepare record: update cluster_id = 6 => cluster_attr not applicable
    const clusterIdAttr = TestUtils.getNodeByPath({ survey, record, path: 'cluster.cluster_id' })
    const { record: recordUpdated } = await RecordUpdater.updateAttributeValue({
      user,
      survey,
      record,
      attributeUuid: clusterIdAttr.uuid,
      value: 6,
    })
    record = recordUpdated

    const rootDef = Surveys.getNodeDefRoot({ survey })
    const clusterAttrDef = Surveys.getNodeDefByName({ survey, name: 'cluster_attr' })
    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    const plotAttrDef = Surveys.getNodeDefByName({ survey, name: 'plot_attr' })
    const clusterAttrDefUuid = clusterAttrDef.uuid
    const plotAttrDefUuid = plotAttrDef.uuid

    let rootNode = Records.getRoot(record)!
    expect(RecordNodes.isChildApplicable(rootNode, clusterAttrDefUuid)).toBeFalsy()

    // delete cluster_attr def and plot_attr
    deleteNodeDef({ survey, parentUuid: rootDef.uuid, uuid: clusterAttrDefUuid })
    deleteNodeDef({ survey, parentUuid: plotDef.uuid, uuid: plotAttrDefUuid })

    // fix record
    const fixResult = RecordFixer.fixRecord({ survey, record })
    expect(Object.values(fixResult.nodesDeleted)).toHaveLength(4)
    record = fixResult.record

    // test nodes deleted from record
    const clusterAttr = TestUtils.findNodeByPath({ survey, record, path: 'cluster.cluster_attr' })
    expect(clusterAttr).toBeUndefined()
    const plotAttr1 = TestUtils.findNodeByPath({ survey, record, path: 'cluster.plot[0].plot_attr' })
    expect(plotAttr1).toBeUndefined()

    // test applicability cleared (applicable = true by default)
    rootNode = Records.getRoot(record)!
    expect(RecordNodes.isChildApplicable(rootNode, clusterAttrDefUuid)).toBeTruthy()
  })

  test('fixCodeAttribute: missing hierarchical code node inserted with correct hCode', async () => {
    const categoryName = 'admin_unit'

    const surveyWithCode = await new SurveyBuilder(
      user,
      entityDef(
        'root',
        integerDef('id').key(),
        codeDef('region', categoryName),
        codeDef('province', categoryName).parentCodeAttribute('region')
      )
    )
      .categories(
        category(categoryName)
          .levels('level_1', 'level_2')
          .items(categoryItem('1').items(categoryItem('1a'), categoryItem('1b')))
      )
      .build()

    // Build record - province node will have hCode populated by attributeBuilder
    const province1aItem = TestUtils.getCategoryItem({
      survey: surveyWithCode,
      categoryName,
      codePaths: ['1', '1a'],
    })
    const builtRecord = new RecordBuilder(
      user,
      surveyWithCode,
      entity(
        'root',
        attribute('id', 1),
        attribute('region', '1'),
        attribute('province', { itemUuid: province1aItem.uuid })
      )
    ).build()

    // Grab the region node uuid (the parent code attribute)
    const regionNode = TestUtils.getNodeByPath({ survey: surveyWithCode, record: builtRecord, path: 'root.region' })

    // Delete the province node properly (including index) so insertMissingSingleNodes will recreate it
    const provinceDef = Surveys.getNodeDefByName({ survey: surveyWithCode, name: 'province' })
    const [provinceNode] = Records.getNodesByDefUuid(provinceDef.uuid)(builtRecord)
    const { record: recordWithoutProvince } = Records.removeNodes([provinceNode.uuid])(builtRecord)

    const fixResult = RecordFixer.insertMissingSingleNodes({
      survey: surveyWithCode,
      record: recordWithoutProvince,
      sideEffect: false,
    })

    const [reinsertedProvince] = Records.getNodesByDefUuid(provinceDef.uuid)(fixResult.record)
    expect(reinsertedProvince).toBeDefined()
    expect(reinsertedProvince.meta?.hCode).toEqual([regionNode.uuid])
  })

  test('entity definition removed => descendant nodes removed too', async () => {
    const surveyToFix = await new SurveyBuilder(
      user,
      entityDef('cluster', integerDef('cluster_id').key(), entityDef('plot', integerDef('plot_id').key()).multiple())
    ).build()

    const recordToFix = new RecordBuilder(
      user,
      surveyToFix,
      entity(
        'cluster',
        attribute('cluster_id', 1),
        entity('plot', attribute('plot_id', 1)),
        entity('plot', attribute('plot_id', 2))
      )
    ).build()

    const rootDef = Surveys.getNodeDefRoot({ survey: surveyToFix })
    const plotDef = Surveys.getNodeDefByName({ survey: surveyToFix, name: 'plot' })
    const plotIdDef = Surveys.getNodeDefByName({ survey: surveyToFix, name: 'plot_id' })
    // delete only the plot entity def: plot_id def still exists
    deleteNodeDef({ survey: surveyToFix, parentUuid: rootDef.uuid, uuid: plotDef.uuid })

    const fixResult = RecordFixer.fixRecord({ survey: surveyToFix, record: recordToFix })

    expect(Object.values(fixResult.nodesDeleted)).toHaveLength(4)
    expect(Records.getNodesByDefUuid(plotDef.uuid)(fixResult.record)).toHaveLength(0)
    expect(Records.getNodesByDefUuid(plotIdDef.uuid)(fixResult.record)).toHaveLength(0)
    const plotIdNodes = Object.values(fixResult.record.nodes ?? {}).filter(
      (node) => node.nodeDefUuid === plotIdDef.uuid
    )
    expect(plotIdNodes).toHaveLength(0)
  })

  test('insertMissingSingleNodes: missing nodes of the same node def added to the record at once', async () => {
    const surveyToFix = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        entityDef('plot', integerDef('plot_id').key(), integerDef('plot_attr')).multiple()
      )
    ).build()
    const recordToFix = new RecordBuilder(
      user,
      surveyToFix,
      entity(
        'cluster',
        attribute('cluster_id', 1),
        entity('plot', attribute('plot_id', 1), attribute('plot_attr', 10)),
        entity('plot', attribute('plot_id', 2), attribute('plot_attr', 20)),
        entity('plot', attribute('plot_id', 3), attribute('plot_attr', 30))
      )
    ).build()
    const plotAttrDef = Surveys.getNodeDefByName({ survey: surveyToFix, name: 'plot_attr' })
    const plotAttrNodes = Records.getNodesByDefUuid(plotAttrDef.uuid)(recordToFix)
    const { record: recordWithoutPlotAttrs } = Records.removeNodes(plotAttrNodes.map((node) => node.uuid))(recordToFix)

    const addNodesSpy = jest.spyOn(RecordUpdaterFunctions, 'addNodes')
    try {
      const fixResult = RecordFixer.insertMissingSingleNodes({
        survey: surveyToFix,
        record: recordWithoutPlotAttrs,
        sideEffect: false,
      })

      expect(addNodesSpy).toHaveBeenCalledTimes(1)
      const plotAttrNodesInserted = Records.getNodesByDefUuid(plotAttrDef.uuid)(fixResult.record)
      expect(plotAttrNodesInserted).toHaveLength(3)
      expect(Object.keys(fixResult.nodes).sort()).toEqual(plotAttrNodesInserted.map((node) => node.uuid).sort())
      for (const node of plotAttrNodesInserted) {
        expect(
          Records.getChildren(Records.getParent(node)(fixResult.record)!, plotAttrDef.uuid)(fixResult.record)
        ).toEqual([node])
      }
    } finally {
      addNodesSpy.mockRestore()
    }
  })
})
