import { ArenaRecordNodesMap } from '../../node'
import { ArenaMutationOptions } from '../../utils/mutationOptions'
import { ArenaRecord, RecordNodesIndex } from '../record'
import { RecordNodesIndexWriter } from './recordNodesIndexUpdater'

// drafts in use: their nodes map and nodes index are copied only when first modified
const drafts = new WeakMap<ArenaRecord, { nodes?: ArenaRecordNodesMap; indexWriter?: RecordNodesIndexWriter }>()

type RecordUpdateParams = ArenaMutationOptions & { record: ArenaRecord }

/**
 * True if the record container (record object, nodes map and nodes index) can be modified in place:
 * the caller asked for it (sideEffect) or the record is the draft of the current update.
 */
export const isRecordWritable = (record: ArenaRecord, sideEffect: boolean): boolean => sideEffect || drafts.has(record)

/**
 * Returns the nodes map of the record to be modified in place: the one of the record with sideEffect, otherwise a copy of it.
 * The one of a draft is copied only the first time.
 */
export const getWritableNodes = (record: ArenaRecord, sideEffect: boolean): ArenaRecordNodesMap => {
  if (sideEffect) return record.nodes ?? {}
  const draft = drafts.get(record)
  if (!draft) return { ...record.nodes }
  if (!draft.nodes || draft.nodes !== record.nodes) {
    draft.nodes = { ...record.nodes }
    record.nodes = draft.nodes
  }
  return draft.nodes
}

/**
 * Returns the object to use to update the nodes index of the record (the index passed is the current one).
 * The one of a draft is always the same during the whole update: every part of the index is copied at most once.
 */
export const getNodesIndexWriter = (
  record: ArenaRecord,
  index: RecordNodesIndex,
  sideEffect: boolean
): RecordNodesIndexWriter => {
  const draft = sideEffect ? undefined : drafts.get(record)
  if (!draft) return new RecordNodesIndexWriter(index, { sideEffect })
  if (draft.indexWriter?.index !== index) {
    draft.indexWriter = new RecordNodesIndexWriter(index)
  }
  return draft.indexWriter!
}

const createDraft = (record: ArenaRecord): ArenaRecord => {
  const draft: ArenaRecord = { ...record }
  drafts.set(draft, {})
  return draft
}

/**
 * Runs an update made of many steps on a draft of the record: a private copy of its container (record object and,
 * when first modified, nodes map and nodes index) that every step can modify in place, even if sideEffect is false.
 * In this way the record nodes map is copied at most once per update; the record passed is not modified.
 * The node objects are shared with the record passed: with sideEffect=false they must be copied before being modified.
 *
 * With sideEffect=true, or when the record is already a draft (nested updates), the update runs on the record passed.
 * The draft is a normal record once the update ends.
 */
export const withRecordDraft = async <P extends RecordUpdateParams, R>(
  params: P,
  update: (params: P) => Promise<R>
): Promise<R> => {
  if (isRecordWritable(params.record, !!params.sideEffect)) return update(params)
  const draft = createDraft(params.record)
  try {
    return await update({ ...params, record: draft })
  } finally {
    drafts.delete(draft)
  }
}

/**
 * Same as withRecordDraft, for synchronous updates.
 */
export const withRecordDraftSync = <P extends RecordUpdateParams, R>(params: P, update: (params: P) => R): R => {
  if (isRecordWritable(params.record, !!params.sideEffect)) return update(params)
  const draft = createDraft(params.record)
  try {
    return update({ ...params, record: draft })
  } finally {
    drafts.delete(draft)
  }
}
