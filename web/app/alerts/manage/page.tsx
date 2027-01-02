import type { Metadata } from 'next';
import AlertsManage from '@/components/AlertsManage';

export const metadata: Metadata = {
  title: 'Manage your Threat City alerts',
  robots: { index: false },
};

export default function Manage() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/alerts">Back to alerts</a>
      </header>
      <AlertsManage />
      <p>
        See the <a href="/privacy">privacy notice</a> for what we hold, why, for how long, and your rights.
      </p>
    </main>
  );
}
