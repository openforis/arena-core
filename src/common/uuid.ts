/**
 * A UUID (e.g. `9f8b4c1e-6f3a-4b2d-8c5e-1a2b3c4d5e6f`), used to identify Arena objects (surveys, node definitions,
 * records, record nodes, categories, taxa, users, ...) and to reference them.
 *
 * It is an alias of `string`: it documents the fields, parameters and values holding a UUID
 * but it does not validate them (use `UUIDs.isUuid` to check a value at runtime).
 */
export type ArenaUuid = string
