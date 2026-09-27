import type { LockerItem, NextAction, Shipment, TrackingEvent } from '@rootslocker/shared';
import type { RestrictionInfo } from '@/components/ui/workflow';

export type CustomerItem = Omit<LockerItem, 'photos' | 'notes' | 'storageLocation'> & {
  photos: { id: string; kind: string; uploadedAt: string }[];
  nextAction: NextAction;
  restrictions: RestrictionInfo;
};

export interface LockerResponse {
  locker: { lockerId: string; status: string };
  address: { recipient: string; lockerId: string; line1: string; line2?: string; city: string; state: string; pin: string; country: string; phone: string };
  summary: { itemCount: number; totalWeightGrams: number; storageDays: number; freeStorageDays: number; accruedStorageFeeInr: number };
}

export type ShipmentDetail = Shipment & {
  nextAction: NextAction;
  carrierName?: string;
  trackingUrl?: string;
  items: { id: string; productName: string; weightGrams?: number; status: string }[];
  events: TrackingEvent[];
  timeline: { milestone: string; reachedAt?: string; current: boolean }[];
};
