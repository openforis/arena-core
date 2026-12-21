import { describe, test, expect, beforeAll } from '@jest/globals'

import { ArenaUser } from '../auth'
import { Validations } from '../validation'
import { RecordFactory } from './factory'
import { RecordUpdater } from './recordUpdater'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { freezeDate } from '../tests/freezeDate'
import { TestUtils } from '../tests/testUtils'

const { dateDef, entityDef, integerDef, timeDef } = SurveyObjectBuilders

freezeDate(new Date('2026-12-20T22:00:00.000Z'))

let user: ArenaUser

describe('RecordUpdater - now() function and time zone offset of the user', () => {
  beforeAll(async () => {
    user = createTestAdminUser()
  }, 10000)

  // timezoneOffset as returned by Date.getTimezoneOffset (e.g. -600 for UTC+10)
  test.each([
    { timezoneOffset: undefined, expectedDate: '2026-12-20', expectedTime: '22:00' },
    { timezoneOffset: 0, expectedDate: '2026-12-20', expectedTime: '22:00' },
    { timezoneOffset: -600, expectedDate: '2026-12-21', expectedTime: '08:00' },
    { timezoneOffset: -330, expectedDate: '2026-12-21', expectedTime: '03:30' },
    { timezoneOffset: 300, expectedDate: '2026-12-20', expectedTime: '17:00' },
  ])(
    'timezoneOffset $timezoneOffset: default values $expectedDate $expectedTime and no "date in the future" error',
    async ({ timezoneOffset, expectedDate, expectedTime }) => {
      const survey = await new SurveyBuilder(
        user,
        entityDef(
          'root_entity',
          integerDef('identifier').key(),
          dateDef('visit_date').defaultValue('now()').validationExpressions('visit_date <= now()'),
          timeDef('visit_time').defaultValue('now()')
        )
      ).build()

      const { record } = await RecordUpdater.createRootEntity({
        user,
        survey,
        record: RecordFactory.createInstance({ surveyUuid: survey.uuid, user }),
        timezoneOffset,
      })

      const visitDate = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.visit_date' })
      const visitTime = TestUtils.getNodeByPath({ survey, record, path: 'root_entity.visit_time' })
      expect(visitDate.value).toBe(expectedDate)
      expect(visitTime.value).toBe(expectedTime)

      const visitDateValidation = Validations.getFieldValidation(visitDate.uuid)(Validations.getValidation(record))
      expect(Validations.isValid(visitDateValidation)).toBeTruthy()
    }
  )
})
