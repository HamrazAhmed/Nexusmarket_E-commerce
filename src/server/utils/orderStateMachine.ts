/**
 * Order State Machine — Single Source of Truth (01_ecommerce-marketplace-PRD.md §4 & 04_TRD.md §4.4)
 *
 * Forward progression: placed -> confirmed -> packed -> shipped -> delivered
 * Terminal states: delivered, cancelled, returned
 * Exception transitions:
 *   - cancelled is reachable from placed, confirmed, packed (pre-shipment non-terminal states)
 *   - returned is reachable from shipped, delivered (or non-cancelled states when handling returns)
 *   - Wait: Let's check PRD & Prompt 12 exact specification:
 *     Prompt 12: "placed -> confirmed -> packed -> shipped -> delivered (with cancelled and returned reachable only from non-terminal states; delivered is terminal for forward progression)."
 *     Let's support:
 *       placed -> ['confirmed', 'cancelled']
 *       confirmed -> ['packed', 'cancelled']
 *       packed -> ['shipped', 'cancelled']
 *       shipped -> ['delivered', 'cancelled', 'returned']
 *       delivered -> ['returned'] (or terminal for forward progression, never backward to placed/confirmed/packed/shipped)
 *       cancelled -> []
 *       returned -> []
 */

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned';

export const ORDER_STATUS_VALUES: readonly OrderStatus[] = [
  'placed',
  'confirmed',
  'packed',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
] as const;

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ['confirmed', 'cancelled', 'returned'],
  confirmed: ['packed', 'cancelled', 'returned'],
  packed: ['shipped', 'cancelled', 'returned'],
  shipped: ['delivered', 'cancelled', 'returned'],
  delivered: [], // Terminal state per PRD ("never backward from delivered" and "cancelled and returned reachable only from non-terminal states; delivered is terminal")
  cancelled: [],
  returned: [],
};

export function isValidStatusTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (!ALLOWED_TRANSITIONS[from]) return false;
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function getAllowedNextStatuses(current: OrderStatus): readonly OrderStatus[] {
  return ALLOWED_TRANSITIONS[current] ?? [];
}

export function deriveOverallOrderStatus(subOrderStatuses: OrderStatus[]): OrderStatus {
  if (subOrderStatuses.length === 0) return 'placed';
  if (subOrderStatuses.every((s) => s === 'delivered')) return 'delivered';
  if (subOrderStatuses.every((s) => s === 'cancelled')) return 'cancelled';
  if (subOrderStatuses.every((s) => s === 'returned')) return 'returned';

  // Priority progression reflect lowest/active stage across active sub-orders
  const active = subOrderStatuses.filter((s) => s !== 'cancelled' && s !== 'returned');
  if (active.length === 0) return subOrderStatuses[0];
  if (active.some((s) => s === 'shipped')) return 'shipped';
  if (active.some((s) => s === 'packed')) return 'packed';
  if (active.some((s) => s === 'confirmed')) return 'confirmed';
  return 'placed';
}
