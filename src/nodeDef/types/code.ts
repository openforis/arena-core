import { ArenaNodeDef, ArenaNodeDefLayout, ArenaNodeDefPropsWithLayout, NodeDefType } from '../nodeDef'
import { ArenaUuid } from '../../common'

export interface ArenaNodeDefCodeLayout extends ArenaNodeDefLayout {
  renderType: 'dropdown' | 'checkbox'
}

export interface ArenaNodeDefCodeProps extends ArenaNodeDefPropsWithLayout<ArenaNodeDefCodeLayout> {
  categoryUuid: ArenaUuid
  parentCodeDefUuid?: ArenaUuid
}

export type ArenaNodeDefCode = ArenaNodeDef<NodeDefType.code, ArenaNodeDefCodeProps>
