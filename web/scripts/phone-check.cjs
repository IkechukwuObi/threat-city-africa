// Layout check (Ike, 21 Dec; laptop added 22 Dec): opens every case on a laptop, Android, iPhone and a small phone width,
// with every fold opened, and fails if anything in a case sits past the screen edge. Also checks
// the admin page does not scroll sideways. Run against a local build:
//   SITE=http://localhost:3000 FX=path/to/soc.json node scripts/phone-check.cjs
// FX is optional: a soc.json to test with (for example a copy of the live one); without it the
// page reads its live data.
const fs = require('fs');
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const soc = process.env.FX ? fs.readFileSync(process.env.FX, 'utf8') : null;
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox','--no-zygote','--use-gl=swiftshader'] });
  const bad = [];
  for (const [name, opts] of [['laptop', { viewport: { width: 1440, height: 900 } }], ['android', devices['Pixel 7']], ['iphone', devices['iPhone 14']], ['small', { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }]]) {
    const ctx = await b.newContext(opts);
  if (soc) await ctx.route(/supabase\.co|huggingface|openfreemap/, r => r.abort());
      if (soc) await ctx.route(/supabase\.co\/rest\/v1\/site_files.*name=eq\.soc\.json/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ body: JSON.parse(soc) }]) }));
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => { try { sessionStorage.setItem('tc-intro', 'seen'); localStorage.setItem('tc-izwi-tour', '1'); } catch {} });
    await p.goto((process.env.SITE || 'http://localhost:3000') + '/'); await p.waitForTimeout(3500);
    const s = p.getByRole('button', { name: /skip to the (soc desk|newsroom)/i }); if (await s.count()) await s.first().click().catch(() => {});
    await p.waitForTimeout(1500);
    // Header (Ike, 22 Dec): pages live in the menu only, never twice, and the title is centred clear of the menu button.
    const hdr = await p.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const dup = [...document.querySelectorAll('.sd-actions a')].filter(vis).map((e) => e.textContent.trim());
      const t = document.querySelector('.sd-title span, .sd-title')?.getBoundingClientRect();
      const m = document.querySelector('.site-menu-btn')?.getBoundingClientRect();
      const title = document.querySelector('.sd-title');
      const range = document.createRange(); if (title) range.selectNodeContents(title);
      const tr = title ? range.getBoundingClientRect() : null;
      const off = tr ? Math.abs((tr.left + tr.right) / 2 - innerWidth / 2) : 0;
      const hit = tr && m ? tr.right > m.left && tr.top < m.bottom && tr.bottom > m.top : false;
      return { dup, off: Math.round(off), hit };
    });
    // On a laptop the title sits left beside the live line, so only the phones check it is centred.
    if (hdr.dup.length || (name !== 'laptop' && hdr.off > 24) || hdr.hit) bad.push({ name, header: hdr });
    // show the whole queue
    await p.evaluate(() => { document.querySelectorAll('.fold-more').forEach(b => { if (/show more/i.test(b.textContent)) b.click(); }); document.querySelectorAll('.sd-noise-more').forEach(b => b.click()); document.querySelectorAll('.sd-closed').forEach(d => d.open = true); });
    await p.waitForTimeout(400);
    const n = await p.locator('.sd-queue .sd-case').count();
    for (let i = 0; i < n; i++) {
      await p.locator('.sd-queue .sd-case').nth(i).click();
      await p.waitForTimeout(900);
      const r = await p.evaluate(() => {
        const W = window.innerWidth;
        const over = document.documentElement.scrollWidth - W;
        const thread = document.querySelector('.sd-thread');
        const wide = [...(thread?.querySelectorAll('*') ?? [])].filter(e => { const rr = e.getBoundingClientRect(); return rr.width > 0 && (rr.right > W + 1 || rr.left < -1) && getComputedStyle(e).position !== 'fixed'; }).slice(0, 3).map(e => { const q = e.getBoundingClientRect(); return (e.className || e.tagName) + ':' + Math.round(q.left) + '..' + Math.round(q.right) + '/' + W; });
        const title = document.querySelector('.sd-thread-head h2, .sd-thread h2')?.textContent?.slice(0, 50);
        // Laptop proportions (Ike, 22 Dec): the queue keeps to the screen's height, and the case log shows
        // at most its newest steps until asked for more.
        const q = document.querySelector('.sd-queue')?.getBoundingClientRect();
        const tall = W > 1180 && q ? Math.round(q.height - window.innerHeight) : 0;
        const logN = document.querySelectorAll('.sd-log > li:not(.sd-log-less)').length;
        return { over, wide, title, tall, logN, lines: document.querySelectorAll('.sd-thread .sd-chat, .sd-thread li').length };
      });
      if (r.over > 1 || r.wide.length) bad.push({ name, i, ...r });
      if (name === 'laptop' && (r.tall > 2 || r.logN > 8)) bad.push({ name, i, ...r, wide: [`queue ${r.tall}px past the screen, ${r.logN} log steps shown`] });
    }
    // The admin page (sign-in view for a visitor) must not scroll sideways either.
    await p.goto((process.env.SITE || 'http://localhost:3000') + '/admin'); await p.waitForTimeout(1500);
    const adm = await p.evaluate(() => { const a = document.querySelector('.adm') || document.scrollingElement; return a.scrollWidth - a.clientWidth; });
    if (adm > 1) bad.push({ name, i: 'admin', over: adm, wide: [], title: 'admin page' });
    console.log(name, 'cases', n, 'errors', errs.length, errs[0] || '');
    await ctx.close();
  }
  console.log('BAD', bad.length, JSON.stringify(bad.map(x => x.header ? [x.name, 'header', x.header] : [x.name, x.i, x.over, (x.wide || [])[0], x.title]))); process.exitCode = bad.length ? 1 : 0;
  await b.close();
})();
