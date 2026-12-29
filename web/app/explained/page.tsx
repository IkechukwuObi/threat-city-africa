import type { Metadata } from 'next';
import { HearPage, Listen } from '@/components/ExplainListen';

export const metadata: Metadata = {
  title: 'Threat City explained, for executives',
  description:
    'What Threat City is, where its data comes from, how its agents work, what is machine learning and what is not, and why it is being built in South Africa.',
};

/**
 * The executive explainer. Every claim here describes what runs today, read from the code; anything
 * not built yet is under "Coming next" and says so.
 */
export default function Explained() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/">Back to the SOC desk</a>
        <p className="explain-kicker">Threat City, explained</p>
        <h1>An agentic security operations centre, built in South Africa, running on real data</h1>
        <HearPage />
        <p className="explain-lead" id="ex-top">
          Threat City is a working security operations centre (SOC) run by software agents. Every 15 minutes it pulls public
          threat feeds and South African and world security news, turns them into findings, opens and tracks cases, checks its
          own work, and briefs a human analyst who makes the final call. It analyses public intelligence, not a client&apos;s own
          network.
        </p>
      </header>

      <section id="ex-short">
        <h2>The short version <Listen id="short" /></h2>
        <ul className="explain-points">
          <li><b>What it does:</b> watches the threat landscape the way a 24 hour SOC desk would, and says in plain words what matters, to whom, and what to do.</li>
          <li><b>Who decides:</b> agents do the legwork. A human analyst gives the final yes on containment for critical and high cases, anything that would take down a business system, and closing a case as a false positive. Low risk cases (medium or low, where the only advice is to block a public blocklist or patch a product, and every check passed) the agents settle themselves, logged with their reasons, and the analyst can undo any of them.</li>
          <li><b>What it runs on:</b> public feeds only, each one named and linked on the site. Nothing is invented to fill a screen.</li>
          <li><b>Running since:</b> 12 October 2026, refreshing every 15 minutes.</li>
        </ul>
      </section>

      <section id="ex-data">
        <h2>Where the data comes from <Listen id="data" /></h2>
        <p>Every number on the site traces back to one of these sources. Each card and case links to its source.</p>
        <div className="explain-grid">
          <div>
            <h3>Attack data and exploited flaws</h3>
            <p>Open blocklists from blocklist.de (SSH, login, web, mail and other attack lists), the SANS ISC DShield list of the busiest scanning ranges, the CISA catalogue of flaws attackers are exploiting now, and the NIST National Vulnerability Database for affected versions. Addresses are placed on the map with DB-IP Lite.</p>
          </div>
          <div>
            <h3>South African news and official sources</h3>
            <p>ITWeb, MyBroadband, TechCentral, BusinessTech, News24, Daily Maverick, Moneyweb and TimesLIVE, plus SANReN CSIRT, SABRIC, the Information Regulator and SA Government.</p>
          </div>
          <div>
            <h3>World news and advisories</h3>
            <p>CISA advisories, BleepingComputer, The Hacker News, The Record, SecurityWeek, BBC News, DataBreaches.net and Have I Been Pwned.</p>
          </div>
          <div>
            <h3>Planned, switched off for now</h3>
            <p>A honeypot in Johannesburg, and the abuse.ch URLhaus and ThreatFox feeds. They are listed so it is clear they are not feeding anything yet.</p>
          </div>
        </div>
      </section>

      <section id="ex-honest">
        <h2>How honest the data is <Listen id="honest" /></h2>
        <ul className="explain-points">
          <li><b>Addresses, not victims:</b> a blocklist names addresses that misbehaved. The map shows where those addresses are registered, not who was attacked. The site says this wherever it draws one.</li>
          <li><b>Location is approximate:</b> DB-IP places an address by its internet provider. Inside South Africa, province is the finest level the data supports, and towns are marked approximate.</li>
          <li><b>News is the slow lane:</b> a headline adds context to a call and to the challenge step, and never wakes anyone on its own. A headline is pinned to a city only when the story itself names a place there.</li>
          <li><b>Checked before it publishes:</b> one agent challenges every finding against its feed, and another checks every agent line against the facts it came from. Findings that fail are held back or have their score capped, and the site shows how many.</li>
          <li><b>Checked after it publishes:</b> a help desk agent runs every 15 minutes. It re-runs late jobs, and it flags real defects: empty files, totals that do not add up, stories filed under the wrong heading, and desk lines that name a CVE, place or number their source does not hold.</li>
          <li><b>Measured:</b> the scoreboard reports precision and recall against labelled findings, misses and false alarms included.</li>
        </ul>
      </section>

      <section id="ex-works">
        <h2>How it works, without the jargon <Listen id="works" /></h2>
        <ol className="explain-steps">
          <li><b>Collect:</b> every 15 minutes, scheduled jobs in the database pull each feed. One agent collects the attack lists, another reads the news and advisory feeds.</li>
          <li><b>Clean and standardise:</b> raw rows from different lists are turned into one record per address, in one common format. This is the data engineering layer: raw data in, one consistent shape out.</li>
          <li><b>Enrich:</b> each address gets a location and context, and each story is tagged as South African or not, and by topic.</li>
          <li><b>Analyse:</b> a spike detector compares each source against its own recent baseline. A behaviour step profiles the addresses behind each finding, for example how many appear on more than one attack list, which is the pattern of automated tooling. A risk step scores and ranks every finding.</li>
          <li><b>Act:</b> a case manager opens, moves and closes cases, with an owner, a stage and a service level. A response agent attaches a containment playbook. Every closed case is kept, with how long it was open and why it closed.</li>
          <li><b>Check:</b> findings are challenged, lines are verified against sources, and pipeline health is watched by its own agent.</li>
          <li><b>Brief:</b> the SOC lead agent writes the briefing, and each agent reads its own lines in its own open source voice.</li>
        </ol>
      </section>

      <section id="ex-ml">
        <h2>What is machine learning, and what is not <Listen id="ml" /></h2>
        <p>Buzzwords hide a lot. This is exactly what runs today.</p>
        <div className="explain-table" role="table" aria-label="Methods">
          <div role="row" className="explain-row head"><span role="columnheader">Part</span><span role="columnheader">Method</span><span role="columnheader">Machine learning?</span></div>
          <div role="row" className="explain-row"><span>Spike detection</span><span>Statistics: a robust z score of each source against the median and spread of its recent refreshes</span><span>No</span></div>
          <div role="row" className="explain-row"><span>Behaviour analytics</span><span>Profiles of the addresses behind each finding, such as overlap across attack lists</span><span>No</span></div>
          <div role="row" className="explain-row"><span>Risk scoring and ranking</span><span>Clear, weighted rules, so every score can be explained</span><span>No</span></div>
          <div role="row" className="explain-row"><span>South African story detection and headline ranking</span><span>Rules on the source and the words in the story</span><span>No</span></div>
          <div role="row" className="explain-row"><span>Agent lines on the desk</span><span>Written by the agents&apos; code from the facts, then verified line by line</span><span>No</span></div>
          <div role="row" className="explain-row"><span>Case notes</span><span>Drafted by an open language model (gpt-oss 120B, on Groq) from each case&apos;s own facts. Every line is checked against those facts, and a line that adds a number, a name or a claim is refused</span><span>Yes, an open model, fact checked</span></div>
          <div role="row" className="explain-row"><span>Fact checks and the bug hunt</span><span>Deterministic checks against the source records</span><span>No</span></div>
          <div role="row" className="explain-row"><span>The voice</span><span>Kokoro 82M, an open source neural text to speech model, one voice per agent, run in the visitor&apos;s browser</span><span>Yes, an open source model</span></div>
        </div>
        <p>
          That is a deliberate choice. In a SOC, a call has to be explainable and repeatable. Rules and statistics give the same answer for the
          same data and can show their working. Machine learning earns its place where it beats that, and it will be added where it does, with its
          results measured on the same scoreboard.
        </p>
      </section>

      <section id="ex-agents">
        <h2>The agents <Listen id="agents" /></h2>
        <p>
          Each agent is a named piece of software with one job, its own heartbeat and its own error count. A supervisor notices any agent that is late,
          produces nothing or fails, and opens a health case. The human analyst is Martin.
        </p>
        <ul className="explain-points cols">
          <li><b>Sipho:</b> collects the attack feeds</li>
          <li><b>Pieter:</b> maps raw rows to one schema</li>
          <li><b>Riaan:</b> adds location and context</li>
          <li><b>Craig:</b> statistical spike detection</li>
          <li><b>Michelle:</b> behaviour analytics</li>
          <li><b>Kagiso:</b> scores and ranks risk</li>
          <li><b>Bongani:</b> hunts South African address space</li>
          <li><b>Johan:</b> recommends containment</li>
          <li><b>Lerato:</b> reads the news and advisories</li>
          <li><b>Zanele:</b> opens and tracks cases</li>
          <li><b>Mandla:</b> challenges every finding</li>
          <li><b>Sarah:</b> verifies every line</li>
          <li><b>Thandi:</b> presents the briefing</li>
          <li><b>Tumelo:</b> watches pipeline health</li>
          <li><b>Themba:</b> technical help desk and bug hunt</li>
        </ul>
      </section>

      <section id="ex-sa">
        <h2>Why build it in South Africa <Listen id="sa" /></h2>
        <ul className="explain-points">
          <li><b>Our threats, our context:</b> global tools rank global news. South African organisations need a desk that reads ITWeb, SABRIC and the Information Regulator first, and knows that a Transnet outage matters here.</li>
          <li><b>Skills that stay here:</b> security engineering, data engineering and applied AI, built by a South African engineer, show that this work can be designed and run from here rather than bought in.</li>
          <li><b>Data residency:</b> the pilot is hosted in London. Production is planned for a South African data centre, so client data stays in the country under POPIA.</li>
          <li><b>Cost:</b> a desk that does the legwork lets a small team cover the night shift, which is where many South African organisations are thinnest.</li>
        </ul>
      </section>

      <section id="ex-future">
        <h2>Where the agentic SOC is going <Listen id="future" /></h2>
        <p>
          Today&apos;s SOC drowns in alerts and hands people raw data. The agentic SOC flips that: agents collect, connect and check, and people decide.
          Threat City already shows the pieces working together on real data. These are next, and are not live yet:
        </p>
        <ul className="explain-points">
          <li><b>A voice that calls a person:</b> the analyst agent phones the on-call engineer for a real emergency, after a skeptic check, instead of sending another alert.</li>
          <li><b>Rand saved:</b> showing what each quiet street and each blocked list saves an organisation.</li>
          <li><b>Language models across every agent:</b> today they draft the case notes. Next, each agent speaks in its own words, with every line still checked against its source before anyone sees it.</li>
          <li><b>Client telemetry:</b> the same desk reading an organisation&apos;s own logs, alongside public intelligence.</li>
        </ul>
      </section>

      <footer className="explain-foot">
        <p>
          Built and run by Martin Obi, cybersecurity engineer, Johannesburg. <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a>.
        </p>
        <p><a href="/">Open the live SOC desk</a></p>
      </footer>
    </main>
  );
}
