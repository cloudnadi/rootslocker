import type { ShipTopic, ShipTopicPage } from '@rootslocker/shared';
import { t } from '@/i18n';

/** "the UK", "Ireland"… as written in the middle of a sentence. */
export const topicCountryName = (code: string) => t(`site.shipTopics.countries.${code}`);

/** The words for one topic, all from site-en.ts (site.shipTopics). */
export function topicCopy(topic: Pick<ShipTopic, 'productKey' | 'destination'>) {
  const vars = {
    product: t(`site.shipTopics.products.${topic.productKey}.name`),
    productLabel: t(`site.shipTopics.products.${topic.productKey}.label`),
    country: topicCountryName(topic.destination),
  };
  return {
    ...vars,
    h1: t('site.shipTopics.h1', vars),
    metaTitle: t('site.shipTopics.metaTitle', vars),
    intro: t(`site.shipTopics.products.${topic.productKey}.intro`),
    linkLabel: t('site.shipTopics.links.topicLink', vars),
  };
}

/** Verdict-dependent copy: the meta description and the short answer. */
export function topicVerdictCopy(page: ShipTopicPage) {
  const c = topicCopy(page.topic);
  return {
    metaDescription: t(`site.shipTopics.metaDescription.${page.verdict}`, c),
    answer: t(`site.shipTopics.answer.${page.verdict}`, c),
  };
}

/** The FAQ answer: the short answer, then each rule's customer explanation, then the disclaimer. */
export function topicFaqAnswer(page: ShipTopicPage): string {
  const r = page.result.rules;
  return [topicVerdictCopy(page).answer, ...[...r.export, ...r.import, ...r.carrier].map((x) => x.customerExplanation), t('site.shipCheck.disclaimer')].filter(Boolean).join(' ');
}
