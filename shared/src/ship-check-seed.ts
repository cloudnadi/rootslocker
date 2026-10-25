import { ANY_COUNTRY, SHIP_CHECK_ORIGIN, type ShipRule, type ShipRuleStatus, type ShipRuleType } from './ship-check';

/**
 * STARTER RULES — RESEARCHED DRAFTS, NOT VERIFIED.
 *
 * Researched on 2026-10-25 by web search of official sources (Japan Customs, MAFF Animal
 * Quarantine Service and Plant Protection Station, MHLW, MIC, India DGFT notifications, ASI,
 * carrier guidance). The official pages could not be opened directly from the research
 * environment, so findings come from search-engine extracts of those pages and, where noted,
 * secondary sources. Every rule is `verified: false`: customers see "Needs review" until a person
 * opens the source, confirms the rule and marks it verified in Admin → Can I Ship rules.
 *
 * `internalNotes` records, for each rule: what the research found, how strong the evidence is
 * (OFFICIAL = found on the government/carrier page; SECONDARY = news, trade or guide sites;
 * ASSUMPTION = not found, our best judgement) and what is still to check.
 */
export type SeedShipRule = Omit<ShipRule, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'seededAt'> & { seedKey: string };

/** Date the starter rules were last researched. */
export const SHIP_RULE_SEED_RESEARCHED = '2026-10-25';

const SRC = {
  // India
  dgftItcHs: 'https://www.dgft.gov.in/CP/?opt=itchs-import-export',
  dgftRice2024: 'https://www.tribuneindia.com/news/business/govt-lifts-curbs-on-rice-exports-removes-floor-price-for-non-basmati-white-grain',
  dgftBrokenRice2025: 'https://taxguru.in/dgft/india-lifts-export-ban-broken-rice-effect-7th-march-2025.html',
  dgftWheat2026: 'https://www.world-grain.com/articles/23135-india-lifts-wheat-flour-export-restrictions',
  dgftPeacock: 'https://taxguru.in/dgft/export-peacock-tail-feathers-including-handicraft-items-articles-thereof-199899.html',
  asiAct: 'https://www.asichennai.gov.in/downloads/ant-act-1972.pdf',
  // Japan
  jpCustomsDrugsCosmetics: 'https://www.customs.go.jp/english/c-answer_e/imtsukan/1806_e.htm',
  jpCustomsRice: 'https://www.customs.go.jp/english/c-answer_e/kojin/3104_e.htm',
  jpCustomsRiceByPost: 'https://www.customs.go.jp/tokyo/english/yuubin/18kome_n.htm',
  jpCustomsPoppy: 'https://www.customs.go.jp/tokyo/english/yuubin/keshinosyusitaimasyusi.htm',
  jpCustomsAnswers: 'https://www.customs.go.jp/english/c-answer_e/customsanswer_e.htm',
  aqsDairy: 'https://www.maff.go.jp/aqs/topix/dairy_products_en.html',
  aqsImport: 'https://www.maff.go.jp/aqs/english/product/import.html',
  pps: 'https://www.maff.go.jp/pps/j/introduction/english.html',
  mhlwMedicines: 'https://www.mhlw.go.jp/english/policy/health-medical/pharmaceuticals/01.html',
  micInbound: 'https://www.tele.soumu.go.jp/e/sys/others/inbound/index.htm',
  // Carriers
  dhlRestricted: 'https://www.dhl.com/discover/en-in/ship-with-dhl/start-shipping/restricted-items-shipping-guide',
  iataDgr: 'https://www.iata.org/en/programs/cargo/dgr/',
  indiaPostProhibited: 'https://www.indiapost.gov.in/mailproducts/prohibited-items',
};

function rule(ruleType: ShipRuleType, country: string, hsPrefix: string, status: ShipRuleStatus, label: string, explanation: string, internalNotes: string, sourceUrl?: string): SeedShipRule {
  return { seedKey: `${ruleType}:${country}:${hsPrefix}`, ruleType, country, hsPrefix, status, label, explanation, internalNotes, sourceUrl, verified: false };
}

