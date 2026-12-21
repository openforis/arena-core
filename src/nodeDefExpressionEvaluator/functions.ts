import { AppInfos } from '../app/appInfos'
import { Users } from '../auth'
import { ArenaCategoryItem } from '../category'
import { SystemError, SystemErrorKeys } from '../error'
import { ArenaExpressionFunctions } from '../expression'
import { ExtraProps } from '../extraProp/extraProps'
import { ArenaAreaOfInterest, ArenaPoint, Points } from '../geo'
import { LanguagesISO639part2 } from '../language'
import { ArenaAnyNodeDef, NodeDefs } from '../nodeDef'
import { ArenaRecord } from '../record'
import { getNodeDefParent } from '../survey/surveys/nodeDefs'
import { getCategoryItemByCodePaths, getTaxonByCode } from '../survey/surveys/refsData'
import {
  getAreaOfInterestByName,
  getAreasOfInterest,
  getCategoryByName,
  getSRSIndex,
  getTaxonomyByName,
} from '../survey/surveys/surveysGetters'
import { ArenaTaxon } from '../taxonomy'
import { Dates, Numbers, Objects } from '../utils'
import { ValidatorErrorKeys } from '../validation/validatorErrorKeys'
import { NodeDefExpressionContext } from './context'
import { ArenaUuid } from '../common'

const sampleGeoJsonPolygon = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [100.0, 0.0],
        [101.0, 0.0],
        [101.0, 1.0],
        [100.0, 1.0],
        [100.0, 0.0],
      ],
    ],
  },
}

const isNotValidString = (value: string): boolean => Objects.isEmpty(value) || typeof value !== 'string'

const emptyExecutor = (_context: NodeDefExpressionContext) => () => null

const isUsingDraftProps = (context: NodeDefExpressionContext) => {
  // use draft props when validating expression or previewing record
  const record: ArenaRecord = (context as any).record
  return !record || !!record.preview
}

const getOrFetchCategoryItem = async (params: {
  context: NodeDefExpressionContext
  categoryUuid: ArenaUuid
  codePaths: string[]
}): Promise<ArenaCategoryItem | undefined> => {
  const { context, categoryUuid, codePaths } = params
  // if any code path is empty, return null (no category item can be found)
  if (Objects.isEmpty(codePaths) || codePaths.some(Objects.isEmpty)) {
    return undefined
  }
  const { survey, categoryItemProvider } = context
  const categoryItem = getCategoryItemByCodePaths({ survey, categoryUuid, codePaths })
  const draft = isUsingDraftProps(context)
  return categoryItem ?? categoryItemProvider?.getItemByCodePaths({ survey, categoryUuid, codePaths, draft })
}

const getOrFetchTaxon = async (params: {
  context: NodeDefExpressionContext
  taxonomyUuid: ArenaUuid
  taxonCode: string
}): Promise<ArenaTaxon | undefined> => {
  const { context, taxonomyUuid, taxonCode } = params
  if (typeof taxonCode !== 'string' && typeof taxonCode !== 'number') {
    return undefined // node def expression validator could call it passing a node def object
  }
  // if taxonCode is empty, return undefined
  if (Objects.isEmpty(taxonCode)) {
    return undefined
  }
  const { survey, taxonProvider } = context
  const taxon = getTaxonByCode({ survey, taxonomyUuid, taxonCode })
  // fetch draft props when validating expression or previewing record
  const record: ArenaRecord = (context as any).record
  const draft = !record || !!record.preview
  return taxon ?? taxonProvider?.getTaxonByCode({ survey, taxonomyUuid, taxonCode, draft })
}

const fetchAreaOfInterest = async (params: {
  context: NodeDefExpressionContext
  name: string
}): Promise<ArenaAreaOfInterest | undefined> => {
  const { context, name } = params
  const { survey, areaOfInterestProvider } = context
  if (!areaOfInterestProvider || !getAreaOfInterestByName({ survey, name })) return undefined
  return areaOfInterestProvider.getAreaOfInterest({ survey, name })
}

