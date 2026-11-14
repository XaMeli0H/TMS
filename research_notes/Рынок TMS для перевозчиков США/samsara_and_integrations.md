# Samsara API and the US carrier-TMS integration ecosystem (as of November 2026)

Coverage note: about 19 tool calls were used. The Samsara core is covered from primary docs (developers.samsara.com). Most other ecosystem areas (Motive, Geotab, fuel cards, tolls, factoring, EDI, mapping, comms, etc.) were NOT researched and are listed under Gaps. Items marked "unverified" come from model background knowledge or low-quality sources and must be checked before design decisions.

## Samsara API: authentication, scopes, rate limits, pagination, versioning

### Takeaway
Samsara offers dashboard-issued API tokens (Bearer) for direct integrations and OAuth 2.0 for marketplace apps. Limits are 150 req/s per token and 200 req/s per org, plus per-endpoint levels. Access to many endpoints (HOS, IFTA, routes, documents, messaging) depends on the customer holding the right license tier, which is a key design risk for a TMS.

### Cited Findings
- API tokens are for direct integrations; OAuth 2.0 is recommended for marketplace apps. Tokens are created in Dashboard Settings > API Tokens, with a name, tag access and granular scopes; the plaintext is shown once; regenerating invalidates the old token immediately; one token per integration is recommended. — [Samsara: Authentication](https://developers.samsara.com/docs/authentication)
- Auth header is `Authorization: Bearer <token>`; HTTPS with TLS 1.2+; CORS is not supported, so calls must be server-side. Docs state no expiry period for tokens. — [Samsara: Authentication](https://developers.samsara.com/docs/authentication)
- Tag access: by default a token sees the whole org; selecting tags restricts to tagged objects. A tag-scoped token must pass `tagIds` when creating data. — [Samsara: Authentication](https://developers.samsara.com/docs/authentication)
- Scopes are separate Read and Write per resource (e.g. Read Vehicle Statistics, Read IFTA (US) under Compliance). A response may include related data outside the nominal scope. Newly created tokens pre-select Read scopes including Drivers, Vehicles, Vehicle Statistics, Trailers, Equipment, Webhooks, Tags, Attributes, Vehicle Trips. — [Samsara: Authentication](https://developers.samsara.com/docs/authentication); [Stats history](https://developers.samsara.com/reference/getvehiclestatshistory) (via search summary)
- Rate limits: 150 req/s per API token; 200 req/s per organization shared across tokens. Endpoint levels (per org): Level One 100/min; Level Two 5/s; Level Three 10/s; legacy Tier 1 25/s; legacy Tier 2 50/s. Examples: `GET fleet/vehicles/stats` is legacy Tier 2 (50/s); `GET fleet/drivers/{id}` Tier 1 (25/s); `GET fleet/equipment/stats/history` Level Three. Endpoint-level limits effective Oct 23, 2023. HTTP 429 with `Retry-After` header (seconds, fractional). Samsara may change limits with planned advance notice. — [Samsara: Rate limits](https://developers.samsara.com/docs/rate-limits)
- The rate-limit page does not describe pagination or an API versioning policy; paths mix `v1/`, `beta/` and unversioned forms. — [Samsara: Rate limits](https://developers.samsara.com/docs/rate-limits)
- Plan/licence gating: orgs with only a Safety licence get NO access to `fleet/hos/logs`, `fleet/hos/daily-logs`, `fleet/hos/drivers/eld-events`, `fleet/hos/clocks`, the IFTA reports (`fleet/reports/ifta/jurisdiction`, `/vehicle`, `ifta-detail`), `fleet/routes`, `fleet/documents`, `fleet/document-types`, `fleet/documents/pdfs`, `v1/fleet/messages`, fuel purchases, DVIRs, defects, maintenance lists. Vehicle stats are partial (GPS, fuel level, AUX; no diagnostics/fault codes). Full dataset needs both Safety and Telematics licences. Safety-only webhooks: Geofence Entry/Exit, Vehicle Created/Updated; NOT Document Submitted, DVIR Submitted, Engine Fault On/Off, Route Stop Arrival/Departure. — [Samsara: Required plans for API and Webhooks](https://developers.samsara.com/docs/required-plans-for-api-and-webhooks)

### Inferences
- Reference carrier runs Samsara ELD (so Telematics licence is present), but the integration setup should check licence-driven 403/empty responses per endpoint and surface a clear "your Samsara plan lacks X" message.
- Marketplace OAuth is the right path for multi-tenant SaaS; a customer-pasted API token is a viable first-version fallback (the docs treat tokens as the direct-integration mode).
- Pagination is cursor-based (`after`/`endCursor`/`hasNextPage` seen on the feed); confirm per endpoint in the reference.

### Gaps
- OAuth 2.0 specifics (grant type, token/refresh lifetimes, scope names, redirect rules) not retrieved; the authentication page only links to the OAuth docs.
- Complete scope list and per-endpoint rate level for every endpoint needed was not captured.

## Samsara endpoints: stats/GPS, HOS, IFTA, routes, messaging, documents, webhooks

### Takeaway
Vehicle stats come in three flavours (snapshot, feed with cursor, history), HOS via clocks/logs/daily-logs, IFTA via jurisdiction/vehicle reports, dispatch via Routes with stop arrival/departure webhooks, and documents/forms via webhooks plus API. Real-time GPS is poll-based (feed about every 5 s) unless Kafka streaming is used.

### Cited Findings
- Vehicle stats: snapshot `GET /fleet/vehicles/stats` (last known values, optional time); feed `GET /fleet/vehicles/stats/feed` (recommended for sync; first call returns latest stats and an `endCursor`; pass as `after`); history `GET /fleet/vehicles/stats/history` (`startTime`/`endTime`). `types` selects stats, e.g. `gps`, `engineStates`, `obdOdometerMeters`, `ecuSpeedMph`. — [Samsara changelog/reference via search](https://developers.samsara.com/reference/getvehiclestats); [Stats feed](https://developers.samsara.com/reference/getvehiclestatsfeed); [Stats history](https://developers.samsara.com/reference/getvehiclestatshistory)
- Feed behaviour: returns all updates since previous request; empty `data` still returns a new `endCursor`; real-time polling about every 5 seconds, must not poll faster than every 5 s; daily sync every 24 h; no latency figure documented. — [Samsara: Telematics Sync](https://developers.samsara.com/docs/vehicle-stats-feed)
- Sync pattern: run feed continuously, backfill with history from 2015-01-01T00:00:00Z to feed start in parallel. `decorations` limited to two types per query; to avoid missing events query each series independently by `types`. — [Samsara: Data Synchronization Best Practices](https://developers.samsara.com/docs/data-synchronization-best-practices)
- HOS (US): `GET /fleet/hos/clocks` (current duty status, `timeUntilBreakDurationMs`, `driveRemainingDurationMs`, `shiftRemainingDurationMs`, `cycleRemainingDurationMs`, violation durations); `GET /fleet/hos/daily-logs`; `GET /fleet/hos/logs` (duty events incl. location, edits, retroactive edits so re-fetch); Kafka stream "HOS Clocks" exists. Cycle/restart ruleset must be set in the Dashboard; API writes to these are ignored. No refresh interval documented. Guidance: check `driveRemainingDurationMs` before assigning a load. — [Samsara: TMS compliance](https://developers.samsara.com/docs/tms-compliance)
- IFTA: `/fleet/reports/ifta/jurisdiction` (per-jurisdiction taxable and total meters on public roads) and `/fleet/reports/ifta/vehicle`; needs Read IFTA (US) scope. — [Samsara IFTA vehicle reference](https://developers.samsara.com/reference/getiftavehiclereports); search summary
- Routes: Samsara models loads as routes (planned stop sequence on a vehicle or driver); `POST /fleet/routes`, `PATCH /fleet/routes/:id` (full stops array), min two stops; arrival marked by geofence or manual; webhooks RouteStopArrival/RouteStopDeparture. — [Samsara: Creating Routes](https://developers.samsara.com/docs/creating-routes-via-api); [TMS integration guide](https://developers.samsara.com/docs/tms-integration-guide)
- Route event pitfalls: arrival/departure webhooks fire only if a vehicle is assigned (directly or via driver-vehicle assignment during the route). ETAs not in route payloads by default (ask Samsara rep). ETAs come from Google Maps, no truck-specific routing/HOV; recalculated every 15 min when 30+ min away, every 5 min when closer. — [Samsara: TMS integration guide](https://developers.samsara.com/docs/tms-integration-guide)
- Driver messaging: `POST/GET /v1/fleet/messages`; GET default last 24 h; driver replies have sender type driver; poll for new replies; no mark-as-read. — [Samsara: Driver-dispatch messaging](https://developers.samsara.com/docs/driver-dispatch-messaging)
- Documents/forms: documents API and webhooks (Document Submitted), PDFs download, documents attachable to route stops as driver tasks; TMS guide lists `/form-templates` and `/form-submissions` with FormSubmitted event (form-templates marked "coming soon"). — [Samsara: TMS integration guide](https://developers.samsara.com/docs/tms-integration-guide); search summary
- Entity sync table from Samsara: addresses two-way (`/addresses`, AddressCreated/Updated/Deleted events), drivers two-way (`/fleet/drivers`, DriverCreated/Updated), tractors and trailers via Assets API (`/assets`, beta, only way to create vehicles), GPS via `/assets/location-and-speed/stream`, `/fleet/vehicle/stats` or Kafka "GPS and Speed". Store Samsara IDs and set TMS external ID on Samsara objects. Use saved addresses (geofences) not one-off stops. — [Samsara: TMS integration guide](https://developers.samsara.com/docs/tms-integration-guide)
- Webhooks: Alert webhooks (e.g. `DeviceLocationInsideGeofence`, speeding) and Event Subscriptions (document submitted, vehicle updated), plus Ping. HMAC-SHA256 signature: message `v1:<X-Samsara-Timestamp>:<raw body>`, key is base64-decoded secret, header `X-Samsara-Signature` prefixed `v1=`. Non-2XX = failure; exponential backoff, 5 attempts total then dropped; redirects unsupported; webhook may be disabled if it never returns 2XX; HTTPS only; up to 5 custom headers; static IPv4/IPv6 sender list in dashboard, watch Webhook Changelog. — [Samsara: Webhooks](https://developers.samsara.com/docs/webhooks)
- Marketplace apps have no shared webhook handler: create a separate webhook per customer using that customer's access token. — [Samsara: TMS integration guide](https://developers.samsara.com/docs/tms-integration-guide)

### Inferences
- Live truck map = feed polling (about 5 s per org, one call covering all vehicles) fits easily in limits for 80 tractors; webhooks are for events (arrival/departure, docs, geofence), not location.
- Because webhook delivery drops after 5 attempts, a TMS needs reconciliation polling (route status, HOS logs) to recover missed events.
- ETA from Samsara is not truck-legal; a TMS wanting accurate ETA/miles remaining should compute its own using HOS clocks plus a truck routing engine (see Gaps).
- IFTA: Samsara gives jurisdiction miles; fuel purchase data must come from fuel-card feeds (separate).

### Gaps
- Not retrieved: DVIR/defects, trailers and asset-tracker endpoints, safety events and dashcam media, maintenance/DTC, fuel and energy reports, tags/attributes endpoint details, geofence endpoint details, Kafka/streaming availability and cost, exact data freshness/latency for HOS clocks and GPS.
- The `fleet/reports/ifta/jurisdiction` date-range semantics (a forum question was seen, answer not found).
- Samsara licence tier names/pricing and per-vehicle pricing: not found (samsara.com/pricing returned no figures; third-party $30-60/truck/month claims are unsourced and low reliability).

## Samsara partner program and App Marketplace

### Takeaway
Listing requires a Developer Portal app, approval into the Technology Partner Program, a live pilot customer, a technical description of endpoints and call frequency, and a certification review; listing is monthly. No fee, ToS-content, or timeline details were found.

### Cited Findings
- Apply via "Become a Partner" form; app must be built in the Developer Portal and certified by the Integration Partnerships team; approved applicants log in at the regional portal (US: cloud.samsara.com) and get a sandbox test org; EU/CA need a separate regional developer portal; quality bar and compliance with ToS/developer agreements required. — [Samsara: Application Process / search summary](https://developers.samsara.com/docs/application-process)
- Certification: complete App Publisher fields (technical description per data flow listing endpoints and call frequency, demo link, technical and sales contacts), set app to "Ready for Review", have the integration live with at least one pilot customer, submit the certification form, then a live-demo review where Samsara validates the pilot customer's API traffic and checks minimum resource scope. — [Samsara: App Certification Process](https://developers.samsara.com/docs/app-certification-process)
- Listings go live monthly in the first week; new versions and listing copy edits require Samsara review; logo use governed by Samsara Marks Usage Agreement. — [Samsara: App Certification Process](https://developers.samsara.com/docs/app-certification-process)
- Technology Partner Program has no dedicated partner account managers (exceptions apply); support via ticket from the developer portal or support@samsara.com. A referral partner program exists as an alternative. — [Samsara: Technology Partner FAQ](https://developers.samsara.com/docs/technology-partner-faq)

### Inferences
- A pilot customer is required, so the first version should ship with token-based or customer-authorised OAuth integration with the reference carrier, then certify.
- "Minimum resource scope" implies requesting only needed scopes; plan scope list carefully.

### Gaps
- Cost/fees, data-use restrictions in the developer agreement/ToS, certification timelines, and rejection criteria: not found.
- Concrete public examples of TMS products' Samsara use: only Samsara's own KB pages exist for Alvys and LoadStop ("Integrate with Alvys TMS", "Integrate with LoadStop" on kb.samsara.com) but the content was behind login and could not be read.

## Other ELDs, aggregators, accounting, fuel, tolls, factoring, load boards, visibility, EDI, mapping, government data, communications

### Takeaway
Only fragments were found; most of this scope remains unresearched.

### Cited Findings
- Terminal is a unified telematics/ELD API normalising data from providers such as Samsara, Motive, Geotab; provider count varies by source (about 100+ to 290); no published pricing found. — [Terminal docs](https://docs.withterminal.com/introduction); search results
- QuickBooks Online: Intuit's limits page lists 500 requests/minute per realm; concurrency figures conflict between secondary sources (10 vs 40); 429 on exceed. Third-party 2026 blogs claim Intuit App Partner Program metering of $0-$4,500/month (unverified). — [Intuit: API call limits and throttles](https://developer.intuit.com/app/developer/qbo/docs/learn/limits-and-throttles); [Truto blog](https://truto.one/blog/how-much-does-the-quickbooks-api-cost-2026-pricing-rate-limits/)
- FMCSA QCMobile API is free; requires Login.gov account and a WebKey; base `https://mobile.fmcsa.dot.gov/qc/services/`; endpoints `/carriers/{dotNumber}`, `/carriers/name/{name}`, `/carriers/docket-number/{docketNumber}`, `/carriers/{dotNumber}/basics`. No official "SAFER API"; SAFER is HTML. A vendor claims 50-result name cap and no bulk access (unverified). — [FMCSA QCMobile docs](https://mobile.fmcsa.dot.gov/QCDevsite/docs/getStarted); [API access](https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess)
- DAT: developer portal access by email to developersupport@dat.com; TMS vendors say DAT integration requires a DAT One subscription (e.g. "Select Broker" for one vendor) and per-user DAT accounts under a service account; no public OpenAPI spec per one third party. Truckstop API terms: nothing found. — [DAT API integration](https://www.dat.com/api-integration); [EZ Loader TMS help](https://ez-loader-tms.helpscoutdocs.com/article/192-integrations-dat-truckstop)

### Inferences
- Aggregators (Terminal etc.) reduce per-ELD work for Motive/Geotab/Omnitrac coverage but add a vendor and per-vehicle fees; for v1 with Samsara-only, direct integration is likely preferable (inference; pricing unverified).

### Gaps (not researched; no source obtained)
- Motive, Geotab, Omnitracs/Solera, Platform Science APIs; Catena, Axle-type aggregators.
- QuickBooks Desktop, Intuit app review requirements, Sage/Xero/NetSuite.
- Fuel cards (WEX/EFS, Comdata, Pilot, Love's, RTS, AtoB, Mudflap, TCS) data delivery and fields.
- Tolls (PrePass, Bestpass, I-Pass, E-ZPass).
- Factoring (RTS, Triumph, OTR, Apex, TAFS, Denim).
- Load boards (Truckstop, 123Loadboard) and broker APIs (Uber Freight, CHR, JB Hunt 360, TQL); automation restrictions.
- Tracking providers (MacroPoint, project44, FourKites, Trucker Tools).
- EDI providers (Orderful, Stedi, Kleinschmidt, SPS) and when a 40-driver carrier needs EDI.
- Mapping (PC*MILER, HERE, Google, Mapbox, ProMiles) pricing and terms.
- Drug and Alcohol Clearinghouse, MVR/PSP, IRS e-file for 1099-NEC, e-signature.
- Twilio/A2P 10DLC, Gmail/Graph ingestion, push notifications.
