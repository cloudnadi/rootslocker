/**
 * /account/shipments/new/ opened without `?items=…` (the normal way in is from My Locker with items ticked).
 * That is not an error. What to show instead depends on whether the locker has anything ready to ship.
 */
export type NoSelectionView = 'loading' | 'error' | 'empty' | 'choose';

export function noSelectionView(items: { loading: boolean; error?: unknown; data?: { items: Array<{ display: { group: string } }> } }): NoSelectionView {
  if (items.error) return 'error'; // a genuine API failure keeps the error banner
  if (items.loading || !items.data) return 'loading';
  return items.data.items.some((i) => i.display.group === 'ready') ? 'choose' : 'empty';
}