// expression validation (no record): a literal area name must be defined in the survey
const validateAreaOfInterestName = (params: { context: NodeDefExpressionContext; name: unknown }): void => {
  const { context, name } = params
  const record: ArenaRecord = (context as any).record
  if (!record && typeof name === 'string' && !getAreaOfInterestByName({ survey: context.survey, name })) {
    throw new SystemError(SystemErrorKeys.expression.areaOfInterestNotFound, { name })
  }
}

const distanceToAreaOfInterestBoundary = async (params: {
  context: NodeDefExpressionContext
  point: ArenaPoint
  name: string
}): Promise<number | null> => {
  const { context, point, name } = params
  const areaOfInterest = await fetchAreaOfInterest({ context, name })
  if (!areaOfInterest) return null
  return Points.distanceToPolygonBoundary(point, areaOfInterest, getSRSIndex(context.survey))
}

/**
 * Node date functions (nodeDateCreated, nodeDateModified) at node def level:
 * the node def passed as argument is a dependency of the expression.
 * Attributes are referenced like in any other expression (their date modified changes with their value);
 * entities are referenced in the nodeDates dependency graph (their date modified changes when any of their descendants is modified).
 */
const nodeDateExecutor =
  (context: NodeDefExpressionContext) =>
  (nodeDef: ArenaAnyNodeDef | null): null => {
    if (!nodeDef?.uuid) return null
    const { nodeDefCurrent, selfReferenceAllowed, referencedNodeDefUuids, nodeDateReferencedNodeDefUuids } = context
    if (!selfReferenceAllowed && nodeDef.uuid === nodeDefCurrent?.uuid) {
      throw new SystemError(ValidatorErrorKeys.expressions.cannotUseCurrentNode, { name: nodeDef.props?.name })
    }
    const uuids = NodeDefs.isEntity(nodeDef) ? nodeDateReferencedNodeDefUuids : referencedNodeDefUuids
    uuids?.add(nodeDef.uuid)
    return null
  }

const geoDistanceExecutor =
  (context: NodeDefExpressionContext) =>
  (coordinateFrom: ArenaPoint | string, coordinateTo: ArenaPoint | string): number | null => {
    const { survey } = context
    const srsIndex = getSRSIndex(survey)

    const pointFrom = Points.parse(coordinateFrom)
    const pointTo = Points.parse(coordinateTo)

    return pointFrom && pointTo ? Points.distance(pointFrom, pointTo, srsIndex) : null
  }

