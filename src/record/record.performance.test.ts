import { beforeAll, describe, expect, jest, test } from '@jest/globals'

import { ArenaNodeDefEntity, NodeDefs } from '../nodeDef'
import { ArenaSurvey, Surveys } from '../survey'
import { RecordBuilder, RecordNodeBuilders } from '../tests/builder/recordBuilder'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { TestUtils } from '../tests/testUtils'
import { countWork, WorkCounter } from '../tests/workCounter'
import { Objects, UUIDs } from '../utils'
import { ValidationFactory, ValidationResultFactory, ValidationSeverity } from '../validation'
import * as RecordUpdaterFunctions from './_records/recordUpdater'
import { ArenaRecord } from './record'
import { RecordNodesUpdater } from './recordNodesUpdater'
import { Records } from './records'
import { RecordUpdater } from './recordUpdater'
import { RecordValidator } from './recordValidator'

/**
 * Guards against performance regressions of the operations on the records.
 * They measure the work done (copies of the record, nodes read, visits of the validations) and not the time elapsed:
 * the results are always the same, on every machine. When one of them fails, the operation got slower on big records.
 */

const CYCLE = '0'
const { entityDef, integerDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

type RecordSize = { plots: number; trees: number }

const SMALL: RecordSize = { plots: 4, trees: 10 }
const LARGE_MORE_TREES: RecordSize = { plots: 4, trees: 40 }
const LARGE_MORE_PLOTS: RecordSize = { plots: 16, trees: 10 }

const user = createTestAdminUser()
let survey: ArenaSurvey

const createRecord = ({ plots, trees }: RecordSize): ArenaRecord =>
  new RecordBuilder(
    user,
    survey,
    entity(
      'cluster',
      attribute('cluster_id', 1),
      ...Array.from({ length: plots }, (_p, plotIndex) =>
        entity(
          'plot',
          attribute('plot_id', plotIndex + 1),
          attribute('dbh_sum'),
          ...Array.from({ length: trees }, (_t, treeIndex) =>
            entity(
              'tree',
              attribute('tree_id', treeIndex + 1),
              attribute('dbh', 20),
              attribute('height', 5),
              attribute('dbh_double')
            )
          )
        )
      )
    )
  ).build()

const getNodeUuid = (record: ArenaRecord, path: string): string =>
  TestUtils.getNodeByPath({ survey, record, path }).uuid

type RecordUpdate = (params: { record: ArenaRecord; sideEffect?: boolean }) => Promise<{ record: ArenaRecord }>

const editAttribute: RecordUpdate = ({ record, sideEffect }) =>
  RecordUpdater.updateAttributeValue({
    user,
    survey,
    record,
    sideEffect,
    attributeUuid: getNodeUuid(record, 'plot[1].tree[2].dbh'),
    value: 30,
  })

const addTree: RecordUpdate = ({ record, sideEffect }) =>
  RecordUpdater.createNodeAndDescendants({
    user,
    survey,
    record,
    sideEffect,
    parentNode: TestUtils.getNodeByPath({ survey, record, path: 'plot[1]' }),
    nodeDef: Surveys.getNodeDefByName({ survey, name: 'tree' }),
  })

const deletePlot: RecordUpdate = ({ record, sideEffect }) =>
  RecordUpdater.deleteNode({ user, survey, record, sideEffect, nodeUuid: getNodeUuid(record, 'plot[1]') })

const updateAllNodes: RecordUpdate = ({ record, sideEffect }) =>
  RecordNodesUpdater.updateNodesDependents({ user, survey, record, sideEffect, nodes: { ...record.nodes } })

const updates: [string, RecordUpdate, RecordSize][] = [
  ['edit an attribute', editAttribute, LARGE_MORE_TREES],
  ['add an entity', addTree, LARGE_MORE_TREES],
  ['delete an entity with descendants', deletePlot, LARGE_MORE_TREES],
  // the sum of the plot is evaluated for each one of its trees: this update is linear only in the number of plots
  ['update all the nodes', updateAllNodes, LARGE_MORE_PLOTS],
]

/**
 * Counts the copies of the nodes map of the record made by an update without side effect,
 * collecting the different nodes maps found in the record after every modification.
 */
const countNodesMapCopies = async (record: ArenaRecord, update: RecordUpdate): Promise<number> => {
  const nodesMaps = new Set<unknown>()
  const spies = (['addNode', 'addNodes'] as const).map((functionName) => {
    const original = RecordUpdaterFunctions[functionName] as (...args: any[]) => (record: ArenaRecord) => ArenaRecord
    const spy = jest.spyOn(RecordUpdaterFunctions, functionName) as jest.SpiedFunction<any>
    return spy.mockImplementation((...args: any[]) => (recordPrev: ArenaRecord) => {
      const recordNext = original(...args)(recordPrev)
      nodesMaps.add(recordNext.nodes)
      return recordNext
    })
  })
  try {
    const { record: recordUpdated } = await update({ record })
    nodesMaps.add(recordUpdated.nodes)
    nodesMaps.delete(record.nodes)
    return nodesMaps.size
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

const countNodesWork = async (
  record: ArenaRecord,
  run: (record: ArenaRecord) => unknown
): Promise<WorkCounter & { nodes: number }> => {
  const nodes = Object.keys(record.nodes!).length
  const { proxy, counter } = countWork(record.nodes!)
  await run({ ...record, nodes: proxy })
  return { ...counter, nodes }
}

// nodes read for every node of the record: it must not increase with the size of the record
const expectLinearReads = (small: WorkCounter & { nodes: number }, large: WorkCounter & { nodes: number }) => {
  expect(small.reads).toBeGreaterThan(0)
  expect(large.reads / large.nodes).toBeLessThanOrEqual((small.reads / small.nodes) * 1.1)
}

describe('Records performance', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        entityDef(
          'plot',
          integerDef('plot_id').key(),
          integerDef('dbh_sum').readOnly().defaultValue('sum(tree.dbh)'),
          entityDef(
            'tree',
            integerDef('tree_id').key(),
            integerDef('dbh').validationExpressions('dbh > 0'),
            integerDef('height').applyIf('dbh > 10').validationExpressions('height > dbh / 10'),
            integerDef('dbh_double').readOnly().defaultValue('dbh * 2')
          ).multiple()
        ).multiple()
      )
    ).build()
    for (const name of ['plot', 'tree']) {
      // display it in its own page
      const nodeDef = Surveys.getNodeDefByName({ survey, name }) as ArenaNodeDefEntity
      Objects.setInPath({ obj: nodeDef, path: ['props', 'layout', CYCLE, 'pageUuid'], value: UUIDs.v4() })
      expect(NodeDefs.isDisplayInOwnPage(CYCLE)(nodeDef)).toBe(true)
    }
  })

  describe('updates', () => {
    test.each(updates)('%s: the nodes of the record are copied only once', async (_name, update) => {
      const record = createRecord(SMALL)
      const nodesBefore = { ...record.nodes }
      expect(await countNodesMapCopies(record, update)).toBe(1)
      expect(record.nodes).toEqual(nodesBefore)
    })

    test.each(updates)('%s: nodes read linear with the record size', async (_name, update, largeSize) => {
      const run = (record: ArenaRecord) => update({ record, sideEffect: true })
      const small = await countNodesWork(createRecord(SMALL), run)
      const large = await countNodesWork(createRecord(largeSize), run)
      expectLinearReads(small, large)
      // no full visits of the record nodes repeated for every node
      expect(large.fullVisits).toBe(small.fullVisits)
    })
  })

  test('validation of the record: nodes read linear with the record size', async () => {
    const run = (record: ArenaRecord) => RecordValidator.validateRecord({ user, survey, record })
    const small = await countNodesWork(createRecord(SMALL), run)
    const large = await countNodesWork(createRecord(LARGE_MORE_TREES), run)
    expectLinearReads(small, large)
    expect(large.fullVisits).toBe(small.fullVisits)
  })

  describe('validation status of the pages', () => {
    // a warning in every node: the worst case, because the search never stops at the first error
    const createRecordWithWarnings = (size: RecordSize): ArenaRecord => {
      const record = createRecord(size)
      const warning = ValidationResultFactory.createInstance({
        key: 'warning',
        valid: false,
        severity: ValidationSeverity.warning,
      })
      const fields = Object.fromEntries(
        Object.keys(record.nodes!).map((nodeUuid) => [
          nodeUuid,
          ValidationFactory.createInstance({ valid: false, warnings: [warning] }),
        ])
      )
      record.validation = ValidationFactory.createInstance({ valid: false, fields })
      return record
    }

    const countValidationsWork = (record: ArenaRecord, run: (record: ArenaRecord) => unknown): WorkCounter => {
      const { proxy, counter } = countWork(record.validation!.fields!)
      run({ ...record, validation: { ...record.validation!, fields: proxy } })
      return counter
    }

    const getTreePagesStatus = (record: ArenaRecord) =>
      Records.getMultiplePageEntitiesStatus({
        survey,
        record,
        pageNodeDefUuid: Surveys.getNodeDefByName({ survey, name: 'tree' }).uuid,
      })

    const getEntityStatus = (record: ArenaRecord) =>
      Records.getEntitySubtreeStatus({ survey, record, entityUuid: getNodeUuid(record, 'plot[1]') })

    const getPagesProgress = (record: ArenaRecord) => Records.getRecordPagesValidationProgress({ survey, record })

    test('the status is the expected one', () => {
      const record = createRecordWithWarnings(SMALL)
      const status = { hasErrors: false, hasWarnings: true, isComplete: false }
      expect(getTreePagesStatus(record)).toEqual(status)
      expect(getEntityStatus(record)).toEqual(status)
      expect(getPagesProgress(record)).toEqual({ percent: 100, validCount: 3, totalCount: 3 })
    })

    test.each([
      ['all the instances of an entity', getTreePagesStatus, 1],
      ['an entity and its descendant pages', getEntityStatus, 1],
      ['progress (once per page of the survey)', getPagesProgress, 3],
    ])('%s: validations visited a fixed number of times', (_name, getStatus, expectedVisits) => {
      for (const size of [SMALL, LARGE_MORE_TREES, LARGE_MORE_PLOTS]) {
        const { fullVisits } = countValidationsWork(createRecordWithWarnings(size), getStatus)
        expect(fullVisits).toBe(expectedVisits)
      }
    })

    test.each([
      ['all the instances of an entity', getTreePagesStatus],
      ['an entity and its descendant pages', getEntityStatus],
      ['progress', getPagesProgress],
    ])('%s: nodes read linear with the record size', async (_name, getStatus) => {
      const small = await countNodesWork(createRecordWithWarnings(SMALL), getStatus)
      const large = await countNodesWork(createRecordWithWarnings(LARGE_MORE_TREES), getStatus)
      expectLinearReads(small, large)
    })
  })
})
