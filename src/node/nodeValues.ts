import { CategoryItems } from '../category'
import { ArenaPoint, PointFactory } from '../geo'
import { ArenaAnyNodeDef, ArenaNodeDef, ArenaNodeDefCode, NodeDefType } from '../nodeDef'
import { ArenaRecord, Records } from '../record'
import { ArenaSurvey, Surveys } from '../survey'
import { DateFormats, Dates, Objects } from '../utils'
import { ArenaRecordNode } from './node'
import { ArenaRecordNodeValueCoordinate } from './nodeValue/coordinate'
import {
  ValuePropsCode,
  ValuePropsCoordinate,
  ValuePropsDate,
  ValuePropsFile,
  ValuePropsTaxon,
  ValuePropsTime,
} from './nodeValueProps'
import { ArenaUuid } from '../common'

/**
 * Props of node value indexed by node def type.
 * The node definitions here are only the ones of "composite" attributes.
 */
export const ValuePropsByType: { [key in NodeDefType]: { [key: string]: string } | null } = {
  [NodeDefType.boolean]: null,
  [NodeDefType.code]: ValuePropsCode,
  [NodeDefType.coordinate]: ValuePropsCoordinate,
  [NodeDefType.date]: ValuePropsDate,
  [NodeDefType.decimal]: null,
  [NodeDefType.geo]: null,
  [NodeDefType.entity]: null,
  [NodeDefType.file]: ValuePropsFile,
  [NodeDefType.integer]: null,
  [NodeDefType.taxon]: ValuePropsTaxon,
  [NodeDefType.time]: ValuePropsTime,
  [NodeDefType.text]: null,
  // layout elements
  [NodeDefType.formHeader]: null,
}

const getValuePropRaw = (params: { value: any; prop: string; defaultValue?: any }): any => {
  const { value, prop, defaultValue } = params
  const valueProp = value?.[prop]
  return valueProp === undefined ? defaultValue : valueProp
}

const getNodeValuePropRaw = (params: { node: ArenaRecordNode; prop: string; defaultValue?: any }): any => {
  const { node, prop, defaultValue } = params
  return getValuePropRaw({ value: node.value, prop, defaultValue })
}

// Code
const newCodeValue = (params: { itemUuid: ArenaUuid }) => {
  const { itemUuid } = params
  return { [ValuePropsCode[ValuePropsCode.itemUuid]]: itemUuid }
}

const getItemUuid = (node: ArenaRecordNode): ArenaUuid | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsCode[ValuePropsCode.itemUuid] })

const getValueCode = (value: any): string | undefined =>
  getValuePropRaw({ value, prop: ValuePropsCode[ValuePropsCode.code] })

const getValueItemUuid = (value: any): ArenaUuid | undefined =>
  getValuePropRaw({ value, prop: ValuePropsCode[ValuePropsCode.itemUuid] })

const getDateTimePart = (params: { node: ArenaRecordNode; index: number; separator: string }): number => {
  const { node, index, separator } = params
  return Number((node.value ?? '').split(separator)[index]?.trim())
}

// Date
const getDatePart =
  (index: number) =>
  (node: ArenaRecordNode): number =>
    getDateTimePart({ node, index, separator: '-' })
const getDateYear = getDatePart(0)
const getDateMonth = getDatePart(1)
const getDateDay = getDatePart(2)

const _datePropGetters: { [key in ValuePropsDate]: (node: ArenaRecordNode) => number } = {
  [ValuePropsDate.day]: getDateDay,
  [ValuePropsDate.month]: getDateMonth,
  [ValuePropsDate.year]: getDateYear,
}

// File
const getFileName = (node: ArenaRecordNode): string | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsFile.fileName })
const getFileNameCalculated = (node: ArenaRecordNode): string | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsFile.fileNameCalculated })
const getFileSize = (node: ArenaRecordNode): string | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsFile.fileSize })
const getFileUuid = (node: ArenaRecordNode): ArenaUuid | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsFile.fileUuid })

// Taxon
const getTaxonUuid = (node: ArenaRecordNode): ArenaUuid | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsTaxon[ValuePropsTaxon.taxonUuid] })
const getValueTaxonUuid = (value: any): ArenaUuid | undefined =>
  getValuePropRaw({ value, prop: ValuePropsTaxon[ValuePropsTaxon.taxonUuid] })