export const nodeDefExpressionFunctions: ArenaExpressionFunctions<NodeDefExpressionContext> = {
  appId: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => context.appInfo?.appId ?? null,
  },
  appIdLabel: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => AppInfos.getLabel(context.appInfo) ?? null,
  },
  appPlatform: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => context.appInfo?.platform ?? null,
  },
  appVersion: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => context.appInfo?.version ?? null,
  },
  categoryItemProp: {
    minArity: 3,
    executor:
      (context: NodeDefExpressionContext) =>
      async (categoryName: string, itemPropName: string, ...codePaths: string[]): Promise<any> => {
        const { survey } = context

        if (Objects.isEmpty(categoryName) || Objects.isEmpty(itemPropName) || Objects.isEmpty(codePaths))
          throw new SystemError(SystemErrorKeys.expression.missingFunctionParameters)

        const category = getCategoryByName({ survey, categoryName })
        if (!category) throw new SystemError(SystemErrorKeys.expression.invalidCategoryName, { name: categoryName })

        const { itemExtraDef } = category.props
        const extraPropDef =
          itemExtraDef && Object.hasOwn(itemExtraDef, itemPropName) ? itemExtraDef[itemPropName] : undefined
        if (!extraPropDef)
          throw new SystemError(SystemErrorKeys.expression.invalidCategoryExtraProp, { propName: itemPropName })

        const { uuid: categoryUuid } = category
        const categoryItem = await getOrFetchCategoryItem({ context, categoryUuid, codePaths })
        if (!categoryItem) return null

        const value = categoryItem.props.extra?.[itemPropName]
        return ExtraProps.convertValue({ survey, extraPropDef, value })
      },
  },
  count: {
    minArity: 1,
    maxArity: 1,
    executor:
      (_context: NodeDefExpressionContext) =>
      (_nodeSet): number =>
        1,
  },
  dateTimeDiff: {
    minArity: 4,
    maxArity: 4,
    executor:
      (_context: NodeDefExpressionContext) =>
      (date1: string, time1: string, date2: string, time2: string): number | null => {
        if (isNotValidString(date1) || isNotValidString(time1) || isNotValidString(date2) || isNotValidString(time2))
          return null
        // computed in UTC: in the local time zone of the machine a DST change between the 2 dates would alter the result
        const toUtcMinutes = (date: string, time: string): number => {
          const [year, month, day] = date.split('-').map(Number)
          const [hours, minutes] = time.split(':').map(Number)
          return Date.UTC(year, month - 1, day, hours, minutes) / 60000
        }
        const diff = toUtcMinutes(date1, time1) - toUtcMinutes(date2, time2)
        return Number.isNaN(diff) ? null : diff
      },
  },
  // deprecated, use geoDistance instead
  distance: { minArity: 2, maxArity: 2, executor: geoDistanceExecutor },
  first: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: emptyExecutor,
  },
  geoCoordinateAtDistance: {
    minArity: 3,
    maxArity: 3,
    executor:
      (context: NodeDefExpressionContext) =>
      (coordinate: ArenaPoint | string, distanceMeters: number, bearingDeg: number): ArenaPoint | null => {
        // validate parameters
        const origin = Points.parse(coordinate)
        if (!origin) return null

        const distanceMetersNumber = Number(distanceMeters)
        const bearingDegNumber = Number(bearingDeg)
        if (!Number.isFinite(distanceMetersNumber) || distanceMetersNumber < 0 || !Number.isFinite(bearingDegNumber)) {
          return null
        }

        const { survey } = context
        const srsIndex = getSRSIndex(survey)

        return Points.pointAtDistance({
          origin,
          distanceMeters: distanceMetersNumber,
          bearingDeg: bearingDegNumber,
          srsIndex,
        })
      },
  },
  geoDistance: { minArity: 2, maxArity: 2, executor: geoDistanceExecutor },
  geoAOIContaining: {
    minArity: 1,
    maxArity: 1,
    executor:
      (context: NodeDefExpressionContext) =>
      async (coordinate: ArenaPoint | string): Promise<string | null> => {
        const point = Points.parse(coordinate)
        if (!point || !context.areaOfInterestProvider) return null
        // the survey order is the priority of overlapping areas
        for (const { name } of getAreasOfInterest(context.survey)) {
          const distance = await distanceToAreaOfInterestBoundary({ context, point, name }) // NOSONAR
          if (distance !== null && distance <= 0) return name
        }
        return null
      },
  },
  geoDistanceToAOIBoundary: {
    minArity: 2,
    maxArity: 2,
    executor:
      (context: NodeDefExpressionContext) =>
      async (coordinate: ArenaPoint | string, name: string): Promise<number | null> => {
        validateAreaOfInterestName({ context, name })
        const point = Points.parse(coordinate)
        if (!point || typeof name !== 'string') return null
        return distanceToAreaOfInterestBoundary({ context, point, name })
      },
  },
  geoPolygon: {
    minArity: 1,
    evaluateArgsToNodes: true,
    executor: () => () => sampleGeoJsonPolygon,
  },
  includes: {
    minArity: 2,
    maxArity: 2,
    evaluateArgsToNodes: false,
    executor:
      () =>
      (items: any, value: any): boolean =>
        Array.isArray(items) && items.map(String).includes(String(value)),
  },
  index: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: () => () => -1,
  },
  last: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: emptyExecutor,
  },
  nodeDateCreated: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: nodeDateExecutor,
  },
  nodeDateModified: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: nodeDateExecutor,
  },
  now: {
    minArity: 0,
    maxArity: 0,
    evaluateToNode: false,
    // in the time zone of the user, so it can be compared with the (local) values of date attributes
    executor: (context: NodeDefExpressionContext) => () => Dates.nowFormattedForStorage(context.timezoneOffset),
  },
  numberToWords: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: false,
    executor:
      (context: NodeDefExpressionContext) =>
      (value: any): string | null => {
        if (Objects.isEmpty(value)) return null
        return Numbers.toWords(value, context.lang)
      },
  },
  parent: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    evaluateToNode: true,
    executor: (context: NodeDefExpressionContext) => (nodeDef) => {
      const { survey } = context
      return getNodeDefParent({ survey, nodeDef })
    },
  },
  prevCycleValue: {
    minArity: 1,
    maxArity: 1,
    executor: emptyExecutor,
  },
  prevCycleValues: {
    minArity: 1,
    maxArity: 1,
    executor: emptyExecutor,
  },
  recordCycle: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  recordDateCreated: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  recordDateLastModified: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  recordOwnerEmail: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  recordOwnerName: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  recordOwnerRole: {
    minArity: 0,
    maxArity: 0,
    executor: emptyExecutor,
  },
  sum: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: (_context: NodeDefExpressionContext) => (_nodeSet) => 1,
  },
  taxonProp: {
    minArity: 3,
    maxArity: 3,
    executor:
      (context: NodeDefExpressionContext) => async (taxonomyName: string, propName: string, taxonCode: string) => {
        if (Objects.isEmpty(taxonomyName) || Objects.isEmpty(propName))
          throw new SystemError(SystemErrorKeys.expression.missingFunctionParameters)
        if (Objects.isEmpty(taxonCode)) return null

        const { survey } = context
        const taxonomy = getTaxonomyByName({ survey, taxonomyName })
        if (!taxonomy) throw new SystemError(SystemErrorKeys.expression.invalidTaxonomyName, { name: taxonomyName })

        const { extraPropsDefs } = taxonomy.props
        const extraPropDef =
          extraPropsDefs && Object.hasOwn(extraPropsDefs, propName) ? extraPropsDefs[propName] : undefined
        if (!extraPropDef) throw new SystemError(SystemErrorKeys.expression.invalidTaxonomyExtraProp, { propName })

        const taxon = await getOrFetchTaxon({ context, taxonomyUuid: taxonomy.uuid, taxonCode })
        if (!taxon) return null

        const value = taxon.props.extra?.[propName]
        return ExtraProps.convertValue({ survey, extraPropDef, value })
      },
  },
  taxonVernacularName: {
    minArity: 3,
    maxArity: 3,
    executor:
      (context: NodeDefExpressionContext) =>
      async (taxonomyName: string, vernacularLangCode: string, taxonCode: string) => {
        if (Objects.isEmpty(taxonomyName) || Objects.isEmpty(vernacularLangCode))
          throw new SystemError(SystemErrorKeys.expression.missingFunctionParameters)
        if (Objects.isEmpty(taxonCode)) return null

        const { survey } = context
        const taxonomy = getTaxonomyByName({ survey, taxonomyName })
        if (!taxonomy) throw new SystemError(SystemErrorKeys.expression.invalidTaxonomyName, { name: taxonomyName })

        if (!Object.hasOwn(LanguagesISO639part2, vernacularLangCode)) {
          throw new SystemError(SystemErrorKeys.expression.invalidTaxonVernacularNameLanguageCode, {
            vernacularLangCode,
          })
        }

        const taxon = await getOrFetchTaxon({ context, taxonomyUuid: taxonomy.uuid, taxonCode })
        if (!taxon) return null

        const vernacularNameArray = taxon.vernacularNames?.[vernacularLangCode]
        // consider first vernacular name object only
        const firstVernacularName = vernacularNameArray?.[0]
        return firstVernacularName?.props?.name
      },
  },
  unique: {
    minArity: 1,
    maxArity: 1,
    evaluateArgsToNodes: true,
    executor: (_context: NodeDefExpressionContext) => (_nodeSet) => [],
  },
  userEmail: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => context.user?.email,
  },
  userIsRecordOwner: {
    minArity: 0,
    maxArity: 0,
    executor: (_context: NodeDefExpressionContext) => () => false,
  },
  userName: {
    minArity: 0,
    maxArity: 0,
    executor: (context: NodeDefExpressionContext) => () => context.user?.name,
  },
  userProp: {
    minArity: 1,
    maxArity: 1,
    executor: (context: NodeDefExpressionContext) => (propName: string) => {
      const { user, survey } = context
      if (!survey || !user) return undefined
      const { uuid: surveyUuid } = survey
      const combinedExtraProps = Users.getCombinedExtraProps(surveyUuid)(user)
      return Object.hasOwn(combinedExtraProps, propName) ? combinedExtraProps[propName] : undefined
    },
  },
}
