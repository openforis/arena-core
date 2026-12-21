import { describe, expect, jest, test } from '@jest/globals'

import { ArenaRecordNodesMap, RecordNodes } from '../node'
import { ArenaSurvey, Surveys } from '../survey'
import { RecordBuilder, RecordNodeBuilders } from '../tests/builder/recordBuilder'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import * as RecordUpdaterFunctions from './_records/recordUpdater'
import { ArenaRecord } from './record'
import { RecordFixer } from './recordFixer'
import { RecordNodesUpdater } from './recordNodesUpdater'
import { Records } from './records'

const { entityDef, integerDef, textDef } = SurveyObjectBuilders
const { entity, attribute } = RecordNodeBuilders

const user = createTestAdminUser()

/**
 * Adding or removing nodes without side effect copies the whole record nodes map (and nodes index):
 * doing it once per node makes an update quadratic in the number of nodes.
 * These tests count the record copies made by an update and check that the count does not grow with the number of nodes
 * (the cost of the update then stays linear in the number of nodes).
 */
const countRecordCopies = async (update: () => unknown): Promise<number> => {
  const spies = [
    // used by RecordUpdateResult.addNode(s)
    jest.spyOn(RecordUpdaterFunctions, 'addNode'),
    jest.spyOn(RecordUpdaterFunctions, 'addNodes'),
    jest.spyOn(Records, 'addNode'),
    jest.spyOn(Records, 'addNodes'),
    jest.spyOn(Records, 'removeNode'),
    jest.spyOn(Records, 'removeNodes'),
  ]
  try {
    await update()
    return spies.reduce((count, spy) => count + spy.mock.calls.length, 0)
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

const SMALL_PLOTS_COUNT = 10
const LARGE_PLOTS_COUNT = 40

const createSurvey = async (): Promise<ArenaSurvey> =>
  new SurveyBuilder(
    user,
    entityDef(
      'cluster',
      integerDef('cluster_id').key(),
      entityDef(
        'plot',
        integerDef('plot_id').key(),
        integerDef('plot_attr'),
        textDef('remarks').requiredIf('true')
      ).multiple()
    )
  ).build()

const createRecord = (survey: ArenaSurvey, plotsCount: number): ArenaRecord =>
  new RecordBuilder(
    user,
    survey,
    entity(
      'cluster',
      attribute('cluster_id', 1),
      ...Array.from({ length: plotsCount }, (_, index) =>
        entity('plot', attribute('plot_id', index + 1), attribute('plot_attr', index), attribute('remarks', null))
      )
    )
  ).build()

const getNodeDefUuid = (survey: ArenaSurvey, name: string): string => Surveys.getNodeDefByName({ survey, name }).uuid

/**
 * Runs the update on a record with few plots and on one with many plots and returns the record copies made by each.
 */
const countRecordCopiesBySize = async (
  update: (params: { survey: ArenaSurvey; record: ArenaRecord; plotsCount: number }) => Promise<unknown>
): Promise<{ small: number; large: number }> => {
  const countForPlots = async (plotsCount: number) => {
    const survey = await createSurvey()
    const record = createRecord(survey, plotsCount)
    return countRecordCopies(() => update({ survey, record, plotsCount }))
  }
  return { small: await countForPlots(SMALL_PLOTS_COUNT), large: await countForPlots(LARGE_PLOTS_COUNT) }
}

describe('Record nodes update: the record copies do not grow with the number of nodes', () => {
  test('RecordFixer.insertMissingSingleNodes', async () => {
    const copies = await countRecordCopiesBySize(async ({ survey, record, plotsCount }) => {
      const plotAttrDefUuid = getNodeDefUuid(survey, 'plot_attr')
      const plotAttrNodeUuids = Records.getNodesByDefUuid(plotAttrDefUuid)(record).map((node) => node.uuid)
      const { record: recordWithoutPlotAttrs } = Records.removeNodes(plotAttrNodeUuids, { sideEffect: true })(record)

      const { record: recordFixed } = RecordFixer.insertMissingSingleNodes({
        survey,
        record: recordWithoutPlotAttrs,
        sideEffect: false,
      })

      expect(Records.getNodesByDefUuid(plotAttrDefUuid)(recordFixed)).toHaveLength(plotsCount)
    })
    // the record setup (removeNodes) is counted too: it is the same in both cases
    expect(copies.large).toBe(copies.small)
  })

  test('RecordFixer.fixRecord: nodes of deleted node defs', async () => {
    const copies = await countRecordCopiesBySize(async ({ survey, record }) => {
      const plotDefUuid = getNodeDefUuid(survey, 'plot')
      const plotAttrDefUuid = getNodeDefUuid(survey, 'plot_attr')
      // plot_attr not applicable in every plot: the deletion of its nodes updates every plot (child applicability)
      const plotsNotApplicable: ArenaRecordNodesMap = {}
      for (const plot of Records.getNodesByDefUuid(plotDefUuid)(record)) {
        plotsNotApplicable[plot.uuid] = RecordNodes.assocChildApplicability(plot, plotAttrDefUuid, false)
      }
      Records.addNodes(plotsNotApplicable, { sideEffect: true })(record)
      // plot_attr deleted from the survey
      delete survey.nodeDefs?.[plotAttrDefUuid]
      delete survey.nodeDefsIndex?.childDefUuidPresenceByParentUuid?.[plotDefUuid]?.[plotAttrDefUuid]

      const { record: recordFixed } = RecordFixer.fixRecord({ survey, record, sideEffect: false })

      expect(Records.getNodesByDefUuid(plotAttrDefUuid)(recordFixed)).toHaveLength(0)
      for (const plot of Records.getNodesByDefUuid(plotDefUuid)(recordFixed)) {
        expect(RecordNodes.isChildApplicable(plot, plotAttrDefUuid)).toBe(true)
      }
    })
    expect(copies.large).toBe(copies.small)
  })

  test('RecordNodesUpdater.updateRequiredFlags', async () => {
    const copies = await countRecordCopiesBySize(async ({ survey, record, plotsCount }) => {
      const plotDefUuid = getNodeDefUuid(survey, 'plot')
      const remarksDefUuid = getNodeDefUuid(survey, 'remarks')

      const { record: recordUpdated, nodes } = await RecordNodesUpdater.updateRequiredFlags({
        user,
        survey,
        record,
        nodeDefUuids: [remarksDefUuid],
        sideEffect: false,
      })

      // every plot updated
      expect(Object.keys(nodes)).toHaveLength(plotsCount)
      for (const plot of Records.getNodesByDefUuid(plotDefUuid)(recordUpdated)) {
        expect(RecordNodes.isChildRequired(plot, remarksDefUuid)).toBe(true)
      }
    })
    expect(copies.large).toBe(copies.small)
  })
})
