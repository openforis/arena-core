import { beforeAll, describe, test, expect } from '@jest/globals'

import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { ArenaSurvey, Surveys } from '../survey'
import { NodeDefExpressionValidator } from './validator'
import { ExtraPropDataType } from '../extraProp'
import { createTestAdminUser } from '../tests/data'
import { ValidatorErrorKeys } from '../validation'

const { booleanDef, coordinateDef, dateDef, decimalDef, entityDef, integerDef, taxonDef, taxon, taxonomy, textDef } =
  SurveyObjectBuilders

type Query = {
  expression: string
  nodeDef?: string
  validationResult: boolean
  referencedNodeDefNames?: Array<string>
  selfReferenceAllowed?: boolean
  itemsFilter?: boolean
}

const user = createTestAdminUser()
let survey: ArenaSurvey

describe('NodeDefExpressionValidator', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        booleanDef('accessible'),
        dateDef('visit_date'),
        dateDef('visit_date'),
        dateDef('end_date'),
        dateDef('end_date'),
        textDef('remarks'),
        coordinateDef('location'),
        entityDef(
          'plot',
          integerDef('plot_id').key(),
          entityDef(
            'tree',
            integerDef('tree_id').key(),
            decimalDef('tree_height'),
            taxonDef('species', 'trees')
          ).multiple()
        ).multiple()
      )
    )
      .taxonomies(
        taxonomy('trees')
          .extraProps({
            max_height: { key: 'max_height', dataType: ExtraPropDataType.number },
          })
          .taxa(
            taxon('AFZ/QUA', 'Fabaceae', 'Afzelia', 'Afzelia quanzensis')
              .vernacularName('eng', 'Mahogany')
              .vernacularName('swa', 'Mbambakofi')
              .extra({ max_height: '200', max_dbh: '30' }),
            taxon('OLE/CAP', 'Oleacea', 'Olea', 'Olea capensis').extra({ max_height: '300', max_dbh: '40' })
          )
      )
      .build()
  }, 10000)

  const queries: Query[] = [
    // wrong node def name
    { expression: 'not_existent', validationResult: false },
    // sibling node defs
    { expression: 'accessible', nodeDef: 'accessible', validationResult: true, referencedNodeDefNames: ['accessible'] },
    // self reference not allowed
    {
      expression: 'accessible',
      nodeDef: 'accessible',
      validationResult: false,
      selfReferenceAllowed: false,
    },
    // parent of root entity should be undefined
    { expression: 'parent(cluster)', validationResult: true, referencedNodeDefNames: ['cluster'] },
    // computed expressions (access node at index)
    { expression: 'plot[0]', validationResult: true, referencedNodeDefNames: ['plot'] },
    {
      expression: '(accessible && cluster_id) || (accessible && plot[1].plot_id)',
      validationResult: true,
      referencedNodeDefNames: ['accessible', 'cluster_id', 'plot', 'plot_id'],
    },
    { expression: 'count(plot) == 2', validationResult: true, referencedNodeDefNames: ['plot'] },
    {
      expression: 'count(plot[plot_id == 1]) == 1',
      validationResult: true,
      // "plot_id" is referenced inside the filter predicate, in addition to "plot" itself
      referencedNodeDefNames: ['plot', 'plot_id'],
    },
    {
      expression: 'sum(cluster.plot.tree.tree_height) == 110',
      validationResult: true,
      referencedNodeDefNames: ['cluster', 'plot', 'tree', 'tree_height'],
    },
    {
      expression: 'unique(cluster.plot.tree.tree_height)',
      validationResult: true,
      referencedNodeDefNames: ['cluster', 'plot', 'tree', 'tree_height'],
    },
    {
      expression: '/[a-z\\s]+/i.test(remarks)',
      validationResult: true,
      referencedNodeDefNames: ['remarks'],
    },
    // regular expressions that could take exponential time
    { expression: '/^(a+)+$/.test(remarks)', validationResult: false },
    { expression: "remarks.match('(a+)+$')", validationResult: false },
    { expression: "remarks.match('a+$')", validationResult: true, referencedNodeDefNames: ['remarks'] },
    // properties leading to Object, Function or prototypes are not accessible
    { expression: 'Math.constructor', validationResult: false },
    // both operands of logical operators are validated
    { expression: 'false && Math.unknownFunc(1)', validationResult: false },
    { expression: 'remarks.__proto__', validationResult: false },
    // unknown identifiers and functions
    { expression: 'toString', validationResult: false },
    { expression: 'hasOwnProperty', validationResult: false },
    { expression: 'valueOf()', validationResult: false },
    {
      expression: `taxonProp('trees', 'max_height', species)`,
      nodeDef: 'tree_height',
      validationResult: true,
      referencedNodeDefNames: ['species'],
    },
    {
      expression: `taxonProp('unexisting_taxonomy_name', 'max_height' , species)`,
      nodeDef: 'tree_height',
      validationResult: false,
    },
    // items filter
    {
      expression: `this.max_height < 100`,
      nodeDef: 'species',
      itemsFilter: true,
      validationResult: true,
    },
    {
      expression: `this.invalid_prop == 1`,
      nodeDef: 'species',
      itemsFilter: true,
      validationResult: false,
    },
    // attribute members: value props and native props only, no node defs (attributes have no children)
    { expression: 'this.accuracy <= 10', nodeDef: 'location', validationResult: true },
    { expression: 'location.x > 0', nodeDef: 'remarks', validationResult: true, referencedNodeDefNames: ['location'] },
    { expression: 'this.length > 2', nodeDef: 'remarks', validationResult: true },
    { expression: 'this.cluster_id', nodeDef: 'remarks', validationResult: false },
    { expression: 'this.plot_id', nodeDef: 'tree_id', validationResult: false },
    { expression: 'remarks.cluster_id', nodeDef: 'tree_height', validationResult: false },
    // dateTimeDiff
    {
      expression: `dateTimeDiff('2025-01-01')`,
      nodeDef: 'visit_date',
      validationResult: false,
    },
    {
      expression: `dateTimeDiff('2025-01-02', '11:00', '2025-01-01', '10:10')`,
      nodeDef: 'visit_date',
      validationResult: true,
    },
    // global objects
    {
      expression: 'String(cluster_id)',
      validationResult: true,
      referencedNodeDefNames: ['cluster_id'],
    },
  ]

  queries.forEach((query: Query) => {
    const {
      expression,
      validationResult: validationResultExpected,
      referencedNodeDefNames: referencedNodeDefNamesExpected = [],
      nodeDef,
      selfReferenceAllowed = true,
      itemsFilter = false,
    } = query

    test(`${expression}${nodeDef ? ` (nodeDef: ${nodeDef})` : ''}`, async () => {
      const nodeDefCurrent = nodeDef
        ? Surveys.getNodeDefByName({ survey, name: nodeDef })
        : Surveys.getNodeDefRoot({ survey })

      const { validationResult, referencedNodeDefUuids } = await new NodeDefExpressionValidator().validate({
        expression,
        survey,
        nodeDefCurrent,
        selfReferenceAllowed,
        itemsFilter,
      })
      expect(validationResult.valid).toBe(validationResultExpected)

      const rerencedNodeDefUuids = [...referencedNodeDefUuids.values()]
      const referencedNodeDefNames = rerencedNodeDefUuids.map(
        (nodeDefUuid) => Surveys.getNodeDefByUuid({ survey, uuid: nodeDefUuid }).props.name
      )
      referencedNodeDefNames.sort()
      expect(referencedNodeDefNamesExpected).toEqual(referencedNodeDefNames)
    })
  })

  test('this.sibling_attr: cannot get child of attribute', async () => {
    const { validationResult } = await new NodeDefExpressionValidator().validate({
      expression: 'this.cluster_id + 1',
      survey,
      nodeDefCurrent: Surveys.getNodeDefByName({ survey, name: 'remarks' }),
    })
    expect(validationResult.valid).toBe(false)
    expect(validationResult.key).toBe(ValidatorErrorKeys.expressions.cannotGetChildOfAttribute)
    expect(validationResult.params).toEqual({ childName: 'cluster_id', parentName: 'remarks' })
  })
})
