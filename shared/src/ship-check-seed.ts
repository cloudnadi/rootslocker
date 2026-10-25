import { ANY_COUNTRY, SHIP_CHECK_ORIGIN, type ShipRule, type ShipRuleStatus, type ShipRuleType } from './ship-check';

/**
 * STARTER RULES — DRAFTS TO VERIFY, NOT FACTS.
 *
 * Written as a starting point for India → Japan from general knowledge, not from checked
 * regulations. Every rule is `verified: false`, so customers see "Needs review" until a person
 * checks the source and marks it verified in Admin → Can I Ship rules. `internalNotes` says
 * what to check. Source URLs are the official sites to start from, not specific rulings.
 */
export type SeedShipRule = Omit<ShipRule, 'id' | 'createdAt' | 'updatedAt' | 'version'> & { seedKey: string };

const SRC = {
  dgft: 'https://www.dgft.gov.in/CP/?opt=itchs-import-export',
  asi: 'https://asi.nic.in/',
  jpCustoms: 'https://www.customs.go.jp/english/',
  jpProhibited: 'https://www.customs.go.jp/english/summary/prohibit.htm',
  aqs: 'https://www.maff.go.jp/aqs/english/',
  pps: 'https://www.maff.go.jp/pps/',
  maff: 'https://www.maff.go.jp/e/',
  mhlw: 'https://www.mhlw.go.jp/english/',
  radio: 'https://www.tele.soumu.go.jp/e/',
  iata: 'https://www.iata.org/en/programs/cargo/dgr/',
  indiaPost: 'https://www.indiapost.gov.in/',
};

function rule(
  ruleType: ShipRuleType,
  country: string,
  hsPrefix: string,
  status: ShipRuleStatus,
  label: string,
  explanation: string,
  internalNotes: string,
  sourceUrl?: string,
): SeedShipRule {
  return { seedKey: `${ruleType}:${country}:${hsPrefix}`, ruleType, country, hsPrefix, status, label, explanation, internalNotes, sourceUrl, verified: false };
}

const exp = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src = SRC.dgft) => rule('EXPORT', SHIP_CHECK_ORIGIN, p, s, label, text, notes, src);
const jp = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src = SRC.jpCustoms) => rule('IMPORT', 'JP', p, s, label, text, notes, src);
const carrier = (p: string, s: ShipRuleStatus, label: string, text: string, notes: string, src = SRC.iata) => rule('CARRIER', ANY_COUNTRY, p, s, label, text, notes, src);

const DGFT_NOTE = 'Check the export policy for this ITC(HS) chapter in DGFT Schedule 2 and any current notifications.';

