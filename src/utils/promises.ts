/**
 * Given an Iterable, iterates serially over all the values in it, executing the given callback on each element.
 * If the callback returns a Promise, it is awaited before continuing to the next iteration.
 *
 * @param {Iterable} iterable - The iterable to iterate.
 * @param {Function} callback - The callback function to invoke on each element of the iterable.
 * @param {Function} stopIfFn - If specified, stops the loop if the call to that function returns true.
 * @returns {Promise<*>} - The returned Promise.
 */
const each = async <T>(
  iterable: Iterable<T>,
  callback: (item: T, index: number) => Promise<void>,
  stopIfFn?: (item: T) => boolean
): Promise<void> => {
  const results: any[] = []
  let index = 0
  for (const item of iterable) {
    if (stopIfFn?.(item)) break
    results.push(await callback(item, index))
    index += 1
  }
  // resolves to the callback results, as it always did (not declared in the return type)
  return results as any
}

export const Promises = {
  each,
}