const getScientificName = (node: ArenaRecordNode): string | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsTaxon[ValuePropsTaxon.scientificName] })
const getValueScientificName = (value: any): string | undefined =>
  getValuePropRaw({ value, prop: ValuePropsTaxon[ValuePropsTaxon.scientificName] })
const getVernacularName = (node: ArenaRecordNode): string | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsTaxon[ValuePropsTaxon.vernacularName] })
const getValueVernacularName = (value: any): string | undefined =>
  getValuePropRaw({ value, prop: ValuePropsTaxon[ValuePropsTaxon.vernacularName] })
const getVernacularNameUuid = (node: ArenaRecordNode): ArenaUuid | undefined =>
  getNodeValuePropRaw({ node, prop: ValuePropsTaxon[ValuePropsTaxon.vernacularNameUuid] })
const getValueVernacularNameUuid = (value: any): ArenaUuid | undefined =>
  getValuePropRaw({ value, prop: ValuePropsTaxon[ValuePropsTaxon.vernacularNameUuid] })

// Time
const _getTimePart =
  (index: number) =>
  (node: ArenaRecordNode): number =>
    getDateTimePart({ node, index, separator: ':' })
const getTimeHour = _getTimePart(0)
const getTimeMinute = _getTimePart(1)
const getTimeSeconds = (node: ArenaRecordNode): number => {
  const parts = (node.value ?? '').split(':')
  return parts.length > 2 ? _getTimePart(2)(node) : 0
}

const _timePropGetters: { [key in ValuePropsTime]: any } = {
  [ValuePropsTime.hour]: getTimeHour,
  [ValuePropsTime.minute]: getTimeMinute,
  [ValuePropsTime.seconds]: getTimeSeconds,
}

const _valuePropGetters: { [key in NodeDefType]?: (prop: string) => (node: ArenaRecordNode) => number } = {
  [NodeDefType.date]: (prop: string) => _datePropGetters[ValuePropsDate[prop as keyof typeof ValuePropsDate]],
  [NodeDefType.time]: (prop: string) => _timePropGetters[ValuePropsTime[prop as keyof typeof ValuePropsTime]],
}

const isValueProp = (params: { nodeDef: ArenaAnyNodeDef; prop: string }): boolean => {
  const { nodeDef, prop } = params
  return Object.values(ValuePropsByType[nodeDef.type] ?? {}).includes(prop)
}

const getNodeValueProp = (params: { nodeDef: ArenaAnyNodeDef; node: ArenaRecordNode; prop: string }): any => {
  const { nodeDef, node, prop } = params
  const propGetter: any = _valuePropGetters[nodeDef.type]
  return propGetter ? propGetter(prop)(node) : getNodeValuePropRaw({ node, prop })
}

// value compare

const singlePropValueEqualComparator = (params: NodeValuesCompareParams): boolean => {
  const { value, valueSearch } = params
  return value === valueSearch || String(value) === String(valueSearch)
}

const extractCategoryItemUuidFromValue = (params: NodeValuesCompareParams): ArenaUuid | undefined => {
  const { survey, nodeDef, record, parentNode, value } = params
  const valueItemUuid = getValueItemUuid(value)
  if (valueItemUuid) {
    return valueItemUuid
  }
  // find itemUuid by code
  const valueCode = getValueCode(value)
  if (Objects.isEmpty(valueCode)) return undefined

  const nodeDefCode = nodeDef as ArenaNodeDefCode
  const code = valueCode!
  const categoryUuid = nodeDefCode.props?.categoryUuid
  const levelIndex = Surveys.getNodeDefCategoryLevelIndex({ survey, nodeDef: nodeDefCode })
  if (levelIndex === 0) {
    return Surveys.getCategoryItemUuidByCode({ survey, categoryUuid, parentItemUuid: undefined, code })
  }
  if (!record || !parentNode) return undefined

  const parentCodeAttribute = Records.getParentCodeAttribute(parentNode, nodeDef as ArenaNodeDefCode)(record)
  if (!parentCodeAttribute) return undefined

  const parentItemUuid = getItemUuid(parentCodeAttribute)
  if (!parentItemUuid) return undefined

  return Surveys.getCategoryItemUuidByCode({
    survey,
    categoryUuid,
    parentItemUuid,
    code,
  })
}

