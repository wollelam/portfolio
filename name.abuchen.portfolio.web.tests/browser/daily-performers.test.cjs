#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const base = process.env.BASE_URL || 'http://127.0.0.1:8099';
async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  let page;
  try {
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    let security, currency, dailyRequests = 0, price = 110, stale = false;
    await page.route('**/api/dashboard*', async route => {
      const response = await route.fetch(), data = await response.json();
      security = data.holdings.find(row => row.type === 'security'); currency = data.currency;
      data.holdings = [{ ...security, shares: 1e8, quoteCurrency: currency, value: 10000, valuationFxRate: 1 }];
      const rankings = new URL(route.request().url()).searchParams.get('rankings');
      if (rankings === 'day' || rankings === 'true') {
        if (rankings === 'day') dailyRequests++;
        const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        data[rankings === 'day' ? 'dailyRankings' : 'rankings'] = { securities: [
          { uuid: security.uuid, name: 'Alpha', gain: 300, rate: .03, closingValueReturnFactor: .0001 },
          ...Array.from({ length: 5 }, (_, i) => ({ uuid: uuid(i + 1), name: `Gain ${i}`, gain: (i + 1) * 75, rate: .01 })),
          ...Array.from({ length: 6 }, (_, i) => ({ uuid: uuid(i + 10), name: `Loss ${i}`, gain: -(i + 1) * 100, rate: -.01 })),
          { uuid: uuid(99), name: 'Unavailable', gain: null, rate: null }
        ], unavailable: 1, neutral: 0 };
      } else data.dailyRankings = null;
      await route.fulfill({ response, json: data });
    });
    await page.route('**/api/price-updates', async route => {
      const now = new Date().toISOString();
      await route.fulfill({ json: { observedAt: now, liveQuotes: { configured: true, available: true, connected: true,
        mode: 'ibkr', state: 'connected', generatedAt: now, quotes: [{ stale, quote: { key: security?.uuid,
          currency, symbol: 'TEST', conId: 123, status: 'active', marketDataType: 'delayed', last: price, previousClose: 100, receivedAt: now } }] } } });
    });
    await page.goto(`${base}/#/overview`, { waitUntil: 'networkidle' });
    const panel = page.locator('#daily-performers-panel');
    await page.locator('#daily-gainers-body tr').first().getByRole('link', { name: 'Alpha' }).waitFor();
    assert(await panel.isVisible());
    const boughtToday = await page.evaluate(() => {
      const holding = report.holdings[0];
      const shares = holding.shares;
      holding.shares = 10e8;
      try {
        return dailyPerformerRows([{ uuid: holding.uuid, gain: 0, rate: 0, closingValueReturnFactor: 1 / 109000 }],
          new Map([[holding.uuid, 1000]]))[0];
      } finally { holding.shares = shares; }
    });
    assert.equal(boughtToday.gain, 1000, 'ten shares bought at 109 and marked at 110 earn 10 regardless of previous close');
    assert(Math.abs(boughtToday.rate - 1 / 109) < 1e-10);
    assert.equal(dailyRequests, 1, 'the first overview request includes daily rankings');
    assert.equal(await page.locator('#daily-gainers-body tr').count(), 5);
    assert.equal(await page.locator('#daily-losers-body tr').count(), 5);
    assert.equal(await panel.locator('.daily-move-bar').first().evaluate(bar => bar.style.width), '100%');
    assert.equal(await page.locator('#daily-gainers-body tr').first().locator('td').nth(2).innerText(),
      await page.evaluate(() => money(1300, true)));
    assert.equal(await page.locator('#daily-gainers-body tr').first().locator('td').nth(1).innerText(), await page.evaluate(() => percent(.13)));
    assert.match(await page.locator('#daily-performers-status').innerText(), /saved data elsewhere/);
    assert.match(await page.locator('#daily-performers-status').innerText(), /1 securities unavailable/);
    price = 50;
    await page.locator('#daily-losers-body tr').first().getByRole('link', { name: 'Alpha' }).waitFor();
    assert.equal(await page.locator('#daily-losers-body tr').first().locator('td').nth(2).innerText(),
      await page.evaluate(() => money(-4700, true)));
    assert.equal(await page.locator('#daily-losers-body tr').first().locator('td').nth(1).innerText(), await page.evaluate(() => percent(-.47)), 'daily return follows live quotes');
    assert.equal(dailyRequests, 1, 'ticks reuse the native daily baseline');
    stale = true;
    await page.waitForFunction(() => document.querySelector('#day-live-status').textContent.includes('stale data'));
    assert.match(await page.locator('#daily-losers-body').innerText(), /Alpha/, 'stale last quote remains in use');
    await page.evaluate(() => { report.asOf = '2000-01-01'; renderOverviewLive(); });
    assert.match(await page.locator('#daily-performers-status').innerText(), /saved historical prices/);
    assert.equal(await page.locator('#daily-gainers-body tr').filter({ hasText: 'Alpha' }).locator('td').nth(2).innerText(),
      await page.evaluate(() => money(300, true)));
    await page.locator('#daily-gainers-body').getByRole('link', { name: 'Alpha' }).click();
    await page.locator('#instrument-name').waitFor({ state: 'visible' });
    await page.locator('[data-route="overview"]').click();
    await page.locator('#daily-gainers-body').getByRole('link', { name: 'Alpha' }).waitFor();
    await page.waitForFunction(() => report?.dailyRankings != null);
    assert(await panel.isVisible(), 'daily drivers are visible after returning to Overview');
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(() => { report.dailyRankings.securities = []; renderOverviewLive(); });
    assert.match(await page.locator('#daily-gainers-body').innerText(), /No gains/);
    assert.match(await page.locator('#daily-losers-body').innerText(), /No losses/);
    const dates = await page.evaluate(() => ({ prior: report.day.openingDate, today: report.today }));
    const yesterday = new Date(Date.parse(dates.today) - 86400000).toISOString().slice(0, 10);
    price = 125;
    await page.goto(`${base}/#/performers?from=${yesterday}&to=${dates.today}`);
    const gainer = page.locator('#gainers-body tr').filter({ hasText: 'Alpha' });
    await page.waitForFunction(() => document.querySelector('#ranking-source').textContent.includes('Intraday estimate'));
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('from'), dates.prior);
    assert.equal(await gainer.locator('td').nth(1).innerText(), await page.evaluate(() => percent(.28)));
    price = 75;
    const decliner = page.locator('#decliners-body tr').filter({ hasText: 'Alpha' });
    await decliner.waitFor();
    assert.equal(await decliner.locator('td').nth(1).innerText(), await page.evaluate(() => percent(-.22)));
    await page.goto(`${base}/#/performers?from=${new Date(Date.parse(dates.prior) - 86400000).toISOString().slice(0, 10)}&to=${dates.today}`);
    await gainer.waitFor();
    assert.equal(await gainer.locator('td').nth(1).innerText(), await page.evaluate(() => percent(.03)));
    assert.match(await page.locator('#ranking-source').innerText(), /saved prices/);
    assert.deepEqual(errors, []);
    console.log('Overview drivers: top/bottom five, bar scale, live reordering, stale quote retention, historical fallback, empty states, drilldown and mobile passed.');
  } finally { if (page) await page.unrouteAll({ behavior: 'ignoreErrors' }); await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
