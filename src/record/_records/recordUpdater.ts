import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { ArenaRecord } from '../record'
import { getNodesIndexWriter, getWritableNodes, isRecordWritable } from './recordDraft'
import * as RecordGetters from './recordGetters'
import { RecordNodesIndexUpdater, sortNodesByDepthIdOrCreationDate } from './recordNodesIndexUpdater'
import { ArenaRecordUpdateOptions, RecordUpdateOptionsDefaults } from './recordUpdateOptions'

export const addNodes =
  (nodes: ArenaRecordNodesMap, options: ArenaRecordUpdateOptions = RecordUpdateOptionsDefaults) =>
  (record: ArenaRecord): ArenaRecord => {
    const { updateNodesIndex = true, sideEffect = false, sortNodes = false } = options
    const recordUpdated = isRecordWritable(record, sideEffect) ? record : { ...record }
    const recordNodes = RecordGetters.getNodes(recordUpdated)

    if (updateNodesIndex) {
      // index got before adding the new nodes (a missing index is built from the current record nodes);
      // stored even with no nodes to index: it could have just been built, avoid building it again
      const index = RecordGetters.getNodesIndexOrBuild(recordUpdated)
      recordUpdated._nodesIndex = index
      // nodes already indexed with the same parent, node def and hierarchy code don't need any index change
      // (e.g. nodes with only an updated value)
      const nodesToIndex = Object.values(nodes).filter(
        (node) => !RecordNodesIndexUpdater.isNodeIndexUnchanged({ index, node, nodePrev: recordNodes[node.uuid] })
      )
      if (nodesToIndex.length > 0) {
        if (sortNodes) {
          sortNodesByDepthIdOrCreationDate(nodesToIndex, { ...recordNodes, ...nodes })
        }
        const indexWriter = getNodesIndexWriter(recordUpdated, index, sideEffect)
        indexWriter.addNodes(nodesToIndex)
        recordUpdated._nodesIndex = indexWriter.index
      }
    }
    recordUpdated.nodes = Object.assign(getWritableNodes(record, sideEffect), nodes)
    return recordUpdated
  }

export const addNode =
  (node: ArenaRecordNode, options: ArenaRecordUpdateOptions = RecordUpdateOptionsDefaults) =>
  (record: ArenaRecord): ArenaRecord =>
    addNodes({ [node.uuid]: node }, options)(record)
