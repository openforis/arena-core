import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { ArenaRecord, RecordNodesIndex } from '../record'
import * as RecordGetters from './recordGetters'
import { RecordNodesIndexUpdater } from './recordNodesIndexUpdater'
import { ArenaRecordUpdateOptions, RecordUpdateOptionsDefaults } from './recordUpdateOptions'

// private copies of records being updated (see createRecordDraft): true once their nodes index has been copied
const recordDrafts = new WeakMap<ArenaRecord, boolean>()

/**
 * Creates a private copy of the record container (record object and nodes map; the nodes index is copied when first
 * modified) that addNodes and removeNodes modify in place even with sideEffect=false: an update of many nodes copies
 * the record nodes only once. The node objects are not copied here: they are still copied when updated with sideEffect=false.
 * The draft must be released (releaseRecordDraft) at the end of the update: it is then like any other record.
 */
export const createRecordDraft = (record: ArenaRecord): ArenaRecord => {
  const draft: ArenaRecord = { ...record, nodes: { ...record.nodes } }
  recordDrafts.set(draft, false)
  return draft
}

export const releaseRecordDraft = (record: ArenaRecord): void => {
  recordDrafts.delete(record)
}

export const isRecordDraft = (record: ArenaRecord): boolean => recordDrafts.has(record)

/**
 * Returns the nodes index of the record draft to be modified in place: the index is copied the first time.
 */
export const getRecordDraftWritableNodesIndex = (draft: ArenaRecord, index: RecordNodesIndex): RecordNodesIndex => {
  if (recordDrafts.get(draft)) return index
  recordDrafts.set(draft, true)
  return RecordNodesIndexUpdater.copyIndex(index)
}

// nodes not already indexed with the same parent, node def and hierarchy code
// (e.g. nodes with only an updated value don't need any index change)
const _getNodesToIndex = (params: {
  index: RecordNodesIndex
  nodes: ArenaRecordNodesMap
  recordNodes: ArenaRecordNodesMap
}): ArenaRecordNodesMap => {
  const { index, nodes, recordNodes } = params
  const nodesToIndex: ArenaRecordNodesMap = {}
  for (const [nodeUuid, node] of Object.entries(nodes)) {
    const nodePrev = recordNodes[nodeUuid]
    if (!RecordNodesIndexUpdater.isNodeIndexUnchanged({ index, node, nodePrev })) {
      nodesToIndex[nodeUuid] = node
    }
  }
  return nodesToIndex
}

const _addNodesToIndex = (params: {
  record: ArenaRecord
  index: RecordNodesIndex
  nodesToIndex: ArenaRecordNodesMap
  draft: boolean
  sideEffect: boolean
  sortNodes?: boolean
}): RecordNodesIndex => {
  const { record, index, nodesToIndex, draft, sideEffect, sortNodes } = params
  if (Object.keys(nodesToIndex).length === 0) return index
  // the index of a record draft is copied only the first time it is modified
  const indexToUpdate = draft ? getRecordDraftWritableNodesIndex(record, index) : index
  return RecordNodesIndexUpdater.addNodes(nodesToIndex, { sideEffect, sortNodes, allNodes: record.nodes })(
    indexToUpdate
  )
}

export const addNodes =
  (nodes: ArenaRecordNodesMap, options: ArenaRecordUpdateOptions = RecordUpdateOptionsDefaults) =>
  (record: ArenaRecord): ArenaRecord => {
    const { updateNodesIndex, sortNodes } = { ...RecordUpdateOptionsDefaults, ...options }
    const draft = isRecordDraft(record)
    // only the record container is modified here: a record draft can be modified in place
    const sideEffect = options.sideEffect || draft

    const recordUpdated = sideEffect ? record : { ...record }
    const recordNodes = RecordGetters.getNodes(recordUpdated)
    // index got before adding the new nodes (a missing index is built from the current record nodes)
    const index = updateNodesIndex ? RecordGetters.getNodesIndexOrBuild(recordUpdated) : {}
    // computed before adding the nodes: with sideEffect, recordNodes is modified in place
    const nodesToIndex = updateNodesIndex ? _getNodesToIndex({ index, nodes, recordNodes }) : {}

    if (sideEffect) {
      recordUpdated.nodes = Object.assign(recordNodes, nodes)
    } else {
      recordUpdated.nodes = { ...recordNodes, ...nodes }
    }
    if (updateNodesIndex) {
      // store the index even with no nodes to add: it could have just been built, avoid building it again
      recordUpdated._nodesIndex = _addNodesToIndex({
        record: recordUpdated,
        index,
        nodesToIndex,
        draft,
        sideEffect,
        sortNodes,
      })
    }
    return recordUpdated
  }

export const addNode =
  (node: ArenaRecordNode, options: ArenaRecordUpdateOptions = RecordUpdateOptionsDefaults) =>
  (record: ArenaRecord) =>
    addNodes({ [node.uuid]: node }, options)(record)
