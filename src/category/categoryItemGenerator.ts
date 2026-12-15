import { Categories } from './categories'
import { ArenaCategoryItem } from './item'
import { ExtraPropsDataGenerator } from '../extraProp'
import { ArenaSurvey } from '../survey'
import { getCategoryByUuid } from '../survey/surveys/surveysGetters'
import { UUIDs } from '../utils'
import { ArenaUuid } from '../common'

const generateItem = (params: { survey: ArenaSurvey; categoryUuid: ArenaUuid }): ArenaCategoryItem | null => {
  const { survey, categoryUuid } = params
  const category = categoryUuid ? getCategoryByUuid({ survey, categoryUuid }) : null
  if (!category) return null
  const extraPropDefs = Categories.getExtraPropDefs(category)

  const item: ArenaCategoryItem = {
    uuid: UUIDs.v4(),
    props: { code: 'ABC' },
  }
  if (extraPropDefs) {
    item.props.extra = ExtraPropsDataGenerator.generateData({ extraPropDefs })
  }
  return item
}

export const CategoryItemGenerator = {
  generateItem,
}
