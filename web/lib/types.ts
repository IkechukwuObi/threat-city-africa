export type Country = {
  iso2: string;
  name: string;
  lat: number;
  lng: number;
  continent: string;
  sources: number;
  attacks: number;
};

export type Arc = {
  iso2: string;
  name: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  attacks: number;
  sources: number;
  /** Leading behaviour from this country (pipeline finding category). */
  category?: string;
};

export type Latest = {
  generated_at: string;
  data_mode: "live" | "sample";
  viewpoint: { name: string; lat: number; lng: number };
  totals: {
    sources: number;
    attacks: number;
    countries: number;
    located_pct: number;
    africa_sources: number;
    africa_attacks: number;
    za_sources: number;
    za_attacks: number;
  };
  countries: Country[];
  africa: Country[];
  arcs: Arc[];
  categories: { category: string; sources: number; technique: string }[];
  dshield_subnets: {
    network: string;
    attacks: number;
    name: string;
    country: string;
  }[];
  top_sources: {
    src_ip: string;
    src_country: string;
    src_country_name: string;
    count: number;
    severity_id: number;
  }[];
  top_ports: { port: number; records: number; sources: number }[];
  layers: { bronze: number; silver: number; gold: number };
  feeds: {
    id: string;
    name: string;
    url: string;
    rows: number | null;
    mode?: string;
    version?: string;
    via?: string;
  }[];
};

export type Kev = {
  catalog_version: string | null;
  count: number;
  added_30d: number;
  ransomware_known: number;
  top_vendors_30d: { vendor: string; n: number }[];
  latest: {
    cve: string;
    vendor: string;
    product: string;
    title: string;
    date_added: string;
    due_date: string;
    ransomware: boolean;
  }[];
};

export type History = {
  hours: string[];
  series: Record<string, number[]>;
  data_mode: string;
};

export type Severity = "critical" | "high" | "medium";

export type ThreatEvent = {
  id: string;
  kind: "wave" | "home" | "network" | "exploited" | "breach";
  /** "fraud": a fraud and corruption story, its own lane, not a cyber incident. */
  lane?: "fraud";
  score: number;
  severity: Severity;
  title: string;
  detail: string;
  category: string;
  technique: string;
  country: string | null;
  iso2: string | null;
  lat: number | null;
  lng: number | null;
  global: boolean;
  metric: number | null;
  cve?: string;
  /** Most common city behind the event's IPs, when they resolve. */
  city?: string | null;
  region?: string | null;
  /** Share of the event's IPs (or address ranges) in that city, 0 to 1. */
  city_share?: number | null;
  precision?: "city" | "province" | "country" | "global";
  /** South African findings: every town DB-IP places at least three listed addresses in (approximate, ISP location). */
  towns?: { town: string; province: string; lat: number; lng: number; n: number }[];
  source_name: string;
  source_url: string;
  observed_at: string;
  /** When the desk first saw this finding. */
  first_seen?: string;
  /** Not in the previous published run. */
  new?: boolean;
  analysis?: Analysis;
  /** Mandla's verdict: every finding is challenged against a checklist before it publishes. */
  checks?: {
    by: string;
    verdict: "pass" | "capped" | "held";
    passed: number;
    total: number;
    sources: string[];
  };
  /** The kind of evidence it rests on: threat feed, sensor network or official advisory. */
  evidence?: string;
  /** A critical finding with one source behind it, capped at high. */
  single_source?: boolean;
};

export type Events = {
  generated_at: string;
  headline: string[];
  events: ThreatEvent[];
};

export interface AgentSignal {
  agent: string;
  finding: string;
}

/** What the analyst agents wrote for an event. */
export interface Analysis {
  signals: AgentSignal[];
  trend: "spike" | "rising" | "steady" | "falling" | null;
  z: number | null;
  assessment: string;
  confidence: "high" | "medium" | "low";
  action: string;
  lines: string[];
  /** The SOC agent accountable for each spoken line, in the same order. */
  speakers?: string[];
  /** Short analyst note from the open model, only when it passed the number checks. */
  note?: string;
  noteModel?: string;
}

export interface Writeups {
  model: string;
  generated_at: string;
  items: Record<string, { key: string; text: string }>;
}

export interface SocAgent {
  name: string;
  role: string;
  action: string;
  at: string;
  handoff: string | null;
  /** Open cases this agent is accountable for. */
  owns?: number;
  /** How far the agent may go on its own: observe, recommend or act. */
  autonomy?: {
    level: "observe" | "recommend" | "act";
    rank: number;
    scope: string;
  };
}

export interface Verdict {
  call: string;
  confidence: number;
  factors: string[];
  evidence: { label: string; url: string }[];
  findings: { agent: string; text: string; cites?: { label: string; url: string }[] }[];
  steps: SocCaseStep[];
  action?: string | null;
}

