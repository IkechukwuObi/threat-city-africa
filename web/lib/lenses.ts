/**
 * Sector lenses for the city view. The default view is for everyone; a lens keeps only the items
 * whose own words or product match the sector. Nothing is added: a lens with little in tonight's
 * feeds says so. To add a sector, add one entry here.
 */
export type Lens = {
  id: string;
  name: string;
  /** Words in a headline, a flaw or a finding that make it relevant to this sector. */
  match: RegExp;
  /** Said under the list, plainly, so nobody reads more into the lens than the data holds. */
  note: string;
};

export const LENSES: Lens[] = [
  {
    id: "banks",
    name: "Banks",
    match: /\b(banks?|banking|sabric|cards?|card fraud|payments?|fintech|financial|finance|atm|sim swap|insurer\w*|absa|capitec|fnb|first national bank|nedbank|standard bank|investec|tymebank|discovery bank|african bank|phishing|fraud\w*|scam\w*|identity theft|money|crypto\w*|wallet)\b/i,
    note: "Bank related headlines, SABRIC and fraud news, and flaws in software banks run. No feed of phishing sites that pretend to be South African banks is switched on yet, so none are shown.",
  },
  {
    id: "municipalities",
    name: "Municipalities",
    match: /\b(municipal\w*|council\w*|city of|metro\w*|ethekwini|tshwane|ekurhuleni|city power|eskom|electricity|power grid|power station|water|government|department|ministry|public sector|state department|transnet|prasa|ports?|outage|offline|ransomware|service delivery|information regulator)\b/i,
    note: "Government, utility and public service headlines, ransomware and outages, and flaws in software councils run. Only outages a source reported are shown.",
  },
];
