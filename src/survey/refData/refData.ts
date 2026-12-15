import { ArenaCategoryItem } from '../../category'
import { ArenaTaxon } from '../../taxonomy'
import { ArenaUuid } from '../../common'

/**
 * Cache of reference data items (category items and taxa).
 */
export interface ArenaSurveyRefData {
  /**
   * Category item UUIDs indexed by category UUID, parent item UUID and code.
   */
  categoryItemUuidIndex: { [categoryUuid: ArenaUuid]: { [parentItemUuid: string]: { [code: string]: ArenaUuid } } }
  /**
   * Category items indexed by item UUID.
   */
  categoryItemIndex: { [categoryItemUuid: ArenaUuid]: ArenaCategoryItem }
  /**
   * Taxa UUIDs indexed by taxonomy UUID and taxon code.
   */
  taxonUuidIndex: { [taxonomyUuid: ArenaUuid]: { [taxonCode: string]: ArenaUuid } }
  /**
   * Taxa indexed by taxon UUID.
   */
  taxonIndex: { [taxonUuid: ArenaUuid]: ArenaTaxon }
}
