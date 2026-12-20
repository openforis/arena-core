import { describe, test, expect } from '@jest/globals'

import { NodeDefFactory, NodeDefType } from '../nodeDef'
import { DateFormats, Dates } from '../utils'
import { RecordNodeFactory } from './factory'
import { getValueEqualityKey, RecordNodeValues } from './nodeValues'

const buildTimeNode = (value: string | undefined) =>
  RecordNodeFactory.createInstance({ nodeDefUuid: 'time-def-uuid', recordUuid: 'record-uuid', value })

describe('RecordNodeValues time getters', () => {
  test('getTimeHour and getTimeMinute read an HH:mm value', () => {
    const node = buildTimeNode('14:30')
    expect(RecordNodeValues.getTimeHour(node)).toBe(14)
    expect(RecordNodeValues.getTimeMinute(node)).toBe(30)
  })

  test('getTimeSeconds reads the third part of an HH:mm:ss value', () => {
    const node = buildTimeNode('14:30:45')
    expect(RecordNodeValues.getTimeSeconds(node)).toBe(45)
  })

  test('getTimeSeconds defaults to 0 for an HH:mm value with no seconds part', () => {
    const node = buildTimeNode('14:30')
    expect(RecordNodeValues.getTimeSeconds(node)).toBe(0)
  })

  test('getTimeMinute still returns NaN for a malformed value with a missing part (unchanged by the seconds fix)', () => {
    const node = buildTimeNode('14')
    expect(Number.isNaN(RecordNodeValues.getTimeMinute(node))).toBe(true)
  })

  test('getTimeSeconds returns NaN for a malformed (present but non-numeric) seconds part, unlike a missing one', () => {
    const node = buildTimeNode('14:30:xx')
    expect(Number.isNaN(RecordNodeValues.getTimeSeconds(node))).toBe(true)
  })
})

describe('time value equality (via record-level comparator wiring)', () => {
  // Exercised indirectly through arena's core/record/nodeValues.js in the arena repo (Task 9);
  // here we only verify the underlying format-conversion primitives arena-core exposes.
  test('an HH:mm value and its HH:mm:ss equivalent convert to the same timeWithSeconds string', () => {
    const fromShort = Dates.convertDate({
      dateStr: '14:30',
      formatFrom: DateFormats.timeStorage,
      formatTo: DateFormats.timeWithSeconds,
    })
    const fromLong = Dates.convertDate({
      dateStr: '14:30:00',
      formatFrom: DateFormats.timeWithSeconds,
      formatTo: DateFormats.timeWithSeconds,
    })
    expect(fromShort).toBe(fromLong)
  })

  test('two values that differ only in seconds convert to different timeWithSeconds strings', () => {
    const a = Dates.convertDate({
      dateStr: '14:30:00',
      formatFrom: DateFormats.timeWithSeconds,
      formatTo: DateFormats.timeWithSeconds,
    })
    const b = Dates.convertDate({
      dateStr: '14:30:45',
      formatFrom: DateFormats.timeWithSeconds,
      formatTo: DateFormats.timeWithSeconds,
    })
    expect(a).not.toBe(b)
  })
})

describe('NodeValues.isValueEqual - time', () => {
  const nodeDef = { type: NodeDefType.time } as any

  test('treats "14:30" and "14:30:00" as equal', () => {
    expect(RecordNodeValues.isValueEqual({ survey: {} as any, nodeDef, value: '14:30', valueSearch: '14:30:00' })).toBe(
      true
    )
  })

  test('treats "14:30:00" and "14:30:45" as different', () => {
    expect(
      RecordNodeValues.isValueEqual({ survey: {} as any, nodeDef, value: '14:30:00', valueSearch: '14:30:45' })
    ).toBe(false)
  })
})

describe('getValueEqualityKey', () => {
  const survey = {} as any
  const emptyValues = [null, undefined, '', Number.NaN, {}, []]
  const valuesByType: { [type: string]: any[] } = {
    [NodeDefType.boolean]: [...emptyValues, true, false, 'true', 'false'],
    [NodeDefType.code]: [
      ...emptyValues,
      { code: '1' },
      { code: '01' },
      { code: '2' },
      { code: 1 },
      { code: '' },
      { label: 'a' },
      // items not in the survey ref data
      { itemUuid: 'item-1' },
      { itemUuid: 'item-2' },
      { itemUuid: 'item-1', code: '1' },
    ],
    [NodeDefType.date]: [...emptyValues, '2024-03-01', '01/03/2024', '2024-03-02', 'not a date'],
    [NodeDefType.decimal]: [...emptyValues, 1, '1', 1.5, '1.5', '1.50', 0, '0', -1],
    [NodeDefType.integer]: [...emptyValues, 1, '1', 2, '01', 0, '0', 10],
    [NodeDefType.taxon]: [
      ...emptyValues,
      { taxonUuid: 'a' },
      { taxonUuid: 'b' },
      { taxonUuid: 'a', vernacularNameUuid: 'v' },
      { x: 1 },
    ],
    [NodeDefType.text]: [...emptyValues, 'a', 'A', 'a ', '1', 1],
    [NodeDefType.time]: [...emptyValues, '14:30', '14:30:00', '14:31', '25:99'],
  }

  test.each(Object.entries(valuesByType))('%s: same key if and only if the values are equal', (type, values) => {
    const nodeDef = { type } as any
    // compare every value with itself, with a copy of itself and with every other value
    const valuesWithCopies = values.flatMap((value) => [value, structuredClone(value)])
    for (const value of valuesWithCopies) {
      for (const valueSearch of valuesWithCopies) {
        const key = getValueEqualityKey({ survey, nodeDef, value })
        const keySearch = getValueEqualityKey({ survey, nodeDef, value: valueSearch })
        if (key !== undefined && keySearch !== undefined) {
          const equal = RecordNodeValues.isValueEqual({ survey, nodeDef, value, valueSearch })
          expect({ value, valueSearch, sameKey: key === keySearch }).toEqual({ value, valueSearch, sameKey: equal })
        }
      }
    }
  })

  test('code values with the same item not in the survey ref data are equal and have the same key', () => {
    const nodeDef = { type: NodeDefType.code } as any
    const value = { itemUuid: 'item-1' }
    const valueSearch = { itemUuid: 'item-1' }
    expect(RecordNodeValues.isValueEqual({ survey, nodeDef, value, valueSearch })).toBe(true)
    const key = getValueEqualityKey({ survey, nodeDef, value })
    expect(key).toBeDefined()
    expect(key).toBe(getValueEqualityKey({ survey, nodeDef, value: valueSearch }))
  })

  test('keys cannot be built for values that are not equal to their copies', () => {
    const nodeDef = { type: NodeDefType.integer } as any
    for (const value of [Number.NaN, {}, []]) {
      expect(getValueEqualityKey({ survey, nodeDef, value })).toBeUndefined()
    }
    expect(
      getValueEqualityKey({ survey, nodeDef: { type: NodeDefType.coordinate } as any, value: { x: 1 } })
    ).toBeUndefined()
  })
})

describe('code attribute value props', () => {
  test('label is a value prop of code attributes', () => {
    const nodeDef = NodeDefFactory.createInstance({ type: NodeDefType.code })
    expect(RecordNodeValues.ValuePropsCode.label).toBe('label')
    expect(RecordNodeValues.isValueProp({ nodeDef, prop: 'label' })).toBe(true)
    expect(RecordNodeValues.isValueProp({ nodeDef, prop: 'level' })).toBe(false)
  })
})
