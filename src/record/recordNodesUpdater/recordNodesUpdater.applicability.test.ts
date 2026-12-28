import { describe, test, expect, beforeAll, jest } from '@jest/globals'

import { SurveyBuilder, SurveyObjectBuilders } from '../../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../../tests/builder/recordBuilder'

const { entityDef, integerDef, textDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

import { RecordNodesUpdater } from '.'
import { createTestAdminUser } from '../../tests/data'
import { TestUtils } from '../../tests/testUtils'
import { ArenaUser } from '../../auth'
import { Records } from '../records'
import { ArenaSurvey, Surveys } from '../../survey'
import { ArenaRecord } from '../record'
import { RecordNodes } from '../../node'
import { NodeDefExpressionFactory } from '../../nodeDef'
import { JavascriptExpressionEvaluator } from '../../expression'

let user: ArenaUser

describe('Record nodes updater - applicability', () => {
  beforeAll(async () => {
    user = createTestAdminUser()
  }, 10000)

  test('Applicability update', async () => {
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        integerDef('source_attribute'),
        integerDef('dependent_attribute').applyIf('source_attribute > 10')
      )
    ).build()

    let record = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('source_attribute', 20),
        attribute('dependent_attribute')
      )
    ).build()

    const rootNode = Records.getRoot(record)
    if (!rootNode) throw new Error('root node undefined')

    const updateSourceAndExpectDependentApplicabilityToBe = async (params: {
      sourceValue: any
      expectDependentUpdate: boolean
      expectedApplicability: boolean
    }): Promise<ArenaRecord> => {
      const { sourceValue, expectedApplicability, expectDependentUpdate } = params
      const nodeToUpdate = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.source_attribute' })

      const nodeUpdated = { ...nodeToUpdate, value: sourceValue }
      const recordUpdated = Records.addNode(nodeUpdated)(record)

      const updateResult = await RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: recordUpdated,
        nodes: { [nodeToUpdate.uuid]: nodeUpdated },
      })

      expect(updateResult).not.toBeNull()

      const dependentNode = TestUtils.getNodeByPath({
        survey,
        record: updateResult.record,
        path: 'root_entity.dependent_attribute',
      })

      if (expectDependentUpdate) {
        expect(
          Object.values(updateResult.nodes)
            .map((updatedNode) => Surveys.getNodeDefByUuid({ survey, uuid: updatedNode.nodeDefUuid }).props.name)
            .sort()
        ).toEqual(['dependent_attribute', 'root_entity', 'source_attribute'])
      }
      expect(Records.isNodeApplicable(dependentNode)(updateResult.record)).toBe(expectedApplicability)

      return updateResult.record
    }

    record = await updateSourceAndExpectDependentApplicabilityToBe({
      sourceValue: 30,
      expectDependentUpdate: false,
      expectedApplicability: true,
    })
    record = await updateSourceAndExpectDependentApplicabilityToBe({
      sourceValue: 1,
      expectDependentUpdate: true,
      expectedApplicability: false,
    })
    record = await updateSourceAndExpectDependentApplicabilityToBe({
      sourceValue: 9,
      expectDependentUpdate: false,
      expectedApplicability: false,
    })
    record = await updateSourceAndExpectDependentApplicabilityToBe({
      sourceValue: 21,
      expectDependentUpdate: true,
      expectedApplicability: true,
    })
  })

  test('Clear non-applicable values when node becomes non-applicable', async () => {
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        integerDef('source_attribute'),
        integerDef('dependent_attribute').applyIf('source_attribute > 10'),
        integerDef('dependent_attribute_read_only').readOnly().defaultValue('dependent_attribute + 1')
      )
    ).build()

    const recordBuilt = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('source_attribute', 20),
        attribute('dependent_attribute', 100),
        attribute('dependent_attribute_read_only', null)
      )
    ).build()
    // default values are not evaluated by the record builder: update the dependents of the attribute with a value
    const dependentNodeBuilt = TestUtils.getNodeByPath({
      survey,
      record: recordBuilt,
      path: 'root_entity.dependent_attribute',
    })
    const { record } = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordBuilt,
      nodes: { [dependentNodeBuilt.uuid]: dependentNodeBuilt },
    })

    // First verify the dependent attribute is applicable and has a value
    let dependentNode = TestUtils.getNodeByPath({
      survey,
      record,
      path: 'root_entity.dependent_attribute',
    })
    let dependentReadOnlyNode = TestUtils.getNodeByPath({
      survey,
      record,
      path: 'root_entity.dependent_attribute_read_only',
    })
    expect(Records.isNodeApplicable(dependentNode)(record)).toBe(true)
    expect(dependentNode.value).toBe(100)
    expect(dependentReadOnlyNode.value).toBe(101)

    // Update source attribute to make dependent non-applicable WITHOUT clearNonApplicableValues
    const nodeToUpdate = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.source_attribute' })
    const nodeUpdated = { ...nodeToUpdate, value: 5 }
    let recordUpdated = Records.addNode(nodeUpdated)(record)

    let updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordUpdated,
      nodes: { [nodeToUpdate.uuid]: nodeUpdated },
      clearNonApplicableValues: false, // explicitly set to false
    })

    dependentNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute',
    })
    dependentReadOnlyNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute_read_only',
    })
    expect(Records.isNodeApplicable(dependentNode)(updateResult.record)).toBe(false)
    expect(dependentNode.value).toBe(100) // Value should still be there
    expect(dependentReadOnlyNode.value).toBe(101)
    expect(updateResult.clearedDefUuids.size).toBe(0)

    // Now update with clearNonApplicableValues enabled
    recordUpdated = Records.addNode({ ...nodeToUpdate, value: 20 })(updateResult.record)
    updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordUpdated,
      nodes: { [nodeToUpdate.uuid]: { ...nodeToUpdate, value: 20 } },
      clearNonApplicableValues: false, // first make it applicable again
    })

    dependentNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute',
    })
    dependentReadOnlyNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute_read_only',
    })
    expect(Records.isNodeApplicable(dependentNode)(updateResult.record)).toBe(true)
    expect(dependentNode.value).toBe(100) // Value restored
    expect(dependentReadOnlyNode.value).toBe(101)
    expect(RecordNodes.isDefaultValueApplied(dependentReadOnlyNode)).toBe(true)

    // Now make it non-applicable WITH clearNonApplicableValues
    recordUpdated = Records.addNode({ ...nodeToUpdate, value: 5 })(updateResult.record)
    updateResult = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordUpdated,
      nodes: { [nodeToUpdate.uuid]: { ...nodeToUpdate, value: 5 } },
      clearNonApplicableValues: true, // Enable value clearing
    })

    dependentNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute',
    })
    dependentReadOnlyNode = TestUtils.getNodeByPath({
      survey,
      record: updateResult.record,
      path: 'root_entity.dependent_attribute_read_only',
    })
    expect(Records.isNodeApplicable(dependentNode)(updateResult.record)).toBe(false)
    expect(dependentNode.value).toBeNull() // Value should be cleared
    expect(dependentReadOnlyNode.value).toBeNull()
    expect(RecordNodes.isDefaultValueApplied(dependentReadOnlyNode)).toBe(false) // defaultValueApplied should be reset
    expect(updateResult.clearedDefUuids.has(dependentNode.nodeDefUuid)).toBe(true)
  })

  test('Entity becoming non applicable: only the dependents of the values changed are updated', async () => {
    const survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        integerDef('source_attribute'),
        integerDef('dbh_sum').readOnly().defaultValue('sum(plot.tree.dbh)'),
        integerDef('dbh_double_sum').readOnly().defaultValue('sum(plot.tree.dbh_double)'),
        entityDef(
          'plot',
          entityDef('tree', integerDef('dbh'), integerDef('dbh_double').readOnly().defaultValue('dbh * 2')).multiple()
        ).applyIf('source_attribute > 10')
      )
    ).build()

    const recordBuilt = new RecordBuilder(
      user,
      survey,
      entity(
        'root_entity',
        attribute('identifier', 10),
        attribute('source_attribute', 20),
        attribute('dbh_sum'),
        attribute('dbh_double_sum'),
        entity('plot', entity('tree', attribute('dbh', 10), attribute('dbh_double')))
      )
    ).build()
    // default values are not evaluated by the record builder: update the dependents of the attribute with a value
    const dbhNodeBuilt = TestUtils.getNodeByPath({ survey, record: recordBuilt, path: 'root_entity.plot.tree[0].dbh' })
    const { record } = await RecordNodesUpdater.updateNodesDependents({
      user,
      survey,
      record: recordBuilt,
      nodes: { [dbhNodeBuilt.uuid]: dbhNodeBuilt },
    })
    const getValue = (recordToRead: ArenaRecord, path: string) =>
      TestUtils.getNodeByPath({ survey, record: recordToRead, path }).value
    expect(getValue(record, 'root_entity.dbh_sum')).toBe(10)
    expect(getValue(record, 'root_entity.dbh_double_sum')).toBe(20)

    const sourceNode = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.source_attribute' })
    const sourceNodeUpdated = { ...sourceNode, value: 5 }
    const evaluateSpy = jest.spyOn(JavascriptExpressionEvaluator.prototype, 'evaluate')
    let updateResult
    try {
      updateResult = await RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: Records.addNode(sourceNodeUpdated)(record),
        nodes: { [sourceNode.uuid]: sourceNodeUpdated },
      })
      const evaluatedExpressions = new Set(evaluateSpy.mock.calls.map(([expression]) => expression))
      // dbh values not changed
      expect(evaluatedExpressions.has('sum(plot.tree.dbh)')).toBe(false)
      // dbh_double values reset
      expect(evaluatedExpressions.has('sum(plot.tree.dbh_double)')).toBe(true)
    } finally {
      evaluateSpy.mockRestore()
    }
    expect(getValue(updateResult.record, 'root_entity.plot.tree[0].dbh_double')).toBeNull()
    expect(getValue(updateResult.record, 'root_entity.dbh_sum')).toBe(10)
    expect(getValue(updateResult.record, 'root_entity.dbh_double_sum')).toBe(0)
  })

  describe('Attribute whose applicability and value depend on the same source', () => {
    const updateAndGetHeightApplicable = async (params: {
      survey: ArenaSurvey
      record: ArenaRecord
      population: string
      clearNonApplicableValues?: boolean
    }) => {
      const { survey, record: recordPrev, population, clearNonApplicableValues = false } = params
      const sourceNode = TestUtils.getNodeByPath({ survey, record: recordPrev, path: 'stem.population' })
      const sourceNodeUpdated = { ...sourceNode, value: population }
      const { record } = await RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: Records.addNode(sourceNodeUpdated)(recordPrev),
        nodes: { [sourceNode.uuid]: sourceNodeUpdated },
        clearNonApplicableValues,
      })
      const heightNode = TestUtils.getNodeByPath({ survey, record, path: 'stem.height' })
      return { record, heightApplicable: Records.isNodeApplicable(heightNode)(record) }
    }

    test.each([false, true])(
      'dependents of the default value applied or reset are updated (clearNonApplicableValues: %s)',
      async (clearNonApplicableValues) => {
        const survey = await new SurveyBuilder(
          user,
          entityDef(
            'stem',
            integerDef('identifier').key(),
            textDef('population'),
            textDef('subpopulation')
              .applyIf("population == 'live'")
              .defaultValues(
                NodeDefExpressionFactory.createInstance({ expression: "'standing'", applyIf: "population == 'live'" })
              ),
            integerDef('height').applyIf("subpopulation == 'standing'")
          )
        ).build()
        const recordBuilt = new RecordBuilder(
          user,
          survey,
          entity(
            'stem',
            attribute('identifier', 1),
            attribute('population'),
            attribute('subpopulation'),
            attribute('height')
          )
        ).build()

        // applicability is not evaluated by the record builder: evaluate it for all the nodes
        let { record } = await RecordNodesUpdater.updateNodesDependents({
          user,
          survey,
          record: recordBuilt,
          nodes: recordBuilt.nodes!,
        })

        for (const population of ['dead', 'live', 'dead', 'live']) {
          const result = await updateAndGetHeightApplicable({ survey, record, population, clearNonApplicableValues })
          record = result.record
          expect(result.heightApplicable).toBe(population === 'live')
        }
      }
    )

    test('dependents of a value cleared after its ancestor became applicable are updated', async () => {
      const survey = await new SurveyBuilder(
        user,
        entityDef(
          'stem',
          integerDef('identifier').key(),
          textDef('population'),
          entityDef('details', textDef('subpopulation').applyIf("population == 'dead'")).applyIf(
            "population == 'live'"
          ),
          integerDef('height').applyIf("details.subpopulation == 'standing'")
        )
      ).build()
      let record = new RecordBuilder(
        user,
        survey,
        entity(
          'stem',
          attribute('identifier', 1),
          attribute('population'),
          entity('details', attribute('subpopulation', 'standing')),
          attribute('height')
        )
      ).build()

      // value kept in the non applicable entity
      const resultDead = await updateAndGetHeightApplicable({ survey, record, population: 'dead' })
      record = resultDead.record
      expect(resultDead.heightApplicable).toBe(true)

      const resultLive = await updateAndGetHeightApplicable({
        survey,
        record,
        population: 'live',
        clearNonApplicableValues: true,
      })
      const subpopulationNode = TestUtils.getNodeByPath({
        survey,
        record: resultLive.record,
        path: 'stem.details.subpopulation',
      })
      expect(subpopulationNode.value).toBeNull()
      expect(resultLive.heightApplicable).toBe(false)
    })
  })

  describe('Multiple entity applicability', () => {
    let survey: Awaited<ReturnType<typeof SurveyBuilder.prototype.build>>

    beforeAll(async () => {
      survey = await new SurveyBuilder(
        user,
        entityDef(
          'root_entity',
          integerDef('identifier').key(),
          integerDef('source_attribute'),
          entityDef('dependent_entity', integerDef('entity_attr').key()).multiple().applyIf('source_attribute > 10')
        )
      ).build()
    })

    const makeSourceNonApplicable = async (record: ArenaRecord, clearNonApplicableValues = false) => {
      const sourceNode = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.source_attribute' })
      const sourceNodeUpdated = { ...sourceNode, value: 5 }
      return RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: Records.addNode(sourceNodeUpdated)(record),
        nodes: { [sourceNode.uuid]: sourceNodeUpdated },
        clearNonApplicableValues,
      })
    }

    const getDependentEntityNodes = (record: ArenaRecord) =>
      Records.getNodesByDefUuid(Surveys.getNodeDefByName({ survey, name: 'dependent_entity' }).uuid)(record)

    test('Empty multiple entity is deleted when becoming non-applicable', async () => {
      const record = new RecordBuilder(
        user,
        survey,
        entity(
          'root_entity',
          attribute('identifier', 1),
          attribute('source_attribute', 20),
          entity('dependent_entity', attribute('entity_attr', null))
        )
      ).build()

      const updateResult = await makeSourceNonApplicable(record, true)

      expect(getDependentEntityNodes(updateResult.record)).toHaveLength(0)
      expect(Object.keys(updateResult.nodesDeleted).length).toBeGreaterThan(0)
    })

    test('Non-empty multiple entity is preserved when becoming non-applicable (and clearNonApplicableValues is false)', async () => {
      const record = new RecordBuilder(
        user,
        survey,
        entity(
          'root_entity',
          attribute('identifier', 1),
          attribute('source_attribute', 20),
          entity('dependent_entity', attribute('entity_attr', 42))
        )
      ).build()

      const updateResult = await makeSourceNonApplicable(record, false)

      expect(getDependentEntityNodes(updateResult.record)).toHaveLength(1)
      expect(Object.keys(updateResult.nodesDeleted)).toHaveLength(0)
    })

    test('Non-empty multiple entity is deleted when becoming non-applicable (and clearNonApplicableValues is true)', async () => {
      const record = new RecordBuilder(
        user,
        survey,
        entity(
          'root_entity',
          attribute('identifier', 1),
          attribute('source_attribute', 20),
          entity('dependent_entity', attribute('entity_attr', 42))
        )
      ).build()

      const updateResult = await makeSourceNonApplicable(record, true)

      expect(getDependentEntityNodes(updateResult.record)).toHaveLength(0)
      expect(Object.keys(updateResult.nodesDeleted)).toHaveLength(2)
    })

    test('Auto-generates missing min-count entities when a multiple entity becomes applicable', async () => {
      const surveyWithAutoGeneration = await new SurveyBuilder(
        user,
        entityDef(
          'root_entity',
          integerDef('identifier').key(),
          integerDef('source_attribute'),
          entityDef('dependent_entity', integerDef('entity_attr').key())
            .multiple()
            .minCount('2')
            .autoCreateMinCountItems()
            .applyIf('source_attribute > 10')
        )
      ).build()

      let record = new RecordBuilder(
        user,
        surveyWithAutoGeneration,
        entity('root_entity', attribute('identifier', 1), attribute('source_attribute', 5))
      ).build()

      const sourceNode = TestUtils.getNodeByPath({
        survey: surveyWithAutoGeneration,
        record,
        path: 'root_entity.source_attribute',
      })

      const sourceNodeUpdated = { ...sourceNode, value: 20 }
      const updateResult = await RecordNodesUpdater.updateNodesDependents({
        user,
        survey: surveyWithAutoGeneration,
        record: Records.addNode(sourceNodeUpdated)(record),
        nodes: { [sourceNode.uuid]: sourceNodeUpdated },
      })
      record = updateResult.record

      const dependentEntityDef = Surveys.getNodeDefByName({
        survey: surveyWithAutoGeneration,
        name: 'dependent_entity',
      })
      const dependentEntities = Records.getNodesByDefUuid(dependentEntityDef.uuid)(record)
      expect(dependentEntities).toHaveLength(2)
    })
  })
})
