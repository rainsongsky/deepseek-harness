/** Shared provider display order for the composer and command model pickers. */

/**
 * Put Uouo Work, account, and official providers first, preserving every other relative order.
 * @param groups - Provider groups in catalog order.
 * @returns a sorted copy; model order within each group is unchanged.
 */
export function orderModelProviders<T extends { readonly id: string }>(groups: readonly T[]): T[] {
  return groups.toSorted((left, right) =>
    (left.id === 'uouowork' ? 0 : left.id === 'deepseek-account' ? 1 : left.id === 'deepseek-official' ? 2 : 3)
      - (right.id === 'uouowork' ? 0 : right.id === 'deepseek-account' ? 1 : right.id === 'deepseek-official' ? 2 : 3))
}
