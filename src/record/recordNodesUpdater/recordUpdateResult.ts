import { ArenaRecordNode, ArenaRecordNodesMap } from '../../node'
import { ArenaValidation } from '../../validation'
import { ArenaRecord } from '../record'
import { addNode, addNodes } from '../_records/recordUpdater'
import { ArenaRecordUpdateOptions } from '../records'
import { ArenaUuid } from '../../common'

export class RecordUpdateResult {
  record: ArenaRecord
  nodes: ArenaRecordNodesMap
  nodesDeleted: ArenaRecordNodesMap
  clearedDefUuids: Set<ArenaUuid>
  /**
   * Uuids of the nodes (ancestor entities) updated only in their date modified (because a descendant has been modified):
   * to be persisted, but not to be validated again.
   */
  dateModifiedOnlyNodeUuids: Set<ArenaUuid>
  /**
   * Uuids of the nodes added only because the applicability of an ancestor changed (their value is unchanged):
   * only their own default value and their validation are updated again, not their dependents.
   */
  applicabilityOnlyNodeUuids: Set<ArenaUuid>
  validation?: ArenaValidation

  constructor(params: {
    record: ArenaRecord
    nodes?: ArenaRecordNodesMap
    nodesDeleted?: ArenaRecordNodesMap
    clearedDefUuids?: Set<ArenaUuid>
    applicabilityOnlyNodeUuids?: Set<ArenaUuid>
    validation?: ArenaValidation
  }) {
    this.record = params.record
    this.nodes = params.nodes ?? {}
    this.nodesDeleted = params.nodesDeleted ?? {}
    this.clearedDefUuids = params.clearedDefUuids ?? new Set<ArenaUuid>()
    this.dateModifiedOnlyNodeUuids = new Set<ArenaUuid>()
    this.applicabilityOnlyNodeUuids = new Set<ArenaUuid>(params.applicabilityOnlyNodeUuids)
    this.validation = params.validation
  }

  getNodeByUuid(uuid: ArenaUuid) {
    return this.nodes[uuid]
  }

  addNode(node: ArenaRecordNode, options?: ArenaRecordUpdateOptions) {
    this.nodes[node.uuid] = node
    this.record = addNode(node, options)(this.record)
  }

  /**
   * Adds a node whose value changed: its dependents must be updated too, even if only the applicability of the node
   * changed before in this result (see applicabilityOnlyNodeUuids).
   */
  addNodeWithValueUpdated(node: ArenaRecordNode, options?: ArenaRecordUpdateOptions) {
    this.applicabilityOnlyNodeUuids.delete(node.uuid)
    this.addNode(node, options)
  }

  addNodes(nodes: ArenaRecordNodesMap, options?: ArenaRecordUpdateOptions) {
    Object.assign(this.nodes, nodes)
    this.record = addNodes(nodes, options)(this.record)
  }

  /**
   * Marks the nodes as added only because the applicability of an ancestor changed (see applicabilityOnlyNodeUuids),
   * unless they are in this result already for another reason. To be called before adding them.
   */
  addApplicabilityOnlyNodeUuids(nodeUuids: ArenaUuid[]) {
    for (const nodeUuid of nodeUuids) {
      if (!this.nodes[nodeUuid]) {
        this.applicabilityOnlyNodeUuids.add(nodeUuid)
      }
    }
  }

  addClearedDefUuid(nodeDefUuid: ArenaUuid) {
    this.clearedDefUuids.add(nodeDefUuid)
  }

  /**
   * Merges this record update result with the specified one.
   * The record of this record update result will be the one of the specified record update result
   * and the nodes of the specified one will be added to the nodes of this one.
   *
   * @param {!RecordUpdateResult} recordUpdateResult - The record update result to merge with.
   * @returns {RecordUpdateResult} - The updated object.
   */
  merge(recordUpdateResult: RecordUpdateResult): this {
    for (const nodeUuid of Object.keys(recordUpdateResult.nodes)) {
      if (!recordUpdateResult.applicabilityOnlyNodeUuids.has(nodeUuid)) {
        // node updated in the merged result: its dependents must be updated too
        this.applicabilityOnlyNodeUuids.delete(nodeUuid)
      } else if (!this.nodes[nodeUuid]) {
        this.applicabilityOnlyNodeUuids.add(nodeUuid)
      }
    }
    this.record = recordUpdateResult.record
    Object.assign(this.nodes, recordUpdateResult.nodes)
    Object.assign(this.nodesDeleted, recordUpdateResult.nodesDeleted)
    for (const nodeDefUuid of recordUpdateResult.clearedDefUuids) {
      this.addClearedDefUuid(nodeDefUuid)
    }
    for (const nodeUuid of Object.keys(recordUpdateResult.nodes)) {
      // node updated in the merged result: not only in its date modified anymore
      if (!recordUpdateResult.dateModifiedOnlyNodeUuids.has(nodeUuid)) {
        this.dateModifiedOnlyNodeUuids.delete(nodeUuid)
      }
    }
    for (const nodeUuid of recordUpdateResult.dateModifiedOnlyNodeUuids) {
      this.dateModifiedOnlyNodeUuids.add(nodeUuid)
    }
    return this
  }
}
