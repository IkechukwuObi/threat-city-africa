# The Johannesburg honeypot (planned, switched off)

The honeypot is the desk's live South African heartbeat. News and advisories say what happened;
the sensor shows who is probing South African address space right now. It stays switched off
until the owner opens a free tier cloud account. Nothing here signs up for anything.

## What it needs

1. A free tier cloud VM in a Johannesburg region. Check the provider's free tier terms when you
   sign up, including which region the free resources are in.
2. A low interaction sensor such as Cowrie (SSH and Telnet), listening on public ports, with the
   real SSH on a non standard port behind a key.
3. A small job on the VM that writes a summary file every 15 minutes: source address, port,
   attempts, first and last seen. No payloads and no passwords from attackers are published.
4. The summary's URL in the `HONEYPOT_SUMMARY_URL` secret, then `ENABLED = True` in
   `pipeline/threatcity/feeds/honeypot.py`.

## How it joins a case

Khetha matches honeypot hits against the product named in a news report or a CISA KEV entry.
A news report alone stays at Low. A news report plus hits on the same product plus a KEV entry
is corroborated, so the case can move to Investigating and on to a recommended response, which
still needs the human analyst's sign off.

## Cost

Zero on a free tier. Lindela, the pipeline health analyst, lists it as planned until it answers.
