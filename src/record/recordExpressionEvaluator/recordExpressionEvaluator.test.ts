import { beforeAll, describe, test, expect } from '@jest/globals'

import { ArenaAnyNodeDef, NodeDefType } from '../../nodeDef'
import { ArenaSurvey, Surveys } from '../../survey'
import { ArenaRecordNode } from '../../node'
import { ArenaRecord } from '../record'
import { RecordExpressionEvaluator } from './recordExpressionEvaluator'
import { ArenaRecordExpressionContext } from './context'
import { Records } from '../records'
import { createTestAdminUser, createTestRecord, createTestSurvey } from '../../tests/data'
import { SystemError } from '../../error'
import { TestUtils } from '../../tests/testUtils'
import { AuthGroupName } from '../../auth'
import { LanguageCode } from '../../language'
import { SurveyBuilder, SurveyObjectBuilders } from '../../tests/builder/surveyBuilder'
import { RecordBuilder, RecordNodeBuilders } from '../../tests/builder/recordBuilder'

const testsLoadTime = Date.now()

type Query = {
  expression: string
  result?: any
  error?: Error
  node?: string
}

const user = createTestAdminUser()
let survey: ArenaSurvey
let record: ArenaRecord

const getNode = (path: string): ArenaRecordNode => TestUtils.getNodeByPath({ survey, record, path })

const determineContextNode = (params: {
  nodeCurrentDef: ArenaAnyNodeDef
  nodeCurrent: ArenaRecordNode
  node: string | undefined
}): ArenaRecordNode => {
  const { nodeCurrentDef, nodeCurrent, node } = params
  const nodeContext = nodeCurrentDef.type === NodeDefType.entity ? nodeCurrent : Records.getParent(nodeCurrent)(record)
  if (!nodeContext) {
    throw new Error(`Cannot find context node: ${node}`)
  }
  return nodeContext
}

