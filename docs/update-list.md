# Threat City Africa: agreed update list

Source: the audit of 16 Dec 2026 and the debate with Martin. Status as of 16 Dec 2026, 13:30 SAST.

## Done

1. **Cases move on decisions, not a clock.** Cases move and close on evidence rules (rules "evidence-1") or on agent and human decisions. Martin signs off on the private admin page (Approve, Send back, Close, with a reason) and the next refresh applies it.
2. **New data sources added and checked.** Each source's live status shows in the Sources and pipeline health panel on the desk.
3. **Pipeline health analyst.** Lindela watches every feed and the refresh, and opens a health case (HC-) when a source fails, goes quiet or the refresh stops. She closes it with a reason when the source answers again.
4. **Breaking breach news reaches the SOC desk.** Breach headlines become cases with source links and a summary, deduplicated across outlets. A South African breach leads the headlines. A global one opens a case when two or more outlets carry it, an official notice confirms it, or Have I Been Pwned lists a million accounts or more. Vulnerability stories are kept out.
   - 20 news and advisory sources now feed the desk, 24 sources in total:
   - South African publications: ITWeb, MyBroadband, TechCentral, News24 (via Google News), BusinessTech, Daily Maverick, Moneyweb, TimesLIVE
   - South African official: Information Regulator, SABRIC, SANReN CSIRT, SA Government
   - Global: BleepingComputer, The Record, SecurityWeek, The Hacker News, BBC News, CISA advisories, DataBreaches.net, Have I Been Pwned
5. **Intro layout fixed.** The desk no longer shows jumbled behind the intro city view; the intro shows only the city and the headline.
6. **City alerts land on the real location.** Foreign traffic lands at the city edge facing its source country, South African events land at their real coordinates, and only a building that runs the affected product is hit.
7. **Supabase phase one live (16 Dec, 13:16 SAST).** A Supabase Edge Function runs every 15 minutes on the free tier from pg_cron: news, advisories, breach cases, case decisions and Lindela. First runs: 19 of 20 feeds answering, 4 breach cases opened, News24 answering for the first time. See docs/RUNNING_ON_SUPABASE.md.
8. **Human approval gates are real.** The admin page writes decisions to the case_decisions table, owner only.

## Open

- **Header split (done 16 Dec, 770ce35):** cases and news refresh time shown apart from the attack data time; checking the production deploy.
- **Supabase phase two (in progress):** attack feeds (blocklist.de, Emerging Threats, Feodo, DShield, CISA KEV) and the DB-IP lookups move into the Supabase refresh, so attack data is fresh every 15 minutes too.
- **City alerts bunch in central Johannesburg:** spread them where events really are, without faking precision. IP geolocation gives a province at best for South African addresses, so the honest options are an approximate spread inside the area, labelled as approximate, or placement by a real known location (the victim organisation or the sensor). Martin decides before anything invents a location.
- **Alert colours:** alerts look mostly blue with a few reds; check the severity colours (critical, high, medium, low) map properly and fix.
- **Alerts sometimes freeze:** investigate and fix.
- **City view camera:** drift gently over Johannesburg instead of sitting still, and fly to a hotspot when one is active.

- **GitHub Actions:** disabled at account level; a GitHub Support ticket is needed to turn it back on.
- **BusinessTech** refuses Supabase's servers; its Google News route is rate limited at times.
- **Small fixes:** remove the "refresh has stopped" line once Supabase runs; label breach items in the live event feed as Reported breach, not Advisory.

## Proposed in the audit, not agreed yet

- Move the never ending country findings (US, China, Germany) to a separate standing watch list
- Recalibrate severity, or show one real dated Sev 1 case end to end
- Delete the dead globe code (about 3,000 lines, 6 libraries, 3 unused packages) and merge the three case histories into one
- Remove the banned word flagged in SocDesk.tsx (done: scripts/check_words.py now enforces it)
- Decide on ElevenLabs (paid) against the free to run rule; build Martin narration
- Trim fonts to one family; drop the duplicated fallback theme CSS
- Batch commits to avoid the Vercel deploy cap
- Check that the Esri key is restricted to the domain
- CaseFlow: one account takeover case in the same queue, labelled scenario
