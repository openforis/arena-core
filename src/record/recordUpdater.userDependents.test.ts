import { beforeAll, describe, expect, jest, test } from '@jest/globals'

import { ArenaUser, AuthGroupName, UserFactory } from '../auth'
import { JavascriptExpressionEvaluator } from '../expression'
import { RecordNodes } from '../node'
import { ArenaSurvey, Surveys } from '../survey'
import { SurveyBuilder, SurveyObjectBuilders } from '../tests/builder/surveyBuilder'
import { createTestAdminUser } from '../tests/data'
import { TestUtils } from '../tests/testUtils'
import { Validations } from '../validation'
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

describe('RecordUpdater - user dependents: dependent nodes and validation', () => {
  const DATE_MODIFIED = '2020-01-01T00:00:00.000Z'
  let surveyProfiles: ArenaSurvey

  const createUser = (profile: string): ArenaUser =>
    UserFactory.createInstance({ email: `${profile}@openforis.org`, name: profile, extra: { profile } })

  const getNode = (record: ArenaRecord, name: string) =>
    Records.getNodesByDefUuid(Surveys.getNodeDefByName({ survey: surveyProfiles, name }).uuid)(record)[0]

  const isNodeValid = (record: ArenaRecord, name: string): boolean =>
    Validations.getFieldValidation(getNode(record, name).uuid)(Validations.getValidation(record)).valid

  const createRecord = async (user: ArenaUser): Promise<ArenaRecord> => {
    const record = RecordFactory.createInstance({ surveyUuid: surveyProfiles.uuid, user })
    const { record: recordUpdated } = await RecordUpdater.createRootEntity({
      user,
      survey: surveyProfiles,
      record,
      dateModified: DATE_MODIFIED,
    })
    return recordUpdated
  }

  beforeAll(async () => {
    surveyProfiles = await new SurveyBuilder(
      createTestAdminUser(),
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        textDef('checkpoint_note').applyIf("userProp('profile') == 'checkpoint'").required(),
        integerDef('checkpoint_default').applyIf("userProp('profile') == 'checkpoint'").defaultValue('5'),
        textDef('checkpoint_required').requiredIf("userProp('profile') == 'checkpoint'")
      )
    ).build()
  }, 10000)

  test('applicability changed: default values applied and validation updated', async () => {
    const record = await createRecord(createUser('company'))
    expect(isNodeValid(record, 'checkpoint_note')).toBe(true)

    const recordUpdated = await RecordUpdater.updateUserDependents({
      user: createUser('checkpoint'),
      survey: surveyProfiles,
      record,
    })

    expect(isNodeValid(recordUpdated, 'checkpoint_note')).toBe(false)
    expect(getNode(recordUpdated, 'checkpoint_default').value).toBe(5)
  })

  test('required if changed: required flag and validation updated', async () => {
    const record = await createRecord(createUser('company'))
    const requiredDefUuid = Surveys.getNodeDefByName({ survey: surveyProfiles, name: 'checkpoint_required' }).uuid
    expect(RecordNodes.isChildRequired(getRoot(record), requiredDefUuid)).toBe(false)

    const recordUpdated = await RecordUpdater.updateUserDependents({
      user: createUser('checkpoint'),
      survey: surveyProfiles,
      record,
    })

    expect(RecordNodes.isChildRequired(getRoot(recordUpdated), requiredDefUuid)).toBe(true)
    expect(isNodeValid(recordUpdated, 'checkpoint_required')).toBe(false)
  })

  test('nothing changed: record not modified', async () => {
    const user = createUser('company')
    const record = await createRecord(user)

    const recordUpdated = await RecordUpdater.updateUserDependents({ user, survey: surveyProfiles, record })

    expect(recordUpdated).toBe(record)
    expect(getRoot(recordUpdated).dateModified).toBe(DATE_MODIFIED)
    expect(recordUpdated.dateModified).toBe(record.dateModified)
  })
})