export interface Approval {
  case: string;
  title: string;
  severity: Severity;
  agent: string;
  action: string;
  needs: string;
  status: string;
  since: string;
  /** The SOC Manager agent that pre-approved it. */
  pre_approved_by?: string;
  /** Why a human must give the final yes; empty when agents go ahead alone. */
  why_human?: string[];
  /** The human decision once recorded: waiting, approved or sent back. */
  decision?: string;
  decided_by?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
}

export interface SocCaseStep {
  at: string;
  state: string;
  agent: string;
  /** The reason for this move, in plain words. */
  note: string;
  /** The new evidence behind the move, when there was some. */
  evidence?: string[];
}

/** The human sign off on a recommended response. */
export interface CaseApproval {
  needs: 'human' | 'agents';
  status: 'waiting' | 'approved' | 'sent back';
  why?: string[];
  since?: string;
  by?: string;
  at?: string;
  note?: string;
  /** Set when the agents approved it alone under Ike's low-risk rule (gap one). */
  auto?: { rule: string; reasons: string[]; at: string };
  /** Martin undid an agent decision: the rule leaves this case alone. */
  undone?: boolean;
}

export interface SocCase {
  id: string;
  event_id: string;
  title: string;
  /** "fraud": the Fraud and corruption lane, kept out of the cyber counts. */
  lane?: "fraud";
  severity: Severity;
  place: string;
  state: string;
  opened_at: string;
  updated_at: string;
  trend?: string;
  history: SocCaseStep[];
  approval?: CaseApproval;
  /** Why the case closed, when it has. */
  close_reason?: string;
  /** The agent accountable for the case in its current state. */
  owner?: string;
  next_agent?: string | null;
  next_step?: string;
  /** Position in New, Triaged, Investigating, Response recommended, Monitoring, Closed. */
  stage?: number;
  handoffs?: number;
  verdict?: Verdict;
  /** How the case is sourced: the organisation's own disclosure first, the news as a second source. */
  corroboration?: { primary: { source: string; url: string; at: string } | null; confirmed_by: string[]; line: string };
  /** The queue as a SOC runs it: tier, standard state, SLA clock and ATT&CK mapping. */
  tier?: 'L1' | 'L2' | 'L3' | null;
  queue_state?: 'New' | 'Triaged' | 'Investigating' | 'Escalated' | 'Closed';
  sla?: { clock: string; due: string; state: 'on track' | 'at risk' | 'breached' | 'met' | 'met late' } | null;
  mitre?: { id: string; technique: string; tactic: string; url: string };
  playbook?: { name: string; steps: string[] };
  /** The case as its analysts worked it, oldest first. */
  thread?: ThreadEntry[];
  /** How sure the desk is, from the real sources behind the case (2 Jan). */
  confidence?: { label: "Confirmed" | "Likely" | "Unverified"; reason: string };
  /** When the story was first seen and last found still on its sources (UTC; shown in SAST). */
  observed?: { first_seen: string; last_confirmed: string; note?: string };
  /** Every change to the case after it opened, in plain words. */
  corrections?: { at: string; what: string; from?: string | null; to?: string | null; text: string; times?: number }[];
}

export interface ThreadEntry {
  at: string;
  agent: string;
  /** "Tier 1 Triage, Kagiso" */
  title: string;
  kind: 'story' | 'change' | 'check' | 'action' | 'latest' | 'approval' | 'debate' | 'ruling' | 'qa' | 'ticket' | 'note';
  /** The raw feed item behind the case, with when it was pulled. */
  cite?: { label: string; url: string; at?: string };
  text: string;
}

export interface FalsePositive {
  at: string;
  id: string;
  title?: string;
  by: string;
  reason: string;
}

export interface Handover {
  shift: string;
  started: string;
  at: string;
  by: string;
  tiers: Record<'L1' | 'L2' | 'L3', number>;
  tier_roles: Record<string, string>;
  sla_breached: number;
  sla_at_risk: number;
  text: string;
}

