import { ArenaLabels, LanguageCode } from '../language'
import { ArenaValidationResult, ValidationSeverity } from './validation'

const getKey = (result: ArenaValidationResult): string | undefined => result?.key

const getParams = (result: ArenaValidationResult): { [key: string]: any } | undefined => result?.params

const getSeverity = (result: ArenaValidationResult): ValidationSeverity => result?.severity ?? ValidationSeverity.error

const getMessages = (result: ArenaValidationResult): ArenaLabels | undefined => result?.messages

/**
 * Returns the message in the specified language; if missing or empty, falls back to the one in defaultLang (if specified),
 * then to the first non-empty message.
 */
const getMessage =
  (lang: LanguageCode, defaultLang?: LanguageCode) =>
  (result: ArenaValidationResult): string | undefined => {
    const messages = result?.messages ?? {}
    const candidates = [messages[lang], defaultLang ? messages[defaultLang] : undefined, ...Object.values(messages)]
    return candidates.find((message) => message != null && message.trim().length > 0)
  }

const hasMessages = (result: ArenaValidationResult): boolean =>
  result?.messages != null && Object.keys(result.messages).length > 0

const isError = (result: ArenaValidationResult): boolean => getSeverity(result) === ValidationSeverity.error

export const ValidationResults = {
  getKey,
  getParams,
  getSeverity,
  getMessages,
  getMessage,
  hasMessages,
  isError,
}
