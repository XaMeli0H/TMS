# Samsara fixtures

Recorded by hand from the official reference on 2026-11-14, when no Samsara
token existed. A read-only token exists now: the files written on 2026-11-29
take their field names from its probes (GET only), as the table says. Every
id, name, VIN, plate and person is fictional. No token is in these files.

| File | Written from |
| --- | --- |
| `vehicles-page-1.json`, `vehicles-page-2.json` | https://developers.samsara.com/reference/listvehicles (`VehiclesListVehiclesResponseBody`: `data[]`, `pagination.endCursor`, `pagination.hasNextPage`) |
| `stats-feed-page-1.json`, `stats-feed-page-2.json`, `stats-feed-empty.json` | https://developers.samsara.com/reference/getvehiclestatsfeed (`gps[]`, `obdOdometerMeters[]`, `gpsOdometerMeters[]`, `reverseGeo.formattedLocation`, `address`) and the examples on https://developers.samsara.com/docs/vehicle-stats-feed (empty update: `data: []`, `hasNextPage: false`) |
| `stats-snapshot.json` | https://developers.samsara.com/reference/getvehiclestats (`gps` is one object, response paginated) |
| `stats-snapshot-vitals.json`, `stats-snapshot-vitals-page-2.json` | Written 2026-11-29 from the field names of a read-only probe of a real token (`GET /fleet/vehicles/stats?types=fuelPercents,engineStates`: `fuelPercent.{time,value}`, `engineState.{time,value}`, `externalIds`, `pagination`); every value fictional. Page 2 holds an engine value outside Off/On/Idle and an item with neither part |
| `trailers.json` | Written 2026-11-29 from the field names of a read-only probe of a real token (`GET /fleet/trailers`: `id`, `name`, `enabledForMobile`, `pagination`; no VIN or plate); names and ids fictional |
| `trailer-stats-gps.json` | Written 2026-11-29 from the same probe (`GET /beta/fleet/trailers/stats?types=gps`: per trailer `id`, `name`, `gps.{time,latitude,longitude,headingDegrees,speedMilesPerHour,reverseGeo.formattedLocation}`). `gps` is assumed to be one object, as in the vehicle snapshot; the driver also reads an array of timed fixes. Page 1 says `hasNextPage: true`; values fictional |
| `camera-media.json` | Written 2026-11-29 from the field names of the plan's Samsara facts (`GET /cameras/media?vehicleIds&startTime&endTime&inputs&mediaTypes&triggerReasons`, the last three as repeated parameters; per item `vehicleId`, `input`, `mediaType`, `triggerReason`, `startTime`, `endTime`, `availableAtTime`, `urlInfo.{url,urlExpiryTime}`). The `data.media[]` nesting and the repeated filter parameters (`inputs`, `mediaTypes`, `triggerReasons`) were confirmed by a read-only probe of a real token on 2026-11-29, which also found that a batch with no stills answers `data.media: null`. Ids, times and `https://example.invalid/...` links fictional. Holds a road-facing start and end still of one vehicle, a driver-facing still, a video, a `panicButton` still and an item without `urlInfo` |
| `stats-history-odometer.json` | Written 2026-12-01 from https://developers.samsara.com/reference/getvehiclestatshistory (`GET /fleet/vehicles/stats/history?startTime&endTime&vehicleIds&types=obdOdometerMeters,gpsOdometerMeters`; per vehicle `id`, `name`, each type an array of `{time, value, decorations}`, value in meters; `pagination.endCursor`, `pagination.hasNextPage`). Ids and values fictional; holds an unreadable time and a negative value, and a vehicle that was not asked for |
| `hos-clocks.json` | https://developers.samsara.com/reference/gethosclocks (`currentVehicle.ExternalIds` with a capital E as documented; `hosStatusType` `""` when the driver app is disconnected) |
| `error.json` | https://developers.samsara.com/docs/response-codes (the page says only that a 4xx body "may include an error message"; the `{ message, requestId }` shape is assumed) |

Deliberate deviations that test tolerance, not documented behaviour:
`stats-feed-page-1.json` has one `gps` point without `latitude` (required by the
schema) and `stats-feed-page-2.json` has `endCursor: ""` and `reverseGeo: null`.
