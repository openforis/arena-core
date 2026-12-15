import { ArenaUuid } from '../common'
export enum MessageStatus {
  Draft = 'draft',
  Sent = 'sent',
  Archived = 'archived',
}

export enum MessageTargetUserType {
  All = 'all',
  SystemAdmins = 'system_admins',
  SurveyAdmins = 'survey_admins',
  SurveyManagers = 'survey_managers',
  DataAnalysts = 'data_analysts',
  DataCleaners = 'data_cleaners',
  DataEditors = 'data_editors',
  Individual = 'individual',
}

export enum MessageNotificationType {
  Email = 'email',
  PushNotification = 'push_notification',
}

// how important a message is: the apps can show it differently (e.g. color, icon) according to it
export enum MessageSeverity {
  Info = 'info',
  Warning = 'warning',
  Critical = 'critical',
}

export enum MessagePropsKey {
  subject = 'subject',
  body = 'body',
  targetAppIds = 'targetAppIds',
  targetUserTypes = 'targetUserTypes',
  targetUserEmails = 'targetUserEmails',
  targetUserUuids = 'targetUserUuids',
  targetExcludedUserEmails = 'targetExcludedUserEmails',
  notificationTypes = 'notificationTypes',
  dateScheduledAt = 'dateScheduledAt',
  dateValidUntil = 'dateValidUntil',
  severity = 'severity',
}

export type MessageProps = {
  [MessagePropsKey.subject]?: string
  [MessagePropsKey.body]?: string
  [MessagePropsKey.targetAppIds]: string[]
  [MessagePropsKey.targetUserTypes]: MessageTargetUserType[]
  [MessagePropsKey.targetUserEmails]?: string[]
  [MessagePropsKey.targetUserUuids]?: ArenaUuid[]
  [MessagePropsKey.targetExcludedUserEmails]?: string[]
  [MessagePropsKey.notificationTypes]: MessageNotificationType[]
  [MessagePropsKey.dateScheduledAt]?: Date
  [MessagePropsKey.dateValidUntil]?: Date
  [MessagePropsKey.severity]?: MessageSeverity
}

/**
 * Represents a message record in the database.
 */
export type ArenaMessage = {
  uuid: ArenaUuid
  status: MessageStatus
  props?: MessageProps
  createdByUserUuid: ArenaUuid
  dateCreated?: Date
  dateModified?: Date
}
