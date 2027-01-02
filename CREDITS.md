# Credits and licences

## Licence register

Whether each source could be used in a paid version, as its terms read. A no or unchecked means swap it before any sale.

| Source | Commercial use allowed | Note |
|---|---|---|
| blocklist.de | Unchecked | Terms not found on the site; ask the maintainer before any sale |
| Emerging Threats compromised list | Unchecked | Open list; commercial terms not confirmed |
| SANS ISC DShield | No | CC BY-NC-SA: no resale |
| CISA KEV | Yes | US government work, public domain |
| DB-IP Lite (country and city) | Yes | CC BY 4.0 with the credit "IP Geolocation by DB-IP" |
| OpenFreeMap, OpenMapTiles, OpenStreetMap | Yes | With attribution; map data ODbL |
| Esri World Imagery | Under Esri's terms | The owner's ArcGIS Location Platform key; free tier limits apply |
| EOxCloudless | No | CC BY-NC-SA 4.0, the fallback imagery |
| Terrain Tiles (Mapzen, AWS Open Data) | Yes | With attribution |
| Natural Earth, NASA Black Marble | Yes | Public domain |
| edge-tts voices | No | Unofficial use of Microsoft's service; captions stand in if it stops |
| Kokoro 82M | Yes | Apache 2.0 |
| abuse.ch Feodo Tracker | Unchecked | Free download under abuse.ch's terms of use; credited |
| SANReN CSIRT advisories | Unchecked | Public web page, read once a refresh with robots.txt respected; headlines and links only |
| Ubuntu typeface | Yes | Ubuntu Font Licence 1.0 |
| Qwen2.5 7B | Yes | Apache 2.0 |

## Data

| Source | Use | Licence or terms |
|---|---|---|
| [blocklist.de](https://www.blocklist.de) | Addresses caught brute forcing SSH and logins, attacking web servers and abusing mail | Free to use, credited |
| [Emerging Threats by Proofpoint](https://rules.emergingthreats.net) | Known compromised hosts | Free open list, credited |
| [abuse.ch Feodo Tracker](https://feodotracker.abuse.ch) | Active botnet command and control servers | Free, credited, abuse.ch terms of use |
| [SANReN CSIRT](https://csirt.sanren.ac.za/announcements/advisories/) | Official South African academic CSIRT advisories, shown as headlines with links | Public page, polite reads |
| [FireHOL blocklist-ipsets](https://github.com/firehol/blocklist-ipsets) | GitHub mirror of the lists above, used when a maintainer cannot be reached | Each list keeps its maintainer's terms |
| [SANS Internet Storm Center, DShield](https://isc.sans.edu) | Top attacked ports and top attacking networks | Free with attribution, no resale, at most one download an hour |
| [CISA Known Exploited Vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog), via [cisagov/kev-data](https://github.com/cisagov/kev-data) | Vulnerabilities exploited in the wild | US government work, public domain |
| [DB-IP IP to Country Lite](https://db-ip.com), via [@ip-location-db/dbip-country](https://www.npmjs.com/package/@ip-location-db/dbip-country) | IP address to country | CC BY 4.0. IP Geolocation by DB-IP |
| [DB-IP IP to City Lite](https://db-ip.com), via [@ip-location-db/dbip-city-mmdb](https://www.npmjs.com/package/@ip-location-db/dbip-city-mmdb) | IP address to city, for the street map fly in (city level at best) | CC BY 4.0. IP Geolocation by DB-IP |
| [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org), [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Street map tiles and styles | Free with attribution; map data ODbL |
| [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024) | Satellite imagery under the street map | CC BY-NC-SA 4.0, non commercial use with attribution |
| [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen, on AWS Open Data ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)) | Hillshade under the city view | Open data; credit Mapzen and the underlying sources (SRTM, USGS, ETOPO1 and others) |
| [Natural Earth](https://www.naturalearthdata.com) | Country shapes and label points | Public domain |
| NASA Earth Observatory, Black Marble night lights, through the [three-globe](https://github.com/vasturiano/three-globe) example assets | Globe texture, topology and sky | NASA imagery is not copyrighted; three-globe is MIT |

## Software

| Library | Licence |
|---|---|
| Next.js, React | MIT |
| three.js, React Three Fiber, drei, postprocessing, @react-three/postprocessing | MIT |
| three-globe | MIT |
| MapLibre GL JS | BSD 3-Clause |
| deck.gl, luma.gl, math.gl (attack lines, shields and labels in the city view) | MIT |
| edge-tts (pre-renders the South African English narration in the pipeline) | LGPL 3.0 |
| Kokoro 82M voice model, via kokoro-onnx | Apache 2.0 (model), MIT (runtime). Narration is pre-rendered in the data pipeline |
| Qwen2.5 7B Instruct by the Qwen team, Alibaba Cloud (analyst notes, run in the pipeline job) | Apache 2.0 |
| Ollama (local model runtime in the pipeline job) | MIT |
| Azure AI Speech, en-ZA Leah and Luke neural voices (only when the repository owner sets a key) | Microsoft Online Services Terms; free tier, capped below its monthly limit |
| GSAP | GSAP Standard No Charge licence |
| Barlow, Barlow Condensed (via Fontsource) | SIL Open Font License 1.1 |
| DuckDB, Polars, PyArrow, Requests, maxminddb | MIT, MIT, Apache 2.0, Apache 2.0, Apache 2.0 |

No code or assets in this repository come from any employer or client.

## Street level photos

* [Panoramax](https://panoramax.fr): open street level imagery, mostly CC BY-SA 4.0. Each photo shows its contributor and licence. Fetched in the visitor's browser, near the city centre only.
* [Mapillary](https://www.mapillary.com) (optional, off unless `NEXT_PUBLIC_MAPILLARY_TOKEN` holds a free client token): images CC BY-SA 4.0.

## News and official notices

Lerato reads public RSS feeds and keeps only the headline, a short summary, the outlet, the time and the link; the desk always links back to the original report. Sources: Information Regulator (South Africa), SABRIC, South African Government news (gov.za), MyBroadband, TechCentral, ITWeb, BusinessTech, News24 (with a Google News search limited to news24.com as a backup route when its feed host does not answer), BBC News, CISA advisories, BleepingComputer, The Hacker News, The Record and SecurityWeek. Organisations are named only as the source names them.


Planned, switched off until their free accounts exist: abuse.ch URLhaus and ThreatFox (https://abuse.ch) and a honeypot on a free tier cloud VM in Johannesburg (docs/honeypot.md).