describe('RecordExpressionEvaluator', () => {
  beforeAll(async () => {
    survey = await createTestSurvey({ user })

    record = createTestRecord({ user, survey })
  }, 10000)

  test('prevCycleValue(remarks) / prevCycleValues(remarks)', async () => {
    const currentRecord = createTestRecord({ user, survey })
    currentRecord.cycle = '1'

    const prevCycleRecord = createTestRecord({ user, survey })
    prevCycleRecord.cycle = '0'

    const prevCycleRemarks = TestUtils.getNodeByPath({
      survey,
      record: prevCycleRecord,
      path: 'cluster.remarks',
    })
    prevCycleRemarks.value = 'Previous cycle remarks'

    const nodeCurrent = TestUtils.getNodeByPath({ survey, record: currentRecord, path: 'cluster.remarks' })
    const nodeContext = Records.getParent(nodeCurrent)(currentRecord)
    if (!nodeContext) throw new Error('Cannot find context node: cluster.remarks')
    const context: ArenaRecordExpressionContext = {
      user,
      survey,
      record: currentRecord,
      prevCycleRecord,
      nodeContext,
      nodeCurrent,
      object: nodeContext,
    }

    const evaluator = new RecordExpressionEvaluator()

    const prevCycleValue = await evaluator.evaluate('prevCycleValue(remarks)', context)
    expect(prevCycleValue).toEqual(prevCycleRemarks.value)

    const prevCycleValues = await evaluator.evaluate('prevCycleValues(remarks)', context)
    expect(prevCycleValues).toEqual([prevCycleRemarks.value])
  })

  test('prevCycleValue / prevCycleValues of code and taxon attributes evaluate to their codes', async () => {
    const currentRecord = createTestRecord({ user, survey })
    currentRecord.cycle = '1'
    const prevCycleRecord = createTestRecord({ user, survey })
    prevCycleRecord.cycle = '0'

    const evaluator = new RecordExpressionEvaluator()
    const evaluate = (expression: string, path: string) => {
      const nodeCurrent = TestUtils.getNodeByPath({ survey, record: currentRecord, path })
      const nodeContext = Records.getParent(nodeCurrent)(currentRecord)
      if (!nodeContext) throw new Error(`Cannot find context node: ${path}`)
      const context: ArenaRecordExpressionContext = {
        user,
        survey,
        record: currentRecord,
        prevCycleRecord,
        nodeContext,
        nodeCurrent,
        object: nodeContext,
      }
      return evaluator.evaluate(expression, context)
    }

    expect(await evaluate('prevCycleValue(cluster_region)', 'cluster.cluster_region')).toBe('2')
    expect(await evaluate('prevCycleValues(cluster_region)', 'cluster.cluster_region')).toEqual(['2'])
    expect(await evaluate('prevCycleValue(cluster_region) == cluster_region', 'cluster.cluster_region')).toBe(true)
    expect(await evaluate('prevCycleValue(tree_species)', 'cluster.plot[0].tree[0].tree_species')).toBe('AFZ/QUA')
  })

  test('numberToWords(value) uses the language passed in the expression context', async () => {
    const nodeCurrent = TestUtils.getNodeByPath({ survey, record, path: 'cluster.remarks' })
    const nodeContext = Records.getParent(nodeCurrent)(record)
    if (!nodeContext) throw new Error('Cannot find context node: cluster.remarks')

    const evaluator = new RecordExpressionEvaluator()

    const contextEn: ArenaRecordExpressionContext = {
      user,
      survey,
      record,
      nodeContext,
      nodeCurrent,
      object: nodeContext,
    }
    expect(await evaluator.evaluate('numberToWords(cluster_id)', contextEn)).toBe('twelve')

    const contextFr: ArenaRecordExpressionContext = { ...contextEn, lang: LanguageCode.fr }
    expect(await evaluator.evaluate('numberToWords(cluster_id)', contextFr)).toBe('douze')
  })

  test('attributes named like node object properties (id, uuid, value...) are evaluated as attributes', async () => {
    const { entityDef, integerDef, textDef } = SurveyObjectBuilders
    const { attribute, entity } = RecordNodeBuilders
    const attrNames = ['uuid', 'meta', 'value', 'created', 'deleted', 'updated', 'placeholder']
    const testSurvey = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        entityDef('plot', integerDef('id').key(), ...attrNames.map((name) => textDef(name))).multiple()
      )
    ).build()
    const testRecord = new RecordBuilder(
      user,
      testSurvey,
      entity(
        'cluster',
        attribute('cluster_id', 1),
        entity('plot', attribute('id', 7), ...attrNames.map((name) => attribute(name, `${name}_value`)))
      )
    ).build()
    const plotNode = TestUtils.getNodeByPath({ survey: testSurvey, record: testRecord, path: 'cluster.plot[0]' })
    plotNode.id = 99999
    const clusterNode = Records.getRoot(testRecord)!
    const evaluator = new RecordExpressionEvaluator()
    const evaluate = (expression: string, nodeContext: ArenaRecordNode) =>
      evaluator.evaluate(expression, {
        user,
        survey: testSurvey,
        record: testRecord,
        nodeContext,
        nodeCurrent: nodeContext,
        object: nodeContext,
      })

    expect(await evaluate('id', plotNode)).toBe(7)
    expect(await evaluate('plot[0].id', clusterNode)).toBe(7)
    expect(await evaluate('id + 1', plotNode)).toBe(8)
    for (const name of attrNames) {
      expect(await evaluate(name, plotNode)).toBe(`${name}_value`)
      expect(await evaluate(`plot[0].${name}`, clusterNode)).toBe(`${name}_value`)
      expect(await evaluate(`${name}.toUpperCase()`, plotNode)).toBe(`${name.toUpperCase()}_VALUE`)
    }
    // global objects are still accessible
    expect(await evaluate('Math.max(id, 3)', plotNode)).toBe(7)
  })

  const queries: Query[] = [
    { expression: 'invalid_node_name + 1', error: new SystemError('expression.identifierNotFound') },
    { expression: 'cluster_id + 1', result: 13 },
    { expression: 'cluster_id != 1', result: true },
    // !12 == null under strict logical negation semantics
    { expression: '!cluster_id', result: null },
    // Number + String
    { expression: 'cluster_id + "1"', result: '121' },
    { expression: '!(cluster_id == 1)', result: true },
    // Code attribute + String
    { expression: 'cluster_accessibility + "_1"', result: '0_1' },
    // 18 + 1
    { expression: 'cluster_distance + 1', result: 19 },
    // 18 + 1
    { expression: 'cluster_distance + 1', result: 19 },
    // 18 + 1 + 12
    { expression: 'cluster_distance + 1 + cluster_id', result: 31 },
    // 18 + 12
    { expression: 'cluster_distance + cluster_id', result: 30 },
    // 19 >= 12
    { expression: 'cluster_distance + 1 >= cluster_id', result: true },
    // 18 * 0.5 >= 12
    { expression: '(cluster_distance * 0.5) >= cluster_id', result: false },
    // 1728
    { expression: 'Math.pow(cluster_id, 3)', result: 1728 },
    // 18 * 0.5 >= 1728
    { expression: '(cluster_distance * 0.5) >= Math.pow(cluster_id, 3)', result: false },
    // visit_date must be before current date
    { expression: 'visit_date <= now()', result: true },
    // cluster_id is not empty
    { expression: 'isEmpty(cluster_id)', result: false },
    // gps_model is not empty
    { expression: 'isEmpty(gps_model)', result: false },
    // remarks is empty
    { expression: 'isEmpty(remarks)', result: false },
    // plot: invalid child name
    { expression: 'plot.invalid_node_name + 1', error: new SystemError('expression.identifierNotFound') },
    // plot count is 3
    { expression: 'plot.length', result: 3 },
    // access multiple entities with index
    { expression: 'plot[0].plot_id', result: 1 },
    { expression: 'plot[1].plot_id', result: 2 },
    { expression: 'plot[2].plot_id', result: 3 },
    { expression: 'plot[4].plot_id', result: null },
    // plot_multiple_number counts
    { expression: 'plot[0].plot_multiple_number.length', result: 2 },
    { expression: 'plot[1].plot_multiple_number.length', result: 0 },
    { expression: 'plot[2].plot_multiple_number.length', result: 1 },
    // includes
    { expression: `includes(plot[0].plot_multiple_number, 10)`, result: true },
    { expression: `includes(plot[0].plot_multiple_number, 30)`, result: false },
    // index (single entity)
    { expression: 'index(cluster)', result: 0 },
    { expression: 'index(cluster)', result: 0, node: 'cluster.plot[0].plot_id' },
    // index (multiple entity)
    { expression: 'index(plot)', result: 0, node: 'cluster.plot[0]' },
    { expression: 'index(plot)', result: 1, node: 'cluster.plot[1]' },
    { expression: 'index(plot)', result: 0, node: 'cluster.plot[0].plot_id' },
    { expression: 'index(plot)', result: 1, node: 'cluster.plot[1].plot_id' },
    { expression: 'index(plot[0])', result: 0 },
    { expression: 'index(plot[1])', result: 1 },
    { expression: 'index(plot[2])', result: 2 },
    { expression: 'index(plot[3])', result: -1 },
    // index (single attribute)
    { expression: 'index(visit_date)', result: 0, node: 'cluster.remarks' },
    { expression: 'index(plot[0].plot_id)', result: 0 },
    { expression: 'index(plot_id)', result: 0, node: 'cluster.plot[0].plot_multiple_number[1]' },
    // index (multiple attribute)
    { expression: 'index(plot[0].plot_multiple_number[0])', result: 0 },
    { expression: 'index(plot[0].plot_multiple_number[1])', result: 1 },
    { expression: 'index(plot[0].plot_multiple_number[2])', result: -1 },
    // first (multiple entity)
    { expression: 'first(plot).plot_id', result: 1 },
    { expression: 'first(plot[1].tree).tree_id', result: 1 },
    // first (empty/null node set)
    { expression: 'first(plot[4].tree).tree_id', result: null },
    // last (multiple entity)
    { expression: 'last(plot).plot_id', result: 3 },
    { expression: 'last(plot[0].tree).tree_id', result: 2 },
    // last (empty/null node set)
    { expression: 'last(plot[4].tree).tree_id', result: null },
    // parent
    { expression: 'parent(cluster)', result: null },
    { expression: 'parent(remarks)', result: () => getNode('cluster') },
    { expression: 'parent(plot_id)', result: () => getNode('cluster.plot[1]'), node: 'cluster.plot[1].plot_id' },
    { expression: 'parent(parent(plot_id))', result: () => getNode('cluster'), node: 'cluster.plot[1].plot_id' },
    { expression: 'index(parent(plot_id))', result: 1, node: 'cluster.plot[1].plot_id' },
    // access plot_id of previous plot
    {
      expression: 'parent(parent(plot_id)).plot[index(parent(plot_id)) - 1].plot_id',
      result: 1,
      node: 'cluster.plot[1].plot_id',
    },
    // access dbh of a tree inside sibling plot
    {
      expression: 'parent(parent(parent(dbh))).plot[index(parent(parent(dbh))) - 2].tree[1].dbh',
      result: 10.123,
      node: 'cluster.plot[2].tree[1].dbh',
    },
    // "this"
    { expression: 'this', node: 'cluster_id', result: 12 },
    { expression: 'this', node: 'visit_date', result: '2021-01-01' },
    { expression: 'this', node: 'plot[0].plot_multiple_number[0]', result: 10 },
    { expression: 'this', node: 'plot[0].plot_multiple_number[1]', result: 20 },
    { expression: 'parent(this).cluster_id', node: 'cluster_id', result: 12 },
    { expression: 'parent(this)', node: 'plot[0].plot_multiple_number[1]', result: () => getNode('cluster.plot[0]') },
    { expression: 'index(this)', node: 'plot[0].plot_multiple_number[1]', result: 1 },
    { expression: 'parent(this).plot_id', node: 'plot[1].plot_location', result: 2 },
    // backward compatibility: node defs referenced from an attribute are looked up from its parent entity
    { expression: 'this.cluster_id', node: 'remarks', result: 12 },
    { expression: 'this.plot_id', node: 'plot[1].plot_location', result: 2 },
    {
      expression: 'this.invalidProp',
      node: 'plot[0].plot_multiple_number[1]',
      error: new SystemError('expression.invalidAttributeValuePropertyName'),
    },
    // $context variable
    { expression: '$context.cluster_id', node: 'cluster_id', result: 12 },
    { expression: '$context.plot_id', node: 'plot[1].plot_location', result: 2 },
    { expression: 'sum(cluster.plot[plot_id == $context.plot_id].plot_id)', node: 'plot[1].plot_location', result: 2 },
    {
      expression: 'sum(cluster.plot[plot_id <= $context.plot_id].tree.tree_height)',
      node: 'plot[1].plot_location',
      result: 73,
    },
    // categoryItemProp
    { expression: `categoryItemProp('hierarchical_category', 'prop1', null)`, result: null },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', '')`, result: null },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', '1', null)`, result: null },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', null, '1')`, result: null },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', '1')`, result: 'Extra prop1 item 1' },
    { expression: `categoryItemProp('hierarchical_category', 'prop2', '3')`, result: 'Extra prop2 item 3' },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', '2', '1')`, result: 'Extra prop1 item 2-1' },
    { expression: `categoryItemProp('hierarchical_category', 'prop1', cluster_id - 10)`, result: 'Extra prop1 item 2' },
    {
      expression: `categoryItemProp('hierarchical_category', 'prop1', cluster_id - 10, plot_id)`,
      result: 'Extra prop1 item 2-2',
      node: 'cluster.plot[1].plot_id',
    },
    // categoryItemProp: non existing prop or code
    {
      expression: `categoryItemProp('simple_category', 'prop9', '1')`,
      result: null,
      error: new SystemError('expression.invalidCategoryExtraProp'),
    },
    {
      expression: `categoryItemProp('hierarchical_category', 'prop1', '999')`,
      result: null,
    },
    {
      expression: `categoryItemProp('hierarchical_category', 'constructor', '1')`,
      error: new SystemError('expression.invalidCategoryExtraProp'),
    },
    // taxonProp
    { expression: `taxonProp('trees', 'max_height', 'AFZ/QUA')`, result: 200 },
    { expression: `taxonProp('trees', 'max_dbh', 'OLE/CAP')`, result: 40 },
    // taxonProp: using attribute as taxon code
    { expression: `taxonProp('trees', 'max_dbh', tree_species)`, node: 'plot[0].tree[0].tree_height', result: 30 },
    { expression: `taxonProp('trees', 'max_dbh', tree_species)`, node: 'plot[1].tree[1].tree_height', result: 40 },
    // taxonProp: unexisting prop or code
    {
      expression: `taxonProp('trees', 'unexisting_prop', 'AFZ/QUA')`,
      result: null,
      error: new SystemError('expression.invalidTaxonomyExtraProp'),
    },
    { expression: `taxonProp('trees', 'max_dbh', 'AFZ/QUA/OTHER')`, result: null },
    {
      expression: `taxonProp('trees', 'constructor', 'AFZ/QUA')`,
      error: new SystemError('expression.invalidTaxonomyExtraProp'),
    },
    // taxonVernacularName
    { expression: `taxonVernacularName('trees', 'swa', 'AFZ/QUA')`, result: 'Mbambakofi' },
    {
      expression: `taxonVernacularName('trees', 'invalid_lang_code', 'AFZ/QUA')`,
      result: null,
      error: new SystemError('expression.invalidTaxonVernacularNameLanguageCode'),
    },
    { expression: `taxonVernacularName('trees', 'swa', 'AFZ/QUA/OTHER')`, result: null },
    {
      expression: `taxonVernacularName('trees', 'constructor', 'AFZ/QUA')`,
      error: new SystemError('expression.invalidTaxonVernacularNameLanguageCode'),
    },
    // dateTimeDiff
    { expression: 'dateTimeDiff(end_date, end_time, visit_date, visit_time)', result: 1675 },
    { expression: 'dateTimeDiff(end_date, end_time, "2021-01-01", "10:10")', result: 1695 },
    // nights with a DST change (US, Europe): same result in every time zone
    { expression: 'dateTimeDiff("2026-03-09", "00:00", "2026-03-08", "00:00")', result: 1440 },
    { expression: 'dateTimeDiff("2026-03-30", "00:00", "2026-03-29", "00:00")', result: 1440 },
    { expression: 'dateTimeDiff("2026-10-26", "00:00", "2026-10-25", "00:00")', result: 1440 },
    // distance
    { expression: 'distance(plot[0].plot_location, plot[1].plot_location).toFixed(2)', result: '2171.95' },
    {
      expression:
        'distance(plot[0].plot_location, plot[1].plot_location) == distance(plot[1].plot_location, plot[0].plot_location)',
      result: true,
    },
    // distance (invalid node type)
    { expression: 'distance(plot[0].plot_location, remarks)', result: null },
    // distance (using categoryItemProp)
    {
      expression: `distance(cluster_location, categoryItemProp('sampling_point_data', 'location', cluster_id)).toFixed(2)`,
      result: '4307925.57',
    },
    {
      expression: `distance(plot_location, categoryItemProp('sampling_point_data', 'location', cluster_id, plot_id)).toFixed(2)`,
      result: '4311428.16',
      node: 'cluster.plot[1].plot_id',
    },
    // numberToWords (no lang in context => falls back to English)
    { expression: 'numberToWords(cluster_id)', result: 'twelve' },
    { expression: 'numberToWords(null)', result: null },
    // count
    { expression: 'count(plot)', result: 3 },
    { expression: 'count(plot[plot_id == 1])', result: 1 },
    { expression: 'count(plot, plot)', error: new SystemError('expression.functionHasTooManyArguments') },
    // count, sum and unique of a single (non-multiple) attribute
    { expression: 'count(cluster_id)', result: 1 },
    { expression: 'sum(cluster_distance)', result: 18 },
    { expression: 'unique(cluster_distance)', result: [18] },
    // sum
    {
      expression: 'sum(plot.tree.tree_height)',
      result: 150,
    },
    {
      expression: 'sum(cluster.plot[plot_id <= 2].tree.tree_height)',
      result: 73,
    },
    {
      expression: 'unique(plot.tree.tree_height)',
      result: [10, 11, 12, 30, 13, 33],
    },
    // geoPolygon (error, parameters not specified)
    {
      expression: 'geoPolygon()',
      error: new SystemError('expression.functionHasTooFewArguments'),
    },
    // geoPolygon (valid, multiple entity with coordinate attribute)
    {
      expression: 'geoPolygon(plot.plot_location)',
      result: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [41.803012, 12.409056],
              [41.823012, 12.409056],
              [42.00548, 12.89963],
            ],
          ],
        },
      },
    },
    // geoPolygon (valid, list of coordinates)
    {
      expression: 'geoPolygon(plot[2].plot_location, plot[1].plot_location, plot[0].plot_location)',
      result: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [42.00548, 12.89963],
              [41.823012, 12.409056],
              [41.803012, 12.409056],
            ],
          ],
        },
      },
    },
    // geoPolygon (valid, list of points)
    {
      expression: `geoPolygon(
          "SRID=4326;POINT(42.00548 12.89963)", 
          "SRID=4326;POINT(41.823012 12.409056)", 
          "SRID=4326;POINT(41.803012 12.409056)"
          )`,
      result: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [42.00548, 12.89963],
              [41.823012, 12.409056],
              [41.803012, 12.409056],
            ],
          ],
        },
      },
    },
    // geoPolygon (not valid or empty coordinates => null)
    {
      expression: 'geoPolygon(plot)',
      result: null,
    },
    // global objects (Array)
    { expression: 'Array.of(plot[0].plot_id, plot[1].plot_id, plot[2].plot_id)', result: [1, 2, 3] },
    // global objects (Date)
    { expression: `Date.parse('01 Jan 1970 00:00:00 GMT')`, result: 0 },
    // compare with the time when the test file is loaded: comparing two Date.now() calls could fail on a time boundary
    { expression: `Math.floor(Date.now() / 1000) >= ${Math.floor(testsLoadTime / 1000)}`, result: true },
    // global objects (Math)
    { expression: 'Math.PI', result: Math.PI },
    { expression: 'Math.min(plot[0].plot_id, plot[1].plot_id, plot[2].plot_id)', result: 1 },
    { expression: 'Math.max(plot[0].plot_id, plot[1].plot_id, plot[2].plot_id)', result: 3 },
    // global objects (Number)
    { expression: 'Number.isFinite(plot[1].plot_id)', result: true },
    { expression: 'Number.isFinite(plot[1].plot_id / 0)', result: false },
    // global objects (String)
    { expression: 'String.fromCharCode(65, 66, 67)', result: 'ABC' },
    // global objects (unknown objects/functions)
    { expression: 'Invalid.func(1)', error: new SystemError('expression.identifierNotFound') },
    { expression: 'Math.unknownFunc(1)', error: new SystemError('expression.identifierNotFound') },
    // native properties (number)
    { expression: 'Math.PI.toFixed(2)', result: '3.14' },
    { expression: 'plot[0].tree[1].dbh.toFixed(1)', result: '10.1' },
    { expression: 'plot[0].tree[1].dbh.toPrecision(4)', result: '10.12' },
    // native properties (string)
    { expression: 'gps_model.toLowerCase()', result: 'abc-123-xyz' },
    { expression: 'gps_model.substring(4,7)', result: '123' },
    { expression: 'gps_model.length', result: 11 },
    // method calls followed by member or index access
    { expression: 'gps_model.split("-").length', result: 3 },
    { expression: 'gps_model.split("-")[1]', result: '123' },
    { expression: 'gps_model.toLowerCase().length', result: 11 },
    { expression: 'cluster_id.toFixed(1).length', result: 4 },
    // native properties (array of attribute values)
    { expression: 'plot[0].plot_multiple_number.includes(10)', result: true },
    { expression: 'plot[0].plot_multiple_number.includes(30)', result: false },
    // global objects (constructors)
    { expression: 'Boolean(cluster_id)', result: true },
    { expression: 'Boolean(remarks)', result: true },
    { expression: 'Date.parse(Date()) <= Date.now()', result: true },
    { expression: 'Number(remarks)', result: NaN },
    { expression: 'String(cluster_id)', result: '12' },
    { expression: 'String(cluster_id).substring(1)', result: '2' },
    { expression: 'Number(String(cluster_id))', result: 12 },
    { expression: 'Number(String(cluster_id)).toFixed(2)', result: '12.00' },
    // composite attribute members
    { expression: 'cluster_location.x', result: 41.883012 },
    { expression: 'cluster_location.y', result: 12.489056 },
    { expression: 'cluster_location.srs', result: '4326' },
    { expression: 'plot[0].tree[0].tree_species', result: 'AFZ/QUA' },
    { expression: 'plot[0].tree[0].tree_species.code', result: 'AFZ/QUA' },
    { expression: 'plot[0].tree[0].tree_species.scientificName', result: 'Afzelia quanzensis' },
    { expression: 'visit_date.year', result: 2021 },
    { expression: 'visit_date.month', result: 1 },
    { expression: 'visit_date.day', result: 1 },
    { expression: 'visit_date.week', error: new SystemError('expression.invalidAttributeValuePropertyName') },
    { expression: 'visit_time.hour', result: 10 },
    { expression: 'visit_time.minute', result: 30 },
    { expression: 'visit_time.seconds', result: 0 },
    { expression: 'this.x', node: 'cluster_location', result: 41.883012 },
    { expression: 'this.year', node: 'visit_date', result: 2021 },
    // identifier with multiple nodes
    { expression: 'Math.max(cluster.plot.plot_id) + 1', result: 4 },
    { expression: 'Math.max(cluster.plot.plot_id) + 1', node: 'cluster.plot[0].plot_id', result: 4 },
    { expression: 'Math.max(cluster.plot.tree.tree_id) + 1', result: 6 },
    // regular expressions
    { expression: '/^\\w+$/.test(remarks)', result: false },
    { expression: '/^[a-z\\s]{3,50}$/i.test(remarks)', result: true },
    { expression: "remarks.match('(a+)+$')", error: new SystemError('expression.unsafeRegularExpression') },
    {
      expression: "'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!'.search('(a+)+$')",
      error: new SystemError('expression.unsafeRegularExpression'),
    },
    // Object and Function are not accessible through function results
    // (userProp returns undefined and the member expression on it evaluates to null)
    { expression: "userProp('constructor')", result: undefined },
    {
      expression:
        "userProp('constructor').getOwnPropertyDescriptor(userProp('constructor').getPrototypeOf(Math.max), 'constructor').value('return typeof process').call(null)",
      result: null,
    },
    // prototype properties are not accessible
    { expression: 'remarks.__proto__', error: new SystemError('expression.identifierNotFound') },
    { expression: 'this.__proto__', node: 'remarks', error: new SystemError('expression.identifierNotFound') },
    // record owner functions
    { expression: 'recordOwnerEmail()', result: 'test@openforis-arena.org' },
    { expression: 'recordOwnerName()', result: 'test' },
    { expression: 'recordOwnerRole()', result: AuthGroupName.systemAdmin },
    { expression: 'userIsRecordOwner()', result: true },
    // record functions
    { expression: 'recordDateCreated()', result: () => record.dateCreated },
    { expression: 'recordDateLastModified()', result: () => record.dateModified },
  ]

  queries.forEach((query: Query) => {
    const { expression, result, error: errorExpected = false, node } = query
    const testNameSuffix = node ? ` (node: ${node})` : ''

    test(`${expression}${testNameSuffix}`, async () => {
      const run = async () => {
        const nodeCurrent = node ? getNode(node) : Records.getRoot(record)
        if (!nodeCurrent) throw new Error(`Cannot find current node: ${node}`)

        const nodeCurrentDef = Surveys.getNodeDefByUuid({ survey, uuid: nodeCurrent.nodeDefUuid })
        const nodeContext = determineContextNode({ nodeCurrentDef, nodeCurrent, node })
        const context: ArenaRecordExpressionContext = {
          user,
          survey,
          record,
          nodeContext,
          nodeCurrent,
          object: nodeContext,
        }
        const res = await new RecordExpressionEvaluator().evaluate(expression, context)
        expect(res).toEqual(result instanceof Function ? result() : result)
      }
      if (errorExpected) {
        await expect(run()).rejects.toEqual(errorExpected)
      } else {
        await run()
      }
    })
  })
})
