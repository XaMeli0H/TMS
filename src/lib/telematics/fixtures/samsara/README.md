# Samsara fixtures

Recorded by hand from the official reference on 2026-11-14 (no Samsara token
existed). Every id, name, VIN, plate and person is fictional. No token.

| File | Written from |
| --- | --- |
| `vehicles-page-1.json`, `vehicles-page-2.json` | https://developers.samsara.com/reference/listvehicles (`VehiclesListVehiclesResponseBody`: `data[]`, `pagination.endCursor`, `pagination.hasNextPage`) |
| `stats-feed-page-1.json`, `stats-feed-page-2.json`, `stats-feed-empty.json` | https://developers.samsara.com/reference/getvehiclestatsfeed (`gps[]`, `obdOdometerMeters[]`, `gpsOdometerMeters[]`, `reverseGeo.formattedLocation`, `address`) and the examples on https://developers.samsara.com/docs/vehicle-stats-feed (empty update: `data: []`, `hasNextPage: false`) |
| `stats-snapshot.json` | https://developers.samsara.com/reference/getvehiclestats (`gps` is one object, response paginated) |
| `hos-clocks.json` | https://developers.samsara.com/reference/gethosclocks (`currentVehicle.ExternalIds` with a capital E as documented; `hosStatusType` `""` when the driver app is disconnected) |
| `error.json` | https://developers.samsara.com/docs/response-codes (the page says only that a 4xx body "may include an error message"; the `{ message, requestId }` shape is assumed) |

Deliberate deviations that test tolerance, not documented behaviour:
`stats-feed-page-1.json` has one `gps` point without `latitude` (required by the
schema) and `stats-feed-page-2.json` has `endCursor: ""` and `reverseGeo: null`.
