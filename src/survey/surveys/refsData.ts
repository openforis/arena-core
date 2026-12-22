import { ArenaSurvey } from '../survey'
import { ArenaCategoryItem, CategoryItems } from '../../category'
import { ArenaTaxon } from '../../taxonomy'
import { ArenaNodeDefCode, NodeDefs, ArenaNodeDefTaxon } from '../../nodeDef'
import { getNodeDefCategoryLevelIndex } from './nodeDefs'
import { ArenaUuid } from '../../common'

export const getCategoryItemByUuid = (params: {
  survey: ArenaSurvey
  itemUuid: ArenaUuid
}): ArenaCategoryItem | undefined => {
  const { survey, itemUuid } = params
  return survey.refData?.categoryItemIndex[itemUuid]
}

const nullParentItemUuid = 'null'

export const getCategoryItems = (params: {
  survey: ArenaSurvey
  categoryUuid: ArenaUuid
  parentItemUuid?: ArenaUuid | null
}): ArenaCategoryItem[] => {
  const { survey, categoryUuid } = params
  const parentItemUuid = params.parentItemUuid ?? nullParentItemUuid
  const itemUuids: ArenaUuid[] = Object.values(
    survey.refData?.categoryItemUuidIndex?.[categoryUuid]?.[parentItemUuid] ?? {}
  )
  const items = itemUuids.reduce((acc: ArenaCategoryItem[], itemUuid) => {
    const item = getCategoryItemByUuid({ survey, itemUuid })
    if (item) acc.push(item)
    return acc
  }, [])
  return items.sort((item1, item2) => {
    const index1 = CategoryItems.getIndex(item1)
    const index2 = CategoryItems.getIndex(item2)
    if (Number.isNaN(index1) && Number.isNaN(index2)) {
      return (item1.id ?? 0) - (item2.id ?? 0)
    }
    if (Number.isNaN(index1)) {
      return 1
    }
    if (Number.isNaN(index2)) {
      return -1
    }
    return index1 - index2
  })
}

export const getCategoryItemUuidByCode = (params: {
  survey: ArenaSurvey
  categoryUuid: ArenaUuid
  parentItemUuid: ArenaUuid | undefined
  code: string
}): string | undefined => {
  const { survey, categoryUuid, parentItemUuid = nullParentItemUuid, code } = params
  return survey.refData?.categoryItemUuidIndex?.[categoryUuid]?.[parentItemUuid]?.[code]
}

export const getCategoryItemByCodePaths = (params: {
  survey: ArenaSurvey
  categoryUuid: ArenaUuid
  codePaths: string[]
}): ArenaCategoryItem | undefined => {
  const { survey, categoryUuid, codePaths } = params
  const itemUuid = codePaths.reduce(
    (currentParentUuid: ArenaUuid | undefined, code) =>
      currentParentUuid
        ? getCategoryItemUuidByCode({ survey, categoryUuid, parentItemUuid: currentParentUuid, code })
        : undefined,
    'null'
  )
  return itemUuid ? getCategoryItemByUuid({ survey, itemUuid }) : undefined
}

export const getCategoryItemsInLevel = (params: {
  survey: ArenaSurvey
  categoryUuid: ArenaUuid
  levelIndex?: number
}) => {
  const { survey, categoryUuid, levelIndex = 0 } = params
  const rootItems = getCategoryItems({ survey, categoryUuid })
  if (levelIndex === 0) return rootItems

  let itemsPrevLevel = [...rootItems]
  let currentLevelIndex = 1
  while (currentLevelIndex <= levelIndex) {
    const itemsInLevel = []
    for (const item of itemsPrevLevel) {
      const { uuid: parentItemUuid } = item
      for (const childItem of getCategoryItems({ survey, categoryUuid, parentItemUuid })) {
        itemsInLevel.push(childItem)
      }
    }
    currentLevelIndex += 1
    itemsPrevLevel = itemsInLevel
  }
  return itemsPrevLevel
}

export const getCategoryItemsByNodeDef = (params: { survey: ArenaSurvey; nodeDef: ArenaNodeDefCode }) => {
  const { survey, nodeDef } = params
  const categoryUuid = NodeDefs.getCategoryUuid(nodeDef)!
  const levelIndex = getNodeDefCategoryLevelIndex({ survey, nodeDef })
  return getCategoryItemsInLevel({ survey, categoryUuid, levelIndex })
}

export const getTaxonByUuid = (params: { survey: ArenaSurvey; taxonUuid: ArenaUuid }): ArenaTaxon | undefined => {
  const { survey, taxonUuid } = params
  return survey.refData?.taxonIndex?.[taxonUuid]
}

export const getTaxonByCode = (params: {
  survey: ArenaSurvey
  taxonomyUuid: ArenaUuid
  taxonCode: string
}): ArenaTaxon | undefined => {
  const { survey, taxonomyUuid, taxonCode } = params
  const taxonUuid = survey.refData?.taxonUuidIndex?.[taxonomyUuid]?.[taxonCode]
  return taxonUuid ? getTaxonByUuid({ survey, taxonUuid }) : undefined
}

export const getTaxonVernacularNameUuid = (params: {
  survey: ArenaSurvey
  taxonomyUuid: ArenaUuid
  taxonCode: string
  vernacularName: string
}): ArenaUuid | undefined => {
  const { survey, taxonomyUuid, taxonCode, vernacularName } = params
  const taxon = getTaxonByCode({ survey, taxonomyUuid, taxonCode })
  const vernacularNameObj = Object.values(taxon?.vernacularNames ?? {})
    .flat()
    .find((vernNameObj) => vernNameObj.props.name === vernacularName)
  return vernacularNameObj?.uuid
}

export const includesTaxonVernacularName = (params: {
  survey: ArenaSurvey
  nodeDef: ArenaNodeDefTaxon
  taxonCode: string
  vernacularNameUuid: ArenaUuid
}): boolean => {
  const { survey, nodeDef, taxonCode, vernacularNameUuid } = params
  const taxonomyUuid = NodeDefs.getTaxonomyUuid(nodeDef)
  if (!taxonomyUuid) return false

  const taxon = getTaxonByCode({ survey, taxonomyUuid, taxonCode })
  const vernacularNamesByLang = taxon?.vernacularNames ?? {}

  return Object.values(vernacularNamesByLang).some((vernacularNames) =>
    vernacularNames.some((vernacularName) => vernacularName.uuid === vernacularNameUuid)
  )
}
