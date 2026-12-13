'use client';

import { useState } from 'react';
import type { Events, Latest, Soc } from '@/lib/types';

/** Find a finding by CVE, case number, country or word, or check an address against tonight's
 * top listed sources (addresses are partly masked on the site, so the first three parts count). */
export default function SearchBox({
  events,
  soc,
  data,
  onSelect,
}: {
  events: Events | null;
  soc: Soc | null;
  data: Latest;
  onSelect: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const find = () => {
    const t = q.trim().toLowerCase();
    if (!t) return;
    const evs = events?.events ?? [];
    const kase = soc?.cases.find((c) => c.id.toLowerCase() === t);
    const hit =
      (kase && evs.find((e) => e.id === kase.event_id)) ||
      evs.find((e) => (e.cve ?? '').toLowerCase() === t) ||
      evs.find((e) => (e.country ?? '').toLowerCase() === t || (e.iso2 ?? '').toLowerCase() === t) ||
      evs.find((e) => `${e.title} ${e.detail} ${e.category}`.toLowerCase().includes(t));
    if (hit) {
      onSelect(hit.id);
      setNote(`Showing: ${hit.title}`);
      return;
    }
    if (/^\d{1,3}(\.\d{1,3}){1,3}$/.test(t)) {
      const prefix = t.split('.').slice(0, 3).join('.');
      const src = data.top_sources?.find((s) => s.src_ip.startsWith(prefix));
      setNote(src ? `${prefix}.x is among tonight's top listed sources (${src.src_country_name || src.src_country}).` : `${t} is not among tonight's top listed sources.`);
      return;
    }
    setNote(`Nothing on tonight's board matches "${q.trim()}".`);
  };
  return (
    <form
      className="searchbox"
      role="search"
      onSubmit={(ev) => {
        ev.preventDefault();
        find();
      }}
    >
      <input
        aria-label="Search by CVE, case, country or address"
        placeholder="Search CVE, case, country or IP"
        value={q}
        onChange={(ev) => setQ(ev.target.value)}
      />
      {note && (
        <span className="searchbox-note" role="status">
          {note}
        </span>
      )}
    </form>
  );
}
