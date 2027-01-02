// Vestigo web UI, end to end: the Stats page's comparison with the previous period, highlights,
// bars that open their sessions and platform rows that filter; Insights' How you play; Home's
// Last week; Settings' automatic backups (back up now, the list, delete) and the weekly summary
// preview; System's backup line. On the demo library, in a database file (backups need one).
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-stats-backups.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, overflow, DESKTOP, PHONE_SMALL, skipReason,
} from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';

const UI = { skip: skipReason || false };

describe('Stats, Insights, Home recap, backups', UI, () => {
  let browser; let guard; let S; let dir;
  before(async () => {
    if (skipReason) return;
    guard = installFetchGuard();
    browser = await chromium.launch();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-ui-bk-'));
    S = await startApp({ dbFile: path.join(dir, 'vestigo.db') });
    seedDemo(S.db, { now: Date.now() });
  });
  after(async () => {
    try { await browser?.close(); } finally {
      guard?.restore();
      S?.close();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function visit(url, viewport = DESKTOP) {
    const h = await openPage(browser, S.origin, { viewport });
    await h.page.goto(`${S.origin}${url}`);
    await waitView(h.page);
    return h;
  }
  const clean = (h) => {
    assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
    assert.deepEqual(h.unexpectedConsole([]), [], 'no unexpected console errors');
  };

  test('Stats: change vs the previous period, highlights, a bar opens its sessions, a platform row filters', async () => {
    const want = await S.ok('/stats?range=90d&compare=true&highlights=true');
    const h = await visit('/stats?range=90d');
    const { page } = h;
    try {
      await page.locator('#st-body .kpis').waitFor();
      const d = page.locator('#st-body .kpi').first().locator('.delta');
      assert.equal(await d.count(), 1, 'Played shows its change');
      const pct = Math.abs(Math.round(((want.total_minutes - want.previous.total_minutes) / want.previous.total_minutes) * 100));
      assert.match(await d.innerText(), new RegExp(`${pct}%|same`));
      assert.match(await d.getAttribute('title'), /^vs the 90 days before: /);
      const hl = page.locator('.card', { has: page.locator('h2', { hasText: 'Highlights' }) });
      assert.match(await hl.innerText(), new RegExp(`ACHIEVEMENTS\\s+${want.highlights.achievements.unlocked}`, 'i'));
      const bars = page.locator('#st-body .chart.bar').first().locator('.hit.go');
      assert.ok((await bars.first().getAttribute('data-href')).includes('from=' + want.range.fromDay));
      assert.ok((await bars.last().getAttribute('data-href')).includes('to=' + want.range.toDay));
      const ids = await page.locator('#view .chart svg [id]').evaluateAll(nodes => nodes.map(n => n.id));
      assert.equal(new Set(ids).size, ids.length, 'each SVG owns its own patterns');
      const charts = await page.evaluate(async () => {
        const {donut, sparkline} = await import('/charts.js');
        const el = document.createElement('div');
        el.innerHTML = donut([{label:'A', value:999,color:'red'},{label:'B',value:1,color:'blue'}]) +
          sparkline(Array(20).fill(2)) + sparkline(Array(20).fill(4));
        return { short:[[1],[0,3],[0,3,2]].map(v => sparkline(v) !== ''), tiny:parseFloat(el.querySelector('circle[stroke="blue"]').getAttribute('stroke-dasharray')),
          gradients:new Set([...el.querySelectorAll('linearGradient')].map(g => g.id)).size };
      });
      assert.ok(charts.tiny > 0);
      assert.deepEqual(charts.short,[false,false,true],'two days are no trend: on January 2 they were one stray square');
      assert.equal(charts.gradients,2);
      // the 4th bar: its week's sessions
      const bar = page.locator('#st-body .chart.bar').first().locator('.hit.go').nth(3);
      assert.match(await bar.getAttribute('data-tip'), / · see sessions$/);
      await bar.click();
      await waitUntil(() => new URL(page.url()).pathname === '/sessions', { message: 'sessions page' });
      const u = new URL(page.url());
      const from = new Date(`${u.searchParams.get('from')}T12:00`); const to = new Date(`${u.searchParams.get('to')}T12:00`);
      assert.equal(Math.round((to - from) / 86_400_000), 6, 'a week of sessions');
      await page.goBack();
      await waitView(page);
      await page.locator('[data-st-plat]').first().waitFor();
      const first = await page.locator('[data-st-plat]').first().getAttribute('data-st-plat');
      const heat = page.waitForResponse(r => r.url().includes('/stats/heatmap?') && new URL(r.url()).searchParams.get('platform') === first);
      await page.locator('[data-st-plat]').first().click();
      assert.equal((await heat).status(),200);
      await waitUntil(() => new URL(page.url()).searchParams.get('platform') === first, { message: 'filtered by the platform' });
      assert.equal(await page.locator('#st-plat').inputValue(), first);
      // weekday: average per day, or the total
      const avg = await page.locator('#st-wdrows').innerText();
      await page.locator('#st-wd [data-wd=total]').click();
      assert.notEqual(await page.locator('#st-wdrows').innerText(), avg);
      // This week, from More…
      await page.selectOption('#st-year', 'week');
      // (the platform filter still applies; early in a week that platform may have no play this
      // week yet: then the page says so, with no numbers to compare)
      const week = await S.ok(`/stats?range=week&compare=true&platform=${encodeURIComponent(first)}`);
      await waitUntil(() => new URL(page.url()).searchParams.get('range') === 'week', { message: 'this week' });
      if (week.total_minutes) await waitUntil(async () => /vs last week, to the same point/.test((await page.locator('#st-body .kpi .delta').first().getAttribute('title', { timeout: 2000 }).catch(() => '')) || ''), { message: 'compared with last week' });
      else await waitUntil(async () => await page.locator('#st-body .kpi .delta').count() === 0, { message: 'no play this week yet: no numbers to compare' });
      clean(h);
    } finally { await h.close(); }
  });

  test('Stats: a slow answer for an earlier range never replaces the latest one', async () => {
    const h = await visit('/stats?range=30d');
    const { page } = h;
    try {
      await page.locator('#st-body .kpis').waitFor();
      await page.route('**/api/v1/stats?range=365d*', async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
      await page.locator('#st-range [data-r="365d"]').click();
      await page.locator('#st-range [data-r="7d"]').click();
      await waitUntil(async () => /vs the 7 days before/.test((await page.locator('#st-body .kpi .delta').first().getAttribute('title')) || ''), { message: '7 days shown' });
      await page.waitForTimeout(1500);
      assert.match(await page.locator('#st-body .kpi .delta').first().getAttribute('title'), /vs the 7 days before/, 'still 7 days after the slow answer');
      clean(h);
    } finally { await h.close(); }
  });

  test('Insights: How you play has focus, staying power, the games started and comebacks', async () => {
    const h = await visit('/insights?range=all');
    const { page } = h;
    try {
      await page.locator('[data-jump=style]').click();
      const sec = page.locator('#ins-style');
      await sec.locator('.card h3').first().waitFor();
      // two columns that stack on their own: focus and the games started, staying power and comebacks
      assert.deepEqual(await sec.locator('.card h3').allInnerTexts(), ['Focus', 'Games you started while tracking', 'Staying power', 'Comebacks']);
      const s = await S.ok('/stats/style?range=all');
      assert.match(await sec.locator('.ins-lead').first().innerText(), new RegExp(`^(Focused|Balanced|Varied): .*${s.focus.games_per_week} games a week`));
      clean(h);
    } finally { await h.close(); }
  });

  test('Home: Last week, as the weekly summary has it', async () => {
    const w = await S.ok('/summary/week');
    const h = await visit('/');
    const { page } = h;
    try {
      const card = page.locator('.card.recap');
      await card.waitFor();
      assert.match(await card.locator('h2').innerText(), /^Week of \w{3} \d{1,2}$/);
      assert.equal(await card.locator('.card-h a').getAttribute('href'), `/sessions?from=${w.week.start_day}&to=${w.week.end_day}`);
      assert.equal(await card.locator('.kpi').nth(1).locator('.value').innerText(), String(w.sessions));
      assert.deepEqual((await card.locator('.hbar .ellipsis').allInnerTexts()).map((x) => x.trim()), w.top_games.map((g) => g.title));
      clean(h);
    } finally { await h.close(); }
  });

  test('Settings: back up now, the list of backups, delete one; the weekly summary preview', async () => {
    const h = await visit('/settings#backups');
    const { page } = h;
    try {
      const box = page.locator('#bk-box');
      await box.waitFor();
      assert.match(await box.innerText(), /No backup yet/);
      await page.locator('#bk-now').click();
      await toast(page, 'Backup saved');
      await waitUntil(async () => /Last backup just now/.test(await box.innerText()), { message: 'the last backup is shown' });
      await box.locator('summary.bk-count').click();
      const rows = box.locator('.item');
      assert.equal(await rows.count(), 1);
      const name = await rows.first().locator('[data-bk-del]').getAttribute('data-bk-del');
      assert.match(name, /^vestigo-\d{4}-\d\d-\d\d-\d{6}\.db\.gz$/);
      assert.ok(fs.existsSync(path.join(dir, 'backups', name)));
      // the schedule control saves
      await page.locator('[data-seg=backup_mode] [data-v=off]').click();
      await page.locator('#bk-time').waitFor({ state: 'hidden' }); // no schedule, no time to set
      await page.locator('[data-seg=backup_mode] [data-v=weekly]').click();
      await waitUntil(async () => (await S.ok('/settings')).backup_mode === 'weekly', { message: 'saved' });
      await page.locator('#bk-time').waitFor();
      await page.locator('[data-seg=backup_mode] [data-v=daily]').click();
      await waitUntil(async () => (await S.ok('/settings')).backup_mode === 'daily', { message: 'saved back' });
      // how often the file is checked for damage: every time until you choose Weekly
      const check = page.locator('[data-seg=library_check]');
      assert.equal(await check.locator('.on').innerText(), 'Every time');
      await check.locator('[data-v=weekly]').click();
      await waitUntil(async () => (await S.ok('/settings')).library_check === 'weekly', { message: 'weekly saved' });
      await check.locator('[data-v=always]').click();
      await waitUntil(async () => (await S.ok('/settings')).library_check === 'always', { message: 'every time again' });
      // The list may be out of date while the confirmation is open.
      // Check the displayed version, not a token fetched after the change.
      const file = path.join(dir, 'backups', name);
      const remove = rows.first().locator('[data-bk-del]');
      const displayed = await remove.getAttribute('data-bk-version');
      assert.ok(displayed);
      const confirm = async (token,status) => {
        const result = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes('/backups/'));
        await page.locator('.modal button', { hasText: 'Delete' }).click();
        const reply = await result;
        assert.equal(new URL(reply.url()).searchParams.get('if_version'), token);
        assert.equal(reply.status(),status);
      };
      await remove.click();
      await page.locator('.modal button', { hasText:'Delete' }).waitFor();
      fs.renameSync(file,file + '.old');
      fs.copyFileSync(file + '.old',file);
      await confirm(displayed,409);
      await toast(page,'Nothing was deleted');
      assert.ok(fs.existsSync(file));
      const fresh = (await S.ok('/backups')).files.find(f => f.name === name).version;
      assert.notEqual(fresh,displayed);
      await waitUntil(async () => await remove.getAttribute('data-bk-version') === fresh, {message:'replacement shown'});
      await page.locator('.modal [data-ok]').waitFor({state:'detached'});
      const download = rows.first().getByRole('link',{name:'Download '+name});
      // The URL identifies the stored copy, but the bytes go out unpacked.
      assert.equal(await download.getAttribute('download'), name.replace(/\.gz$/, ''));
      const token = async () => new URL(await download.getAttribute('href'),'http://localhost').searchParams.get('if_version');
      assert.equal(await token(),(await S.ok('/backups')).files.find(f => f.name === name).read_version);
      fs.renameSync(file,file+'.second');
      fs.copyFileSync(file+'.second',file);
      const newest = (await S.ok('/backups')).files.find(f => f.name === name);
      await download.click();
      await toast(page,'This backup changed');
      await waitUntil(async()=>await token()===newest.read_version,{message:'download list refreshed'});
      const got = page.waitForEvent('download',{timeout:8000});
      await download.click();
      const saved = await got;
      assert.equal(saved.suggestedFilename(),name.replace(/\.gz$/,''));
      assert.equal(new URL(saved.url()).searchParams.get('if_version'),newest.read_version);
      // Verify the URL handed to the browser and all bytes, independent of
      // the OS download manager. Only this tiny synthetic fixture is buffered.
      const bytes = await page.evaluate(async url=>{
        const response=await fetch(url);
        if (!response.ok) throw Error('Download returned '+response.status);
        return Array.from(new Uint8Array(await response.arrayBuffer()));
      },saved.url());
      assert.deepEqual(Buffer.from(bytes),zlib.gunzipSync(fs.readFileSync(file)));
      await remove.click();
      await confirm(newest.version,200);
      await waitUntil(() => !fs.existsSync(file), { message: 'deleted' });
      assert.deepEqual(h.rec.httpErrors,['409 DELETE /api/v1/backups/' + name]);
      // preview the summary (in Notifications, the next section)
      await page.locator('.set-row[data-open="notifications"]').click();
      await page.locator('#wk-preview').click();
      const pre = page.locator('.modal pre');
      await pre.waitFor();
      assert.match(await pre.innerText(), /^Vestigo · your week \(/);
      await page.locator('.modal [data-close]').first().click();
      assert.deepEqual(h.rec.pageErrors, []);
      assert.deepEqual(h.unexpectedConsole([409]), []);
    } finally { await h.close(); }
  });

  test('System lists the backups; the new parts fit a 360px phone', async () => {
    await S.ok('/backups', { method: 'POST' });
    const h = await visit('/system');
    try {
      await h.page.locator('.cap-table').first().waitFor();
      assert.match(await h.page.locator('.cap-table').first().innerText(), /Backups\s+last just now/);
      clean(h);
    } finally { await h.close(); }
    // the account dialog's platform grid keeps its own layout (a Stats class once shared its name)
    const a = await visit('/accounts?add=1', PHONE_SMALL);
    try {
      const pp = a.page.locator('.modal .plat-pick');
      await pp.waitFor();
      assert.equal(await pp.evaluate((el) => getComputedStyle(el).display), 'grid');
      assert.ok(await pp.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'every platform fits');
    } finally { await a.close(); }
    for (const url of ['/stats?range=90d', '/insights?range=all', '/', '/settings']) {
      const p = await visit(url, PHONE_SMALL);
      try {
        await p.page.waitForTimeout(400);
        const o = await overflow(p.page, 360);
        assert.ok(o.doc <= o.client && o.body <= 360, `${url} at 360px: ${o.doc}px wide, widest ${JSON.stringify(o.culprit)}`);
      } finally { await p.close(); }
    }
  });
});
