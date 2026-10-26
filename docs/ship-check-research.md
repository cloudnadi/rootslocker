# "Can I ship this?" — research behind the starter rules (India → Japan)

Researched **25 October 2026** by web search of official sources. The research environment could
not open the Japanese government sites (`maff.go.jp`, `mhlw.go.jp`) directly, so findings come from
search-engine extracts of those pages and, where marked, secondary sources. **Nothing here is
verified.** Use it to speed up verification: open each source, confirm, then mark the rule verified
in **Admin → Can I Ship rules**. These were the first Japan drafts; the live rules now come from `rootslocker_seed_rules.json`,
and conflicts with it are listed in [RULES_TO_REVIEW.md](../RULES_TO_REVIEW.md).

## Key findings that changed the drafts

| Topic | Finding | Evidence | Effect on rules |
| --- | --- | --- | --- |
| **Ghee** | Japan's animal-quarantine dairy rules list HS 0405 with *"exempted goods: butteroil (including ghee) specified by Ministerial Ordinance"*. | Official — [AQS dairy products](https://www.maff.go.jp/aqs/topix/dairy_products_en.html) | New rule: Japan import `040590` **allowed** (ghee). Carrier rule (sealed container) still makes the result ⚠️. |
| **Other dairy** | Dairy rules in force since 1 Nov 2017; products from cloven-hoofed animals need an inspection certificate from the exporting country. MHLW publishes an India-specific veterinary certificate (FMD declarations). | Official — same page | Japan import `04` stays **limited** with clearer wording. |
| **Rice export** | Non-basmati white rice ban lifted 28 Sep 2024; MEP removed 23 Oct 2024; basmati MEP scrapped Sep 2024; 100% broken rice freed 7 Mar 2025 (Notification 61/2024-25). | Secondary — [Tribune](https://www.tribuneindia.com/news/business/govt-lifts-curbs-on-rice-exports-removes-floor-price-for-non-basmati-white-grain), [TaxGuru](https://taxguru.in/dgft/india-lifts-export-ban-broken-rice-effect-7th-march-2025.html) | India export `1006` **limited → allowed**. |
| **Wheat and flour export** | Wheat moved from *Prohibited* to *Free* on 24 Aug 2026 (Notification 35/2026-27); atta, maida, rava freed the same day (34/2026-27), ending the May 2022 ban. | Secondary — [World Grain](https://www.world-grain.com/articles/23135-india-lifts-wheat-flour-export-restrictions) | India export `10` **limited → allowed**; `11` notes updated. |
| **Rice into Japan** | Personal imports up to **100 kg per person per year**, counting baggage, post and courier together; a *Report for the Import of Rice* goes to the Regional Agricultural Administration Office or Plant Protection Station; the same applies to wheat by post. Rice straw and husks are prohibited. | Official — [Japan Customs 3104](https://www.customs.go.jp/english/c-answer_e/kojin/3104_e.htm), [Tokyo Customs (post)](https://www.customs.go.jp/tokyo/english/yuubin/18kome_n.htm) | Japan import `1006` explanation rewritten; new rule `1001` (wheat). |
| **Poppy seeds** | Poppy and hemp seeds need a *Certificate of Non-germination Treatment* from MHLW's Narcotics Control Department. | Official — [Tokyo Customs](https://www.customs.go.jp/tokyo/english/yuubin/keshinosyusitaimasyusi.htm) | New rule: Japan import `120791` **prohibited** (for our parcels). |
| **Spices** | Dried spices sealed in retail containers are exempt from plant quarantine; bulk spices need a phytosanitary certificate; dried turmeric and pepper seeds are inspected. | Secondary — Peruvian export bulletins citing Japanese rules | Japan import `09` wording updated (still limited). |
| **Plants and seeds** | A phytosanitary certificate and inspection are required regardless of quantity or purpose, including post; failing postal items are destroyed without notice. | Official — [Plant Protection Station](https://www.maff.go.jp/pps/j/introduction/english.html) | Japan import `06`, `1209` stay **prohibited**. |
| **Meat** | Meat and meat products (sausage, ham, jerky) need an exporting-country certificate and an eligible origin; applies whatever the quantity, including post. India not found on any eligible list. | Official/secondary — [AQS import](https://www.maff.go.jp/aqs/english/product/import.html), university and embassy notices | Japan import `02`, `1601`, `1602` stay **prohibited**. |
| **Medicines** | Up to 2 months' supply of non-prescription drugs and quasi-drugs; 1 month for prescription drugs; external-use drugs up to 24 per item; more needs an Import Confirmation (online, free). | Official — [MHLW](https://www.mhlw.go.jp/english/policy/health-medical/pharmaceuticals/01.html) | Japan import `3004` explanation rewritten with the limits. |
| **Cosmetics, soap, perfume** | Up to **24 normal-size pieces per item** without an import confirmation. | Official — [Japan Customs 1806](https://www.customs.go.jp/english/c-answer_e/imtsukan/1806_e.htm) | Japan import `33`, `3401`, `3303` explanations rewritten. |
| **Wireless devices** | Devices without the Giteki mark may be used for up to 90 days only by people entering from abroad; residents need Giteki. | Official/secondary — [MIC inbound](https://www.tele.soumu.go.jp/e/sys/others/inbound/index.htm) | Japan import `8517` wording updated. |
| **Power banks** | Lithium-ion batteries shipped alone (UN3480) are forbidden on passenger aircraft and must be fully regulated dangerous goods; FedEx treats power banks as UN3480. | Official — ICAO/IATA; FedEx notice | Carrier `8507` stays **prohibited**. |
| **Perfume, aerosols, jewellery** | DHL treats alcohol-based perfumes and aerosols as dangerous goods needing prior approval; never accepts bullion or loose precious stones; jewellery over €5,000 needs prior agreement. | Official (DHL, non-India pages) — [DHL restricted items](https://www.dhl.com/discover/en-in/ship-with-dhl/start-shipping/restricted-items-shipping-guide) | Carrier rules unchanged; sources added. **Ask your shipping partner** about perfume. |
| **Peacock feathers** | Peacock tail feathers, including handicrafts and articles made from them, are prohibited for export. | Official DGFT notice (via TaxGuru) — [link](https://taxguru.in/dgft/export-peacock-tail-feathers-including-handicraft-items-articles-thereof-199899.html) | New rule: India export `050590` **prohibited**. |
| **Antiques** | Only the Government may export antiquities (100+ years); ASI issues non-antiquity certificates for items that look old. | Official — [Antiquities and Art Treasures Act 1972](https://www.asichennai.gov.in/downloads/ant-act-1972.pdf) | India export `9706` **prohibited**; idol rules mention it. |

## Other findings (not per-product rules)

- **Courier export value limit (India):** courier clearance excludes export consignments over ₹25,000
  where foreign-exchange payment is involved (unless a GR waiver applies), and goods that attract export
  duty — [Courier Regulations 2010](https://taxguru.in/custom-duty/courier-imports-exports-electronic-declaration-processing-regulations-2010.html).
  A DHL India KYC note mentions ₹10 lakh per consignment, and a 31 Mar 2026 amendment exists. Check which
  applies to paid personal-shopping orders.
- **Japan duty threshold:** goods worth ¥10,000 or less are generally duty-free
  ([Customs Answer](https://www.customs.go.jp/english/c-answer_e/customsanswer_e.htm)). Sources disagree on
  consumption tax below the threshold, and some textiles and knitwear may lose the exemption.
- **Food for personal use (Japan):** no fixed quantity limit when the food is clearly for a private
  household (Japanese embassy guide, Apr 2024), and it's exempt from the MHLW food-import notification, but
  quarantine rules still apply.
- **Ayurvedic products:** regulators in Australia, the UK and the US have warned about lead, mercury and
  arsenic in some Ayurvedic products. No MHLW warning was found.
- **India Post:** excludes explosive, inflammable and noxious substances and IATA/ICAO dangerous goods
  ([India Post](https://www.indiapost.gov.in/mailproducts/prohibited-items)). Edible items go by airmail only.

## Not found / still open

- AQS treatment of milk-based sweets (peda, barfi) and of small personal dairy parcels.
- Plant-quarantine status of processed tea (sources conflict) and of whole seed spices (cumin, mustard).
- Whether wheat or rice flour counts towards Japan's staple-food personal allowance.
- Our shipping partner's own refusal list (perfume, ghee, powders, alcohol) — **ask them directly**, since
  carrier rules depend on the partner, not just IATA.
- 52 of the 100 rules are marked **ASSUMPTION**: mostly India export rules where no restriction was found
  ("Free") and carrier rules that need the shipping partner's confirmation.

To re-check with direct access to the official sites, allow `www.maff.go.jp`, `www.mhlw.go.jp`,
`www.customs.go.jp` and `www.dgft.gov.in` in the environment's network settings.