const extractCategoryItemCodeFromValue = (params: { survey: ArenaSurvey; value: any }): string | undefined => {
  const { survey, value } = params
  const itemUuid = getValueItemUuid(value)
  if (itemUuid) {
    const item = Surveys.getCategoryItemByUuid({ survey, itemUuid })
    return item ? CategoryItems.getCode(item) : undefined
  }
  return getValueCode(value)
}

type DateTimeFormats = { formatsSource: DateFormats[]; formatTo: DateFormats }

const dateFormats: DateTimeFormats = {
  formatsSource: [DateFormats.dateDisplay, DateFormats.dateStorage],
  formatTo: DateFormats.dateStorage,
}

const timeFormats: DateTimeFormats = {
  formatsSource: [DateFormats.timeStorage, DateFormats.timeWithSeconds],
  formatTo: DateFormats.timeWithSeconds,
}

const toDateTime = (params: DateTimeFormats & { value: any }) => {
  const { formatsSource, formatTo, value } = params
  if (value instanceof Date) {
    return Dates.format(value, formatTo)
  }
  const formatFrom = formatsSource.find((format) => Dates.isValidDateInFormat(value, format))
  return formatFrom ? Dates.convertDate({ dateStr: value, formatFrom, formatTo }) : null
}

const dateTimeComparator =
  (formats: DateTimeFormats) =>
  (paramsComparator: NodeValuesCompareParams): boolean => {
    const { value, valueSearch } = paramsComparator
    const dateTime = toDateTime({ ...formats, value })
    const dateTimeSearch = toDateTime({ ...formats, value: valueSearch })
    return !!dateTime && !!dateTimeSearch && dateTime === dateTimeSearch
  }

const valueComparatorByNodeDefType: { [key in NodeDefType]?: (params: NodeValuesCompareParams) => boolean } = {
  [NodeDefType.boolean]: singlePropValueEqualComparator,
  [NodeDefType.code]: (params: NodeValuesCompareParams): boolean => {
    const { survey, record, value, valueSearch, strict } = params
    const valueItemUuid = getValueItemUuid(value)
    // same item (even if not in the survey ref data, so its code is not available)
    if (valueItemUuid && valueItemUuid === getValueItemUuid(valueSearch)) return true
    if (!strict || !record) {
      // compare just codes (record not available, tricky to find the "correct" category item without knowing its parent item)
      const code = extractCategoryItemCodeFromValue({ survey, value })
      const codeSearch = extractCategoryItemCodeFromValue({ survey, value: valueSearch })
      return !!code && !!codeSearch && code === codeSearch
    }
    const itemUuid = extractCategoryItemUuidFromValue(params)
    const itemUuidSearch = extractCategoryItemUuidFromValue({
      ...params,
      value: valueSearch,
    })
    return !!itemUuidSearch && !!itemUuid && itemUuidSearch === itemUuid
  },
  [NodeDefType.coordinate]: (params: NodeValuesCompareParams) => {
    const { value, valueSearch } = params
    return Objects.isEqual(value, valueSearch)
  },
  [NodeDefType.date]: dateTimeComparator(dateFormats),
  [NodeDefType.decimal]: singlePropValueEqualComparator,
  [NodeDefType.integer]: singlePropValueEqualComparator,
  [NodeDefType.taxon]: ({ value, valueSearch }) => {
    if (value === valueSearch) return true
    if (!value) return false
    if (!valueSearch) return false
    return value[ValuePropsTaxon.taxonUuid] === valueSearch[ValuePropsTaxon.taxonUuid]
  },
  [NodeDefType.text]: singlePropValueEqualComparator,
  [NodeDefType.time]: dateTimeComparator(timeFormats),
}

interface NodeValuesCompareParams {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDef<NodeDefType, any>
  value: any
  valueSearch: any
  record?: ArenaRecord
  parentNode?: ArenaRecordNode
  strict?: boolean
}

const isValueEqual = (params: NodeValuesCompareParams): boolean => {
  const { survey, nodeDef, value, valueSearch, record = undefined, parentNode = undefined, strict = false } = params
  if (value === valueSearch) return true
  if (Objects.isEmpty(value) || Objects.isEmpty(valueSearch)) return false

  const valueComparator = valueComparatorByNodeDefType[nodeDef.type]
  if (!valueComparator) {
    return Objects.isEqual(value, valueSearch)
  }
  return valueComparator({ survey, nodeDef, record, parentNode, value, valueSearch, strict })
}

