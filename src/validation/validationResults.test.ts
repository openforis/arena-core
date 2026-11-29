import { describe, expect, test } from '@jest/globals'

import { LanguageCode } from '../language'
import { ValidationResults } from './validationResults'
import { ArenaValidationResult } from './validation'

const newResult = (messages: { [lang: string]: string }): ArenaValidationResult => ({
  key: 'record.attribute.customValidation',
  valid: false,
  messages,
})

describe('ValidationResults.getMessage', () => {
  test('returns the message in the requested language', () => {
    const result = newResult({ en: 'Too high', fr: 'Trop haut' })
    expect(ValidationResults.getMessage(LanguageCode.fr, LanguageCode.en)(result)).toBe('Trop haut')
  })

  test('falls back to the default language when the message in the requested language is missing or empty', () => {
    const result = newResult({ es: 'Demasiado alto', en: 'Too high', fr: ' ' })
    expect(ValidationResults.getMessage(LanguageCode.fr, LanguageCode.en)(result)).toBe('Too high')
    expect(ValidationResults.getMessage(LanguageCode.it, LanguageCode.en)(result)).toBe('Too high')
  })

  test('falls back to the first non-empty message without default language', () => {
    const result = newResult({ en: '', es: 'Demasiado alto' })
    expect(ValidationResults.getMessage(LanguageCode.fr)(result)).toBe('Demasiado alto')
  })

  test('returns undefined when there are no messages', () => {
    expect(ValidationResults.getMessage(LanguageCode.en)(newResult({}))).toBeUndefined()
  })
})
