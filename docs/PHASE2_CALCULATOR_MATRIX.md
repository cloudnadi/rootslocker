# Phase 2: calculator result matrix

Every combination of the six launch destinations, five weights and three box sizes was run in a real browser (Chromium, 1324 px) against the production static export (`npm run build:e2e`), with `?country=XX`, weight chosen, box chosen, then **Show estimate**. The cell shows what the page displayed for each service. **No cell was empty (90 of 90 showed a price, a range, or the no-rate message).**

- **Exact** = the exact billed step is in the rate card. Total before taxes, INR.
- **Range** = the billed step has no published rate but the steps either side do; labelled "Estimated range".
- **No published rate** = nothing to show a price from; the card says so, names the reply time and scrolls to the pre-filled quote form.
- The rate card holds only DHL Express at 2, 5 and 10 kg today (no Economy carrier), so most cells are ranges or no-rate messages until the full 0.5 kg card is imported (`npm run rates:validate:launch` lists what is missing).

Totals: Economy — 90 no-rate messages. Express — 24 exact, 24 ranges, 42 no-rate messages.

| Destination | Weight | Box | Billed weight | Economy | Express | Express in visitor currency |
|---|---|---|---|---|---|---|
| Japan | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹10,972.50 | ¥18,918 |
| Japan | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,411–₹24,913 | ¥30,019–¥42,953 |
| Japan | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹17,410.80 | ¥30,019 |
| Japan | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,411–₹24,913 | ¥30,019–¥42,953 |
| Japan | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹17,411–₹24,913 | ¥30,019–¥42,953 |
| Japan | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,411–₹24,913 | ¥30,019–¥42,953 |
| Japan | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹24,912.80 | ¥42,953 |
| Japan | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹24,912.80 | ¥42,953 |
| Japan | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Japan | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹9,753.70 | $116.12 |
| United States | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | $186.12–$282.86 |
| United States | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹15,634.30 | $186.12 |
| United States | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | $186.12–$282.86 |
| United States | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | $186.12–$282.86 |
| United States | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | $186.12–$282.86 |
| United States | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹23,760 | $282.86 |
| United States | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹23,760 | $282.86 |
| United States | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United States | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹9,485.30 | £89.48 |
| United Kingdom | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,136–₹22,638 | £142.79–£213.57 |
| United Kingdom | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹15,136 | £142.79 |
| United Kingdom | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,136–₹22,638 | £142.79–£213.57 |
| United Kingdom | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹15,136–₹22,638 | £142.79–£213.57 |
| United Kingdom | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,136–₹22,638 | £142.79–£213.57 |
| United Kingdom | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹22,638 | £213.57 |
| United Kingdom | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹22,638 | £213.57 |
| United Kingdom | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Kingdom | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹9,753.70 | CA$159.90 |
| Canada | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | CA$256.30–CA$389.51 |
| Canada | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹15,634.30 | CA$256.30 |
| Canada | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | CA$256.30–CA$389.51 |
| Canada | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | CA$256.30–CA$389.51 |
| Canada | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹15,634–₹23,760 | CA$256.30–CA$389.51 |
| Canada | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹23,760 | CA$389.51 |
| Canada | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹23,760 | CA$389.51 |
| Canada | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Canada | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹11,129.80 | A$202.36 |
| Australia | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,883–₹25,244 | A$325.14–A$458.98 |
| Australia | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹17,882.70 | A$325.14 |
| Australia | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,883–₹25,244 | A$325.14–A$458.98 |
| Australia | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹17,883–₹25,244 | A$325.14–A$458.98 |
| Australia | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹17,883–₹25,244 | A$325.14–A$458.98 |
| Australia | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹25,243.90 | A$458.98 |
| Australia | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹25,243.90 | A$458.98 |
| Australia | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| Australia | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 2 kg | Small | 2 kg | No published rate: message + quote form | Exact ₹7,702.20 | AED 336.34 |
| United Arab Emirates | 2 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹12,027–₹16,119 | AED 525.21–AED 703.90 |
| United Arab Emirates | 2 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 5 kg | Small | 5 kg | No published rate: message + quote form | Exact ₹12,027.40 | AED 525.21 |
| United Arab Emirates | 5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹12,027–₹16,119 | AED 525.21–AED 703.90 |
| United Arab Emirates | 5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 5.5 kg | Small | 5.5 kg | No published rate: message + quote form | Range ₹12,027–₹16,119 | AED 525.21–AED 703.90 |
| United Arab Emirates | 5.5 kg | Medium | 5.5 kg | No published rate: message + quote form | Range ₹12,027–₹16,119 | AED 525.21–AED 703.90 |
| United Arab Emirates | 5.5 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 10 kg | Small | 10 kg | No published rate: message + quote form | Exact ₹16,119.40 | AED 703.90 |
| United Arab Emirates | 10 kg | Medium | 10 kg | No published rate: message + quote form | Exact ₹16,119.40 | AED 703.90 |
| United Arab Emirates | 10 kg | Extra large | 19.5 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 23 kg | Small | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 23 kg | Medium | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |
| United Arab Emirates | 23 kg | Extra large | 23 kg | No published rate: message + quote form | No published rate: message + quote form | – |

