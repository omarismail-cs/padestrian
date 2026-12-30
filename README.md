<p align="center">
  <img src="public/images/logo-lockup-green-banner.png" alt="padestrian: Ottawa walkable rentals" width="520" />
</p>

<p align="center">
  <strong>Find Ottawa rentals you can live in without a car.</strong><br />
  <a href="https://padestrian.vercel.app">Live app</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="data/README.md">Data notes</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.simpleicons.org/nextdotjs/white" />
    <img src="https://cdn.simpleicons.org/nextdotjs/1f2328" height="26" alt="Next.js" title="Next.js" />
  </picture>
  &nbsp;&nbsp;&nbsp;
  <img src="https://cdn.simpleicons.org/react/61DAFB" height="26" alt="React" title="React" />
  &nbsp;&nbsp;&nbsp;
  <img src="https://cdn.simpleicons.org/tailwindcss/06B6D4" height="26" alt="Tailwind CSS" title="Tailwind CSS" />
  &nbsp;&nbsp;&nbsp;
  <img src="https://cdn.simpleicons.org/python/3776AB" height="26" alt="Python" title="Python" />
  &nbsp;&nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.simpleicons.org/mapbox/white" />
    <img src="https://cdn.simpleicons.org/mapbox/1f2328" height="26" alt="Mapbox" title="Mapbox" />
  </picture>
</p>

![Map of Ottawa rentals with the filter sidebar](public/images/screenshot-demo.png)

Most rental sites give you a generic walk score, or a straight line on a map. padestrian asks one question about each listing: **can you really walk to the bus and to a full grocery store?** It answers with pedestrian routing, OC Transpo stops and real store locations, all on one map.

## Features

- **Colour-coded listings.** Each home is marked walkable, grocery only, transit only or neither.
- **Your walk time.** Switch between 10, 15 and 20 minutes and every pin is scored again.
- **Your definition of walkable.** Grocery and transit count by default. In settings you can also require a pharmacy, library or hospital, or drop what you don't need.
- **Filters.** Max rent, bedrooms, bathrooms and walkable only.
- **Check any address.** Type one in or use your location to score it the same way as a listing.
- **Import a Kijiji ad.** Paste a link to add it to your own map. It is saved only in your browser.
- **Map layers.** Show grocery stores, transit stops, pharmacies, libraries and hospitals.
- **Fresh listings.** A GitHub Action updates the Kijiji catalog every 4 days.

<table>
  <tr>
    <td width="50%" valign="top"><img src="public/images/screenshot-sidebar-filters.png" alt="Rent, bedroom and bathroom filters with listings and map layers" /></td>
    <td width="50%" valign="top"><img src="public/images/screenshot-sidebar-settings.png" alt="Settings for what counts as walkable, map style and walk zones" /></td>
  </tr>
</table>

![Listing card with walk times, rent and address](public/images/screenshot-map.png)

## How it works

```mermaid
flowchart LR
    K[Kijiji ads] --> S[Score each home]
    G[Grocery stores] --> Z[Walk zones]
    T[Transit hubs] --> Z
    Z --> S
    B[All bus and train stops] --> S
    S --> D[(Supabase)]
    D --> M[Map]
```

1. **Walk zones.** OpenRouteService works out how far you can walk from each grocery store and major transit hub in 10, 15 and 20 minutes, along real pedestrian routes.
2. **Scoring.** A home is near groceries if it is inside a store's zone. It is near transit if it is inside a hub's zone, or close enough to any OC Transpo stop after allowing for detours. It is **walkable** when both are true, unless you change what counts in settings.
3. **Listings.** The Python pipeline scrapes Kijiji, removes dead ads, updates prices and stores 10-minute scores in Supabase.
4. **Map.** The browser uses the same rules for other walk times, checked addresses and imported ads. If Supabase is down, the map loads a saved copy of the listings.

The `~6 min` times on listing cards are estimates based on straight-line distance. The grocery and transit labels come from the zones and stops above. Pharmacies, libraries and hospitals have no zones, so they use the straight-line estimate.

## Tech stack

| Part | Built with |
|------|------------|
| Web app | Next.js 16, React 19, Tailwind CSS, Mapbox GL, Turf.js |
| Pipeline | Python 3.11+, Shapely, httpx, Playwright |
| Database | Supabase (Postgres with PostGIS) |
| Routing and geocoding | OpenRouteService, Mapbox |
| Data | OC Transpo GTFS, OpenStreetMap, Kijiji |

## Getting started

### Run the map

You need Node 20.9+ and a [Mapbox token](https://account.mapbox.com/access-tokens/). Walk zones, stops, stores and a saved copy of the listings are already in the repo.

Create a file called `.env.local`:

```ini
NEXT_PUBLIC_MAPBOX_TOKEN=your_token
```

Then:

```bash
npm install
npm run dev
```

Open <http://localhost:3000>.

### Run the pipeline

You only need this to scrape and score your own listings.

1. Copy `.env.example` to `.env` and fill in the Mapbox and Supabase keys. The website reads listings with the public `SUPABASE_ANON_KEY`; only the pipeline needs the service role key. `ORS_API_KEY` is only for building new walk zones.
2. Run [`001_listings.sql`](supabase/migrations/001_listings.sql) in the Supabase SQL editor.
3. Install the package and copy the walk zones to where the pipeline reads them:

   ```bash
   python -m venv .venv
   source .venv/bin/activate    # Windows: .venv\Scripts\activate
   pip install -e .
   python -m playwright install chromium
   mkdir -p data/zones && cp public/data/zones/*.geojson data/zones/
   ```

4. Scrape and score:

   ```bash
   python -m padestrian scrape-listings --append
   python -m padestrian filter-listings
   ```

<details>
<summary><strong>All pipeline commands</strong></summary>

<br />

Run each one with `python -m padestrian <command>`.

| Command | What it does |
|---------|--------------|
| **Listings** | |
| `scrape-listings` | Find and add new Kijiji ads |
| `prune-kijiji` | Remove dead ads and update price, beds and baths on the rest |
| `backfill-bathrooms --fetch` | Fill in missing bathroom counts |
| `import-kijiji` | Read specific Kijiji links (`--to-db` adds them to the catalog) |
| `filter-listings` | Score every listing |
| `validate-listings` | Check the catalog for bad rows |
| `export-listings` | Save the active listings as GeoJSON |
| `seed-db` | Load `data/listings.json` into Supabase |
| **Map data** | |
| `fetch-groceries` | Refresh grocery stores from OpenStreetMap |
| `fetch-amenities` | Refresh hospitals, pharmacies and libraries from OpenStreetMap |
| `build-essentials` | Export stops, stores and transit hubs |
| `build-transit-hubs` | Export only the transit hubs |
| `build-zones` | Build walk zones (`--minutes 15`, `--transit`) |
| **Checks** | |
| `validate-scoring` | Compare scores with 30 hand-checked addresses |
| `smoke-isochrone` | Test OpenRouteService with one stop and one store |
| `check-mapbox` | Test your Mapbox token |

</details>

## Project layout

```text
app/           Pages and API routes
components/    Map, sidebar and popups
lib/           Scoring, geocoding and Kijiji import
padestrian/    Python pipeline
data/          Source data
public/data/   Data the map loads
supabase/      Database schema
```

See [data/README.md](data/README.md) for where each dataset comes from and how to refresh it.

## Credits

Transit data from [OC Transpo](https://www.octranspo.com). Grocery, hospital, pharmacy and library data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Walk zones from [OpenRouteService](https://openrouteservice.org).
