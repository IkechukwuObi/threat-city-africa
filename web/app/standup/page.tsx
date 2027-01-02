import type { Metadata } from 'next';
import Standup from '@/components/Standup';

export const metadata: Metadata = {
  title: 'Threat City agent standup',
  description: "The agents' morning standup: the last 24 hours, patterns, noisy sources, proposed tweaks, today's focus and one platform improvement a day.",
};

export default function StandupPage() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/">Back to the SOC desk</a>
        <p className="explain-kicker">Agent standup, 07:30 every morning</p>
        <h1>How the agents plan the day</h1>
      </header>
      <Standup />
    </main>
  );
}