describe('RecordUpdater - user dependents: entity not applicable for the user', () => {
  const TREES = 5
  let surveyCompany: ArenaSurvey

  const createUser = (profile: string): ArenaUser =>
    UserFactory.createInstance({ email: `${profile}@openforis.org`, name: profile, extra: { profile } })

  const getDef = (name: string) => Surveys.getNodeDefByName({ survey: surveyCompany, name })

  const getNodes = (record: ArenaRecord, name: string) => Records.getNodesByDefUuid(getDef(name).uuid)(record)

  beforeAll(async () => {
    surveyCompany = await new SurveyBuilder(
      createTestAdminUser(),
      entityDef(
        'root_entity',
        integerDef('identifier').key(),
        // dependents of attributes in an entity not applicable for some users
        integerDef('dbh_sum').readOnly().defaultValue('sum(company_data.tree.dbh)'),
        integerDef('dbh_double_sum').readOnly().defaultValue('sum(company_data.tree.dbh_double)'),
        entityDef(
          'company_data',
          integerDef('trees_count').readOnly().defaultValue('count(tree)'),
          entityDef('tree', integerDef('dbh'), integerDef('dbh_double').readOnly().defaultValue('dbh * 2')).multiple()
        ).applyIf("userProp('profile') == 'company'")
      )
    ).build()
  }, 10000)

  const createRecordAsCompany = async (): Promise<ArenaRecord> => {
    const user = createUser('company')
    let { record } = await RecordUpdater.createRootEntity({
      user,
      survey: surveyCompany,
      record: RecordFactory.createInstance({ surveyUuid: surveyCompany.uuid, user }),
    })
    const [companyData] = getNodes(record, 'company_data')
    for (let index = 0; index < TREES; index++) {
      // sequential: each iteration updates the record
      ;({ record } = await RecordUpdater.createNodeAndDescendants({
        user,
        survey: surveyCompany,
        record,
        parentNode: companyData,
        nodeDef: getDef('tree') as any,
      })) // NOSONAR
      const dbh = getNodes(record, 'dbh')[index]
      ;({ record } = await RecordUpdater.updateAttributeValue({
        user,
        survey: surveyCompany,
        record,
        attributeUuid: dbh.uuid,
        value: 10,
      })) // NOSONAR
    }
    return record
  }

  test('default values of the nodes in it are reset without evaluating their expressions', async () => {
    const record = await createRecordAsCompany()
    expect(getNodes(record, 'trees_count')[0].value).toBe(TREES)
    expect(getNodes(record, 'dbh_double').map((node) => node.value)).toEqual(Array(TREES).fill(20))

    const evaluateSpy = jest.spyOn(JavascriptExpressionEvaluator.prototype, 'evaluate')
    let recordUpdated: ArenaRecord
    try {
      recordUpdated = await RecordUpdater.updateUserDependents({
        user: createUser('other'),
        survey: surveyCompany,
        record,
      })
      const evaluatedExpressions = new Set(evaluateSpy.mock.calls.map(([expression]) => expression))
      expect(evaluatedExpressions.has('count(tree)')).toBe(false)
      expect(evaluatedExpressions.has('dbh * 2')).toBe(false)
    } finally {
      evaluateSpy.mockRestore()
    }

    expect(RecordNodes.isChildApplicable(getRoot(recordUpdated), getDef('company_data').uuid)).toBe(false)
    expect(getNodes(recordUpdated, 'trees_count')[0].value).toBeNull()
    expect(getNodes(recordUpdated, 'dbh_double').map((node) => node.value)).toEqual(Array(TREES).fill(null))
  })

  test('dependents of the nodes in it are updated only if their value changes', async () => {
    const record = await createRecordAsCompany()
    expect(getNodes(record, 'dbh_sum')[0].value).toBe(TREES * 10)
    expect(getNodes(record, 'dbh_double_sum')[0].value).toBe(TREES * 20)

    const evaluateSpy = jest.spyOn(JavascriptExpressionEvaluator.prototype, 'evaluate')
    let recordUpdated: ArenaRecord
    try {
      recordUpdated = await RecordUpdater.updateUserDependents({
        user: createUser('other'),
        survey: surveyCompany,
        record,
      })
      const evaluatedExpressions = new Set(evaluateSpy.mock.calls.map(([expression]) => expression))
      // dbh values not changed
      expect(evaluatedExpressions.has('sum(company_data.tree.dbh)')).toBe(false)
      // dbh_double values reset
      expect(evaluatedExpressions.has('sum(company_data.tree.dbh_double)')).toBe(true)
    } finally {
      evaluateSpy.mockRestore()
    }
    expect(getNodes(recordUpdated, 'dbh_sum')[0].value).toBe(TREES * 10)
    expect(getNodes(recordUpdated, 'dbh_double_sum')[0].value).toBe(0)

    // applicable again for the company user: default values applied again, dependents updated
    const recordUpdatedAgain = await RecordUpdater.updateUserDependents({
      user: createUser('company'),
      survey: surveyCompany,
      record: recordUpdated,
    })
    expect(getNodes(recordUpdatedAgain, 'dbh_double').map((node) => node.value)).toEqual(Array(TREES).fill(20))
    expect(getNodes(recordUpdatedAgain, 'dbh_double_sum')[0].value).toBe(TREES * 20)
  })
})
