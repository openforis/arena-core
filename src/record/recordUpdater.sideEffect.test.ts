import { describe, test, expect, beforeAll } from '@jest/globals'

import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../tests/builder/recordBuilder'
import { createTestAdminUser } from '../tests/data'
import { TestUtils } from '../tests/testUtils'

import { ArenaUser } from '../auth'
import { ArenaSurvey } from '../survey'
import { ArenaRecord } from './record'
import { RecordNodesUpdater } from './recordNodesUpdater'
import { RecordUpdater } from './recordUpdater'
import { Records } from './records'
import { RecordNodesIndexUpdater } from './_records/recordNodesIndexUpdater'

const { entityDef, integerDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

const TREES = 5
const dateModified = '2100-01-01T00:00:00.000Z'

let user: ArenaUser
let survey: ArenaSurvey

const deepFreeze = <T>(obj: T): T => {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj)
    Object.values(obj).forEach(deepFreeze)
  }
  return obj
}

// copy with objects of the same realm (structuredClone ones are not "instanceof Object" in jest)
const copy = <T>(obj: T): T => JSON.parse(JSON.stringify(obj))

// param is referenced by a default value in every tree and by the applicability of mult_entity
const createRecord = (): ArenaRecord =>
  new RecordBuilder(
    user,
    survey,
    entity(
      'root_entity',
      attribute('identifier', 1),
      attribute('param', 20),
      ...Array.from({ length: TREES }, (_, index) =>
        entity('tree', attribute('tree_id', index + 1), attribute('tree_param_plus_one', 21))
      ),
      entity('mult_entity', attribute('mult_entity_attr'))
    )
  ).build()

const getParamUuid = (record: ArenaRecord): string => TestUtils.getNodeByPath({ survey, record, path: 'param' }).uuid

describe('RecordUpdater - sideEffect', () => {
  beforeAll(async () => {
    user = createTestAdminUser()
    survey = await new SurveyBuilder(
      user,
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        integerDef('param'),
        entityDef(
          'tree',
          integerDef('tree_id').key(),
          integerDef('tree_param_plus_one').readOnly().defaultValue('param + 1')
        ).multiple(),
        entityDef('mult_entity', integerDef('mult_entity_attr')).multiple().applyIf('param > 10')
      )
    ).build()
  }, 10000)

  test('updateNodesDependents with sideEffect false: input record not modified, same result as with sideEffect true', async () => {
    const recordInitial = createRecord()
    const param = Records.getNodeByUuid(getParamUuid(recordInitial))(recordInitial)!
    const paramUpdated = { ...param, value: 5 }
    const record = Records.addNode(paramUpdated)(recordInitial)
    // the nodes index is updated too
    expect(record._nodesIndex).toBeDefined()
    const recordCopy = copy(record)
    deepFreeze(record)

    const updateDependents = (recordToUpdate: ArenaRecord, sideEffect: boolean) =>
      RecordNodesUpdater.updateNodesDependents({
        user,
        survey,
        record: recordToUpdate,
        nodes: { [paramUpdated.uuid]: paramUpdated },
        dateModified,
        clearNonApplicableValues: true,
        sideEffect,
      })

    const result = await updateDependents(record, false)

    expect(record).toEqual(recordCopy)
    expect(result.record).not.toBe(record)
    for (let index = 0; index < TREES; index++) {
      const path = `tree[${index}].tree_param_plus_one`
      expect(TestUtils.getNodeByPath({ survey, record: result.record, path }).value).toBe(6)
    }
    // empty mult_entity deleted (not applicable anymore)
    expect(TestUtils.findNodeByPath({ survey, record: result.record, path: 'mult_entity' })).toBeUndefined()
    expect(Object.keys(result.nodesDeleted)).toHaveLength(2)

    const resultSideEffect = await updateDependents(copy(recordCopy), true)
    expect(result.record).toEqual(resultSideEffect.record)
    expect(result.nodes).toEqual(resultSideEffect.nodes)
    expect(result.nodesDeleted).toEqual(resultSideEffect.nodesDeleted)
    // the index of the updated record is the one built from its nodes
    expect(result.record._nodesIndex).toEqual(RecordNodesIndexUpdater.initializeIndex(result.record))
  })

  test('RecordUpdater with sideEffect false: record returned by an update not modified by the next update', async () => {
    const updateParam = (record: ArenaRecord, value: number) =>
      RecordUpdater.updateAttributeValue({
        user,
        survey,
        record,
        attributeUuid: getParamUuid(record),
        value,
        dateModified,
        clearNonApplicableValues: true,
      })
    const { record } = await updateParam(createRecord(), 5)
    const recordCopy = copy(record)
    deepFreeze(record)

    const result = await updateParam(record, 7)

    expect(record).toEqual(recordCopy)
    const path = 'tree[0].tree_param_plus_one'
    expect(TestUtils.getNodeByPath({ survey, record: result.record, path }).value).toBe(8)
  })
})