const exp = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src = SRC.dgftItcHs) => rule('EXPORT', SHIP_CHECK_ORIGIN, p, s, label, text, notes, src);
const jp = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src = SRC.jpCustomsAnswers) => rule('IMPORT', 'JP', p, s, label, text, notes, src);
const carrier = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src: string | undefined = SRC.iataDgr) => rule('CARRIER', ANY_COUNTRY, p, s, label, text, notes, src);

/** Default for export rules where no restriction was found: chapter-level export policy is "Free". */
const FREE = 'ASSUMPTION: no export restriction found for this chapter for personal goods. Check the ITC(HS) Schedule 2 export policy for the chapter. Courier exports worth over ₹25,000 that involve foreign-exchange payment cannot clear as courier (Courier Regulations 2010) — consider for paid orders.';

export const SHIP_RULE_SEED: SeedShipRule[] = [
  // ── Ghee and dairy ─────────────────────────────────────────────────────────────────────────
  exp('04', 'ALLOWED', 'Dairy products (ghee, milk powder, cheese)', 'Dairy products can be exported from India for personal use.', FREE),
  jp('04', 'LIMITED', 'Dairy products (milk powder, butter, cheese)', 'Since November 2017, dairy products from cloven-hoofed animals need an export inspection certificate from India for Japan’s animal quarantine. Without one, they may be refused. Some items (e.g. processed cheese) are exempt.',
    'OFFICIAL: AQS dairy page — dairy rules in force since 1 Nov 2017; products from cloven-hoofed animals need an inspection certificate from the exporting country. MHLW publishes an India-specific veterinary certificate (FMD declarations) — aimed at commercial exports. SECONDARY: personal imports from FMD countries are refused without a certificate. To check: whether AQS applies this to small personal parcels, and which items are exempt.', SRC.aqsDairy),
  jp('040590', 'ALLOWED', 'Ghee', 'Ghee (butter oil) is exempt from Japan’s animal-quarantine rules for dairy. Commercially packed ghee for personal use is accepted.',
    'OFFICIAL: AQS dairy page lists HS 0405 with "exempted goods: butteroil (including ghee) specified by Ministerial Ordinance". To check: the Ministerial Ordinance criteria (e.g. fat content/processing) and any food-sanitation limit on personal quantities. Note HS 040590 also covers other butter fats — only ghee/butteroil is exempt.', SRC.aqsDairy),
  carrier('0405', 'LIMITED', 'Ghee and butter', 'Ghee must be in a sealed, leak-proof container. We pack it in an extra sealed bag.',
    'ASSUMPTION: no carrier rule found specific to ghee. Confirm acceptance and packing rules with our shipping partner (semi-liquid, leak risk).', undefined),

  // ── Spices and tea ─────────────────────────────────────────────────────────────────────────
  exp('09', 'ALLOWED', 'Spices, coffee and tea', 'Spices and tea can be exported from India for personal use.', FREE),
  jp('09', 'LIMITED', 'Spices', 'Dried spices in sealed retail packs are generally accepted for personal use. Loose or whole spices that could grow may be checked by plant quarantine.',
    'SECONDARY: export-promotion bulletins say dried spices sealed in retail containers are exempt from plant quarantine; bulk dried spices need a phytosanitary certificate; dried turmeric and dried pepper seeds are inspected without a certificate. To check: the PPS list of plant products exempt from inspection (processed/dried spices) and whole seeds such as cumin, mustard, fenugreek.', SRC.pps),
  jp('0902', 'ALLOWED', 'Tea', 'Packed tea for personal use is accepted.',
    'SECONDARY (conflicting): a Japanese embassy page lists green/black tea as allowed without plant quarantine; a Philippine DA page lists processed tea as prohibited. Most likely allowed (processed product). To check: PPS treatment of processed tea leaves.', SRC.pps),
  jp('120791', 'PROHIBITED', 'Poppy seeds (khus khus)', 'Poppy seeds can only enter Japan with a certificate that they were heat-treated so they cannot grow, issued by Japan’s Narcotics Control Department. We can’t ship them in personal parcels.',
    'OFFICIAL: Tokyo Customs postal page — poppy and hemp seeds are regulated under the Import Trade Control Order; a Certificate of Non-germination Treatment from the MHLW Narcotics Control Department must be submitted. Hemp seeds are under 1207.99 together with other seeds, so no separate hemp rule was added. To check: whether retail spice packs containing poppy seeds are also refused.', SRC.jpCustomsPoppy),
  carrier('0904', 'LIMITED', 'Chilli and pepper powders', 'Powders are accepted only in sealed, original retail packs.', 'ASSUMPTION: many carriers restrict loose or unlabelled powders. Confirm with our shipping partner.', undefined),
  carrier('0910', 'LIMITED', 'Turmeric, ginger and mixed spice powders', 'Powders are accepted only in sealed, original retail packs.', 'ASSUMPTION: many carriers restrict loose or unlabelled powders. Confirm with our shipping partner.', undefined),

  // ── Pickles ────────────────────────────────────────────────────────────────────────────────
  exp('20', 'ALLOWED', 'Pickles and preserved vegetables or fruit', 'Pickles and preserves can be exported from India for personal use.', FREE),
  jp('2001', 'LIMITED', 'Pickles', 'Commercially sealed vegetarian pickles are accepted for personal use. Pickles containing meat are not accepted.',
    'SECONDARY: food for private household use has no fixed quantity limit (Japanese embassy food guide, Apr 2024); personal-use food is exempt from the MHLW import notification but not from quarantine. Meat pickles fall under the meat rule (1602). To check: nothing specific for vegetable pickles was found.', SRC.jpCustomsAnswers),
  carrier('2001', 'LIMITED', 'Pickles in oil or brine', 'Must be factory-sealed. Oil-based pickles are double-bagged to prevent leaks.', 'ASSUMPTION: liquids/oils must be leak-proof. Confirm with our shipping partner.', undefined),

  // ── Snacks and sweets ──────────────────────────────────────────────────────────────────────
  exp('1905', 'ALLOWED', 'Biscuits, bakery snacks', 'Packed snacks can be exported from India for personal use.', FREE),
  exp('1704', 'ALLOWED', 'Sweets and confectionery', 'Packed sweets can be exported from India for personal use.', FREE),
  exp('2106', 'ALLOWED', 'Food preparations (sweet mixes, namkeen)', 'Packed food preparations can be exported from India for personal use.', FREE),
  exp('2008', 'ALLOWED', 'Nuts and seeds prepared (namkeen, chikki)', 'Packed snacks can be exported from India for personal use.', FREE),
  jp('1905', 'ALLOWED', 'Biscuits, bakery snacks', 'Commercially packed snacks for personal use are accepted.',
    'SECONDARY: no quantity limit for food clearly for a private household (Japanese embassy guide, Apr 2024). To check: snacks containing meat (e.g. meat samosa) fall under the meat rule.', SRC.jpCustomsAnswers),
  jp('1704', 'ALLOWED', 'Sweets and confectionery', 'Commercially packed sweets for personal use are accepted.', 'SECONDARY: as for snacks — no quantity limit for private household food.', SRC.jpCustomsAnswers),
  jp('2008', 'ALLOWED', 'Nuts and seeds prepared', 'Roasted or fried, packed nuts and snacks for personal use are accepted.', 'ASSUMPTION: processed (roasted/fried) nuts are outside plant quarantine; raw nuts are not covered by this rule. To check: PPS for dried/raw nuts.', SRC.pps),
  jp('2106', 'LIMITED', 'Food preparations (milk sweets, mixes)', 'Commercially packed mixes are accepted. Milk-based sweets (e.g. peda, barfi) may be checked by animal quarantine.',
    'OFFICIAL (indirect): AQS dairy rules cover dairy products; milk sweets are usually classified 2106/1704, so whether AQS checks them is unclear. To check with AQS.', SRC.aqsDairy),
  carrier('2106', 'LIMITED', 'Fresh sweets', 'Fresh, perishable sweets cannot be shipped. Packed sweets with a long shelf life can.', 'ASSUMPTION: carriers refuse perishables. India Post accepts edible items only by airmail (USPS country notes). Confirm minimum shelf life with our shipping partner.', SRC.indiaPostProhibited),

  // ── Rice, grains and flours ────────────────────────────────────────────────────────────────
  exp('1006', 'ALLOWED', 'Rice (including basmati)', 'Rice can currently be exported from India. India has changed its rice export rules several times, so we confirm before you buy.',
    'SECONDARY (reporting DGFT notifications): non-basmati white rice ban lifted 28 Sep 2024 and its $490/t MEP removed 23 Oct 2024; basmati MEP scrapped Sep 2024; 100% broken rice (1006 40 00) freed 7 Mar 2025 (Notification 61/2024-25). To check: DGFT current policy — rice rules change often.', SRC.dgftBrokenRice2025),
  exp('10', 'ALLOWED', 'Cereals and grains (including wheat)', 'Cereals can currently be exported from India. India has changed its grain export rules several times, so we confirm before you buy.',
    'SECONDARY (reporting DGFT notifications): wheat moved from "Prohibited" to "Free" on 24 Aug 2026 (Notification 35/2026-27), ending the May 2022 ban. To check: DGFT current policy and any other cereal restrictions.', SRC.dgftWheat2026),
  exp('11', 'ALLOWED', 'Flours (atta, maida, rava, besan)', 'Packed flours can currently be exported from India for personal use.',
    'SECONDARY (reporting DGFT notifications): wheat flour, maida, semolina (rava) and atta freed on 24 Aug 2026 (Notification 34/2026-27). To check: DGFT current policy.', SRC.dgftWheat2026),
  jp('1006', 'LIMITED', 'Rice', 'Japan allows up to 100 kg of rice per person per year for personal use, counting all parcels and baggage together. A rice import report must be filed with Japan’s agriculture ministry before customs clearance. Unhusked rice and rice straw are not accepted.',
    'OFFICIAL: Japan Customs (3104) and Tokyo Customs postal guidance — 100 kg/year per person covering baggage, unaccompanied, postal and courier; "Report for the Import of Rice" to the Regional Agricultural Administration Office or Plant Protection Station; duty-free only within the personal limits. Rice straw/husks are prohibited (PPS). To check: who files the report for a parcel (the recipient?) and the duty-free value threshold (sources differ).', SRC.jpCustomsRiceByPost),
  jp('1001', 'LIMITED', 'Wheat', 'Wheat counts towards Japan’s personal staple-food allowance and must be reported before customs clearance; it may also be inspected by plant quarantine.',
    'OFFICIAL: Tokyo Customs postal guidance applies the same report and 100 kg/year cap to rice or wheat sent by post. To check: plant-quarantine requirements for wheat grain from India.', SRC.jpCustomsRiceByPost),
  jp('10', 'LIMITED', 'Other cereals and grains', 'Grains may need a plant-quarantine inspection, and some cannot be imported.',
    'OFFICIAL: PPS — seeds, grains and beans not on the prohibited list must be inspected on import. To check: specific grains (millets, barley) from India.', SRC.pps),
  jp('11', 'LIMITED', 'Flours', 'Packed flours for personal use are usually accepted. Wheat and rice flour may count towards Japan’s personal staple-food allowance.',
    'ASSUMPTION: the Staple Food Act covers rice and wheat and some processed products; not confirmed for flour sent by post. To check with the Regional Agricultural Administration Office.', SRC.jpCustomsRice),

  // ── Seeds and plants ───────────────────────────────────────────────────────────────────────
  exp('06', 'LIMITED', 'Live plants and flowers', 'Live plants need an Indian phytosanitary certificate before export.', 'ASSUMPTION: India issues phytosanitary certificates when the importing country requires them (Japan does). To check: Plant Quarantine Order export procedure.'),
  exp('1209', 'LIMITED', 'Seeds for sowing', 'Seeds for sowing need an Indian phytosanitary certificate before export.', 'ASSUMPTION: as for plants. To check: restricted species.'),
  jp('06', 'PROHIBITED', 'Live plants and flowers', 'Live plants need a phytosanitary certificate and a plant-quarantine inspection in Japan, whatever the quantity, including by post. We can’t ship them in personal parcels. Soil is never allowed.',
    'OFFICIAL: PPS — a phytosanitary certificate from the exporting country and an import inspection are required regardless of quantity or purpose, including postal items; soil and plants with soil are prohibited; failing items sent by mail are destroyed without notice.', SRC.pps),
  jp('1209', 'PROHIBITED', 'Seeds for sowing', 'Seeds for sowing need a phytosanitary certificate and a plant-quarantine inspection in Japan. We can’t ship them in personal parcels.',
    'OFFICIAL: PPS — as for plants; seeds are inspectable plant products.', SRC.pps),

  // ── Meat and fish ──────────────────────────────────────────────────────────────────────────
  exp('02', 'ALLOWED', 'Meat and meat products', 'Export from India is possible, but see the destination rules.', FREE),
  exp('16', 'ALLOWED', 'Prepared meat and fish (pickles, curries)', 'Export from India is possible, but see the destination rules.', FREE),
  exp('03', 'ALLOWED', 'Fish and seafood', 'Export from India is possible, but see the destination rules.', FREE),
  jp('02', 'PROHIBITED', 'Meat', 'Japan does not accept meat or meat products from India in personal parcels or baggage.',
    'OFFICIAL/SECONDARY: AQS — meat and meat products (sausage, ham, jerky) need an inspection certificate from the exporting country and may only come from listed eligible countries; university and embassy notices say this applies whatever the quantity and also to post. India was not found on any eligible list (FMD). Penalties up to 3 years / ¥3m. To check: AQS eligible-country list.', SRC.aqsImport),
  jp('1601', 'PROHIBITED', 'Sausages and similar', 'Japan does not accept meat products from India in personal parcels.', 'OFFICIAL/SECONDARY: as for meat (02).', SRC.aqsImport),
  jp('1602', 'PROHIBITED', 'Prepared meat (meat pickles, ready meals)', 'Japan does not accept meat products from India in personal parcels, including meat pickles and ready meals.', 'OFFICIAL/SECONDARY: as for meat (02); "products containing meat" are covered. To check: retort/canned meat curries.', SRC.aqsImport),
  jp('03', 'LIMITED', 'Fish and seafood', 'Dried or canned fish for personal use is accepted. Fresh or frozen fish cannot be shipped.',
    'ASSUMPTION: fish products are not under AQS meat rules; personal-use food has no quantity limit. To check: CITES species and any MHLW guidance.', SRC.jpCustomsAnswers),
  jp('1604', 'LIMITED', 'Prepared fish (fish pickles, canned fish)', 'Commercially sealed fish products for personal use are accepted.', 'ASSUMPTION: as for fish (03).', SRC.jpCustomsAnswers),
  carrier('02', 'PROHIBITED', 'Fresh and frozen meat', 'Perishable and frozen foods are not accepted by our carriers.', 'ASSUMPTION: carriers refuse perishables. Confirm with our shipping partner.', undefined),
  carrier('03', 'LIMITED', 'Fish and seafood', 'Only dried or canned fish can be shipped. Fresh or frozen fish is not accepted.', 'ASSUMPTION: carriers refuse perishables.', undefined),

  // ── Ayurvedic and herbal medicines ─────────────────────────────────────────────────────────
  exp('3004', 'ALLOWED', 'Medicines (including Ayurvedic)', 'Packaged medicines for personal use can be exported from India.', FREE + ' Check whether any ingredient (e.g. narcotic or scheduled drugs) needs an export permit.'),
  exp('1211', 'LIMITED', 'Herbs and plant parts used in medicine', 'Most dried herbs can be exported. Some medicinal plants are restricted.', 'ASSUMPTION: several medicinal plants are CITES-listed or export-restricted in India. To check: ITC(HS) Schedule 2 chapter 12 conditions.'),
  jp('3004', 'LIMITED', 'Medicines (including Ayurvedic)', 'Japan allows personal imports of up to two months’ supply of non-prescription medicines (one month for prescription medicines). More than that needs an import confirmation (Yakkan Shoumei) first. Medicines containing banned ingredients are refused.',
    'OFFICIAL: MHLW English guidance — other drugs and quasi-drugs up to 2 months’ supply; prescription/powerful drugs up to 1 month; external-use drugs up to 24 per item; larger amounts need an Import Confirmation (online, free). Narcotics/psychotropics need separate permission. Health warnings on heavy metals in some Ayurvedic products exist in Australia, the UK and the US; none found from MHLW.', SRC.mhlwMedicines),
  jp('3003', 'LIMITED', 'Medicines (bulk)', 'Japan allows only personal-use quantities of medicines. Larger quantities need an import confirmation first.', 'OFFICIAL: as for 3004.', SRC.mhlwMedicines),
  jp('1211', 'LIMITED', 'Herbs used in medicine', 'Dried herbs may count as medicines (personal-use quantity limits) or need a plant-quarantine check, depending on the herb.', 'ASSUMPTION: depends on the herb. To check: MHLW drug classification of common herbs (ashwagandha, triphala) and PPS rules for dried plant parts.', SRC.mhlwMedicines),

  // ── Cosmetics, skincare and perfume ────────────────────────────────────────────────────────
  exp('33', 'ALLOWED', 'Cosmetics, skincare and perfumes', 'Cosmetics can be exported from India for personal use.', FREE),
  exp('3401', 'ALLOWED', 'Soaps and face washes', 'Soaps and face washes can be exported from India for personal use.', FREE),
  jp('33', 'LIMITED', 'Cosmetics and skincare', 'Japan allows personal imports of up to 24 normal-size units of each cosmetic product without an import confirmation. Medicated products may count as quasi-drugs (two months’ supply).',
    'OFFICIAL: Japan Customs FAQ 1806 — cosmetics up to 24 pieces of normal size per item without an import confirmation. Quasi-drugs: 2 months’ supply (MHLW). To check: whether medicated Ayurvedic creams are quasi-drugs.', SRC.jpCustomsDrugsCosmetics),
  jp('3401', 'LIMITED', 'Soaps and face washes', 'Japan allows personal imports of up to 24 normal-size units of each product. Medicated washes may count as quasi-drugs (two months’ supply).', 'OFFICIAL: as for cosmetics (Customs FAQ 1806).', SRC.jpCustomsDrugsCosmetics),
  jp('3303', 'LIMITED', 'Perfumes and attars', 'Japan allows personal imports of up to 24 normal-size units of each perfume.', 'OFFICIAL: cosmetics limit (Customs FAQ 1806) applies to perfume.', SRC.jpCustomsDrugsCosmetics),
  carrier('3303', 'PROHIBITED', 'Perfumes and attars', 'Perfumes and attars contain flammable alcohol or oils, and our carriers do not accept them.',
    'OFFICIAL (DHL, non-India pages): alcohol-based perfumes are dangerous goods, accepted only with prior approval. India Post excludes inflammable substances. To check: whether our shipping partner accepts perfume as limited-quantity dangerous goods; change to LIMITED if so.', SRC.dhlRestricted),
  carrier('330720', 'LIMITED', 'Deodorant sprays', 'Aerosol sprays are often refused by air carriers. Roll-ons and sticks are fine.', 'OFFICIAL (DHL): aerosols are dangerous goods needing prior approval. Confirm with our shipping partner.', SRC.dhlRestricted),
  carrier('330430', 'LIMITED', 'Nail polish', 'Nail polish is flammable. Carriers accept only small quantities, if at all.', 'ASSUMPTION: flammable liquid (UN1263). Confirm with our shipping partner.'),

  // ── Clothing and textiles ──────────────────────────────────────────────────────────────────
  ...['50', '52', '61', '62', '63'].map((p) => exp(p, 'ALLOWED', { '50': 'Silk fabric', '52': 'Cotton fabric', '61': 'Knitted clothing', '62': 'Woven clothing (sarees, kurtas)', '63': 'Home textiles' }[p]!, 'Textiles and clothing can be exported from India.', FREE)),
  ...['50', '52', '61', '62', '63'].map((p) => jp(p, 'ALLOWED', { '50': 'Silk fabric', '52': 'Cotton fabric', '61': 'Knitted clothing', '62': 'Woven clothing (sarees, kurtas)', '63': 'Home textiles' }[p]!,
    'Accepted for personal use. Import duty and consumption tax may apply above Japan’s duty-free threshold.',
    'OFFICIAL: Japan Customs — goods worth ¥10,000 or less are generally duty-free (Customs Answer listing, 2022). SECONDARY: knitwear and some textiles may lose the exemption; consumption-tax treatment below ¥10,000 differs between sources. To check: current threshold rules.', SRC.jpCustomsAnswers)),

  // ── Books ──────────────────────────────────────────────────────────────────────────────────
  exp('49', 'ALLOWED', 'Books and printed matter', 'Books can be exported from India.', FREE),
  jp('49', 'ALLOWED', 'Books and printed matter', 'Books are accepted. Obscene or counterfeit material is not allowed.', 'OFFICIAL/SECONDARY: Customs Act Art. 69-11 prohibits obscene and IP-infringing goods; books otherwise free.', SRC.jpCustomsAnswers),

  // ── Jewellery ──────────────────────────────────────────────────────────────────────────────
  exp('7113', 'LIMITED', 'Gold and silver jewellery', 'Exporting precious-metal jewellery needs documentation.', 'ASSUMPTION: gold/silver jewellery exports have customs documentation requirements. To check: courier export rules for jewellery.'),
  exp('7117', 'ALLOWED', 'Imitation jewellery', 'Imitation jewellery can be exported from India.', FREE),
  jp('7113', 'LIMITED', 'Gold and silver jewellery', 'Import duty and consumption tax apply. High-value items must be declared.', 'ASSUMPTION: no prohibition; standard duty/consumption tax. To check: Japan Customs rules for precious-metal jewellery.'),
  jp('7117', 'ALLOWED', 'Imitation jewellery', 'Accepted for personal use. Import duty may apply.', 'ASSUMPTION: no restriction found; counterfeit branded items are prohibited.'),
  carrier('7113', 'PROHIBITED', 'Gold, silver and platinum jewellery', 'We do not ship gold, silver or platinum items.', 'OUR POLICY (FAQ). DHL (non-India pages): bullion is never accepted; jewellery over €5,000 needs prior written agreement.', SRC.dhlRestricted),
  carrier('71', 'PROHIBITED', 'Precious stones and metals', 'We do not ship gold, silver, platinum, or precious and semi-precious stones.', 'OUR POLICY (FAQ). DHL: loose precious/semi-precious stones never accepted. More specific rules exist for 7113 and 7117.', SRC.dhlRestricted),
  carrier('7117', 'LIMITED', 'Imitation jewellery', 'Imitation and fashion jewellery can be shipped with a purchase invoice.', 'OUR POLICY (FAQ).', undefined),

  // ── Electronics and batteries ──────────────────────────────────────────────────────────────
  exp('85', 'ALLOWED', 'Electronics', 'Electronics can be exported from India for personal use.', FREE + ' Some items (satellite phones, drones) need licences.'),
  jp('85', 'ALLOWED', 'Electronics', 'Electronics for personal use are accepted.', 'ASSUMPTION: PSE (electrical safety) rules apply to sellers, not personal imports. To check.'),
  jp('8517', 'LIMITED', 'Phones and wireless devices', 'Accepted, but in Japan wireless devices (Wi-Fi, Bluetooth, phones) must carry the Giteki technical-conformity mark to be used legally. The 90-day exception is for visitors only.',
    'OFFICIAL/SECONDARY: MIC inbound programme — devices without Giteki may be used for up to 90 days by people entering from abroad (essentially tourists, per Baker McKenzie); residents need Giteki. To check: MIC current conditions.', SRC.micInbound),
  carrier('8507', 'PROHIBITED', 'Power banks and loose batteries', 'Power banks and loose lithium batteries are dangerous goods, and our carriers do not accept them.',
    'OFFICIAL: ICAO/IATA — lithium-ion batteries shipped alone (UN3480, PI 965) are forbidden on passenger aircraft and must be fully regulated dangerous goods (cargo aircraft only). FedEx (2017): power banks must be shipped as fully regulated UN3480. To check: our shipping partner’s policy (none accept them in personal parcels, to our knowledge).', SRC.iataDgr),
  carrier('8506', 'LIMITED', 'Primary cells (AA, coin cells)', 'Loose lithium coin cells may be refused. Alkaline batteries in retail packs are usually fine.', 'ASSUMPTION: lithium metal cells (UN3090) are dangerous goods. Confirm with our shipping partner.'),
  carrier('8517', 'LIMITED', 'Phones', 'Phones are accepted only with the battery installed in the device, switched off.', 'OFFICIAL (IATA): batteries contained in equipment (UN3481, PI 967) have quantity and packing limits. Confirm with our shipping partner.'),
  carrier('8471', 'LIMITED', 'Laptops and tablets', 'Laptops and tablets are accepted only with the battery installed, switched off.', 'OFFICIAL (IATA): UN3481, PI 967. Confirm with our shipping partner.'),
  carrier('8518', 'LIMITED', 'Headphones and speakers', 'Wireless devices are accepted only with their battery installed.', 'OFFICIAL (IATA): UN3481, PI 967.'),

  // ── Religious items ────────────────────────────────────────────────────────────────────────
  exp('8306', 'ALLOWED', 'Brass idols and statuettes', 'New statuettes can be exported from India. Antiques over 100 years old cannot.',
    'OFFICIAL: Antiquities and Art Treasures Act 1972 s.3 — only the Government may export antiquities (100+ years). ASI expert committees issue non-antiquity certificates for items that look old.', SRC.asiAct),
  exp('9703', 'ALLOWED', 'Sculptures and statues', 'New sculptures can be exported from India. Antiques over 100 years old cannot.', 'OFFICIAL: as for 8306.', SRC.asiAct),
  exp('9706', 'PROHIBITED', 'Antiques over 100 years old', 'Antiques over 100 years old cannot be exported from India.', 'OFFICIAL: Antiquities and Art Treasures Act 1972 s.3 — penalty up to 6 months, fine and confiscation.', SRC.asiAct),
  exp('050590', 'PROHIBITED', 'Peacock feathers and items made from them', 'Peacock feathers, and handicrafts made from them, cannot be exported from India.',
    'OFFICIAL (DGFT notice, via TaxGuru): peacock tail feathers (05059010), including handicrafts and articles made from them, are prohibited for export. 050590 also covers other feathers — split the rule if needed. To check: the notice date.', SRC.dgftPeacock),
  exp('330741', 'ALLOWED', 'Incense sticks (agarbatti)', 'Incense can be exported from India.', FREE),
  jp('8306', 'ALLOWED', 'Brass idols and statuettes', 'Accepted for personal use.', 'ASSUMPTION: no restriction found.'),
  jp('9703', 'ALLOWED', 'Sculptures and statues', 'Accepted for personal use.', 'ASSUMPTION: watch for ivory or other CITES materials.'),
  jp('330741', 'ALLOWED', 'Incense sticks (agarbatti)', 'Accepted for personal use.', 'ASSUMPTION: no restriction found.'),
  carrier('291429', 'PROHIBITED', 'Camphor (kapoor)', 'Camphor is a flammable solid, and our carriers do not accept it.', 'OFFICIAL (IATA): camphor is a Class 4.1 flammable solid (UN2717). India Post excludes inflammable substances.'),

  // ── Other dangerous goods ──────────────────────────────────────────────────────────────────
  // Beer, wine, fermented drinks, ethyl alcohol, spirits (2201–2202 water and soft drinks are not covered).
  ...['2203', '2204', '2205', '2206', '2207', '2208'].map((p) =>
    carrier(p, 'PROHIBITED', 'Alcoholic drinks', 'Our carriers do not accept alcoholic drinks in personal parcels.', 'ASSUMPTION: confirm with our shipping partner (many prohibit alcohol for personal shipments).', undefined),
  ),
  carrier('3605', 'PROHIBITED', 'Matches', 'Matches are dangerous goods and cannot be shipped.', 'OFFICIAL (IATA): matches are dangerous goods.'),
  carrier('9613', 'PROHIBITED', 'Lighters', 'Lighters are dangerous goods and cannot be shipped.', 'OFFICIAL (IATA): lighters are dangerous goods.'),
];
