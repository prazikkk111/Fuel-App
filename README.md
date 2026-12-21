# Palivo / Fuel App

Mobile-first fuel price comparison for Czechia, designed for iPhone and Safari.

[Live application](https://palivo-v-okoli.vercel.app/)

## Features

- Interactive OpenStreetMap map and nearby stations sorted by straight-line distance.
- Location access, town search and search radius selection.
- Natural 95 petrol and diesel selection.
- Price comparison across Nakordoni, Petromap and operator price lists.
- Source links, observation dates and stale-price indicators.

Coverage and freshness vary by provider. Matching prices from multiple services can originate from the same upstream report. The application cannot guarantee the price on arrival.

## Run locally

Requires Node.js 24 and the Vercel CLI.

1. Clone this repository.
2. Run `npx vercel dev`.
3. Configure `NAKORDONI_API_KEY` and `PETROMAP_API_KEY` as server environment variables to enable area prices.

The operator price lists work independently of these keys. Production secrets are configured in Vercel. Use your own provider accounts and comply with their quotas and licences.

## Project structure

- `public/` contains the browser application and station catalogue.
- `api/` contains Vercel HTTP handlers.
- `lib/` contains provider adapters and station matching.
- `vercel.json` contains hosting configuration.

## Data and third-party software

Station positions originate from OpenStreetMap, © OpenStreetMap contributors, licensed under the ODbL. See https://www.openstreetmap.org/copyright. The catalogue includes a few corrections from operator websites.

Leaflet 1.9.4 is bundled in `public/leaflet.js` and `public/leaflet.css`. Copyright 2010–2023 Vladimir Agafonkin and 2010–2011 CloudMade. Its BSD-2-Clause licence is included in THIRD_PARTY_NOTICES.md.

Provider data remains subject to each provider's terms. Publishing this source repository grants no redistribution rights to Nakordoni, Petromap or operator price data.

## Contributing

Issues and pull requests are welcome. Include the affected location, fuel and provider when reporting a data problem. Never include API keys in issues or commits.

## Licence

A licence for the original application code has not yet been selected. Third-party software and data retain their respective licences.
