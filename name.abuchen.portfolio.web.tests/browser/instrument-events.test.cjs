'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const base = process.env.BASE_URL || 'http://127.0.0.1:8098';
const assets = path.resolve(__dirname, '../../name.abuchen.portfolio.web/src/name/abuchen/portfolio/web/assets');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage(); const errors = [], csp = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().includes('Content Security Policy')) csp.push(message.text()); });
    for (const name of ['index.html', 'app.js', 'app.css']) await page.route(name === 'index.html' ? `${base}/` : `**/${name}`, route => route.fulfill({ path: path.join(assets, name), contentType: name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html' }));
    await page.goto(`${base}/#/allocation`, { waitUntil: 'networkidle' });
    await page.locator('[data-allocation-color="performance"]').click();
    await page.waitForFunction(() => !busy && report.dailyRankings);
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-allocation-color="performance"]').getAttribute('aria-pressed'), 'true');
    assert(await page.locator('#allocation-performance-legend').isVisible());
    assert.deepEqual(await page.evaluate(() => [allocationPerformanceColor(null), allocationPerformanceColor(0), allocationPerformanceColor(.02), allocationPerformanceColor(.03)]), ['#526479', '#414554', '#228554', '#16a05a']);
    await page.goto(`${base}/#/holdings`, { waitUntil: 'networkidle' });
    await page.locator('#holdings-body a.instrument-link').first().click();
    await page.waitForFunction(() => report?.instrument?.prices?.length && !busy);
    // Controlled event/return fixture verifies rendering independently of portfolio contents.
    await page.evaluate(() => {
      const i = report.instrument, date = report.today;
      i.entryPrices = [
        { date: report.period.openingDate, shares: 125000000, nativePrice: 100 * i.quoteScale, reportingPrice: 95 * i.quoteScale },
        { date: report.day.openingDate, shares: 250000000, nativePrice: 110 * i.quoteScale, reportingPrice: 105 * i.quoteScale }
      ];
      i.events = [{ date, kind: 'dividend', details: { type: 'DIVIDEND', account: 'Demo cash', currency: 'EUR', gross: 1200, taxes: 200, fees: 0, amount: 1000 }, label: 'Dividend payment: gross EUR 12, net EUR 10, taxes EUR 2' }, { date, kind: 'buy', details: { type: 'DELIVERY_INBOUND', account: 'Broker', currency: 'EUR', shares: 500000000, gross: 42500, taxes: 0, fees: 0, amount: 42500 }, nativePrice: 85 * i.quoteScale, reportingPrice: 80 * i.quoteScale, label: 'Buy 5 shares' }, { date, kind: 'sell', nativePrice: 120 * i.quoteScale, reportingPrice: 115 * i.quoteScale, label: 'Sell 2 shares' }, { date, kind: 'corporate', label: 'Stock split 2:1' }];
      i.totalReturn = [{ date: report.period.openingDate, value: 0 }, { date, value: .125 }];
      renderInstrument(i);
    });
    assert.equal(await page.locator('.instrument-event').count(), 4);
    assert.equal(await page.locator('.instrument-entry').count(), 1);
    assert.equal(await page.locator('.instrument-buy-date').count(), 0);
    assert.match(await page.locator('.instrument-held').getAttribute('d'), /H[\d.]+ V[\d.]+/);
    assert.equal(await page.locator('.instrument-held-label').first().textContent(), 'Shares');
    assert.deepEqual(await page.evaluate(() => instrumentChart.config.rightAxis.points.map(p => p.value).slice(0, 2)), [1.25, 2.5]);
    for (const [kind, price, direction] of [['buy', 85, 1], ['sell', 120, -1]]) {
      const marker = page.locator(`.event-${kind} polygon`);
      const [tip, base] = await marker.evaluate(node => Array.from(node.points, p => p.y));
      assert(Math.abs(tip - await page.evaluate(value => instrumentChart.y(value), price)) < .001);
      assert.equal(Math.sign(base - tip), direction);
      assert.match(await marker.locator('..').getAttribute('aria-label'), /per share/);
    }
    const shareTicks = (await page.locator('.instrument-held-label').allTextContents()).slice(1);
    assert(!shareTicks.includes('0'));
    assert.equal(new Set(shareTicks).size, shareTicks.length);
    assert(await page.evaluate(() => {
      const line = document.querySelector('.instrument-held').getBBox();
      return line.y > instrumentChart.top && line.y + line.height < instrumentChart.bottom;
    }));
    const hovered = await page.evaluate(() => {
      const chart = instrumentChart;
      const index = Math.floor(chart.points.length * .85);
      const point = chart.points[index];
      const screen = new DOMPoint(chart.x(seriesTime(point.date)), chart.top).matrixTransform(chart.svg.getScreenCTM());
      chart.svg.dispatchEvent(new PointerEvent('pointermove', { clientX: screen.x, clientY: screen.y }));
      return [point.date, chart.points[chart.index].date];
    });
    assert.equal(hovered[0], hovered[1]);
    const pathData = await page.locator('.instrument-entry').getAttribute('d');
    const levels = [...pathData.matchAll(/M[\d.]+,([\d.]+) L[\d.]+,([\d.]+)/g)];
    assert.equal(levels.length, 2);
    assert(levels.every(match => match[1] === match[2]));
    assert.notEqual(levels[0][1], levels[1][1]);
    const checkDividend = async () => {
      assert(await page.locator('.event-dividend circle').evaluate(circle => {
        const { bottom, height, x } = instrumentChart;
        const y = circle.cy.baseVal.value, radius = circle.r.baseVal.value;
        return y - radius > bottom && y + radius < height - 24
          && Math.abs(circle.cx.baseVal.value - x(seriesTime(report.today))) < .001;
      }));
    };
    await checkDividend();
    const tooltip = page.locator('#instrument-tooltip');
    assert.equal(await page.locator('#instrument-chart title').count(), 0);
    await page.locator('.event-buy').focus();
    assert.match(await tooltip.innerText(), /Inbound delivery[\s\S]*Price per share[\s\S]*Delivery value/);
    await page.keyboard.press('Escape');
    assert(await tooltip.isHidden());
    await page.locator('.event-dividend').focus();
    assert(await tooltip.isVisible());
    assert.match(await tooltip.innerText(), /Demo cash[\s\S]*Gross dividend[\s\S]*Taxes[\s\S]*Net dividend/);
    const box = await tooltip.boundingBox();
    assert(box.x >= 0 && box.x + box.width <= page.viewportSize().width);
    assert.match(await page.locator('#instrument-event-detail').innerText(), /gross EUR 12.*taxes EUR 2/);
    await page.keyboard.press('Enter');
    const totals = await page.evaluate(() => {
      const payment = report.instrument.events.find(event => event.kind === 'dividend');
      const other = { ...payment, details: { ...payment.details, currency: 'CHF' } };
      return summarizeDividends([payment, payment, other]).map(event => event.details);
    });
    assert.deepEqual(totals.map(t => [t.currency, t.count, t.gross, t.taxes, t.amount]),
      [['EUR', 2, 2400, 400, 2000], ['CHF', 1, 1200, 200, 1000]]);
    await page.evaluate(() => {
      const instrument = report.instrument;
      const payment = instrument.events.find(event => event.kind === 'dividend');
      instrument.events.push(...Array(4).fill(payment));
      renderInstrument(instrument);
    });
    await page.locator('.event-dividend').focus();
    assert.equal(await tooltip.locator('dl').count(), 1);
    assert.match(await tooltip.innerText(), /5 payments/);
    assert.equal(await page.locator('#instrument-events li').count(), 8);
    await page.locator('[data-event-kind="buy,sell"]').uncheck();
    assert.equal(await page.locator('.instrument-event').count(), 2);
    await page.locator('[data-instrument-chart="return"]').click();
    await checkDividend();
    assert.equal(await page.evaluate(() => instrumentChart.points.at(-1).value), .125);
    await page.evaluate(() => instrumentChart.select(1));
    assert.match(await page.locator('#instrument-chart-detail').innerText(), /Shares held: 2[.,]5/);
    assert.equal(await page.locator('.instrument-held').count(), 1);
    assert.equal(await page.locator(".instrument-entry, .instrument-buy-date").count(), 0);
    assert.match(await page.locator('#instrument-chart-explanation').innerText(), /time-weighted.*saved prices/);
    assert(await page.locator('#instrument-currency-choice').isHidden());
    await page.locator('[data-instrument-chart="price"]').click();
    const result = await page.evaluate(() => {
      const i = report.instrument, old = new Date(Date.parse(report.today + 'T12:00:00Z') - 86400000).toISOString();
      i.quoteDate = old.slice(0, 10);
      market = { liveQuotes: { mode: 'ibkr', available: true, connected: true, generatedAt: new Date().toISOString(), quotes: [{ stale: true, quote: { key: i.uuid, currency: i.currency, conId: 42, status: 'active', marketDataType: 'real_time', receivedAt: old, last: 98765 } }] } };
      renderInstrument(i);
      const staleAdded = instrumentChart.points.some(point => point.value === 98765);
      market.liveQuotes.quotes[0].quote.receivedAt = new Date().toISOString(); renderInstrument(i);
      return { staleAdded, freshValue: instrumentChart.points.at(-1).value };
    });
    assert.equal(result.staleAdded, false); assert.equal(result.freshValue, 98765);
    await page.locator('[data-instrument-chart="return"]').click();
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-instrument-chart="return"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []); assert.deepEqual(csp, []);
    console.log('Instrument markers, total-return toggle, stale quote dates and heatmap persistence passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
