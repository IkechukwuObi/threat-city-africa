// Layout gate on 18 devices (Ike, 1 Jan 2027: "six laptops, six tablets, six phones... nothing should
// overlap anything... everything in its own proportions"). For each device and page it fails when the
// page scrolls sideways, when text runs past the box that holds it, or when two pieces of visible text
// sit on top of each other.
//   SITE=http://localhost:3077 FIXTURES=/path/to/dir node scripts/layout-check.cjs
const fs = require('fs');
const path = require('path');
const { chromium, devices: D } = require(process.env.PLAYWRIGHT || 'playwright');
const FIX = process.env.FIXTURES || null;
const L = (w, h) => ({ viewport: { width: w, height: h } });
const DEVICES = [
  ['laptop 1280x720', L(1280, 720)], ['laptop 1280x800', L(1280, 800)], ['laptop 1366x768', L(1366, 768)],
  ['laptop 1440x900', L(1440, 900)], ['laptop 1536x864', L(1536, 864)], ['laptop 1920x1080', L(1920, 1080)],
  ['tablet iPad Mini', D['iPad Mini']], ['tablet iPad Mini landscape', D['iPad Mini landscape']], ['tablet iPad gen 7', D['iPad (gen 7)']],
  ['tablet iPad Pro 11', D['iPad Pro 11']], ['tablet Galaxy Tab S4', D['Galaxy Tab S4']], ['tablet Galaxy Tab S4 landscape', D['Galaxy Tab S4 landscape']],
  ['phone iPhone SE', D['iPhone SE']], ['phone iPhone 14', D['iPhone 14']], ['phone iPhone 14 Pro Max', D['iPhone 14 Pro Max']],
  ['phone Pixel 7', D['Pixel 7']], ['phone Galaxy S8', D['Galaxy S8']], ['phone Galaxy S9+', D['Galaxy S9+']],
];
const PAGES = (process.env.PAGES || '/,/?intro=0,/standup.html').split(',');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
  let bad = 0;
  for (const [name, opts] of DEVICES) {
    const ctx = await b.newContext(opts);
    await ctx.route(/huggingface|openfreemap|supabase\.co\/storage/, (r) => r.abort());
    if (FIX) await ctx.route(/supabase\.co\/rest\/v1\/site_files/, (r) => {
      const n = decodeURIComponent((r.request().url().match(/name=eq\.([^&]+)/) || [])[1] || '');
      const f = path.join(FIX, n);
      return r.fulfill({ status: 200, contentType: 'application/json', body: fs.existsSync(f) ? JSON.stringify([{ body: JSON.parse(fs.readFileSync(f, 'utf8')) }]) : '[]' });
    });
    for (const pg of PAGES) {
      const p = await ctx.newPage();
      await p.goto((process.env.SITE || 'http://localhost:3077') + pg);
      await p.waitForTimeout(4000);
      const check = () => p.evaluate(() => {
        const vis = (el) => { if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; const d = el.closest('details:not([open])'); if (d && !el.closest('summary')) return false; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
        const skip = (el) => el.closest('[aria-hidden="true"], .sd-ticker, [role="marquee"], .themba, [data-float], canvas, svg, .maplibregl-map, [role="dialog"], [role="tooltip"]');
        const boxed = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (parseFloat(s.borderRightWidth) > 0 || (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent')) return a; } return null; };
        const over = [];
        const leaves = [];
        for (const el of document.querySelectorAll('main p, main li, main h1, main h2, main h3, main h4, main button, main a, main label, main span, main small, main b, main td, main th')) {
          if (!el.textContent.trim() || skip(el) || !vis(el)) continue;
          const box = boxed(el);
          if (box && !/(hidden|auto|scroll|clip)/.test(getComputedStyle(box).overflowX)) {
            const er = el.getBoundingClientRect(), br = box.getBoundingClientRect();
            if (er.right > br.right + 2) over.push(`"${el.textContent.trim().slice(0, 40)}" runs ${Math.round(er.right - br.right)}px past its box`);
          }
          // Text leaves only: an element with its own text and no text-bearing child elements.
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (own) leaves.push(el);
        }
        const clash = [];
        // The visible part of each text line: its line boxes, cut to every ancestor that clips (a folded
        // panel or a scrolling strip hides what is outside it, so that part can overlap nothing).
        const clipOf = (el) => { let c = { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 }; for (let x = el.parentElement; x && x !== document.documentElement; x = x.parentElement) { const s = getComputedStyle(x); if (/(hidden|auto|scroll|clip)/.test(s.overflow + s.overflowX + s.overflowY)) { const r = x.getBoundingClientRect(); const band = x.matches('.fold:not(.unfolded)') && x.querySelector(':scope > .fold-more') ? 76 : 0; c = { left: Math.max(c.left, r.left), top: Math.max(c.top, r.top), right: Math.min(c.right, r.right), bottom: Math.min(c.bottom, r.bottom - band) }; } } return c; };
        const lines = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); const c = clipOf(el); return [...rg.getClientRects()].map((r) => ({ left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) })).filter((r) => r.right - r.left > 2 && r.bottom - r.top > 2); };
        const rects = leaves.map((el) => ({ el, rs: lines(el) })).filter((x) => x.rs.length);
        for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], c = rects[j];
          if (a.el.contains(c.el) || c.el.contains(a.el)) continue;
          const hit = a.rs.some((p) => c.rs.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3));
          if (hit) clash.push(`"${a.el.textContent.trim().slice(0, 30)}" overlaps "${c.el.textContent.trim().slice(0, 30)}"`);
        }
        // Floating controls (the menu button, Thandi's button, map credits, anything fixed on screen) must
        // not sit on text at the top of the page or at its end.
        const floaters = [...document.querySelectorAll('body *')].filter((el) => { const cs = getComputedStyle(el); if (cs.position !== 'fixed' && !el.matches('.maplibregl-ctrl-attrib, .maplibregl-ctrl-group')) return false; if (!vis(el)) return false; const r = el.getBoundingClientRect(); return r.width * r.height < innerWidth * innerHeight * 0.2; });
        const allText = [...document.querySelectorAll('body p, body li, body h1, body h2, body h3, body h4, body button, body a, body label, body span, body small, body b, body td, body th')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && vis(el) && !el.closest('.sd-ticker, [role="marquee"], [aria-hidden="true"]'));
        for (const f of floaters) {
          const fr = f.getBoundingClientRect();
          for (const t of allText) {
            if (f.contains(t) || t.contains(f) || floaters.some((g) => g !== f && g.contains(t))) continue;
            if (lines(t).some((q) => Math.min(fr.right, q.right) - Math.max(fr.left, q.left) > 3 && Math.min(fr.bottom, q.bottom) - Math.max(fr.top, q.top) > 3)) clash.push(`floating ${f.tagName.toLowerCase()}.${String(f.className).split(' ')[0]} covers "${t.textContent.trim().slice(0, 30)}"`);
          }
        }
        return { side: document.documentElement.scrollWidth > innerWidth + 1, over: over.slice(0, 5), nOver: over.length, clash: clash.slice(0, 5), nClash: clash.length, texts: leaves.length };
      });
      const top = await check();
      // Then at the end of the page (or of the scrolling desk).
      await p.evaluate(() => { const sc = [document.scrollingElement, ...document.querySelectorAll('.socdesk, main.explain')].filter(Boolean); for (const e of sc) e.scrollTop = e.scrollHeight; });
      await p.waitForTimeout(600);
      const end = await check();
      const r = { side: top.side || end.side, over: [...top.over, ...end.over], nOver: top.nOver + end.nOver, clash: [...top.clash, ...end.clash.map((c) => 'at the end: ' + c)], nClash: top.nClash + end.nClash, texts: top.texts };
      const fail = r.side || r.nOver || r.nClash;
      if (fail) bad++;
      console.log(`${fail ? 'FAIL' : 'ok  '} ${name} ${pg} | texts ${r.texts} | sideways ${r.side ? 'YES' : 'no'} | overflow ${r.nOver} | overlaps ${r.nClash}${fail ? '\n    ' + [...r.over, ...r.clash].join('\n    ') : ''}`);
      await p.close();
    }
    await ctx.close();
  }
  await b.close();
  console.log(bad ? `${bad} device pages failed` : 'all device pages passed');
  process.exit(bad ? 1 : 0);
})();