/** The SOC desk, written by the refresh every 15 minutes. */
export interface Soc {
  generated_at: string;
  attack_refreshed_at?: string;
  handover?: Handover;
  /** When the Supabase refresh last updated news, breach cases and decisions. */
  desk_refreshed_at?: string;
  false_positives?: {
    items: FalsePositive[];
    /** Mandla's tally on the findings now on the desk: findings, individual checks, checks passed, findings held or capped. */
    this_refresh: { checked?: number; findings?: number; checks?: number; passed?: number; held_or_capped: number };
    today?: { day: string; checks: number; refreshes: number };
  };
  /** The SOC Lead's line, built from the open critical and high cases; null when none is open or the check held it back. */
  lead?: { case_id: string; severity: string; count: number; text: string } | null;
  lead_held?: boolean;
  /** The consistency check from the last refresh: every agent line read back against the data. */
  consistency?: { at: string; ok: boolean; passed: number; total: number; checks: { id: string; panel: string; ok: boolean; detail: string }[] };
  agents: SocAgent[];
  cases: SocCase[];
  approvals?: Approval[];
  /** Cases the agents approved alone under the low-risk rule, newest decisions included. */
  auto_decided?: { case: string; title: string; severity: Severity; action: string; rule: string; reasons: string[]; at: string }[];
  /** How the work splits between the agents and a human analyst. */
  share?: { agent_decisions: number; human_decisions: number; agent_share: number; gates: string[] };
  counts: Record<string, number>;
}

/** One line on the 24/7 desk: an agent speaking to one piece of evidence. */
export type DeskLine = {
  agent: string;
  text: string;
  cite?: { label: string; url: string };
  /** The agent's working notes: what it checked in its facts, written with the line and checked like it. */
  notes?: string[];
};

export type DeskSegment = {
  id: string;
  kind: "finding" | "news";
  event_id?: string;
  severity: "critical" | "high" | "medium";
  title: string;
  place: string;
  outlet?: string;
  url?: string;
  published?: string;
  sa?: boolean;
  /** How sure Lerato is that a story is South African. */
  sa_confidence?: "certain" | "high" | "low" | "none";
  official?: boolean;
  fresh?: boolean;
  verified?: boolean;
  lines: DeskLine[];
};

export type DeskAgent = {
  id: string;
  name: string;
  role: string;
  persona: string;
};

export type Desk = {
  generated_at: string;
  cycle: number;
  roster: DeskAgent[];
  counts: {
    findings: number;
    critical: number;
    high: number;
    news: number;
    sa_news: number;
  };
  segments: DeskSegment[];
  ai?: { model: string; segments: number } | null;
  audit?: {
    checked: number;
    sources: number;
    struck: number;
    restored: number;
    passed: number;
    pass_rate: number;
    reasons: string[];
    line: DeskLine;
  };
};

export type OpsStep = { name: string; seconds: number; ok?: boolean };

export type OpsRun = {
  at: string;
  run_id: number | null;
  attempt: number;
  seconds: number | null;
  steps: OpsStep[];
  ok?: boolean;
  auditor?: number | null;
  model_lines?: number | null;
  writeups?: number | null;
};

export type OpsEval = {
  tried?: number;
  passed?: number;
  pass_rate: number | null;
};

export type Ops = {
  generated_at: string;
  current: OpsRun;
  latency: {
    median_seconds: number | null;
    steps: { name: string; median_seconds: number; last_seconds: number }[];
  };
  reliability: {
    runs_24h: number;
    failed_24h: number;
    retried_24h: number;
    failed: {
      id: number;
      attempt: number;
      started: string | null;
      conclusion: string | null;
      url: string | null;
    }[];
  };
  cost: {
    per_refresh_usd: number;
    azure_chars_month: number;
    lines: { item: string; detail: string; usd: number }[];
  };
  evals: {
    auditor: {
      pass_rate: number | null;
      checked?: number;
      struck?: number;
      restored?: number;
      reasons: string[];
    };
    model_lines: OpsEval;
    writeups: OpsEval;
    scoreboard?: {
      date: string | null;
      precision: number | null;
      recall: number | null;
      f1: number | null;
      n: number | null;
      positives: number | null;
      task?: string | null;
      labelled_by?: string | null;
      misses?: string[] | null;
    };
    feedback?: { accepted: number; held: number };
  };
  feeds: { name: string; ok: boolean; rows: number | null; error?: string }[];
  runs: OpsRun[];
};

/** Tumelo, the pipeline health analyst: every source's status and the health cases she opened. */
export interface SourceItem {
  name: string;
  status: 'healthy' | 'quiet' | 'degraded' | 'failing' | 'planned';
  say: string;
  count?: number | null;
  why?: string;
  last_ok?: string | null;
  last_new?: string | null;
  fails?: number;
  error?: string | null;
  route?: string | null;
  history?: string;
  waiting_on?: string;
}

export interface HealthCase {
  id: string;
  title: string;
  severity: 'high' | 'medium' | 'low';
  state: 'Open' | 'Closed';
  opened_at: string;
  updated_at: string;
  close_reason?: string;
  history: { at: string; agent: string; state: string; note: string }[];
}

export interface Sources {
  generated_at: string;
  agent: { name: string; role: string; action: string };
  groups: { name: string; items: SourceItem[] }[];
  counts: Record<string, number>;
  refresh: { previous: string | null; gap_minutes: number | null };
  cases: HealthCase[];
}
