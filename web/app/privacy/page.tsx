import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Threat City privacy notice',
  description: 'How Threat City handles the details you give when you sign up for alerts, under POPIA.',
};

const VERSION = '19 December 2026';

/** The privacy notice for the alerts sign-up, written for POPIA (sections 18, 69 and 72 above all).
 * The Information Officer details are a placeholder until one is registered. */
export default function Privacy() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/alerts">Back to alerts</a>
        <p className="explain-kicker">Privacy notice, version {VERSION}</p>
        <h1>Your details and Threat City alerts</h1>
        <p className="explain-lead">
          This notice explains what we collect when you sign up for alerts, why, where it is kept, for how long, and the rights
          the Protection of Personal Information Act (POPIA) gives you. Using the desk without signing up collects no personal
          information about you.
        </p>
      </header>

      <section>
        <h2>Who is responsible</h2>
        <p>
          The responsible party is the Threat City project, built and run by Martin Obi, cybersecurity engineer, Johannesburg.
        </p>
        <p>
          <b>Information Officer:</b> [name to be added] · [email address to be added]. Until these are filled in, use your
          manage link to see, download or delete your details yourself.
        </p>
      </section>

      <section>
        <h2>What we collect, and only this</h2>
        <ul className="explain-points">
          <li><b>For Telegram alerts:</b> your Telegram chat number, which Telegram gives us when you press Start in our bot.</li>
          <li><b>For browser notifications:</b> the notification address your browser creates for this site.</li>
          <li><b>For email alerts:</b> your email address.</li>
          <li><b>Your choices:</b> which channels you agreed to, and whether you want critical cases only or critical and high.</li>
          <li><b>A consent record:</b> the date and time you agreed, confirmed, changed or left, and the version of this notice. It holds no contact details.</li>
        </ul>
        <p>We do not ask for your name, ID number, phone number or location. We do not collect SMS or call numbers: those channels are not running.</p>
      </section>

      <section>
        <h2>Why</h2>
        <p>
          Only to send you the alerts you asked for: a short message when the Threat City desk opens a new critical or high
          case, at most four a day. We do not sell, share or use your details for anything else, including advertising.
          The lawful basis is your consent, which you give separately for each channel and can withdraw at any time.
        </p>
      </section>

      <section>
        <h2>Double opt in, and stopping</h2>
        <ul className="explain-points">
          <li>Nothing is sent until you confirm on the channel itself: press Start in Telegram, tap the first notification, or open the email link.</li>
          <li>Every alert tells you how to stop: send /stop in Telegram, use your manage link for email, and use your manage link or your browser settings for notifications.</li>
          <li>Your manage link lets you change channels and choices, download everything we hold, or delete it.</li>
        </ul>
      </section>

      <section>
        <h2>Where your details are kept: outside South Africa</h2>
        <p>
          Your details are stored by our database provider, Supabase, in London, United Kingdom. The United Kingdom has data
          protection law (the UK GDPR and the Data Protection Act 2018) that gives protection substantially similar to POPIA,
          which section 72 of POPIA allows for. Alerts also pass through the service you choose: Telegram, your browser
          maker&apos;s notification service (such as Google, Apple, Mozilla or Microsoft), or our email provider, Brevo (in the EU). These may process
          the message outside South Africa. By signing up you agree to this transfer.
        </p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <ul className="explain-points">
          <li><b>Not confirmed:</b> deleted after 48 hours.</li>
          <li><b>When you stop or ask us to delete:</b> your contact details are deleted at once.</li>
          <li><b>Consent records:</b> kept for three years after they are made, as proof of what you agreed to, then deleted. They hold no contact details.</li>
          <li><b>Abuse protection:</b> sign-up attempts are counted against a scrambled form of your internet address, which changes every day and cannot be turned back into the address. Counts are deleted after a day.</li>
        </ul>
      </section>

      <section>
        <h2>How we protect it</h2>
        <p>
          Your details sit in database tables that the public website cannot read; only our alerts service can. Links that let
          you manage your alerts are stored only in scrambled form. Sign-ups are rate limited to stop abuse.
        </p>
      </section>

      <section>
        <h2>Your rights</h2>
        <ul className="explain-points">
          <li>See what we hold, and get a copy (use Download my data on your manage page).</li>
          <li>Correct it, or object to us using it.</li>
          <li>Have it deleted (use Stop all alerts and delete my details).</li>
          <li>
            Complain to the Information Regulator of South Africa through its eService portal: see{' '}
            <a href="https://inforegulator.org.za/complaints/" target="_blank" rel="noopener noreferrer">How to lodge a complaint</a>.
          </li>
        </ul>
      </section>

      <footer className="explain-foot">
        <p>This notice was written to follow POPIA. It has not yet been reviewed by a lawyer.</p>
      </footer>
    </main>
  );
}
