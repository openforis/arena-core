import { beforeEach, describe, test, expect } from '@jest/globals'

import { ArenaNodeDefEntity, NodeDefs } from '../nodeDef'
import { NodeDefsFixer, ArenaSurvey, Surveys } from '../survey'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { Objects, UUIDs } from '../utils'

const { booleanDef, entityDef, integerDef } = SurveyObjectBuilders

let survey: ArenaSurvey

describe('Survey NodeDefsFixer', () => {
  beforeEach(async () => {
    const user = createTestAdminUser()

    survey = await new SurveyBuilder(
      user,
      entityDef(
        'cluster',
        integerDef('cluster_id').key(),
        integerDef('cluster_attr'),
        booleanDef('accessible'),
        entityDef('plot', integerDef('plot_id').key(), integerDef('plot_attribute')).multiple()
      )
    ).build()

    const cycle = '0'
    const rootDef = Surveys.getNodeDefRoot({ survey })
    const clusterIdDef = Surveys.getNodeDefByName({ survey, name: 'cluster_id' })
    const clusterAttrDef = Surveys.getNodeDefByName({ survey, name: 'cluster_attr' })
    const plotDef: ArenaNodeDefEntity = Surveys.getNodeDefByName({ survey, name: 'plot' }) as ArenaNodeDefEntity
    const plotPageUuid = UUIDs.v4()
    Objects.setInPath({ obj: plotDef, path: ['props', 'layout', cycle, 'pageUuid'], value: plotPageUuid })

    const rootLayoutChildren = [
      { i: clusterIdDef.uuid, x: 0, y: 0 },
      { i: clusterAttrDef.uuid, x: 0, y: 1 },
    ]
    Objects.setInPath({ obj: rootDef, path: ['props', 'layout', cycle, 'layoutChildren'], value: rootLayoutChildren })
    const rootLayoutIndexChildren = [plotDef.uuid]
    Objects.setInPath({
      obj: rootDef,
      path: ['props', 'layout', cycle, 'indexChildren'],
      value: rootLayoutIndexChildren,
    })
  })

  test('Hierarchy fixed', () => {
    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    plotDef.meta.h.unshift('NOT_EXISTING_NODE_DEF_UUID')

    const { nodeDefs, updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({ nodeDefs: survey.nodeDefs!, cycles: ['0'] })

    const updatedNodeDefsArray = Object.values(updatedNodeDefs)
    // all node defs in "nodeDefs"
    expect(Object.values(nodeDefs)).toHaveLength(7)
    // expect 1 updated node def (plot)
    expect(updatedNodeDefsArray).toHaveLength(1)
    expect(NodeDefs.getName(updatedNodeDefsArray[0])).toBe('plot')
    // expect same node defs objects in nodeDefs and updatedNodeDefs
    expect(updatedNodeDefs[plotDef.uuid]).toBe(nodeDefs[plotDef.uuid])
  })

  test('Hierarchy fixed with multiple cycles (fix of the first cycle kept)', () => {
    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    const hierarchyExpected = [...plotDef.meta.h]
    plotDef.meta.h.unshift('NOT_EXISTING_NODE_DEF_UUID')

    const { nodeDefs, updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({
      nodeDefs: survey.nodeDefs!,
      cycles: ['0', '1'],
    })

    expect(nodeDefs[plotDef.uuid].meta.h).toEqual(hierarchyExpected)
    expect(nodeDefs[plotDef.uuid]).toBe(updatedNodeDefs[plotDef.uuid])
  })

  test('Hierarchy fixed when it has the right length but wrong content (node def moved at the same depth)', () => {
    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    const rootDef = Surveys.getNodeDefRoot({ survey })
    plotDef.meta.h = ['OTHER_PARENT_UUID']

    const { updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({ nodeDefs: survey.nodeDefs!, cycles: ['0'] })

    expect(Object.keys(updatedNodeDefs)).toEqual([plotDef.uuid])
    expect(NodeDefs.getMetaHierarchy(updatedNodeDefs[plotDef.uuid])).toEqual([rootDef.uuid])
  })

  test('Hierarchy fix with missing parent node def: explicit error', () => {
    const plotIdDef = Surveys.getNodeDefByName({ survey, name: 'plot_id' })
    const nodeDefs = { ...survey.nodeDefs!, [plotIdDef.uuid]: { ...plotIdDef, parentUuid: 'MISSING_PARENT_UUID' } }

    expect(() => NodeDefsFixer.fixNodeDefs({ nodeDefs, cycles: ['0'] })).toThrow('nodeDef.parentNotFound')
  })

  test('Layout index children fixed', () => {
    const cycle = '0'
    const rootDef = Surveys.getNodeDefRoot({ survey })
    const layoutIndexChildren = NodeDefs.getChildrenEntitiesInOwnPageUuids(cycle)(rootDef)
    layoutIndexChildren.push(UUIDs.v4()) // add a non existing uuid to indexChildren

    const { nodeDefs, updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({ nodeDefs: survey.nodeDefs!, cycles: [cycle] })
    const updatedNodeDefsArray = Object.values(updatedNodeDefs)
    expect(Object.values(nodeDefs)).toHaveLength(7)
    expect(updatedNodeDefsArray).toHaveLength(1)
    const updatedNodeDef = updatedNodeDefsArray[0] as ArenaNodeDefEntity
    expect(NodeDefs.getName(updatedNodeDef)).toBe('cluster')

    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    expect(NodeDefs.getChildrenEntitiesInOwnPageUuids(cycle)(updatedNodeDef)).toEqual([plotDef.uuid])
  })

  test('Layout children fixed', () => {
    const cycle = '0'
    const rootDef = Surveys.getNodeDefRoot({ survey })
    const plotDef = Surveys.getNodeDefByName({ survey, name: 'plot' })
    const layoutChildren = NodeDefs.getLayoutChildren(cycle)(rootDef)
    layoutChildren.push({ i: plotDef.uuid, x: 0, y: 2 }) // add plot def in layout children (it has its own page, it cannot be in layoutChildren)

    const { nodeDefs, updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({ nodeDefs: survey.nodeDefs!, cycles: [cycle] })
    const updatedNodeDefsArray = Object.values(updatedNodeDefs)
    expect(Object.values(nodeDefs)).toHaveLength(7)
    expect(updatedNodeDefsArray).toHaveLength(1)
    const updatedNodeDef = updatedNodeDefsArray[0] as ArenaNodeDefEntity
    expect(NodeDefs.getName(updatedNodeDef)).toBe('cluster')

    expect(NodeDefs.getLayoutChildren(cycle)(updatedNodeDef)).toHaveLength(2)
  })

  test('No cycles: node defs returned unchanged', () => {
    const { nodeDefs, updatedNodeDefs } = NodeDefsFixer.fixNodeDefs({ nodeDefs: survey.nodeDefs!, cycles: [] })
    expect(nodeDefs).toEqual(survey.nodeDefs)
    expect(Object.values(nodeDefs)).toHaveLength(7)
    expect(updatedNodeDefs).toEqual({})
  })
})
