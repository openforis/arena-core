import { ArenaNodeDef, ArenaNodeDefProps, NodeDefType } from '../nodeDef'

export enum NodeDefFileType {
  audio = 'audio',
  image = 'image',
  video = 'video',
  other = 'other',
}

export interface ArenaNodeDefFileProps extends ArenaNodeDefProps {
  fileType?: NodeDefFileType
  maxFileSize?: number
  geotagInformationShown?: boolean
  imagePreviewShown?: boolean // image files only: the data entry form shows a preview of the image
  screenCaptureInMapAllowed?: boolean // image files only: the map view can save its screen capture in it
}

export type ArenaNodeDefFile = ArenaNodeDef<NodeDefType.file, ArenaNodeDefFileProps>
