import { describe, expect, test } from '@jest/globals'

import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { ArenaRecord } from '../record'
import { Records } from '../records'
import { withRecordDraft, withRecordDraftSync } from './recordDraft'
import { RecordNodesIndexUpdater } from './recordNodesIndexUpdater'

const newNode = (uuid: string, parentUuid?: string): ArenaRecordNode =>
  ({ uuid, parentUuid, nodeDefUuid: parentUuid ? 'child-def' : 'root-def' }) as ArenaRecordNode

const createRecord = (): ArenaRecord => {
  const nodes: ArenaRecordNodesMap = { root: newNode('root'), a: newNode('a', 'root'), b: newNode('b', 'root') }
  return Records.addNodes(nodes)({ uuid: 'record', ownerUuid: 'owner', ownerName: 'owner', step: '1' })
}

const deepFreeze = <T>(obj: T): T => {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj)
    Object.values(obj).forEach(deepFreeze)
  }
  return obj
}

describe('Record draft', () => {
  test('nodes map and index copied only once per update, record passed not modified', async () => {
    const record = deepFreeze(createRecord())

    const result = await withRecordDraft({ record }, async ({ record: draft }) => {
      expect(Records.addNode(newNode('c', 'root'))(draft)).toBe(draft)
      const { nodes, _nodesIndex } = draft
      expect(nodes).not.toBe(record.nodes)

      Records.addNode(newNode('d', 'c'))(draft)
      expect(Records.removeNode('a')(draft).record).toBe(draft)

      expect(draft.nodes).toBe(nodes)
      expect(draft._nodesIndex).toBe(_nodesIndex)
      return draft
    })

    expect(Object.keys(record.nodes!)).toEqual(['root', 'a', 'b'])
    expect(Object.keys(result.nodes!)).toEqual(['root', 'b', 'c', 'd'])
    expect(result._nodesIndex).toEqual(RecordNodesIndexUpdater.initializeIndex(result))
  })

  test('nodes map not copied when the update does not modify it', () => {
    const record = createRecord()
    expect(withRecordDraftSync({ record }, (params) => params.record).nodes).toBe(record.nodes)
  })

  test('nested updates work on the same draft', async () => {
    const record = createRecord()
    await withRecordDraft({ record }, async (params) => {
      expect(params.record).not.toBe(record)
      await withRecordDraft(params, async (nested) => expect(nested.record).toBe(params.record))
      withRecordDraftSync(params, (nested) => expect(nested.record).toBe(params.record))
      // still a draft after the nested updates
      expect(Records.addNode(newNode('c', 'root'))(params.record)).toBe(params.record)
    })
  })

  test('with sideEffect the update works on the record passed', async () => {
    const record = createRecord()
    expect(await withRecordDraft({ record, sideEffect: true }, async (params) => params.record)).toBe(record)
  })

  test('once the update ends (even with an error) the draft is a normal record', async () => {
    const drafts: ArenaRecord[] = []
    const update = (params: { record: ArenaRecord }) => {
      drafts.push(params.record)
      throw new Error('update failed')
    }
    const params = { record: createRecord() }
    await expect(withRecordDraft(params, async (p) => update(p))).rejects.toThrow('update failed')
    expect(() => withRecordDraftSync(params, update)).toThrow('update failed')

    expect(drafts).toHaveLength(2)
    for (const draft of drafts) {
      expect(Records.addNode(newNode('c', 'root'))(draft)).not.toBe(draft)
      expect(draft.nodes!.c).toBeUndefined()
    }
  })
})
