import type { ItemDisplay, LockerItem, Money, NextAction, Shipment, TrackingEvent } from '@rootslocker/shared';
import type { RestrictionInfo } from '@/components/ui/workflow';

export type CustomerItem = Omit<LockerItem, 'photos' | 'notes' | 'storageLocation'> & {
  photos: { id: string; kind: string; uploadedAt: string }[];
  nextAction: NextAction;
  /** Status, next step and list group, following the item's shipment when it has one. */
  display: ItemDisplay;
  restrictions: RestrictionInfo;
};

export interface LockerResponse {
  locker: { lockerId: string; status: string };
  address: { recipient: string; lockerId: string; line1: string; line2?: string; city: string; state: string; pin: string; country: string; phone: string };
  summary: { itemCount: number; readyCount: number; inProgressCount: number; historyCount: number; totalWeightGrams: number; storageDays: number; freeStorageDays: number; accruedStorageFeeInr: number };
}

export type ShipmentDetail = Shipment & {
  nextAction: NextAction;
  carrierName?: string;
  serviceLevelName?: string;
  trackingUrl?: string;
  /** The strongest price we have: what was paid, ordered, quoted or estimated. */
  price?: { kind: 'PAID' | 'ORDERED' | 'QUOTED' | 'ESTIMATED'; amount: Money; paidAt?: string; reference?: string };
  items: { id: string; productName: string; weightGrams?: number; status: string; pickupRef?: string; pickupCarrierInr?: number }[];
  events: TrackingEvent[];
  timeline: { milestone: string; reachedAt?: string; current: boolean }[];
};
