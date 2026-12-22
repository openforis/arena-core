import { ArenaAppInfo } from '../app'
import { ArenaUuid } from '../common'

export type ArenaAuthToken = {
  token: string
  dateCreated: Date
  expiresAt: Date
}

export type ArenaUserAuthRefreshTokenProps = {
  appInfo?: ArenaAppInfo
  ipAddress?: string
  userAgent?: string
}

export type ArenaUserAuthRefreshToken = ArenaAuthToken & {
  uuid: ArenaUuid
  userUuid: ArenaUuid
  props: ArenaUserAuthRefreshTokenProps
  revoked?: boolean
}

export type ArenaUserTokenPayload = {
  userUuid: ArenaUuid
}

export type ArenaUserAuthTokenPayload = ArenaUserTokenPayload & {
  uuid?: ArenaUuid
}

export type ArenaUserAuthRefreshTokenPayload = ArenaUserTokenPayload & {
  uuid: ArenaUuid
}

export type ArenaDownloadAuthTokenPayload = ArenaUserTokenPayload & {
  fileName: string
}
