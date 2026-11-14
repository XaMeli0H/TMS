# US Carrier TMS: User Pain Points and Compliance Requirements (as of Nov 2026)

Method note: ~13 web searches. Search tool returned summaries, not full-page fetches; individual review quotes are limited to what surfaced. Items marked [BG] are background knowledge of stable rules (not re-verified this session; verify against the cited primary source before building). Items marked [UNVERIFIED] came from single/weak sources.

## 1. Pain points and unmet needs by role / by product

### Takeaway
Public review evidence for carrier TMS is thin and skewed: aggregator and competitor-authored content dominates, and Reddit/TruckersReport TMS-specific threads did not surface. The only repeatable themes are (a) legacy suites (McLeod) = dated UI, steep learning curve, long/costly implementation; (b) newer cloud TMS = high ratings but isolated complaints about clunky UI and load-entry accuracy requiring double-checking; (c) drivers complain about unclear pay explanation, paperwork and intrusive tracking. Role-by-role claims below beyond this are NOT sourced and should be validated with primary interviews.

### Cited Findings
- McLeod: recurring complaints cited by an aggregator are dated interface and steep learning curve; pricing not public; significant implementation. That aggregator's page carries a "49% confidence" label on auto-generated text, so weak. — [rfp.wiki McLeod](https://www.rfp.wiki/supply-chain-logistics-transportation/transportation-logistics/mcleod-software)
- Capterra LoadMaster reviewer: needs "a high level of expertise" because the interface is "not that friendly"; another reviewer says it is very powerful with lots of features. Ratings roughly 3.7-4.3/5 across aggregators (G2 4.1/32, Capterra 3.7/16 per aggregator). — [Capterra LoadMaster](https://www.capterra.com/p/16847/LoadMaster/reviews/), [rfp.wiki](https://www.rfp.wiki/vendors/mcleod-software)
- Blogger review: McLeod's main drawback is sheer complexity: "Learning to navigate the TMS is one thing, knowing how to use it effectively is a whole other problem." — [blog review](https://cavafreight.blogspot.com/p/mcleod-tms-review.html)
- Competitor claims (self-interested, treat as marketing): McLeod architecture/interface "reflect its on-premise roots" (BeyondTrucks); often "too complex, too expensive, too slow to implement" for carriers under 200 trucks (Truckpedia). — [BeyondTrucks](https://www.beyondtrucks.com/resources/tms-software-comparisons/beyondtrucks-vs-mcleod), [Truckpedia](https://truckpedia.io/resources/best-mcleod-alternatives)
- Alvys: Capterra 4.4 (51 reviews), 42 positive/6 neutral/3 negative; one billing account executive: "The user interface is very clunky and confusing." — [Capterra Alvys vs Truckbase](https://www.capterra.com/compare/249961-10002334/Alvys-TMS-vs-Truckbase)
- Truckbase: Capterra ~4.8 (~70 reviews); a reviewer says it "isn't always accurate when entering loads and we have to double-check everything" (load-entry/rate-con parsing accuracy). — [Capterra Truckbase](https://www.capterra.com/p/10002334/Truckbase/reviews/)
- Drivers (trade press): top complaints are rude staff, pay, intrusive in-cab technology, lack of transparency on truck maintenance; drivers unsure how pay is calculated; deductions can leave drivers owing money; "paperwork overload, delayed dispatch communication, unclear pay breakdowns, clunky app interfaces" (vendor blog, sales page). — [Transport Topics](https://www.ttnews.com/articles/top-driver-complaints-rude-staff-pay-intrusive-cab-technology-analysts-say), [FleetOwner/Workhound](https://www.fleetowner.com/operations/article/21262228/workhound-report-emphasizes-communication-for-happier-truck-drivers), [FleetRabbit](https://fleetrabbit.com/industry/transportation-and-logistics/reducing-truck-driver-frustration-with-better-technology-2026)
- Workhound-related report: 60% of pay-related driver comments negative (2022), and only 27% of pay comments were about the rate itself, so explanation/fairness matters as much as amount. — [FleetOwner](https://www.fleetowner.com/operations/article/21262228/workhound-report-emphasizes-communication-for-happier-truck-drivers)
- Load-tracking apps: Trucker Tools survey says privacy, transparency, poor performance are concerns and tracking did not reduce check calls (vendor with competing app; self-interested). — [Trucker Tools](https://www.truckertools.com/four-surprising-results-from-trucker-tools-recent-carrier-technology-survey/)

### Inferences
- Opportunity (inferred, not sourced): reduce double entry (rate-con ingestion with human confirm), explain pay per-trip to drivers, and make the learning curve shallow; "prettier table" does not address the complexity complaint.
- Capterra/G2 review samples for PCS, Axon, AscendTMS, Datatruck, Rose Rocket, TruckingOffice, Tailwind, OpenRoad, Trimble TMW were NOT retrieved.

### Gaps
- No role-specific (dispatcher, load booker, accounting, safety, maintenance, owner) quotes found; no Reddit/TruckersReport TMS threads surfaced. Needs direct fetch of Capterra/G2 pages (Trimble: capterra.com/p/175186; Tailwind: capterra.com/p/275384) and Reddit searches.
- Switching reasons and migration pain (data migration, parallel running): no sourced evidence found; only vendor claims about McLeod implementation length.
- Driver app wishes (doc scanning, navigation, messaging) not sourced beyond general trade-press complaints above.
- KPI usage by small carriers (rev/mile, deadhead %, days-to-bill, etc.): not researched with sources; ATRI Operational Costs report not retrieved.

## 2. Driver pay and settlements (functional requirements)

### Takeaway
No sourced material retrieved this session. Content below is [BG]/inference for the team to validate with the reference customer.

### Cited Findings
- Driver complaints about deductions leaving drivers owing money and unclear pay breakdowns (see section 1). — [Transport Topics](https://www.ttnews.com/articles/top-driver-complaints-rude-staff-pay-intrusive-cab-technology-analysts-say)
- DOL independent-contractor rule status affects 1099 owner-operator settlements (see section 4).

### Inferences
- [BG] Pay structures to model: per mile (loaded/empty/practical vs hub miles), % of linehaul/gross, hourly, flat per load/stop, team splits, per diem (W-2 per diem is restricted after 2018 tax law; confirm with tax counsel), accessorial pass-through (detention, layover, TONU), deductions (advances, fuel card, escrow, insurance, equipment/lease-purchase), W-2 payroll export (ADP, Gusto, Paychex) vs 1099 settlement statements. Truth-in-leasing rules, 49 CFR Part 376 (owner-operator settlements, escrow accounting, itemized chargebacks, payment within 15 days of paperwork) [BG, verify: ecfr.gov Part 376].
- Per-trip pay statement visible to driver before payday addresses transparency complaint.

### Gaps
- No sourced ADP/Gusto/Paychex integration specifics; no state wage rules (e.g., CA piece-rate, state final-pay/deduction laws) retrieved.

## 3. Compliance functions (federal and state recurring)

### Takeaway
Core recurring functions are standard [BG] but only the Clearinghouse downgrade rule was verified this session. Treat the list as a build checklist requiring verification against primary sources (eCFR, IFTA/IRP sites).

### Cited Findings
- Clearinghouse II (CDL downgrade) effective Nov 18, 2024: a driver in "prohibited" status loses/is denied CDL/CLP; states must downgrade within 60 days of notification; FMCSA estimated up to ~178,839 CDL holders affected; reinstatement after return-to-duty process; codified in 49 CFR Part 382. — [J. J. Keller](https://www.jjkeller.com/learn/news/102021/States-will-deny-or-downgrade-CDLs-and-CLPs-based-on-Drug-and-Alcohol-Clearinghouse-violations), [Overdrive](https://www.overdriveonline.com/regulations/article/15708137/cdl-downgrades-begin-nov-18-for-prohibited-drivers), [FMCSA Clearinghouse](https://clearinghouse.fmcsa.dot.gov/Learn/News/Item/clearinghouse-cdl-downgrades)
- 2026 ELD enforcement: FMCSA revoking ELDs in batches (4 in Jan, 9 in Feb, 14 on Mar 4, HERO Apr 2, 12 on May 20 with replace-by Jul 20, 2026); carriers get ~60 days to replace; Field Warrior BYOD reinstated Feb 25, 2026. — [FleetOwner](https://www.fleetowner.com/technology/news/55357423/fmcsa-revokes-nine-elds-carriers-have-60-days-to-replace-noncompliant-device), [FMCSA ELD news](https://eld.fmcsa.dot.gov/Support/NewsAndEvents), [Heavy Duty Trucking](https://www.truckinginfo.com/news/fmcsa-reinstates-field-warrior-eld-to-registered-device-list)
- ELD rule revision NPRM expected per 2026 regulatory agenda (malfunctions, removal process, technical specs, certification) — PROPOSED/anticipated, not final; I did not confirm publication. — [Land Line](https://landline.media/fmcsa-making-good-on-promise-to-crack-down-on-non-compliant-elds/)
- Speed limiter NPRMs formally withdrawn July 24, 2025 (no mandate). AEB rulemaking dormant since July 2023 proposal (2025 report; 2026 status not found). — [Overdrive](https://www.overdriveonline.com/regulations/article/15751342/fmcsa-nhtsa-withdraw-prior-proposals-to-mandate-speed-limiters-on-trucks), [FleetOwner](https://www.fleetowner.com/news/article/55305491/fmcsa-and-nhtsa-abandon-speed-limiter-mandate-rulemaking)
- CARB Clean Truck Check: EPA on Jan 27, 2026 partially disapproved the HD I/M submission as applied to out-of-state vehicles (will not impose sanctions); CARB (Mar 10, 2026) says requirements remain in effect for subject vehicles including out-of-state ones; ~$32.13 annual fee per vehicle in 2026 (secondary source, [UNVERIFIED]). Legal conflict unresolved in my sources. — [CCJ](https://www.ccjdigital.com/regulations/article/15815770/epa-wont-enforce-californias-smog-check-regulation-on-outofstate-trucks), [Federal Register 2026-02350](https://www.govinfo.gov/content/pkg/FR-2026-02-06/html/2026-02350.htm)

### Inferences
- [BG] Required TMS/compliance data model: IFTA (quarterly, miles by jurisdiction from ELD/GPS/trip sheets + fuel gallons by jurisdiction; due Apr 30/Jul 31/Oct 31/Jan 31; ifta.org); IRP apportioned registration (annual mileage by jurisdiction; irponline.org); UCR annual (ucr.gov); Form 2290 HVUT (annual, due Aug 31 for July start; irs.gov); state taxes KYU, NM weight-distance, NY HUT, OR weight-mile; DQF per 49 CFR 391.51 (application, MVR annual review, road test/cert, medical certificate, PSP/Clearinghouse queries pre-employment and annual); medical card (up to 24 months) and CDL/endorsement expiry alerts; random testing pools per Part 382 (50% drug, 10% alcohol rates set annually by FMCSA, confirm current year); annual inspections 49 CFR 396.17 and DVIR 396.11; accident register 390.15 (3 years); HOS/ELD Part 395; CSA/SMS BASICs monitoring; retention periods (DQF: duration of employment + 3 years; HOS records 6 months; DVIR 3 months; inspection 14 months; maintenance records 1 year at location + 6 months after vehicle leaves). Verify each at ecfr.gov before spec.
- Compliance tasks fit a calendar/alert/task-queue model with evidence attachments and audit export packages.

### Gaps
- No verification this session of IFTA/IRP/UCR/2290 2026 changes or state tax rule changes (searches returned nothing). Random testing 2026 rates not checked. PSP, CSA methodology changes (FMCSA CSA prioritization overhaul status) not researched.

## 4. 2025-2026 regulatory changes affecting carrier software

### Takeaway
Most material: non-domiciled CDL final rule (Mar 2026), English-proficiency enforcement, Motus registration system (May 2026), ELD revocation churn, broker financial responsibility rule in effect, broker transparency still proposed, DOL IC rule proposed to be rolled back.

### Cited Findings
- Non-domiciled CDL: FINAL rule published Feb 13, 2026 (91 FR 7044), effective Mar 16, 2026; reaffirms Sept 29, 2025 interim final rule; limits non-domiciled CLP/CDL to H-2A, H-2B, E-2 nonimmigrants; max 1-year validity; "non-domiciled" shown on license; existing valid licenses not required to be cancelled by states. Litigation (Rivera Lujan v. FMCSA II; stay motion Feb 26, 2026) - outcome not confirmed in my sources. — [Federal Register](https://www.federalregister.gov/documents/2026/02/13/2026-02965/restoring-integrity-to-the-issuance-of-non-domiciled-commercial-drivers-licenses-cdl), [FreightWaves](https://www.freightwaves.com/news/fmcsa-finalizes-new-era-for-non-domiciled-cdls), [Jackson Lewis](https://www.jacksonlewis.com/insights/fmcsa-new-rule-cracks-down-non-citizen-commercial-drivers-licenses-creating-carrier-burdens)
- English language proficiency: CVSA added ELP to out-of-service criteria effective June 25, 2025; California CHP reportedly began roadside enforcement Dec 2025; FMCSA NPRM to codify 391.11(b)(2) as OOS violation reported dated Aug 7, 2026 vs Land Line July 28, 2026 saying still "expected" (conflicting; PROPOSED). Counts of drivers placed OOS vary by source (3,724+ / 6,000+ / 26,000 sidelined headline) and are inconsistent. — [FreightWaves](https://www.freightwaves.com/news/speaking-english-is-no-longer-optional-over-6000-drivers-have-found-out-the-hard-way), [Overdrive](https://www.overdriveonline.com/regulations/article/15816962/california-finally-enforcing-english-language-proficiency-roadside), [Land Line](https://landline.media/fmcsa-expected-to-propose-stricter-language-for-english-proficiency/), [FreightWaves ELP lock-in](https://www.freightwaves.com/?p=577798)
- Motus: legacy registration tools closed May 14, 2026; Motus opened May 19, 2026 [dates from one source, conflicts possible]. MC/MX/FF numbers NOT eliminated at launch; FMCSA intends to explore phasing out MC numbers; new registrants get randomized numbers with suffix letters; as of Sept 24, 2026 a required-Motus rule had not been published. — [FreightWaves](https://www.freightwaves.com/news/motus-steps-up-what-carriers-need-to-know-about-new-fmcsa-system), [DAT](https://www.dat.com/blog/fmcsa-registration-modernization-what-to-know-about-the-new-motus-system), [CCJ](https://www.ccjdigital.com/regulations/safety-compliance/article/15823521/what-trucking-companies-need-to-know-about-the-fmcsa-motus-system)
- Broker financial responsibility final rule: effective Jan 16, 2026; FMCSA may suspend broker/forwarder when available security falls below $75,000. — [Overdrive](https://www.overdriveonline.com/regulations/article/15814887/fmcsa-rule-cracking-down-on-brokers-takes-effect), [Land Line](https://landline.media/long-awaited-broker-rule-takes-effect/)
- Broker transparency (RIN 2126-AC63): still PROPOSED; supplemental proposal sent to OIRA Aug 27, 2026; per sources not final as of Sept 30, 2026. — [FreightWaves](https://www.freightwaves.com/news/broker-transparency-proposal-clears-fmcsa-and-heads-to-the-white-house), [CCJ](https://www.ccjdigital.com/regulations/article/15833662/broker-transparency-proposal-heads-to-omb)
- DOL independent contractor: proposal announced Feb 26, 2026 (published Feb 27) to rescind 2024 rule and restore 2021-style economic reality test; PROPOSED, final status not found. California AB5/ABC test not researched. — [CCJ](https://www.ccjdigital.com/regulations/article/15818253/trump-dol-moves-to-strike-bidenera-independent-contractor-rule), [Trucking Dive](https://www.truckingdive.com/news/dol-independent-contractor-rule-2026/813221/)
- Freight fraud legislation (all pending as of ~May 2026 sources): SAFER Transport Act (S 2938 introduced Feb 26, 2026; House HR 7539 Apr 20, 2026); Dalilah's Law (H.R. 5688) restricting foreign dispatchers/brokers; Hageman bill tightening registration; cargo theft enforcement bill (CORCA per sources) reported out of committee. TIA est. cargo theft up to $35B/yr; one source claims strategic theft rose 1,475% 2021-2024 [UNVERIFIED]. — [CCJ SAFER](https://www.ccjdigital.com/regulations/article/15818491/safer-transport-act-would-require-prosecution-of-fraudsters-more), [FreightWaves Dalilah](https://www.freightwaves.com/news/dalilahs-law-plans-to-restrict-foreign-dispatchers-and-brokers), [Overdrive cargo theft](https://www.overdriveonline.com/regulations/article/15815827/congress-moves-towards-a-federal-cargo-theft-law-enforcment), [NMFTA](https://nmfta.org/news/cargo-thieves-have-gone-corporate-congress-is-finally-catching-up/)

### Inferences
- Software implications: store/verify driver license class and non-domiciled flag + expiration; capture ELP check in DQF/onboarding; carry USDOT as primary identifier with MC optional/changing; broker vetting fields (financial security status) for load acceptance; ELD vendor registration status check (alert when carrier's ELD appears on revoked list).

### Gaps
- Not researched: AB5 specifics, ELD NPRM publication, AEB 2026 status, state-level rules beyond CARB, FMCSA CSA methodology changes.

## 5. Security, fraud, and data privacy expectations

### Takeaway
No sourced evidence found on what TMS buyers explicitly require (MFA, SSO, SOC 2, audit logs). Only fraud context found.

### Cited Findings
- Broker-focused commentary: double brokering, fictitious pickups, hostage loads, carrier spoofing usually start with weak identity controls (commentary, not law). — [Ark TMS](https://arktms.com/blog/safer-transport-act-freight-brokers-2026)
- Legislation above targets fraud but contains no TMS technical mandates in the retrieved material.

### Inferences
- [BG, unsourced] Reasonable baseline for a SaaS storing SSNs, medical cards, bank data: MFA, RBAC with field-level masking of SSN/bank, immutable audit logs, SOC 2 Type II roadmap, encryption at rest/in transit and per-field for SSN, retention/deletion controls. State breach-notification laws apply nationwide; California CCPA/CPRA covers employee data (threshold-dependent); driver medical info should follow 49 CFR 391.51 retention and ADA/GINA confidentiality (separate medical files); GLBA-style safeguards not directly applicable. Needs legal review.

### Gaps
- No source on phishing of TMS/load-board credentials, SOC 2 expectations among carriers, or privacy-law specifics (CCPA employee data, Illinois BIPA if biometrics, state SSN laws). Recommend a dedicated follow-up.
