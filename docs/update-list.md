# Threat City Africa: agreed update list

Source: the audit of 16 Dec 2026 and the debate with Martin. Status as of 16 Dec 2026, 13:50 SAST.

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
9. **Header split (16 Dec):** cases and news refresh time shown apart from the attack data time; the LIVE badge follows the 15 minute refresh.
10. **Supabase phase two live (16 Dec, 13:45 SAST):** the attack refresh runs on Supabase at :07, :22, :37 and :52. It reads all six attack lists (blocklist.de SSH, login, web and mail, Emerging Threats, abuse.ch Feodo), SANS ISC DShield (hourly, as SANS asks) and CISA KEV, places every address with DB-IP Lite inside Postgres (355,800 country ranges, 20,036 South African province ranges), and rebuilds the attack findings, their analysis, the attack cases and Lindela's record. First run: 21,748 addresses, 100 percent located, 151 countries, 107 South African.
11. **Wording:** "simulated" is gone from the site, the meta description, the guide and the README. The desk says what it is: a live, AI run SOC on real South African and global threat intelligence, which analyses public feeds and news, not a client's own network.
12. **Shift label** follows the clock in Johannesburg, and the shift handover is rewritten every refresh.
13. **Tab icon:** a clear Threat City Africa shield with the skyline, readable at 16 pixels.
14. **Sources:** the full source list and Lindela's health cases moved to the private admin page; the desk keeps one live line ("X of Y feeds healthy") that turns red when a feed fails and links to admin.
15. **Alert colours:** one severity scale everywhere: critical red, high orange, medium yellow, low teal. City shots are coloured by severity, and a flaw that got through is always red. Idle building rings are neutral, not blue.
16. **Freezing alerts:** two causes fixed. The briefing loop did not restart when the desk stopped leading it, and a browser that never reports the end of speech stalled the loop; both now move on.
17. **City camera:** a slow continuous tour over greater Johannesburg (CBD, Rosebank, Sandton, Midrand, Fourways, Muldersdrift, Randburg, Soweto, Kempton Park). Hotspots (critical, high, or got through) pull the camera in and it lingers before the tour carries on.
18. **Consistency check on every refresh (16 Dec):** Lindela reads every agent line back against the case and finding data on both Supabase refreshes: the SOC Lead's line, the open count, the shift handover, every case brief, the headlines, each case's severity, Buza's tile, the South African count, and each panel's age (35 minutes at most). A line that disagrees is held back, a health case opens, and the desk shows a warning; the case closes once the line matches. The same file runs in the site, so the page checks itself too. 15 tests, including the SOC Lead bug and the stuck Buza tile.
19. **SOC Lead line fixed:** it was read from the old pipeline's running order, so it stayed quiet while two high cases were open. It is now built from the live cases.
20. **Fact-checked by Buza:** the tile was stuck because the Supabase refresh saved the held count under another name and counted findings (fixed at 20). It now counts every individual check on the findings on the desk (three per finding) and the checks run today. Exploited flaws and breaches get real checks of their own, and the tile's explanation lists the checks that actually run.
21. **Case briefs, newsroom style:** every case now opens with a two or three sentence brief from Izwi: what is happening and why it matters, who it touches (the South African angle when the data has one), the case status and score, then the next step. Built only from the finding's own fields, and checked by the consistency check.
22. **South African alerts by town:** DB-IP's town for every South African range (32,517 ranges, 767 towns) is in the database. South African traffic in the city view spreads over each town with three or more listed addresses, labelled "approximate, ISP location". Towns in Johannesburg land where they are; towns elsewhere come in from the city's edge on their side.
23. **Live event feed:** shows when each finding was last confirmed on its feed, with when it first came onto the desk; breaches read "Reported breach"; the news ticker reads the Supabase news refresh.
24. **City view layout:** the briefing and the SOC desk share one column on the right, so they stack and never overlap. The alert list folds into a small "Alerts" button.
25. **Motion switch:** with the device's reduce-motion setting on, the city was holding still on purpose (no camera tour, alerts not moving). The city now says so on screen, with a switch to turn motion on that is remembered.
26. **Izwi's hover guide:** she explains each part the first time it is pointed at, then stays quiet; a small (i) on the part replays her explanation. A Mute button is remembered between visits. Free voices only.
27. **Every agent runs on Supabase (16 Dec):** all 14 agents now have work on each 15 minute refresh. Attack refresh: Vuna (pulls the lists, DShield and KEV), Tolk (raw rows into one record per address), Ndawo (DB-IP), Dumo (baselines), Lwazi (behaviour), Khetha (scores), Khaya (South African addresses and towns), Lungisa (playbooks), Gcina (attack cases), Buza (checks), Izwi (briefs and the SOC Lead line), Qiniso (the consistency check) and Lindela (source health). News refresh: Indaba (20 feeds), Gcina (breach cases), Qiniso and Lindela. Still on the laptop pipeline: the AI write-ups, the pre-rendered voice clips, the on-air running order, the change log and the scoreboard.
28. **Agent supervisor:** every agent writes a heartbeat on every run (started, finished, items, errors) to a locked agent_runs table, and a failed refresh writes its own error row. The supervisor runs on its own pg_cron schedule (4, 19, 34 and 49 minutes past), apart from the refreshes, so it catches a refresh that never ran. It flags an agent that is late (two missed runs), never ran, produced nothing or hit errors, opens a health case for Lindela and closes it when the agent is back. Three days of heartbeats are kept. 6 tests.
29. **Agent status:** the admin page shows a status strip for every agent and where the voices come from; the desk shows the supervisor's one line, red if an agent needs attention or the supervisor itself stops checking in.
30. **CodeRabbit:** review settings in .coderabbit.yaml (assertive, security instructions for the Supabase functions, the consistency check, the supervisor and the admin page; generated data, audio, reference files and vendored code left out). A base branch, review-base-2026-12-15, holds the repo as it was before today, so a pull request from main into it shows all of today's changes for review. Waiting on Martin to install the CodeRabbit GitHub App.
31. **Advisories for organisations (16 Dec):** every case now carries an advisory built only from source data. Exploited flaws: NVD's affected versions (for example "versions before 12.9.0" for ONLYOFFICE Workspace), the vendor's fix links, CISA's required action and deadline, and a backup check when CISA links the flaw to ransomware. Attack lists: the list itself with its link and count, and the exact setting that stops the behaviour (sshd_config, lockout after 5 failed sign-ins, the OWASP Core Rule Set, SMTP AUTH on port 587). Breaches: who is named, the report link, Have I Been Pwned domain search, POPIA section 22. NVD look-ups are cached for a day.
32. **Verifier rule for advice:** the consistency check rejects any recommendation that is vague or internal (asset inventory, best practices, stay vigilant) or names no version, number, CVE, link, date or setting, and such a step is held back. 2 tests.
33. **Izwi's priority:** a case being read aloud is never interrupted by hover. Hover explanations are skipped while a case plays, each part is explained once per browser session and again only after 30 minutes, and the (i) replays on demand.
34. **ElevenLabs is the primary voice:** the key is a Supabase secret (checked by name only). A voice step runs on its own schedule (10, 25, 40 and 55 past) and voices the SOC Lead line, every line of the open critical and high cases and every case brief in each agent's ElevenLabs voice (eleven_flash_v2_5). Each line is saved once in a public audio bucket, so it is never paid for twice. Characters are logged per run with today's and this month's totals, under a daily cap of 20,000 characters (the ELEVENLABS_DAILY_CHARS secret changes it). If ElevenLabs fails or the cap is reached, the site plays the free pre-rendered clips or the browser's South African voice. Test: the ONLYOFFICE brief (431 characters) was voiced, saved and replayed from the cache with no second charge. Admin shows the voice source and usage; the supervisor watches the step.
35. **Hover guide in ElevenLabs:** the voice step reads Izwi's guide lines from the site's own source (a test keeps the two identical) and voices them once in her ElevenLabs voice; after that they replay from the saved copies.
36. **CodeRabbit review:** pull request 7 shows all of 16 December's changes against the repo as it was the night before, for CodeRabbit to review. It is review only and will not be merged.

## Open

- **GitHub Actions:** disabled at account level; a GitHub Support ticket is needed. The Supabase refresh no longer depends on it.
- **BusinessTech** refuses Supabase's servers; its Google News route is rate limited at times.
- **DShield top ports:** the SANS ports endpoint returns no rows to the refresh (it did the same for the Python pipeline); the DShield block list works.
- **Still from the Python pipeline only:** the on-air running order (desk.json), the change log and the scoreboard. They are not refreshed on Supabase yet.
- **City view not checked on screen by Claude:** the cloud browser here has no WebGL, so the 3D city (camera tour, layout, town alerts) needs Martin's eyes or a connected Chrome.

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
