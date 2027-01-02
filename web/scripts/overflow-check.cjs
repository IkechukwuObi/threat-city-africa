// Standing layout gate (Ike, 29 Dec): on laptop, Android, iPhone and tablet, no text may run past the
// box that holds it, and no page may scroll sideways. Run against a local build before every push:
//   SITE=http://localhost:3077 FX=path/to/soc.json node scripts/overflow-check.cjs
// It also plants a long unbroken link in the SOC Lead card, the case that broke on 29 Dec.
const fs = require('fs');
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const soc = process.env.FX ? fs.readFileSync(process.env.FX, 'utf8') : null;
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
  let bad = 0;
  for (const [name, opts] of [['laptop', { viewport: { width: 1440, height: 900 } }], ['android', devices['Pixel 7']], ['iphone', devices['iPhone 14']], ['tablet', { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }]]) {
    const ctx = await b.newContext(opts);
    if (soc) {
      await ctx.route(/supabase\.co|huggingface|openfreemap/, (r) => r.abort());
      await ctx.route(/supabase\.co\/rest\/v1\/site_files.*name=eq\.soc\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ body: JSON.parse(soc) }]) }));
    }
    const p = await ctx.newPage();
    await p.addInitScript(() => { try { localStorage.setItem('tc-intro-seen', '1'); sessionStorage.setItem('tc-intro-seen', '1'); } catch {} });
    await p.goto(process.env.SITE || 'http://localhost:3077');
    await p.waitForSelector('[aria-label="Pipeline health"]', { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const r = await p.evaluate(() => {
      const lead = document.querySelector('.sd-lead p:last-of-type');
      if (lead) lead.append(' https://news.google.com/rss/articles/' + 'CBMikwFBVV95cUxQaV9pUU1EYU5SNXpuQjYtR0ZyWEdQX2NIN3loX1otTHBrcmxtYWlVVkl4Vko2RGFIVnBZWHBSQnZUTTY2cWRwOFlhN256TWxQc3hycTZUTFVRSFV5bXhwZllZcTN1WW1GZC0xMlBGeXRWQ2JISzZyTlNhSV9aak1hWEdwX3RCcUNrbTRqNmlmMnFkclU?oc=5');
      const boxed = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (parseFloat(s.borderRightWidth) > 0 || (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent')) return a; } return null; };
      const out = [];
      for (const el of document.querySelectorAll('main p, main li, main h1, main h2, main h3, main b, main span, main small, main a')) {
        if (!el.textContent.trim() || el.closest('[aria-hidden="true"], .viewswitch, .sd-ticker, [role="marquee"]')) continue;
        const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const box = boxed(el); if (!box) continue;
        const bs = getComputedStyle(box); if (/(hidden|auto|scroll|clip)/.test(bs.overflowX)) continue;
        const er = el.getBoundingClientRect(), br = box.getBoundingClientRect();
        if (er.width && er.right > br.right + 2) out.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 50)}" runs ${Math.round(er.right - br.right)}px past its box`);
      }
      return { side: document.documentElement.scrollWidth > innerWidth + 1, out: out.slice(0, 8), n: out.length };
    });
    if (r.side || r.n) bad++;
    console.log(name, r.side ? 'PAGE SCROLLS SIDEWAYS' : 'no sideways scroll', '|', r.n, 'overflows', r.out.length ? '\n  ' + r.out.join('\n  ') : '');
    await ctx.close();
  }
  await b.close();
  process.exit(bad ? 1 : 0);
})();