## Rate card validation output

The rate card is `shared/src/data/rate-card.json`. These are the checks as run on the data in this branch (DHL Express benchmark at 2, 5 and 10 kg, imported unchanged from the previous TypeScript file). **Both fail, as they should: the full 0.5 kg card has not been imported yet.**

`npm run rates:validate` (gaps, duplicates, order, sources, dates):

```
> tsx scripts/validate-rate-card.ts

Rate card: /home/user/rootslocker/shared/src/data/rate-card.json
Services: DHL/Express Worldwide   Rows: 18

Carrier / service / destination       rows   min kg   max kg   gaps
DHL/Express Worldwide/AE                3        2       10   14
DHL/Express Worldwide/AU                3        2       10   14
DHL/Express Worldwide/CA                3        2       10   14
DHL/Express Worldwide/GB                3        2       10   14
DHL/Express Worldwide/JP                3        2       10   14
DHL/Express Worldwide/US                3        2       10   14

Check: 6 problem(s)
  ✗ [GAP] DHL/Express Worldwide/JP: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/US: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/GB: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/CA: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/AU: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/AE: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
exit 1
```

`npm run rates:validate:launch` (adds: every 0.5 kg step from 0.5 to 30 kg for JP, US, GB, CA, AU, AE on every service, and both Economy and Express present):

```
> tsx scripts/validate-rate-card.ts --launch

Rate card: /home/user/rootslocker/shared/src/data/rate-card.json
Services: DHL/Express Worldwide   Rows: 18

Carrier / service / destination       rows   min kg   max kg   gaps
DHL/Express Worldwide/AE                3        2       10   14
DHL/Express Worldwide/AU                3        2       10   14
DHL/Express Worldwide/CA                3        2       10   14
DHL/Express Worldwide/GB                3        2       10   14
DHL/Express Worldwide/JP                3        2       10   14
DHL/Express Worldwide/US                3        2       10   14

Launch check (every 0.5 kg step 0.5–30 kg, JP US GB CA AU AE, Economy and Express): 13 problem(s)
  ✗ [GAP] DHL/Express Worldwide/JP: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/US: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/GB: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/CA: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/AU: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [GAP] DHL/Express Worldwide/AE: no rate between 2 kg and 10 kg for: 2.5, 3, 3.5, 4, 4.5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5 kg
  ✗ [COVERAGE] DHL/Express Worldwide/JP: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] DHL/Express Worldwide/US: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] DHL/Express Worldwide/GB: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] DHL/Express Worldwide/CA: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] DHL/Express Worldwide/AU: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] DHL/Express Worldwide/AE: needs every 0.5 kg step from 0.5 kg to 30 kg; 57 missing (first: 0.5, 1, 1.5, 2.5, 3, 3.5, … kg).
  ✗ [COVERAGE] ECONOMY: no ECONOMY service in the rate card; customers will be asked for a quote for every economy shipment.
exit 1
```
