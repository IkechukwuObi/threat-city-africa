/** The labelled headlines for the accuracy scoreboard, copied from pipeline/evals/sa_labels.jsonl. */
export type Label = { title: string; summary: string; outlet: string; origin: string; url: string; sa: boolean };
export const LABELS: Label[] = [
 {
  "title": "Stats SA breached in cyberattack",
  "summary": "",
  "outlet": "BusinessTech",
  "origin": "local",
  "url": "https://businesstech.co.za/news/government/855214/stats-sa-breached-in-cyberattack/",
  "sa": true
 },
 {
  "title": "Hackers demand ransom in Stats SA data breach",
  "summary": "",
  "outlet": "The Citizen",
  "origin": "local",
  "url": "https://citizen.co.za/network-news/lnn/article/hackers-demand-ransom-in-stats-sa-data-breach/",
  "sa": true
 },
 {
  "title": "Durban hospital targeted in ransomware incident",
  "summary": "",
  "outlet": "IOL",
  "origin": "local",
  "url": "https://iol.co.za/ios/2026-05-12-durban-hospital-targeted-in-ransomware-incident/",
  "sa": true
 },
 {
  "title": "Hungry Lion latest victim in concerning rise of cyberattacks",
  "summary": "",
  "outlet": "Daily Maverick",
  "origin": "local",
  "url": "https://www.dailymaverick.co.za/article/2026-08-27-hungry-lion-latest-victim-in-concerning-rise-of-cyberattacks.md",
  "sa": true
 },
 {
  "title": "Gauteng was lucky with latest 38TB data breach, but the luck will run out",
  "summary": "",
  "outlet": "Daily Maverick",
  "origin": "local",
  "url": "https://www.dailymaverick.co.za/article/2026-03-17-gauteng-was-lucky-with-latest-38tb-data-breach-but-the-luck-will-run-out/",
  "sa": true
 },
 {
  "title": "SAWS systems restored amid increasing cyber attacks",
  "summary": "",
  "outlet": "IOL",
  "origin": "local",
  "url": "https://iol.co.za/capetimes/news/2025-02-24-saws-systems-restored-amid-increasing-cyber-attacks/",
  "sa": true
 },
 {
  "title": "SA Home Loans hit by second data breach",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://itweb.co.za/article/sa-home-loans-hit-by-second-data-breach/j5alrvQAXBzvpYQk",
  "sa": true
 },
 {
  "title": "Cell C accuses unauthorised party of data breach",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://itweb.co.za/article/cell-c-accuses-unauthorised-party-of-data-breach/5yONP7ErQneMXWrb",
  "sa": true
 },
 {
  "title": "Lombard Insurance engages SA authorities after data breach",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://www.itweb.co.za/article/lombard-insurance-engages-sa-authorities-after-data-breach/RgeVDMPYZoRqKJN3",
  "sa": true
 },
 {
  "title": "South African Airways hit by cyber attack",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://www.itweb.co.za/article/south-african-airways-hit-by-cyber-attack/wbrpOMg2XzN7DLZn",
  "sa": true
 },
 {
  "title": "Cyber attack rattles real estate firm Pam Golding",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://itweb.co.za/article/cyber-attack-rattles-real-estate-firm-pam-golding/lLn14MmQoLwMJ6Aa",
  "sa": true
 },
 {
  "title": "Mustek brings in forensic experts after cyberattack at Rectron",
  "summary": "",
  "outlet": "Business Day",
  "origin": "local",
  "url": "https://www.businessday.co.za/companies/2026-07-23-mustek-brings-in-forensic-experts-after-cyberattack-at-rectron/",
  "sa": true
 },
 {
  "title": "Sable International suffers sophisticated cyber attack",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://itweb.co.za/article/sable-international-suffers-sophisticated-cyber-attack/lwrKx73YoVmqmg1o",
  "sa": true
 },
 {
  "title": "Cyber criminals target SA's CIPC business registry",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://itweb.co.za/article/cyber-criminals-target-sas-cipc-business-registry/VgZeyqJlN2X7djX9",
  "sa": true
 },
 {
  "title": "Insurer Liberty hit by data breach",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://www.itweb.co.za/article/insurer-liberty-hit-by-data-breach/o1Jr5MxPwrdMKdWL",
  "sa": true
 },
 {
  "title": "Packaging giant Nampak breached by unknown hacker",
  "summary": "",
  "outlet": "Fin24",
  "origin": "local",
  "url": "https://m.fin24.com/fin24/companies/packaging-giant-nampak-breached-by-unknown-hacker-20240326",
  "sa": true
 },
 {
  "title": "Third-party cyber breaches rock SA firms",
  "summary": "",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://www.itweb.co.za/article/third-party-cyber-breaches-rock-sa-firms/KWEBb7yLe1NvmRjO",
  "sa": true
 },
 {
  "title": "Parliament backs Stroom to succeed Tlakula at Info Regulator",
  "summary": "The National Assembly wants Lebogang Stroom to replace Pansy Tlakula as chair of the Information Regulator.",
  "outlet": "TechCentral",
  "origin": "local",
  "url": "https://techcentral.co.za/lebogang-stroom-information-regulator-chair/289484/",
  "sa": true
 },
 {
  "title": "Transnet still hunting for malware’s way in",
  "summary": "Container operations are back at about 85%, but Transnet is investigating how malware got in and how far it spread.",
  "outlet": "ITWeb",
  "origin": "local",
  "url": "https://www.itweb.co.za/article/transnet-still-hunting-for-malwares-way-in/JN1gP7OARR9qjL6m",
  "sa": true
 },
 {
  "title": "AI-powered cyberattacks can be disrupted by Tetris, Breakout",
  "summary": "AI agents conducting security assessments of an AWS environment got sidetracked by video games, spending significant time and resources on them in an experiment trying to determine if such distractions could slow AI-driven cyberattacks. [...]",
  "outlet": "BleepingComputer",
  "origin": "world",
  "url": "https://www.bleepingcomputer.com/news/security/ai-powered-cyberattacks-can-be-disrupted-by-tetris-breakout/",
  "sa": false
 },
 {
  "title": "Mobile Apps Are on the Front Line of Financial Cybercrime",
  "summary": "AI is helping cybercriminals reverse-engineer mobile apps at scale to uncover credentials, API endpoints, and opportunities for fraud. Digital.ai examines the growing threat to financial services applications and why security protections must extend beyond development and into...",
  "outlet": "BleepingComputer",
  "origin": "world",
  "url": "https://www.bleepingcomputer.com/news/security/mobile-apps-are-on-the-front-line-of-financial-cybercrime/",
  "sa": false
 },
 {
  "title": "Ledger Urges Affected Users to Move Funds as Signing Flaw Risks Private Keys in 8 Crypto Apps",
  "summary": "A flaw in Ledger devices can allow an attacker to derive a private key once that key has signed enough transactions, the hardware wallet maker said yesterday. It affects Taproot accounts that sent bitcoin using a Ledger Bitcoin app older than version 2.6.0, as well as 7 other...",
  "outlet": "The Hacker News",
  "origin": "world",
  "url": "https://thehackernews.com/2026/12/ledger-urges-affected-users-to-move.html",
  "sa": false
 },
 {
  "title": "Ryanair and Jet2 hit by data breach on 575,000 passengers",
  "summary": "Ryanair said the data breach was on about 500,000 passengers while Jet2 said 75,000 customers had their \"limited personal data\" impacted",
  "outlet": "BBC News",
  "origin": "world",
  "url": "https://www.bbc.co.uk/news/articles/cwgkl47djn35o?at_medium=RSS&at_campaign=rss",
  "sa": false
 },
 {
  "title": "HashiCorp Confirms HCP Terraform Breach Impacted Customers as Service Remains Offline",
  "summary": "A breach of HashiCorp's HCP Terraform service affected some customers, the IBM-owned company said yesterday. It called them a \"small subset\" and said it has told them directly. HCP Terraform is the company's hosted Terraform service. It has been offline since Wednesday, when the...",
  "outlet": "The Hacker News",
  "origin": "world",
  "url": "https://thehackernews.com/2026/12/hashicorp-confirms-hcp-terraform-breach.html",
  "sa": false
 },
 {
  "title": "NemesIIS Hackers Use ARTEX AI to Hunt for ASP.NET Keys That Could Preserve Post-Patch Access",
  "summary": "Attackers using the ARTEX AI framework searched for machine keys, database credentials, and other secrets on servers they had broken into via the NemesIIS flaw in classic ASP.NET, Microsoft said on Friday. On one server, the first command came about a second after the server...",
  "outlet": "The Hacker News",
  "origin": "world",
  "url": "https://thehackernews.com/2026/12/nemesiis-hackers-use-artex-ai-to-hunt.html",
  "sa": false
 },
 {
  "title": "AI-Assisted Hunting Pushes GitHub Bug Bounty Payouts Near $1 Million",
  "summary": "The code-hosting platform has paid over $967,000 in bug bounty rewards since the beginning of the year. The post AI-Assisted Hunting Pushes GitHub Bug Bounty Payouts Near $1 Million appeared first on SecurityWeek .",
  "outlet": "SecurityWeek",
  "origin": "world",
  "url": "https://www.securityweek.com/ai-assisted-hunting-pushes-github-bug-bounty-payouts-near-1-million/",
  "sa": false
 },
 {
  "title": "Microsoft Details ShadowWraith Windows Backdoor That Compiles and Runs C# in Memory",
  "summary": "Attackers suspected of belonging to Russia's Turla espionage group are using a Windows backdoor called ShadowWraith that compiles and runs C# source code sent by its operators in memory on an infected machine, Microsoft said yesterday. Because the code arrives from the...",
  "outlet": "The Hacker News",
  "origin": "world",
  "url": "https://thehackernews.com/2026/12/microsoft-details-shadowwraith-windows.html",
  "sa": false
 },
 {
  "title": "CISA failed to test cyber tools deployed to nearly 100 federal agencies, DHS watchdog says",
  "summary": "The report focuses on the agency’s Continuous Diagnostics and Mitigation (CDM) program, which provides “continuous monitoring, diagnostic and mitigation tools to strengthen the security posture” of covered federal agencies’ systems and computer networks.",
  "outlet": "The Record",
  "origin": "world",
  "url": "https://therecord.media/cisa-failed-to-test-cyber-tools-deployed-to-100-federal-agencies",
  "sa": false
 },
 {
  "title": "Cyberattack on investment giant Principal bars millions from accessing retirement accounts",
  "summary": "After pulling its customer-facing systems offline on December 3, Principal has spent more than a week trying to restore them.",
  "outlet": "The Record",
  "origin": "world",
  "url": "https://therecord.media/principal-investments-cyberattack-disruption-for-customers",
  "sa": false
 },
 {
  "title": "Harry, Meghan and ex-PMs' passports appear to have been exposed in breach",
  "summary": "The security researcher at the centre of the breach says he exposed flaws in six countries' immigration systems allowing him to access millions of passports and visas.",
  "outlet": "BBC News",
  "origin": "world",
  "url": "https://www.bbc.co.uk/news/articles/c3n0lvylpgevo?at_medium=RSS&at_campaign=rss",
  "sa": false
 },
 {
  "title": "Ryanair data breach at payment provider impacts 500,000 passengers",
  "summary": "Irish airline Ryanair has disclosed that a data breach at its third-party payment service provider, APEXX, exposed the personal information of approximately 500,000 passengers. [...]",
  "outlet": "BleepingComputer",
  "origin": "world",
  "url": "https://www.bleepingcomputer.com/news/security/ryanair-data-breach-at-payment-provider-impacts-500-000-passengers/",
  "sa": false
 }
];
export const LABELLED_BY = "First labels set by Claude from each story's headline and outlet; open for review.";
