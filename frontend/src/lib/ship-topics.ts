import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SHIP_TOPIC_COUNTRIES,
  describeSkip,
  resolveTopicPages,
  topicDataFromSnapshot,
  type ShipCheckSnapshot,
  type ShipTopicCountrySlug,
  type ShipTopicPage,
  type ShipTopicPlacement,
  type ShipTopicResolution,
} from '@rootslocker/shared';

let cached: (ShipTopicResolution & { whatsappNumber?: string; source?: string }) | undefined;

/**
 * Build time only (server components): the "Can I send X to Y?" pages that may be published, from the rules saved by
 * scripts/snapshot-ship-check.mjs before `next build`. Only topics whose rules are all verified are published (see
 * resolveTopicPages). With no snapshot (e.g. under `next dev` before a build) nothing is published.
 */
export function shipTopics(): ShipTopicResolution & { whatsappNumber?: string; source?: string } {
  if (!cached) {
    try {
      const snapshot = JSON.parse(readFileSync(join(process.cwd(), '.ship-check', 'rules.json'), 'utf8')) as ShipCheckSnapshot;
      const data = topicDataFromSnapshot(snapshot);
      cached = { ...resolveTopicPages(data), whatsappNumber: data.whatsappNumber, source: snapshot.source };
    } catch {
      cached = { published: [], skipped: [], source: undefined };
    }
  }
  return cached;
}

let logged = false;
/** Says during the build which topics were published and which were skipped, and why. Once per process. */
export function logShipTopics() {
  if (logged) return;
  logged = true;
  const { published, skipped, source } = shipTopics();
  console.warn(`[ship-topics] ${published.length} "Can I send X to Y?" pages published, ${skipped.length} skipped (rules from ${source ?? 'no snapshot'})`);
  for (const p of published) console.warn(`[ship-topics] published ${p.topic.slug} (${p.result.status})`);
  for (const s of skipped) console.warn(`[ship-topics] skipped ${describeSkip(s)}`);
}

export const publishedTopics = (): ShipTopicPage[] => shipTopics().published;
export const publishedTopic = (slug: string) => publishedTopics().find((p) => p.topic.slug === slug);

/** Country slugs with at least one published topic, in the order of SHIP_TOPIC_COUNTRIES. */
export function hubCountries(): ShipTopicCountrySlug[] {
  const live = new Set(publishedTopics().map((p) => p.topic.countrySlug));
  return (Object.keys(SHIP_TOPIC_COUNTRIES) as ShipTopicCountrySlug[]).filter((c) => live.has(c));
}

export const topicsForCountry = (country: string) => publishedTopics().filter((p) => p.topic.countrySlug === country);
export const topicsForPlacement = (placement: ShipTopicPlacement) => publishedTopics().filter((p) => p.topic.placements.includes(placement));
/** Published topics we can't ship (❌), for /prohibited-items/. */
export const cannotShipTopics = () => publishedTopics().filter((p) => p.verdict === 'CANNOT_SHIP');

/** "10 November 2026" from a YYYY-MM-DD date. */
export function formatCheckedDate(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** Test hook: forget the cached resolution. */
export function resetShipTopicsCache() {
  cached = undefined;
  logged = false;
}
