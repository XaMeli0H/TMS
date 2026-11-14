# OpenRoad TMS and modern SMB carrier TMS competitors (US, as of November 2026)

Scope note: research was limited to roughly 20 searches/fetches. Depth is uneven: OpenRoad, Alvys, Datatruck, Truckbase, Rose Rocket, Tailwind, TruckLogics, AscendTMS, ITS Dispatch, PCS, TMW are covered; Axele, Q7, ProTransport, Toro, LoadOps, Port TMS, EZLoads, Loadpilot, Ditat, Drivepoint, Hubtran-style tools are mostly NOT verified (see Gaps). Many comparison pages are written by competing vendors (Datatruck, Truckpedia, Numeo) and are flagged as such. Nothing here predates 2025 unless labelled "historical".

## 1. OpenRoad TMS: who makes it, what it is, features, integrations, pricing

### Takeaway
OpenRoad TMS exists and is built in-house by GP Transco, a Joliet, Illinois dry-van truckload carrier, then sold to other asset-based carriers. It is an unusually carrier-built product (very close to the reference customer's module set), priced per billed load ($3), with Samsara, QuickBooks, PrePass, EFS/Comdata and several visibility APIs integrated. Public information on funding, customer count and independent reviews is very thin.

### Cited Findings
- OpenRoad TMS is cloud-based and was developed in-house by GP Transco; CEO Dominic Zastarskis: "one of the very few transportation management systems developed by an actual trucking company". Announced as publicly available to other carriers on Sept 7, 2023 (historical date). It ran GP Transco's own 550+ trucks and 800+ trailers at that time. The announcement listed visibility, load planning/dispatch, safety/compliance, maintenance scheduling, accounting (one-click invoicing, automated settlement). — [FreightWaves, Sept 2023](https://www.freightwaves.com/news/gp-transco-offers-proprietary-tms-to-other-fleets); also covered by [CCJ](https://www.ccjdigital.com/technology/article/15635892/gp-transco-takes-inhouse-tms-to-market)
- Current positioning (site copyright 2026): "AI-powered" TMS for asset-based FTL carriers running spot and dedicated freight; goal "more trucks per dispatcher". Module pages: Loads & Capacity, Payroll, Reports, Safety (HOS monitoring, compliance), Driver Profiles, Routing & Trip Planning; "AI-Recommended Load Planning" is listed as coming soon. 1-month free trial, demo booking. — [openroadtms.com](https://openroadtms.com)
- Feature list (21+ features): IFTA and state reports; fuel finder (cheapest fuel routing); fuel card integration; weather alerts; automatic detentions (adjusts driver pay and customer billing); tolls management; drag-and-drop weekly Planner with driver availability and live route updates; trip/week driver planner; driver performance monitoring; dispatcher performance monitoring; safety and compliance expiration tracking and HOS; fuel/MPG per truck; trailer and yard management (dropped trailers across yards in real time); alerts/notifications; automatic settlements (driver and dispatcher pay by custom rules, pay stubs); cloud document storage (rate cons, BOLs, PODs, driver/equipment files); 1-click invoicing after delivery; auto-notifying ETA to team and customers; paperless BOL. — [OpenRoad features page](https://openroadtms.com/features)
- Driver mobile app: instant load dispatch, scan/upload BOLs, receipts, lumpers; view payroll, miles, performance stats; company directory; status updates. — [OpenRoad features](https://openroadtms.com/features), [homepage](https://openroadtms.com)
- Integrations listed: QuickBooks, Sage (accounting); RTS Financial, Apex Capital (factoring); EFS (WEX/Fleet One), Comdata, Relay Payments (fuel/payments); Samsara (the ONLY ELD/telematics listed); FourKites, Descartes MacroPoint, project44 (visibility); PrePass, Bestpass, I-PASS (tolls/weigh stations); Trimble MAPS and CoPilot (routing); Paylocity (payroll/HR); Tenstreet (driver recruiting/HR); Idelic (safety); NWS weather; XTRA (trailer leasing). No load boards listed. Custom integrations are a paid development service. — [OpenRoad integrations](https://openroadtms.com/integrations)
- Pricing (published): $3 per billed load per month, no per-user fees; $2.80/load for fleets over 100 tractors; custom above 500 tractors; example 100 loads = $300/month. "Standard" plan excludes EDI (add-on), HR module/Tenstreet, and custom integrations; "Customize" tier adds Power BI reporting, full AI optimization suite, Tenstreet, limited custom integrations; "additional costs apply to customizations". — [OpenRoad pricing](https://openroadtms.com/pricing)
- Customers shown: H Transporte USA, Go Neal Logistics, DMN Transport, GP Transco, UC Group, Highboost Corporation, XXII Century Inc, EM Cargo LLC. GP Transco case study (530-truck dry van) claims ~4% empty-mile reduction (~$1.5M/yr), ~480% five-year ROI, 98% on-time on contract freight, 10-15% turnover reduction, ~$650K/yr office-automation savings. These are vendor claims (self-case-study, not independent). — [OpenRoad homepage](https://openroadtms.com)
- Review listings exist on Capterra/Software Advice/GetApp but with few or no reviews; one listed user complaint: column settings sometimes fail to save (single data point, from a search summary, not verified on the page). — [Capterra listing](https://www.capterra.com/p/10004036/OpenRoad-TMS/) (page returned 403 on direct fetch; content seen only via search summary)

### Inferences
- Reference customer's module list (planner, load map, available-trucks map, assignment history, org hierarchy, KPI charts, toll transponders, places) overlaps heavily with OpenRoad's carrier-first design; the Samsara + PrePass + QuickBooks + Pilot/Love's stack is partly covered (Samsara, PrePass, QuickBooks yes; Pilot/Love's fuel-card integration is NOT listed explicitly, only EFS/Comdata/Relay; Pilot/Love's cards commonly run on those networks but this is unverified).
- Per-load pricing means a 60-80 tractor carrier at ~4-5 loads/truck/week would plausibly pay on the order of $1,000-1,500/month (rough arithmetic, load volume assumed, not a vendor quote).
- Because the builder is a 500+ truck carrier (GP Transco), the product likely skews toward mid/large-fleet workflows and may carry GP Transco-specific assumptions (inference).

### Gaps
- Founding date of the OpenRoad TMS team/entity, headcount, funding (none found), customer count, roadmap/changelog (none found public; only "coming soon" AI load planning).
- Whether OpenRoad is a separate legal entity from GP Transco (site says "operated by OpenRoad TMS").
- Independent reviews, UX screenshots, depth of Samsara integration (live location only vs HOS/DVIR/dispatch push), Pilot/Love's integration, load board integrations, owner-operator settlement features, API docs.
- Note: "CCJ testimonial from a 400-truck carrier" appears on the vendor site only; unverified.

## 2. Competitor profiles

### Takeaway
The segment splits into (a) venture-backed "AI-native" cloud TMS (Alvys, Datatruck, Rose Rocket/TMS.ai, Truckbase), (b) cheap small-fleet/owner-operator tools (TruckLogics, AscendTMS, ITS Dispatch, TruckingOffice), (c) established incumbents (PCS, TMW/Trimble, Q7, Tailwind, Ditat) and (d) ELD vendors with dispatch features/marketplaces (Samsara, Motive). Pricing models range from per-load (OpenRoad), per-truck tiers (Datatruck, TruckLogics), per-user (Tailwind), to quote-only (Alvys, PCS, Toro).

### Cited Findings
**Alvys** (carriers and brokers; AI-native)
- $40M Series B (late Sept 2025) led by RTP Global, with Alpha Square Group, Titanium Ventures, Picus Capital, Bonfire Ventures; total ~$77M. 120+ integrations, native EDI, built-in routing; targeting large carriers and mid-market fleets scaling to enterprise. No customer or truck count disclosed. Customer-reported gains (vendor-sourced): +28% monthly loads, 90% faster accounting, 80% less data entry. — [Transport Topics](https://www.ttnews.com/articles/alvys-raises-40m-funding), [FreightWaves](https://www.freightwaves.com/?p=566233)
- Pricing not published; third-party sources conflict (load-volume-based tiers; one claims carrier tier from ~$150/month; unlimited users, no setup fee reported by several). — [PricingSaaS](https://pricingsaas.com/companies/alvys), [Dupple review](https://dupple.com/reviews/alvys) (aggregators; unverified)

**Datatruck** (carriers; AI-native)
- Published tiers: Basic $99/mo (1-6 trucks), Pro $299 (7-25), Big Fleet $499 (26-40), Enterprise custom (40+); unlimited users, no per-load fees. A different vendor blog gives per-truck rates ($30 1-25 trucks, $27 26-100, $25 101-200). EDI $399 or $499 per connection (conflicting). Add-ons: AI Dispatcher $399/mo, AI Updater $99/mo, Fintruck $99/mo. — [Datatruck pricing](https://www.datatruck.io/pricing), [Datatruck cost article](https://www.datatruck.io/blog/how-much-does-tms-software-actually-cost), [per-truck vs flat-rate](https://www.datatruck.io/blog/per-truck-vs-flat-rate-tms-pricing-what-carriers-pay)
- Claims 1,000+ companies, $1.7B freight processed, 300+ migrations (vendor-sourced); site banner claims "$12M Series A" (no independent source found; unverified). Features cited: book load from rate confirmation, automated check calls, fuel theft detection, toll tools (Toll Guru). — [Datatruck blog](https://www.datatruck.io/blog/navigating-efficiency:-the-top-10-next-gen-transportation-management-systems-(tms)-in-the-usa), [GetApp](https://www.getapp.com/transportation-logistics-software/a/datatruck)

**Truckbase** (small/specialized carriers)
- Pricing page shows a minimum of $290/month billed annually (per-truck option); other billing models unpriced; competitor (Truckpedia) cites ~$490/month. Samsara Marketplace listing: dispatcher info, customer updates, load tracking via customer portal; USA only, for current customers of both. Reviewers cite limited integrations; added WEX and EFS fuel cards. Described as clean dispatch with less accounting depth (competitor view). — [Truckbase pricing](https://www.truckbase.com/pricing), [Samsara Marketplace](https://www.samsara.com/resources/marketplace/truckbase), [GetApp](https://www.getapp.com/all-software/a/truckbase/)

**Rose Rocket / TMS.ai** (hybrid carriers and brokers, 10-75 trucks per one source)
- Funding: $25M Series A, $38M Series B (June 2023, Scale Venture Partners; historical); total ~$63-69M; no 2026 round found. Operates TMS under the "TMS.ai" name (a Rose Rocket company), rebuilt as 4th-generation platform (2025). Features: customer portal, drag-and-drop dispatch, OCR, AI freight audit, 120+ integrations, no built-in accounting (syncs QuickBooks/Xero). Per-load or monthly plans; one competitor cites ~$2,080/month (unverified). — [FreightWaves Series B](https://www.freightwaves.com/?p=494248), [Rose Rocket blog](https://www.roserocket.com/blog/introducing-tms-ai-a-rose-rocket-company), [Transport Topics buyer guide](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet)

**AscendTMS** (1-25 trucks, new brokers and carriers)
- Basic free; Premium $99/mo; Pro $149/mo; load board add-ons $150-300/mo. Dispatch, driver management, CRM, IFTA, load boards, QuickBooks sync; GPS/EDI on higher tiers. Listed on Motive Marketplace. — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet), [Motive Marketplace](https://marketplace.gomotive.com/app/ascendtms.md)

**Truckstop ITS Dispatch** (1-10 trucks, owner-operators)
- ~$50-99/month; dispatch, IFTA, settlements, payroll, load board access. — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet)

**PCS Software (PCS Carrier TMS)** (50+ trucks)
- Quote-only; "Cortex AI" load scoring, AI-assisted dispatch, backhaul outreach, built-in AR/AP, payroll, driver settlements, mobile app. Source is sponsor-generated content (vendor claims). — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet)

**Trimble TMW.Suite** (enterprise, 200+ trucks, multi-terminal)
- Not published pricing; order-to-cash, fuel card/ELD integration, imaging, KPI alerts, AI load scoring slated for 2026. Samsara Marketplace listing exists. — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet), [Samsara Marketplace](https://www.samsara.com/resources/marketplace/tmw-suite)

**Tailwind TMS**
- Per-user pricing reported at $99 / $149 / $199 per user per month (Pro/Enterprise/Unlimited) by comparison sites; older 2024 review reported $135-265 (historical, conflicting). Per-user model makes cost scale with dispatch/accounting seats. — [RFP wiki comparison](https://www.rfp.wiki/supply-chain-logistics-transportation/transportation-logistics/trucking-erp-software/toro-tms/tailwind-software), [Capterra pricing](https://www.capterra.com/p/275384/Tailwind-TMS/pricing/)

**TruckLogics** (owner-operators and small fleets)
- Small Fleet (3-7 trucks) ~$79.95/mo monthly or $71.96 annual; Mid-Size (8-14) ~$199.96/$179.96; owner-operator from ~$35.96/mo annual; 25+ trucks quote. Figures via aggregator; confirm on vendor page. — [TruckLogics pricing](https://www.trucklogics.com/tms-pricing), [Software Advice](https://www.softwareadvice.com/scm/trucklogics-profile)

**Q7 (Frontline Software)**
- On-prem license or hosted subscription; foundation ~ $200/month per vendor per a review site; cost rises with EDI/ELD/doc modules (unverified, via comparison site). — [RFP wiki](https://www.rfp.wiki/supply-chain-logistics-transportation/transportation-logistics/trucking-erp-software/trucklogics/q7-software)

**Toro TMS**: no published prices; month-to-month, sales-quoted, in-person implementation 2-3 weeks (one source). **Axele**: G2 describes it as an "intelligent TMS for truckload carriers"; no price or detail retrieved. **Transport Pro** (possibly what "ProTransport" refers to; unverified): $500/mo for 5 users + $100 per extra user. — [RFP wiki](https://www.rfp.wiki/supply-chain-logistics-transportation/transportation-logistics/trucking-erp-software/tailwind-software/toro-tms), [G2 Axele](https://www.g2.com/products/axele-transportation-management-system/reviews)

**Other TMS on Samsara Marketplace (relevant to reference carrier)**: Vektor TMS (Samsara data to load visibility, dispatch, automated settlements), CarrierNest (small-to-mid carriers), LoadOps (live dispatch board), TransPlus, XDS, LoadTrek. — [Samsara TMS category](https://www.samsara.com/marketplace/category/tms), [Vektor](https://www.samsara.com/resources/marketplace/vektor), [CarrierNest](https://www.samsara.com/resources/marketplace/carriernest)

**Motive**: no "Motive TMS" product found; Motive offers native Dispatch in its Fleet dashboard and a two-way TMS integration for third-party TMS; some TMS listings require Motive Enterprise tier for driver dispatch. — [Motive dispatch blog](https://gomotive.com/blog/new-dispatch-tools/), [Motive TMS marketplace](https://marketplace.gomotive.com/t/categories/tms)

**Samsara**: Costbench (third-party) reports a "Samsara TMS" with custom pricing, ELD at standard fleet tier $33-45/truck/month plus gateway $99-148 per unit; unverified, and I could not confirm Samsara sells a full carrier TMS (treat as ELD/telematics plus dispatch/workflow features and marketplace). — [Costbench](https://www.costbench.com/software/trucking-tms/samsara-tms/)

### Inferences
- Pricing models: per-load (OpenRoad), per-truck-tier flat (Datatruck, TruckLogics), per-user (Tailwind, Transport Pro), quote-only (Alvys, PCS, TMW, Toro). Published pricing is itself a differentiator because most vendors hide it (one buyer guide says under ~25 trucks most platforms are too big or too expensive, and almost none publish a price, per search summary).
- Unlimited users with no per-seat fees (Alvys, Datatruck, OpenRoad) is a common positioning against per-user incumbents.

### Gaps
- Not researched or no reliable data: Port TMS, EZLoads, Loadpilot, Ditat, Drivepoint, Hubtran-style tools, LoadOps details, TruckingOffice (only a "$290 monthly minimum" snippet from a search summary, unverified), Axele pricing/features, ProTransport existence, Samsara first-party dispatch details, funding/customer counts for Truckbase, Tailwind, TruckLogics, Toro.

## 3. Table stakes vs differentiators

### Takeaway
Table stakes: dispatch board with load/driver/truck assignment, rate-con/doc storage with mobile POD capture, invoice generation on POD, driver settlements/payroll, IFTA, QuickBooks sync, ELD/GPS tracking integration (Samsara/Motive), fuel card import, mobile driver app. Differentiators: AI automation (rate-con parsing, auto check calls, load scoring), native EDI, native accounting, trailer/yard management, tolls/fuel analytics, customer portal.

### Cited Findings
- Buyer checklist for carrier TMS: one dispatch screen; tracking ETAs accounting for traffic/weather/HOS with automated customer notifications; invoicing triggered by POD upload; real integrations (API/EDI/file, real-time vs batch); offline-capable driver app; ready on day one; test in demo. — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet)
- Rare or newer: AI dispatcher/updater add-ons priced separately (Datatruck); AI load scoring (PCS Cortex, TMW slated 2026, OpenRoad "coming soon"); AI freight audit (Rose Rocket); toll and fuel-theft analytics (Datatruck); Power BI reporting tier and Tenstreet/Idelic HR-safety integrations (OpenRoad). — sources as above.

### Inferences
- OpenRoad's yard/trailer management, automatic detention pay/billing, dispatcher performance monitoring, and carrier-authored settlement rules are carrier-native features less visible in the other profiles.
- Safety expiration dashboards, accidents log, ELD form-and-manner checks, org hierarchy and assignment history from the reference carrier's list were not found as marketed features in any competitor source (absence of evidence only).

### Gaps
- No systematic feature matrix verified from vendor docs.

## 4. Growth and who is winning 20-200 truck carriers

### Takeaway
Funding signals point to Alvys (Series B Sept 2025, ~$77M total) as the best-capitalized pure-play; Datatruck claims 1,000+ companies (vendor-sourced). No independent data on market share or growth rates was found.

### Cited Findings
- Alvys: [Transport Topics](https://www.ttnews.com/articles/alvys-raises-40m-funding). Datatruck claims: [Datatruck](https://www.datatruck.io/pricing). Rose Rocket last round June 2023 (historical): [FreightWaves](https://www.freightwaves.com/?p=494248).

### Gaps
- No independent growth, ARR, or win-rate data; most "who is winning" commentary comes from competing vendors' blogs.

## 5. UX approach

### Takeaway
Little verified UX detail found. Not enough to say spreadsheet-grid vs board/timeline.

### Cited Findings
- OpenRoad: drag-and-drop weekly Planner and per-driver weekly trip planner; a user complaint about column settings not saving hints at grid/table views. — [OpenRoad features](https://openroadtms.com/features), [Capterra summary](https://www.capterra.com/p/10004036/OpenRoad-TMS/)
- Rose Rocket: drag-and-drop dispatch; no-code customization. — [Transport Topics](https://www.ttnews.com/articles/best-carrier-tms-software-how-choose-right-system-your-fleet)
- LoadOps: live dispatch board (Samsara Marketplace listing). — [Samsara marketplace](https://www.samsara.com/marketplace/category/tms)

### Gaps
- No screenshots or hands-on UI review were done; the UX question needs direct trial/demo access (OpenRoad offers a free 1-month trial; Datatruck, Truckbase, TruckLogics also advertise trials).
