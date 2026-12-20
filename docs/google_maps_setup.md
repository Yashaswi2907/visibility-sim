# Google Maps setup (free Maps Demo Key)

VisibilitySim uses the **Google Maps JavaScript API** only as the 2D basemap in the browser:
roads drawn as polylines on top, region drawing, and HTML markers. Road geometry, weather and every
model value come from OpenStreetMap, Open-Meteo and VisibilitySim, never from Google. The app makes
no calls to Places, Routes, Geocoding or any other billed Google service.

## 1. Get a Maps Demo Key

The Maps Demo Key is a no-cost key for prototyping. It needs no billing account.

1. Sign in with a **personal** Google account (Workspace accounts may not be eligible; availability
   depends on your country).
2. Open the Google Maps Platform demo-key page from the Maps JavaScript API documentation
   ("Get a demo key"), accept the *Maps Demo Project Terms*, and copy the key.
3. Check the current rules on Google's page. At the time of writing the key:
   - is for prototypes and demos, not production;
   - has a daily usage limit; once it is reached the map stops loading until the next day;
   - covers the Maps JavaScript API features used here (map, styling, events, overlays).

If you prefer a normal Google Cloud key, it works the same way. Enable only "Maps JavaScript API" and
add an HTTP-referrer restriction (for example `http://localhost:5173/*`, `http://localhost:8000/*`).

## 2. Configure the frontend

```bash
cd frontend
cp .env.example .env.local          # .env.local is git-ignored
# edit .env.local:
VITE_GOOGLE_MAPS_API_KEY=your-key-here
npm run build                       # or npm run dev
```

Vite reads `VITE_*` variables **at build time**. Rebuild (or restart `npm run dev`) after changing the
key. A browser key is always visible in the page source, which is why it must be referrer-restricted
and must never be committed.

## 3. Check that it works

* Open **Simulation Workspace → Real-world**. Once Google reports that tiles have loaded
  (`tilesloaded`), the map appears.
* As an admin, open **Real-World Data → Run browser check**. The status turns **HEALTHY** only after a
  real map has rendered in that browser.

## What happens when it fails

| Situation | What you see |
|---|---|
| No key in the build | "Google Maps is not available — no key configured". No substitute map is drawn. |
| Key rejected (wrong key, API not enabled, referrer not allowed, daily limit hit) | Google calls `gm_authFailure`; the app shows the error. |
| Script blocked or network down | Load error shown with the message. |

In every case real-world simulations still run. The results remain available in the 3D digital twin,
the timeline, the tables and the reports.
