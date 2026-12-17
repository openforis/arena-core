import { beforeAll, describe, expect, test } from '@jest/globals'

import { ArenaUser, AuthGroupName, UserFactory } from '../auth'
import { RecordNodes } from '../node'
import { ArenaSurvey, Surveys } from '../survey'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { TestUtils } from '../tests/testUtils'
import { RecordFactory } from './factory'
import { ArenaRecord } from './record'
import { RecordUpdater } from './recordUpdater'
import { Records } from './records'

const { entityDef, integerDef, textDef } = SurveyObjectBuilders

let survey: ArenaSurvey

// extra prop of the user in the survey (as set in Arena when editing the user of a survey)
const createSurveyUser = (email: string, profile: string): ArenaUser => {
  const user = UserFactory.createInstance({ email, name: email })
  user.authGroups = [
    { name: AuthGroupName.dataEditor, surveyUuid: survey.uuid, props: { extra: { profile_acces: profile } } } as any,
  ]
  return user
}

const getRoot = (record: ArenaRecord) => Records.getRoot(record)!

const getNodeDef = (name: string) => Surveys.getNodeDefByName({ survey, name })

const isChildEditable = (record: ArenaRecord, parentName: string, childName: string): boolean => {
  const [parentNode] = Records.getNodesByDefUuid(getNodeDef(parentName).uuid)(record)
  return RecordNodes.isChildEditable(parentNode, getNodeDef(childName).uuid)
}

const getValue = (record: ArenaRecord, path: string): any => TestUtils.getNodeByPath({ survey, record, path }).value

describe('RecordUpdater - user dependents', () => {
  beforeAll(async () => {
    survey = await new SurveyBuilder(
      createTestAdminUser(),
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        textDef('profile').readOnly().defaultValue("userProp('profile_acces')"),
        textDef('created_by').readOnly().defaultValue('userEmail()').defaultValueEvaluatedOnlyOneTime(),
        textDef('admin_note').visibleIf("userProp('profile_acces') == 'admin'"),
        textDef('checkpoint_only_note').applyIf("userProp('profile_acces') == 'checkpoint'"),
        entityDef(
          'transport_data',
          textDef('transport_number').editableIf("userProp('profile_acces') == 'company'"),
          entityDef('transport', textDef('species')).multiple().editableIf("userProp('profile_acces') == 'company'"),
          entityDef('checkpoint_control', textDef('control_note'))
            .multiple()
            .editableIf("userProp('profile_acces') == 'checkpoint'")
        )
          .multiple()
          .editableIf("userProp('profile_acces') == 'company' || userProp('profile_acces') == 'checkpoint'")
      )
    ).build()
  }, 10000)

  const createRecordAsCompany = async (): Promise<ArenaRecord> => {
    const companyUser = createSurveyUser('company@openforis.org', 'company')
    const record = RecordFactory.createInstance({ surveyUuid: survey.uuid, user: companyUser })
    const { record: recordWithRoot } = await RecordUpdater.createRootEntity({ user: companyUser, survey, record })
    const { record: recordUpdated } = await RecordUpdater.createNodeAndDescendants({
      user: companyUser,
      survey,
      record: recordWithRoot,
      parentNode: getRoot(recordWithRoot),
      nodeDef: getNodeDef('transport_data') as any,
    })
    return recordUpdated
  }

  test('record created by another user: state evaluated again for the user opening it', async () => {
    const record = await createRecordAsCompany()
    expect(getValue(record, 'root_entity.profile')).toBe('company')
    expect(isChildEditable(record, 'transport_data', 'checkpoint_control')).toBe(false)
    expect(isChildEditable(record, 'transport_data', 'transport')).toBe(true)

    const checkpointUser = createSurveyUser('checkpoint@openforis.org', 'checkpoint')
    const recordUpdated = await RecordUpdater.updateUserDependents({ user: checkpointUser, survey, record })

    expect(isChildEditable(recordUpdated, 'transport_data', 'checkpoint_control')).toBe(true)
    expect(isChildEditable(recordUpdated, 'transport_data', 'transport')).toBe(false)
    expect(isChildEditable(recordUpdated, 'transport_data', 'transport_number')).toBe(false)
    expect(isChildEditable(recordUpdated, 'root_entity', 'transport_data')).toBe(true)
    expect(RecordNodes.isChildApplicable(getRoot(recordUpdated), getNodeDef('checkpoint_only_note').uuid)).toBe(true)
    expect(RecordNodes.isChildVisible(getRoot(recordUpdated), getNodeDef('admin_note').uuid)).toBe(false)
    // default value evaluated again, unless evaluated only one time
    expect(getValue(recordUpdated, 'root_entity.profile')).toBe('checkpoint')
    expect(getValue(recordUpdated, 'root_entity.created_by')).toBe('company@openforis.org')
    // the record passed is not modified
    expect(isChildEditable(record, 'transport_data', 'checkpoint_control')).toBe(false)
  })

  test('user extra props stored in the user (not in the survey auth group) are used too', async () => {
    const record = await createRecordAsCompany()
    const user = UserFactory.createInstance({ email: 'u@openforis.org', name: 'u', extra: { profile_acces: 'admin' } })

    const recordUpdated = await RecordUpdater.updateUserDependents({ user, survey, record })

    expect(RecordNodes.isChildVisible(getRoot(recordUpdated), getNodeDef('admin_note').uuid)).toBe(true)
    expect(isChildEditable(recordUpdated, 'root_entity', 'transport_data')).toBe(false)
    expect(getValue(recordUpdated, 'root_entity.profile')).toBe('admin')
  })

  test('user without the extra prop: user dependent nodes not editable', async () => {
    const record = await createRecordAsCompany()
    const user = UserFactory.createInstance({ email: 'u@openforis.org', name: 'u' })

    const recordUpdated = await RecordUpdater.updateUserDependents({ user, survey, record })

    expect(isChildEditable(recordUpdated, 'root_entity', 'transport_data')).toBe(false)
    expect(isChildEditable(recordUpdated, 'transport_data', 'checkpoint_control')).toBe(false)
  })
})
