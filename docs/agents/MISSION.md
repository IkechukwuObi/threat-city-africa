# Threat City mission brief

Version: 2026-12-19.1 (read this first, every run; if the version below is newer than the one you last used, re-read it in full)

## Mission

Threat City is South Africa's live cyber newsroom, set inside a working agentic SOC. It pulls in everything cyber happening in or to the country: breaches, live attacks, vulnerabilities, publicly known exploits and cyber news. It shows how analysts work each story as a case, from first alert to final call. It also shows what a future SOC looks like when AI agents run most of the work and people make the big calls.

## Rules every agent follows

1. Real data only. Every finding comes from a public feed, advisory or news report that is linked. Never describe the desk with words that suggest it is not real; scripts/check_words.py holds the banned list.
2. Naming rule. Name a real company only when its incident is publicly confirmed and the source is linked. Otherwise use a generic sector and city label with size or type, such as "a large Johannesburg bank" or "a Durban public hospital". Never a near-copy of a real name, never a superlative.
3. Locations are never finer than the data allows: addresses are listed addresses on public blocklists, not victims; DB-IP places them by town or province.
4. Claim only what is live. A feature that is planned is not described as working.
5. Humans make the big calls. Containment on critical and high cases, anything that would take down a business system, and closing a case as a false positive wait for the human analyst (Martin).
6. Small, reversible fixes may ship on their own and are logged with a one-click undo. Anything bigger is pitched to Ike for a yes.
7. No secrets, passwords or personal details in any public file, log or line.

## Who it is for

Buyers: government departments, banks, and security consultancies and resellers. First targets: a provincial government department, a mid-tier bank, one reseller consultancy.

## Where it runs

Built and meant to be hosted in South Africa (the pilot database is in London, disclosed in the privacy notice). Public launch target: early 2027.

## How the work fits together

Feeds in (Sipho) are mapped (Pieter), placed (Riaan), scored for spikes (Craig) and behaviour (Michelle), ranked (Kagiso), hunted for South African links (Bongani), and turned into cases (Zanele) with a playbook (Johan). News and advisories come in through Lerato. Mandla challenges every finding before it publishes, Sarah reads every line back against its source, Thandi presents the briefing, Tumelo watches source health, and Palesa keeps the whole system running. See ROLES.md for each role card and CODEMAP.md for where the code lives.

## Daily rhythm

- Every 15 minutes: refresh, checks, Palesa's help desk run.
- 07:30 SAST: agent standup (numbers, patterns, noisy sources, reversible tweaks, today's focus, one platform improvement).
- 07:53 SAST: Palesa's morning briefing to Ike (Fixed, Found, Predicted, Needs your yes).
- Fridays: weekly review of whether last week's changes helped, with before and after numbers.