const primitiveTypes = new Set(['string', 'number', 'boolean', 'undefined', 'bigint'])

// token of a primitive value, equal for strictly equal (===) values only (distinguishes "1" from 1);
// undefined for non primitive values and NaN (not equal to itself)
const toPrimitiveToken = (value: any): string | undefined =>
  (value === null || primitiveTypes.has(typeof value)) && !Number.isNaN(value)
    ? `${typeof value}:${String(value)}`
    : undefined

const dateTimeKeyExtractor =
  (formats: DateTimeFormats) =>
  ({ value }: { value: any }): string | undefined =>
    toDateTime({ ...formats, value }) || undefined

const valueEqualityKeyByNodeDefType: {
  [key in NodeDefType]?: (params: { survey: ArenaSurvey; value: any }) => string | undefined
} = {
  [NodeDefType.boolean]: ({ value }) => String(value),
  [NodeDefType.code]: ({ survey, value }) => {
    const code = extractCategoryItemCodeFromValue({ survey, value })
    if (code) return toPrimitiveToken(code)
    // item not in the survey ref data (or without code): equal only to values with the same item uuid
    const itemUuid = getValueItemUuid(value)
    return typeof itemUuid === 'string' && itemUuid ? `itemUuid:${itemUuid}` : undefined
  },
  [NodeDefType.date]: dateTimeKeyExtractor(dateFormats),
  [NodeDefType.decimal]: ({ value }) => String(value),
  [NodeDefType.integer]: ({ value }) => String(value),
  [NodeDefType.taxon]: ({ value }) => toPrimitiveToken(value[ValuePropsTaxon.taxonUuid]),
  [NodeDefType.text]: ({ value }) => String(value),
  [NodeDefType.time]: dateTimeKeyExtractor(timeFormats),
}

/**
 * Returns a key such that two values have the same key if and only if they are equal according to isValueEqual
 * (not strict, without record), or undefined if such a key cannot be built for the value (e.g. NaN, empty objects, code values
 * without code, invalid dates, coordinates): such values must be compared with isValueEqual.
 * Not exported in RecordNodeValues: internal, used to look up duplicate values without comparing every pair of values.
 */
export const getValueEqualityKey = (params: {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDef<NodeDefType, any>
  value: any
}): string | undefined => {
  const { survey, nodeDef, value } = params
  if (Objects.isEmpty(value)) {
    // empty values are equal only if identical (===)
    const token = toPrimitiveToken(value)
    return token === undefined ? undefined : `empty:${token}`
  }
  const keyExtractor = valueEqualityKeyByNodeDefType[nodeDef.type]
  const key = keyExtractor?.({ survey, value })
  return key === undefined ? undefined : `value:${key}`
}

const getValueAsPoint = (params: { survey: ArenaSurvey; node: ArenaRecordNode }): ArenaPoint | null => {
  const { survey, node } = params
  const nodeValue = node?.value

  if (!nodeValue) return null

  const nodeDef = Surveys.getNodeDefByUuid({ survey, uuid: node.nodeDefUuid })
  if (nodeDef.type === NodeDefType.coordinate) {
    const { x, y, srs } = nodeValue as ArenaRecordNodeValueCoordinate

    const srsObject = Surveys.getSRSByCode(srs)(survey)
    if (!srsObject) return null

    return PointFactory.createInstance({ srs, x, y })
  }
  return null
}

export const RecordNodeValues = {
  ValuePropsByType,
  ValuePropsCode,
  ValuePropsCoordinate,
  ValuePropsDate,
  ValuePropsFile,
  ValuePropsTaxon,
  ValuePropsTime,

  getNodeValueProp,
  isValueProp,

  // coordinate
  getValueAsPoint,

  // code
  newCodeValue,
  getItemUuid,
  getValueCode,
  getValueItemUuid,

  // date
  getDateYear,
  getDateMonth,
  getDateDay,

  // file
  getFileName,
  getFileNameCalculated,
  getFileSize,
  getFileUuid,

  // taxon
  getTaxonUuid,
  getValueTaxonUuid,
  getScientificName,
  getValueScientificName,
  getVernacularName,
  getValueVernacularName,
  getVernacularNameUuid,
  getValueVernacularNameUuid,

  // time
  getTimeHour,
  getTimeMinute,
  getTimeSeconds,

  // utils
  isValueEqual,
}
