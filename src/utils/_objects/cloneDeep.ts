import { cloneDeep as _cloneDeep } from 'es-toolkit/object'

/**
 * Creates a deep copy of the given value: nested objects and arrays are copied too
 * (same semantics as lodash cloneDeep).
 */
export const cloneDeep = <T>(value: T): T => _cloneDeep(value)
