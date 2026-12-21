import { ArenaDictionary } from '../../common'
import { SystemError, SystemErrorKeys } from '../../error'

const globalObjectsDictionary: ArenaDictionary<any> = {
  // only some functions of Array: the constructor is not available
  Array: { isArray: Array.isArray, of: Array.of },
  Boolean,
  Date,
  Math,
  Number,
  String,
}
const globalObjectsArray = Object.values(globalObjectsDictionary)

// properties leading to Object, Function or the prototypes would let an expression run arbitrary code
export const isForbiddenPropertyName = (name: string): boolean =>
  name === 'constructor' || name === 'prototype' || name.startsWith('__')

// Object and Function (e.g. returned by a function or found as a property value) give access to the same capabilities
export const isForbiddenValue = (value: any): boolean => value === Object || value === Function

export const getGlobalObjectProperty = (name: string, object: any): any => {
  const globalObject = Object.hasOwn(globalObjectsDictionary, name) ? globalObjectsDictionary[name] : undefined
  if (globalObject) {
    return globalObject
  }
  if (object && globalObjectsArray.includes(object)) {
    const property = isForbiddenPropertyName(name) ? undefined : object[name]

    if (!property) {
      throw new SystemError(SystemErrorKeys.expression.undefinedFunction, { name })
    }
    return property
  }
  return null
}