export const SHIP_RULE_SEED: SeedShipRule[] = [
  // Ghee and dairy
  exp('04', 'ALLOWED', 'Dairy products (ghee, milk powder, cheese)', 'Dairy products can generally be exported from India for personal use.', DGFT_NOTE),
  jp('04', 'LIMITED', 'Dairy products (ghee, milk powder, cheese)', 'Dairy products are checked by Japan’s animal quarantine. Ghee and other dairy from India may need an export inspection certificate, and may be refused without one.', 'Check AQS rules for dairy products from India (FMD status), whether ghee for personal use needs a certificate, and what happens without one.', SRC.aqs),
  carrier('0405', 'LIMITED', 'Ghee and butter', 'Ghee must be in a sealed, leak-proof container; it is packed in an extra sealed bag.', 'Confirm with our carriers whether ghee (semi-liquid) is accepted and any quantity limit.', SRC.indiaPost),

  // Spices
  exp('09', 'ALLOWED', 'Spices, coffee and tea', 'Spices and tea can generally be exported from India for personal use.', DGFT_NOTE),
  jp('09', 'LIMITED', 'Spices', 'Dried, commercially packed spices are usually accepted for personal use in reasonable quantities. Whole seeds that could grow may need a plant-quarantine check.', 'Check Plant Protection Station rules for whole seeds (e.g. cumin, coriander, mustard) versus ground spices, and personal-use quantity guidance for food.', SRC.pps),
  carrier('0904', 'LIMITED', 'Chilli and pepper powders', 'Powders are accepted only in sealed, original retail packs.', 'Confirm carrier rules on powders (some refuse loose or unlabelled powders).'),
  carrier('0910', 'LIMITED', 'Turmeric, ginger and mixed spice powders', 'Powders are accepted only in sealed, original retail packs.', 'Confirm carrier rules on powders.'),

  // Tea
  jp('0902', 'ALLOWED', 'Tea', 'Packed tea for personal use is usually accepted.', 'Check personal-use food import guidance (quantity) for tea.', SRC.mhlw),

  // Pickles
  exp('20', 'ALLOWED', 'Pickles and preserved vegetables or fruit', 'Pickles and preserves can generally be exported from India for personal use.', DGFT_NOTE),
  jp('2001', 'LIMITED', 'Pickles', 'Commercially sealed vegetarian pickles are usually accepted for personal use. Pickles containing meat or fish follow stricter rules.', 'Check food import rules for personal use, and whether meat/fish pickles fall under animal quarantine.', SRC.mhlw),
  carrier('2001', 'LIMITED', 'Pickles in oil or brine', 'Must be factory-sealed; oil-based pickles are double-bagged to prevent leaks.', 'Confirm carrier acceptance of oil-based pickles.', SRC.indiaPost),

  // Snacks and sweets
  exp('1905', 'ALLOWED', 'Biscuits, bakery snacks', 'Packed snacks can generally be exported from India for personal use.', DGFT_NOTE),
  exp('1704', 'ALLOWED', 'Sweets and confectionery', 'Packed sweets can generally be exported from India for personal use.', DGFT_NOTE),
  exp('2106', 'ALLOWED', 'Food preparations (sweet mixes, namkeen)', 'Packed food preparations can generally be exported from India for personal use.', DGFT_NOTE),
  jp('1905', 'ALLOWED', 'Biscuits, bakery snacks', 'Commercially packed snacks for personal use are usually accepted.', 'Check personal-use food import guidance and whether snacks with meat or egg ingredients are treated differently.', SRC.mhlw),
  jp('1704', 'ALLOWED', 'Sweets and confectionery', 'Commercially packed sweets for personal use are usually accepted.', 'Check personal-use food import guidance.', SRC.mhlw),
  jp('2106', 'LIMITED', 'Food preparations (milk sweets, mixes)', 'Usually accepted when commercially packed. Milk-based sweets (e.g. peda, barfi) may be checked by animal quarantine.', 'Check AQS treatment of milk-based sweets from India.', SRC.aqs),
  carrier('2106', 'LIMITED', 'Fresh sweets', 'Fresh, perishable sweets cannot be shipped; packed sweets with a long shelf life can.', 'Confirm carrier policy on perishables and shelf-life minimum.', SRC.indiaPost),

  // Rice and grains
  exp('1006', 'LIMITED', 'Rice (including basmati)', 'India’s export rules for rice change from time to time. We confirm the current rules before you buy.', 'Check current DGFT notifications: non-basmati white rice exports have been restricted or prohibited at times; basmati has had minimum export price / registration conditions. Check whether personal parcels are affected.'),
  exp('10', 'LIMITED', 'Cereals and grains', 'India’s export rules for some grains (e.g. wheat) change from time to time. We confirm the current rules before you buy.', 'Check current DGFT notifications for wheat and other cereals.'),
  exp('11', 'ALLOWED', 'Flours (atta, besan, rice flour)', 'Packed flours can generally be exported from India for personal use.', DGFT_NOTE + ' Wheat flour (atta) has been restricted at times — check.'),
  jp('1006', 'LIMITED', 'Rice', 'Polished (white) rice is usually accepted for personal use within Japan’s yearly personal-import allowance and after plant-quarantine inspection. Unhusked (paddy) rice and rice straw are not accepted.', 'Check the MAFF personal-use rice allowance (quantity per year), and PPS rules for polished vs brown rice from India.', SRC.maff),
  jp('10', 'LIMITED', 'Cereals and grains', 'Grains may need a plant-quarantine inspection; some cannot be imported.', 'Check PPS rules for each grain from India.', SRC.pps),
  jp('11', 'ALLOWED', 'Flours', 'Packed flours for personal use are usually accepted.', 'Check personal-use food import guidance.', SRC.mhlw),

  // Seeds and plants
  exp('06', 'LIMITED', 'Live plants and flowers', 'Live plants may need an Indian phytosanitary certificate before export.', 'Check plant export requirements (phytosanitary certificate) in India.'),
  exp('1209', 'LIMITED', 'Seeds for sowing', 'Seeds for sowing may need an Indian phytosanitary certificate before export.', 'Check seed export requirements and any restricted species.'),
  jp('06', 'PROHIBITED', 'Live plants and flowers', 'Live plants need a phytosanitary certificate and plant-quarantine inspection in Japan; we can’t ship them in personal parcels. Soil is never allowed.', 'Check PPS import requirements for plants from India; confirm whether any are possible for personal parcels.', SRC.pps),
  jp('1209', 'PROHIBITED', 'Seeds for sowing', 'Seeds for sowing need a phytosanitary certificate and plant-quarantine inspection in Japan; we can’t ship them in personal parcels.', 'Check PPS import requirements for seeds from India.', SRC.pps),

  // Meat and fish
  exp('02', 'ALLOWED', 'Meat and meat products', 'Export from India is generally possible, but see the destination rules.', DGFT_NOTE),
  exp('16', 'ALLOWED', 'Prepared meat and fish (pickles, curries)', 'Export from India is generally possible, but see the destination rules.', DGFT_NOTE),
  exp('03', 'ALLOWED', 'Fish and seafood', 'Export from India is generally possible, but see the destination rules.', DGFT_NOTE),
  jp('02', 'PROHIBITED', 'Meat', 'Japan’s animal quarantine does not accept meat or meat products from India in personal parcels.', 'Check AQS rules for meat products from India (including dried meat and jerky).', SRC.aqs),
  jp('1601', 'PROHIBITED', 'Sausages and similar', 'Japan’s animal quarantine does not accept meat products from India in personal parcels.', 'Check AQS rules for meat products from India.', SRC.aqs),
  jp('1602', 'PROHIBITED', 'Prepared meat (meat pickles, ready meals)', 'Japan’s animal quarantine does not accept meat products from India in personal parcels, including meat pickles and ready meals.', 'Check AQS rules, including canned/retort meat products.', SRC.aqs),
  jp('03', 'LIMITED', 'Fish and seafood', 'Dried or canned fish for personal use is usually accepted; fresh or frozen fish cannot be shipped.', 'Check personal-use food guidance for fish and any species restrictions (e.g. CITES).', SRC.mhlw),
  jp('1604', 'LIMITED', 'Prepared fish (fish pickles, canned fish)', 'Commercially sealed fish products for personal use are usually accepted.', 'Check personal-use food guidance.', SRC.mhlw),
  carrier('02', 'PROHIBITED', 'Fresh and frozen meat', 'Perishable and frozen foods are not accepted by our carriers.', 'Confirm carrier perishables policy.', SRC.indiaPost),
  carrier('03', 'LIMITED', 'Fish and seafood', 'Only dried or canned fish can be shipped; fresh or frozen fish is not accepted.', 'Confirm carrier perishables policy.', SRC.indiaPost),

  // Ayurvedic and herbal medicines
  exp('3004', 'ALLOWED', 'Medicines (including Ayurvedic)', 'Packaged medicines for personal use can generally be exported from India.', DGFT_NOTE + ' Check whether any ingredients are restricted for export.'),
  exp('1211', 'ALLOWED', 'Herbs and plant parts used in medicine', 'Dried herbs can generally be exported from India; some plants are restricted.', DGFT_NOTE + ' Some medicinal plants are export-restricted (and CITES-listed) — check.'),
  jp('3004', 'LIMITED', 'Medicines (including Ayurvedic)', 'Japan allows only personal-use quantities of medicines (roughly up to two months’ supply of non-prescription medicines). Larger quantities and prescription medicines need an import confirmation, and some ingredients are banned.', 'Check MHLW personal import rules (Yakkan Shoumei / import confirmation), the exact quantity limits, and banned ingredients (e.g. some Ayurvedic products containing heavy metals).', SRC.mhlw),
  jp('3003', 'LIMITED', 'Medicines (bulk)', 'Japan allows only personal-use quantities of medicines; larger quantities need an import confirmation.', 'Check MHLW personal import rules.', SRC.mhlw),
  jp('1211', 'LIMITED', 'Herbs used in medicine', 'Dried herbs may be treated as medicines or need a plant-quarantine check depending on the herb.', 'Check whether specific herbs count as pharmaceuticals in Japan, and PPS rules for dried plant material.', SRC.mhlw),

  // Cosmetics and skincare
  exp('33', 'ALLOWED', 'Cosmetics, skincare and perfumes', 'Cosmetics can generally be exported from India for personal use.', DGFT_NOTE),
  exp('3401', 'ALLOWED', 'Soaps and face washes', 'Soaps and face washes can generally be exported from India for personal use.', DGFT_NOTE),
  jp('33', 'LIMITED', 'Cosmetics and skincare', 'Japan allows personal-use quantities of cosmetics without an import confirmation (around 24 units of each product). Medicated products may count as medicines.', 'Check the MHLW personal import guideline for cosmetics (24 pieces per item?) and quasi-drugs.', SRC.mhlw),
  jp('3401', 'LIMITED', 'Soaps and face washes', 'Personal-use quantities of skin cleansers are usually accepted (around 24 units of each product). Medicated washes may count as quasi-drugs.', 'Check the MHLW personal import guideline for cosmetics/quasi-drugs.', SRC.mhlw),
  carrier('330720', 'LIMITED', 'Deodorant sprays', 'Aerosol sprays are often refused by air carriers; roll-ons and sticks are fine.', 'Confirm carrier rules for aerosols (limited quantities / not accepted).'),
  carrier('330430', 'LIMITED', 'Nail polish', 'Nail polish is flammable; carriers accept only small quantities, if at all.', 'Confirm carrier rules for flammable cosmetics.'),

  // Perfumes
  jp('3303', 'LIMITED', 'Perfumes and attars', 'Personal-use quantities of perfume are usually accepted.', 'Check MHLW personal import guideline for perfume quantities.', SRC.mhlw),
  carrier('3303', 'PROHIBITED', 'Perfumes and attars', 'Perfumes and attars contain flammable alcohol or oils; our carriers do not accept them.', 'Confirm with each carrier: some accept perfumes as limited-quantity dangerous goods.'),

  // Clothing and textiles
  exp('61', 'ALLOWED', 'Knitted clothing', 'Clothing can generally be exported from India.', DGFT_NOTE),
  exp('62', 'ALLOWED', 'Woven clothing (sarees, kurtas)', 'Clothing can generally be exported from India.', DGFT_NOTE),
  exp('63', 'ALLOWED', 'Home textiles', 'Home textiles can generally be exported from India.', DGFT_NOTE),
  exp('50', 'ALLOWED', 'Silk fabric', 'Fabric can generally be exported from India.', DGFT_NOTE),
  exp('52', 'ALLOWED', 'Cotton fabric', 'Fabric can generally be exported from India.', DGFT_NOTE),
  jp('61', 'ALLOWED', 'Knitted clothing', 'Clothing for personal use is accepted; import duty may apply.', 'Check duty-free allowance for personal parcels.'),
  jp('62', 'ALLOWED', 'Woven clothing (sarees, kurtas)', 'Clothing for personal use is accepted; import duty may apply.', 'Check duty-free allowance for personal parcels.'),
  jp('63', 'ALLOWED', 'Home textiles', 'Accepted for personal use; import duty may apply.', 'Check duty-free allowance for personal parcels.'),
  jp('50', 'ALLOWED', 'Silk fabric', 'Accepted for personal use; import duty may apply.', 'Check duty rates for silk.'),
  jp('52', 'ALLOWED', 'Cotton fabric', 'Accepted for personal use; import duty may apply.', 'Check duty rates for cotton.'),

  // Books
  exp('49', 'ALLOWED', 'Books and printed matter', 'Books can generally be exported from India.', DGFT_NOTE),
  jp('49', 'ALLOWED', 'Books and printed matter', 'Books are accepted. Obscene or counterfeit material is prohibited.', 'Check Japan Customs prohibited items for printed matter.', SRC.jpProhibited),

  // Jewellery
  exp('7113', 'LIMITED', 'Gold and silver jewellery', 'Exporting precious-metal jewellery needs documentation.', 'Check export rules for gold/silver jewellery by courier.'),
  exp('7117', 'ALLOWED', 'Imitation jewellery', 'Imitation jewellery can generally be exported from India.', DGFT_NOTE),
  jp('7113', 'LIMITED', 'Gold and silver jewellery', 'Import duty and consumption tax apply; high-value items need declaration.', 'Check Japan Customs rules for precious-metal jewellery.'),
  jp('7117', 'ALLOWED', 'Imitation jewellery', 'Accepted for personal use; import duty may apply.', 'Check duty rates.'),
  carrier('7113', 'PROHIBITED', 'Gold, silver and platinum jewellery', 'We do not ship gold, silver or platinum items.', 'Matches our FAQ policy — confirm and mark verified.', undefined),
  carrier('71', 'PROHIBITED', 'Precious stones and metals', 'We do not ship gold, silver, platinum, or precious and semi-precious stones.', 'Matches our FAQ policy. Note this also covers 7117 unless a more specific rule exists (one is included).', undefined),
  carrier('7117', 'LIMITED', 'Imitation jewellery', 'Imitation and fashion jewellery can be shipped with a purchase invoice.', 'Matches our FAQ policy — confirm and mark verified.', undefined),

  // Electronics and batteries
  exp('85', 'ALLOWED', 'Electronics', 'Electronics can generally be exported from India for personal use.', DGFT_NOTE + ' Some items (e.g. satellite phones, drones) need licences.'),
  jp('85', 'ALLOWED', 'Electronics', 'Electronics for personal use are usually accepted.', 'Check Japan rules for personal-use electrical goods (PSE applies to sellers).'),
  jp('8517', 'LIMITED', 'Phones and wireless devices', 'Accepted, but wireless devices should carry Japan’s technical conformity (Giteki) mark to be used legally in Japan.', 'Check MIC rules on using non-Giteki devices (90-day exemption for visitors, etc.).', SRC.radio),
  carrier('8507', 'PROHIBITED', 'Power banks and loose batteries', 'Power banks and loose lithium batteries are dangerous goods; our carriers do not accept them.', 'Confirm with carriers; IATA DGR restricts lithium batteries shipped alone (UN3480).'),
  carrier('8506', 'LIMITED', 'Primary cells (AA, coin cells)', 'Lithium coin cells and loose batteries may be refused; alkaline batteries in retail packs are usually fine.', 'Confirm carrier rules for lithium metal cells (UN3090).'),
  carrier('8517', 'LIMITED', 'Phones', 'Phones are accepted only with the battery installed in the device, switched off.', 'Confirm carrier rules for batteries contained in equipment (UN3481) and quantity limits.'),
  carrier('8471', 'LIMITED', 'Laptops and tablets', 'Accepted only with the battery installed, switched off.', 'Confirm carrier rules for batteries contained in equipment (UN3481).'),
  carrier('8518', 'LIMITED', 'Headphones and speakers', 'Wireless devices are accepted only with their battery installed.', 'Confirm carrier rules (UN3481).'),

  // Religious items
  exp('8306', 'ALLOWED', 'Brass idols and statuettes', 'Statuettes can generally be exported from India. Antiques over 100 years old cannot be exported.', 'Check export rules; antiquities need ASI clearance (Antiquities and Art Treasures Act).', SRC.asi),
  exp('9703', 'ALLOWED', 'Sculptures and statues', 'New sculptures can generally be exported. Antiques over 100 years old cannot be exported.', 'Check ASI rules for antiquities.', SRC.asi),
  exp('9706', 'PROHIBITED', 'Antiques over 100 years old', 'Antiques over 100 years old cannot be exported from India without permission.', 'Check ASI rules (Antiquities and Art Treasures Act, 1972).', SRC.asi),
  exp('330741', 'ALLOWED', 'Incense sticks (agarbatti)', 'Incense can generally be exported from India.', DGFT_NOTE),
  jp('8306', 'ALLOWED', 'Brass idols and statuettes', 'Accepted for personal use.', 'Check duty and any restrictions.'),
  jp('9703', 'ALLOWED', 'Sculptures and statues', 'Accepted for personal use.', 'Check duty and any restrictions (e.g. ivory, CITES materials).'),
  jp('330741', 'ALLOWED', 'Incense sticks (agarbatti)', 'Accepted for personal use.', 'Check whether incense counts as a cosmetic/quasi-drug or has quantity guidance.', SRC.mhlw),
  carrier('291429', 'PROHIBITED', 'Camphor (kapoor)', 'Camphor is a flammable solid; our carriers do not accept it.', 'Confirm with carriers (UN2717).'),

  // Other common dangerous goods
  // Beer, wine, fermented drinks, ethyl alcohol, spirits (2201–2202 water and soft drinks are not covered).
  ...['2203', '2204', '2205', '2206', '2207', '2208'].map((p) =>
    carrier(p, 'PROHIBITED', 'Alcoholic drinks', 'Our carriers do not accept alcoholic drinks in personal parcels.', 'Confirm carrier policy (many prohibit alcohol for personal shipments).'),
  ),
  carrier('3605', 'PROHIBITED', 'Matches', 'Matches are dangerous goods and cannot be shipped.', 'Confirm with carriers.'),
  carrier('9613', 'PROHIBITED', 'Lighters', 'Lighters are dangerous goods and cannot be shipped.', 'Confirm with carriers.'),
];
