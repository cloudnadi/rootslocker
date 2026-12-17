import type { HsClassification, HsSuggestion } from './ship-check';

/**
 * Products we recognise by name, before any AI is asked. Every surface that checks an item (the public checker, the
 * shopping list, shopping requests, expected packages and the "Can this ship to…?" buttons) classifies through
 * `classifyText`, which tries this table first, so the same words always give the same category and the same
 * verdict (and common spellings such as "Gharam masala" are not left to chance). Matching is on lower-case text with
 * accents and punctuation removed.
 *
 * Category ids are the checker's own (see rootslocker_seed_rules.json): `electronics_battery` is devices with a
 * built-in battery (phones, laptops, tablets); `power_banks` is power banks and loose batteries.
 */
const hit = (hsCode: string, description: string, category: string, alternatives: HsSuggestion[] = []): HsClassification => ({ hsCode, description, category, confidence: 'high', alternatives });

const KNOWN: Array<[RegExp, HsClassification]> = [
  // Power banks and loose batteries first: "laptop battery" or "phone power bank" must not fall into devices.
  [/\b(power ?banks?|portable (charger|battery)|(loose|spare|extra|replacement) (lithium )?batter(y|ies)|(laptop|phone|mobile|camera|tablet|drone) batter(y|ies)|(18650|21700) cells?|lithium (ion )?cells?)\b/, hit('850760', 'Lithium-ion power bank or loose battery', 'power_banks', [{ hsCode: '850440', description: 'Charger or power adapter' }])],
  [/\b(laptops?|notebook computers?|macbooks?|chromebooks?|thinkpad|ultrabook|ipads?|tablet (computer|pc)|android tablet|samsung tab)\b/, hit('847130', 'Laptop or tablet computer (battery built in)', 'electronics_battery', [{ hsCode: '851713', description: 'Smartphone' }])],
  [/\b(smart ?phones?|iphones?|mobile phones?|cell ?phones?|android phones?)\b/, hit('851713', 'Smartphone (battery built in)', 'electronics_battery', [{ hsCode: '847130', description: 'Tablet computer' }])],
  [/\b(smart ?watch(es)?|fitness (band|tracker)|kindle|e ?readers?|ear ?buds|airpods|wireless (headphones?|earphones?)|bluetooth (speaker|headphones?|earphones?))\b/, hit('851762', 'Wireless device with a built-in battery', 'electronics_battery')],
  [/\b(ghee|clarified butter)\b/, hit('040590', 'Ghee (clarified butter)', 'dairy_ghee', [{ hsCode: '040510', description: 'Butter' }])],
  [/\b(lipstick|lip ?balm|lip ?gloss|kajal|face ?wash|cleanser|moisturi[sz]er|foundation|eyeliner|mascara|nail polish)\b/, hit('330410', 'Lip and eye make-up', 'cosmetics', [{ hsCode: '340130', description: 'Face wash (skin cleanser)' }])],
  // Spices, including the common spellings of garam masala.
  [/\b(gh?aram masala|masala|spice mix|spices?|chil+i(es)? powder|(kashmiri|red) chil+i(es)?|turmeric|haldi|cumin|jeera|coriander|dhania|cardamom|elaichi|cinnamon|cloves?|black pepper|pepper powder|mustard seeds?|fenugreek|methi seeds?|asafoetida|saffron|kesar|mdh|everest)\b/, hit('091091', 'Mixed spices (masala)', 'spices', [{ hsCode: '091030', description: 'Turmeric' }])],
  [/\b(khus ?khus|poppy seeds?)\b/, hit('120791', 'Poppy seeds', 'poppy_seeds')],
  [/\b(basmati|rice)\b/, hit('100630', 'Rice (milled, e.g. basmati)', 'rice_grains_pulses', [{ hsCode: '100640', description: 'Broken rice' }])],
  [/\b(saree|sari|kurta)\b/, { ...hit('621142', 'Women’s cotton garment (saree, kurta)', 'clothing', [{ hsCode: '500720', description: 'Silk fabric' }]), confidence: 'medium' }],
  [/\b(books?|novels?)\b/, hit('490199', 'Printed book', 'books')],
  [/\b(perfume|attar|itr)\b/, hit('330300', 'Perfume or attar', 'perfume_attar')],
  [/\b(pickles?|achar)\b/, hit('200190', 'Vegetable pickle', 'pickles_veg')],
  // The searches behind the "Can I send X to Y?" pages (shared/src/ship-check-topics.ts): each page's checker box is
  // prefilled with one of these, so the live checker must classify it the same way the page does.
  [/\b(prescription (medicines?|medication|drugs?|tablets?)|prescribed (medicines?|medication))\b/, hit('300490', 'Prescription medicine', 'prescription_meds')],
  [/\b(ayurvedic|ayurveda|chyawanprash|kashayam|arishtam|lehyam)\b/, hit('300490', 'Ayurvedic medicine', 'ayurvedic_herbal', [{ hsCode: '121190', description: 'Herbs and plant parts (churna)' }])],
  [/\bhair oils?\b/, hit('330590', 'Hair oil', 'cosmetics')],
  [/\b(banana chips|jackfruit chips|tapioca chips|murukku|namkeen|bhujia)\b/, hit('200899', 'Banana chips or savoury snack', 'snacks_veg')],
  [/\b(dried fish|dry fish|unakka meen|karuvadu|dried prawns?|dry prawns?)\b/, hit('030559', 'Dried fish', 'fish_dried')],
  [/\b(nilavilakku|kuthuvilakku|brass lamps?|pooja items?|puja items?|pooja thali|puja thali)\b/, hit('830629', 'Brass lamp or pooja item', 'religious_metal')],
  [/\b(mithai|indian sweets|barfi|burfi|peda|rasgulla|gulab jamun|kalakand|milk sweets?)\b/, hit('210690', 'Indian sweets (mithai)', 'milk_sweets')],
  [/\b(rudraksha|rudraksh|seed rakhis?)\b/, hit('140490', 'Rudraksha or seed rakhi', 'religious_seed')],
  [/\b(tea|chai)\b(?! tree)/, hit('090240', 'Tea', 'tea')],
];

/** Lower-case, accents and punctuation removed, single spaces. */
export const normaliseProductText = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The classification for a product we recognise by name, or undefined (then the AI classifier decides). */
export function matchKnownProduct(text: string): HsClassification | undefined {
  const t = normaliseProductText(text);
  const found = KNOWN.find(([re]) => re.test(t));
  return found ? structuredClone(found[1]) : undefined;
}
