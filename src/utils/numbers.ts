import BigNumber from 'bignumber.js'
import { toCardinal as toCardinalEn } from 'n2words/en'
import { toCardinal as toCardinalEs } from 'n2words/es'
import { toCardinal as toCardinalFr } from 'n2words/fr'
import { toCardinal as toCardinalJa } from 'n2words/ja'
import { toCardinal as toCardinalPt } from 'n2words/pt-PT'
import { toCardinal as toCardinalRu } from 'n2words/ru'

import { LanguageCode } from '../language'
import { Objects } from './_objects'

BigNumber.config({
  FORMAT: {
    decimalSeparator: '.',
    groupSeparator: ',',
    groupSize: 3,
  },
})

// Number() reads hex, octal and binary notations too (e.g. '0x10' is 16)
const nonDecimalNotationRegExp = /^0[box]/i

/**
 * Converts the given value to a number: NaN if it is empty, blank, a boolean or a string in non decimal notation.
 */
const toNumber = (num: any): number => {
  if (Objects.isEmpty(num) || typeof num === 'boolean') return Number.NaN
  if (typeof num === 'string') {
    const trimmed = num.trim()
    if (trimmed.length === 0 || nonDecimalNotationRegExp.test(trimmed)) return Number.NaN
  }
  return Number(num)
}

/**
 * Returns the absolute modulus of the specified value. The result will always be a positive number.
 * @param {!number} modulus - The modulus to apply.
 * @returns {number} - The result of the modulus (always positive or 0).
 */
const absMod =
  (modulus: number) =>
  (value: number): number =>
    ((value % modulus) + modulus) % modulus

const between = (value: number, min: number, max: number): boolean => min <= value && max >= value

const isFloat = (value: any): boolean => {
  const number = toNumber(value)
  return Number.isFinite(number)
}

const isInteger = (value: any): boolean => {
  const number = toNumber(value)
  return Number.isInteger(number)
}

/**
 * Formats the given value to the specified fixed decimal digits (null if the value is not a finite number).
 */
const formatDecimal = (value: number | null | undefined, decimalDigits = Number.NaN): string | null => {
  if (!Number.isFinite(toNumber(value))) return null
  const num = new BigNumber(value as number)

  if (decimalDigits > 0) {
    // round to fixed number of decimal digits
    return num.toFormat(decimalDigits)
  }
  if (decimalDigits === 0) {
    // format as integer
    return num.toFormat(0, { groupSeparator: '' })
  }
  // plain notation (toString would use the exponential one for very small or big numbers, e.g. 1e-7)
  return num.toFixed()
}

/**
 * Formats the given value to a rounded integer.
 *
 * @param {number} value - The value to format.
 * @returns {string} - The formatted value or null if the value is not a finite number.
 */
const formatInteger = (value: number | null | undefined): string | null => formatDecimal(value, 0)

const limit =
  ({ minValue = Number.NaN, maxValue = Number.NaN }) =>
  (value: number) => {
    let result = Number(value)
    // NOTE: 0 is a valid bound
    if (!Number.isNaN(minValue)) result = Math.max(minValue, result)
    if (!Number.isNaN(maxValue)) result = Math.min(maxValue, result)
    return result
  }

const roundToPrecision = (value: any, precision = Number.NaN) => {
  const num = toNumber(value)
  if (Number.isNaN(num)) return Number.NaN
  if (Number.isNaN(precision)) return num
  // decimal arithmetic (1.005 * 100 is 100.49999... in floating point); halves rounded away from zero, as formatDecimal
  return new BigNumber(num).shiftedBy(precision).integerValue(BigNumber.ROUND_HALF_UP).shiftedBy(-precision).toNumber()
}

const toCardinalByLang: Partial<Record<LanguageCode, (value: number | string | bigint) => string>> = {
  [LanguageCode.en]: toCardinalEn,
  [LanguageCode.es]: toCardinalEs,
  [LanguageCode.fr]: toCardinalFr,
  [LanguageCode.ja]: toCardinalJa,
  [LanguageCode.pt]: toCardinalPt,
  [LanguageCode.ru]: toCardinalRu,
}

/**
 * Converts the given number to words (cardinal form) in the specified language.
 * Falls back to English if the specified language is not supported.
 *
 * @returns The number in words, or null if the value is not a finite number or cannot be converted (e.g. too large).
 */
const toWords = (value: any, lang: LanguageCode = LanguageCode.en): string | null => {
  const number = toNumber(value)
  if (!Number.isFinite(number)) return null
  const toCardinal = toCardinalByLang[lang] ?? toCardinalByLang[LanguageCode.en]!
  try {
    return toCardinal(number)
  } catch {
    return null
  }
}

export const Numbers = {
  absMod,
  between,
  formatDecimal,
  formatInteger,
  isFloat,
  isInteger,
  limit,
  roundToPrecision,
  toNumber,
  toWords,
}
