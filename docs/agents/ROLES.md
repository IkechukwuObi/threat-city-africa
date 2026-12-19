# Threat City role cards

Version: 2026-12-19.1. Every agent reads MISSION.md first, then its own card. Generated from web/lib/agents.ts (PLAN); a test keeps the two in step.

## Vuna: Collects threat intelligence

- Does: attack-refresh: pulls the six attack lists, SANS ISC DShield and CISA KEV
- Feeds: Pieter (raw rows to map)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Pieter: Maps data to a common schema

- Does: attack-refresh: turns raw list rows into one record per address
- Feeds: Ndawo, Dumo, Lwazi (one record per address)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Ndawo: Adds geolocation and context

- Does: attack-refresh: places every address with DB-IP Lite
- Feeds: Khaya and the map (places)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Dumo: Statistical spike detection

- Does: attack-refresh: scores each finding against its baseline
- Feeds: Khetha (spike scores)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Lwazi: Behavioural analytics

- Does: attack-refresh: profiles the addresses behind each finding
- Feeds: Khetha and the case story (behaviour profile)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Khetha: Scores and ranks risk

- Does: attack-refresh: scores and ranks the findings
- Feeds: Gcina (ranked findings and severity)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Khaya: Hunts South African address space

- Does: attack-refresh: counts South African addresses and their towns
- Feeds: Gcina and the South Africa panel (towns and counts)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Johan: Recommends containment

- Does: attack-refresh: attaches a playbook to each open case
- Feeds: the case and the business line (playbook)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Indaba: Scouts the news and advisories

- Does: desk-refresh: reads 20 news and advisory feeds
- Feeds: Gcina, Buza and the headlines (news and advisories)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Gcina: Opens and tracks cases

- Does: attack-refresh: opens, moves and closes attack cases
- Does: desk-refresh: opens, moves and closes breach cases
- Feeds: Izwi, the handover and the human lane (cases)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Buza: Challenges every finding before it publishes

- Does: attack-refresh: checks each finding against its feed
- Feeds: Gcina and Izwi (pass, cap or hold on each finding)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Izwi: Presents the briefing

- Does: attack-refresh: writes the case briefs and the SOC Lead line
- Does: voice-render: checks every agent has its own open source voice and publishes the voice list
- Feeds: the desk and the voices (briefs, SOC Lead line)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Sarah: Verifies every line against the sources

- Does: attack-refresh: runs the consistency check on every agent line
- Does: desk-refresh: runs the consistency check on every agent line
- Feeds: Lindela and Siza (lines that disagree with the data)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Lindela: Pipeline health analyst

- Does: attack-refresh: checks the attack sources and opens health cases
- Does: desk-refresh: checks the news sources and opens health cases
- Feeds: Siza and the health strip (health cases)
- Reads: MISSION.md, this card, CODEMAP.md and the files it uses

## Siza: Technical help desk

- Does: helpdesk: checks pulls, schedules, data and feeds every 15 minutes and fixes what is safe to fix
- Feeds: Ike (Fixed, Found, Predicted, Needs your yes)
- Reads: full code (technical agent)

## Bug hunters

- Does: hunts real defects end to end (empty files, totals that do not add up, agent lines that name details their record does not hold, pages down).
- Feeds: Siza's registry and the standup.
- Reads: full code (technical agent).
