// Threat City Africa refresh timer: a Cloudflare Worker cron that asks GitHub Actions to run the
// pipeline every 15 minutes. The GitHub token lives only in the Worker's encrypted secret
// GITHUB_TOKEN (fine-grained, this one repo, Actions: read and write). Nothing else is stored.
const REPO = 'IkechukwuObi/threat-city-africa';
const WORKFLOW = 'pipeline.yml';

async function dispatch(env) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'threat-city-timer/0.1 (portfolio research project)',
    },
    body: JSON.stringify({ ref: 'main' }),
  });
  return res.status; // 204 means GitHub queued the run
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(dispatch(env).then((s) => console.log(`dispatch status ${s}`)));
  },
  // A plain visit only reports that the timer is alive; it never starts a run or shows the token.
  async fetch() {
    return new Response('Threat City Africa refresh timer: runs every 15 minutes.\n', {
      headers: { 'content-type': 'text/plain' },
    });
  },
};
