'use strict';

// Decorative logos never change link names, sorting or keyboard navigation.
function assetIcon(name, url) {
  const icon = document.createElement('span');
  icon.className = 'asset-icon'; icon.setAttribute('aria-hidden', 'true');
  icon.dataset.initials = (name || '?').trim().slice(0, 2).toLocaleUpperCase();
  if (url && /^\/api\/icon\?id=[0-9a-f-]{36}(?:&v=[0-9a-f]{64})?$/i.test(url)) {
    const image = document.createElement('img');
    image.alt = ''; image.width = 24; image.height = 24;
    image.loading = 'lazy'; image.decoding = 'async';
    image.addEventListener('error', () => { image.remove(); icon.classList.remove('has-logo'); });
    icon.classList.add('has-logo'); image.src = iconUrl(url); icon.append(image);
  }
  return icon;
}


const byId = id => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const percent = value => value === null ? 'Unavailable' : new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(value);
const weight = value => value === null ? '—' : new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(value);
const dateLabel = value => new Date(value + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const iso = date => date.toISOString().slice(0, 10);
let report;
let portfolioView = 'primary';
const reportingCurrencies = ['CHF', 'DKK', 'THB', 'USD'];
let reportingCurrency = null;
const viewTitles = { primary: 'Primary', secondary: 'Secondary', combined: 'Combined' };
function iconUrl(url) {
  const params = new URLSearchParams(url.split('?')[1] || '');
  params.set('view', portfolioView);
  return `/api/icon?${params}`;
}
function updateViewOptions(views) {
  const available = Array.isArray(views) ? views.filter(view => Object.hasOwn(viewTitles, view)) : ['primary'];
  const selector = byId('view-selector'), label = byId('view-selector-label');
  selector.replaceChildren(...available.map(view => new Option(viewTitles[view], view)));
  label.hidden = currentRoute === 'portfolio-comparison';
  selector.disabled = available.length < 2;
  if (!available.includes(portfolioView)) portfolioView = available[0] || 'primary';
  selector.value = portfolioView;
}
function updateCurrencyOptions() {
  const supported = reportingCurrencies.includes(reportingCurrency);
  byId('currency-selector-label').hidden = !supported;
  if (supported) byId('currency-selector').value = reportingCurrency;
}
const discreetPreferenceKey = 'portfolio.discreetMode';
let discreetMode = false;
try { discreetMode = localStorage.getItem(discreetPreferenceKey) === 'true'; } catch { /* Storage can be disabled. */ }
let mode = 'return';
const chartModes = ['return', 'value', 'relative'];
const percentagePointNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const percentagePoints = value => Number.isFinite(value) ? `${percentagePointNumber.format(value * 100)} pp` : 'Unavailable';
const portfolioImpact = (gain, totalGain, portfolioReturn) => Number.isFinite(gain) && Number.isFinite(totalGain)
  && totalGain !== 0 && Number.isFinite(portfolioReturn) ? gain / totalGain * portfolioReturn : null;
let selected = 0;
let instrumentSelected = 0;
let instrumentCurrency = 'native';
let instrumentChartMode = 'price';
let selectedInstrumentEvent = '';
let allocationColor = 'allocation';
const exposureGroupings = ['position', 'asset-class', 'account'];
let allocationGrouping = 'position';
let drawdownSelected = 0;
let drawdownEpisodeKey = null;
let drawdownContributionRequest;
let drawdownChart;
let hasChartSelection = false;
let instrumentChart;
let activePreset = '1Y';
let busy = false;
let requestController;
let savedViewRequest;
let refreshConnectionError;
let selectedBenchmark = '';
let selectedInstrument = '';
let rankingBasis = 'rate';
let rankingLimit = '10';
let waterfallMode = 'calculation';
let tableSorts = {};
let securitySearch = '';
let dividendMonth = '';
let dividendPayer = '';
let dividendRange = '';
let securityActivity;
let activityKey = '';
const activityPages = { dividends: 0, transactions: 0 };
const activityPageSize = 25;
let excludedGroups = new Set();
let allocationDate = '';
let allocationFrameController;
let allocationFrameKey = '';
let allocationFramePromise;
const allocationFrames = new Map();
let allocationTransition = 0;
let allocationTimer;
let allocationPlaying = false;
let allocationPlaybackTimer;
let allocationPlaybackGeneration = 0;
let currentRoute = 'overview';
let currentRouteKey = '';
let routeGeneration = 0;
let restoringScroll = false;
let selectedLiveQuote = '';
let liveQuoteChart;
let liveRowsKey = '';
let liveMode;
let liveFrozenHistory;
let liveHoveredTime;
let livePollBusy = false;
let liveConnectionError = false;
let market;
let priceRequestPending = false;
let priceActionError;
let marketConnectionError = false;

function money(value, signed = false) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: report.currency, signDisplay: signed ? 'exceptZero' : 'auto' }).format(value / 100);
}

function tone(id, value) {
  byId(id).classList.toggle('positive', value > 0);
  byId(id).classList.toggle('negative', value < 0);
}

function cell(row, value, numeric = false, secondary) {
  const td = document.createElement('td');
  td.textContent = value;
  if (numeric) td.classList.add('numeric');
  if (secondary) {
    const detail = document.createElement('div');
    detail.className = 'table-secondary';
    detail.textContent = secondary;
    td.append(detail);
  }
  row.append(td);
}

function emptyRow(body, columns, message) {
  const row = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = columns;
  td.className = 'empty';
  td.textContent = message;
  row.append(td);
  body.append(row);
}

// Sort raw values, retain input order for ties, and keep missing values last in either direction.
const originalAmount = field => row => [row.currency, row[field]];
const sortColumns = {
  'holdings-body': ['name', 'value', 'weight', 'quoteDate'],
  'dividends-body': ['date', 'security', 'gross', 'taxes', 'fees', 'net'],
  'gainers-body': ['name', 'rate', 'gain', 'impact'],
  'decliners-body': ['name', 'rate', 'gain', 'impact'],
  'security-dividends-body': ['date', originalAmount('gross'), originalAmount('taxes'), originalAmount('fees'), originalAmount('net'), 'reportingNet'],
  'security-transactions-body': ['date', row => `${row.type} ${row.owner}`, 'shares', originalAmount('amount'), originalAmount('taxes'), originalAmount('fees'), 'reportingAmount'],
  'live-quotes-body': [row => row.quote.name, row => row.quote.currency, row => [row.quote.currency, row.quote.last], row => liveDailyChange(row.quote), row => [row.quote.currency, row.quote.bid], row => [row.quote.currency, row.quote.ask], row => [row.quote.currency, row.quote.dayHigh], row => [row.quote.currency, row.quote.dayLow], row => row.quote.receivedAt, row => row.quote.marketDataType],
  'waterfall-body': ['label', 'amount']
};
function compareValues(a, b) {
  if (Array.isArray(a)) return compareValues(a[0], b[0]) || compareValues(a[1], b[1]);
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}
function sortedRows(id, rows) {
  const sort = tableSorts[id];
  if (!sort) return rows;
  const field = sortColumns[id][sort.column];
  const value = row => typeof field === 'function' ? field(row) : row[field];
  const missing = v => v == null || (Array.isArray(v) && v[1] == null);
  return rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const av = value(a.row), bv = value(b.row);
    if (missing(av) || missing(bv)) return Number(missing(av)) - Number(missing(bv)) || a.index - b.index;
    return (sort.direction === 'asc' ? 1 : -1) * compareValues(av, bv) || a.index - b.index;
  }).map(item => item.row);
}
function sortLabel(heading, label) { (heading.querySelector('button') || heading).textContent = label; }
function updateSortHeaders() {
  for (const [id] of Object.entries(sortColumns)) {
    const headers = byId(id).closest('table').querySelectorAll('thead th');
    headers.forEach((heading, column) => {
      const active = tableSorts[id]?.column === column;
      heading.setAttribute('aria-sort', active ? (tableSorts[id].direction === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }
}
for (const [id, columns] of Object.entries(sortColumns)) {
  byId(id).closest('table').querySelectorAll('thead th').forEach((heading, column) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'sort-button';
    button.textContent = heading.textContent;
    if (typeof columns[column] === 'function' && id.startsWith('security-') && column > 1) button.title = 'Original amounts are grouped by currency, then sorted by amount.';
    button.addEventListener('click', () => {
      const previous = tableSorts[id];
      tableSorts[id] = { column, direction: previous?.column === column && previous.direction === 'asc' ? 'desc' : 'asc' };
      if (id.startsWith('security-')) activityPages[id.includes('transactions') ? 'transactions' : 'dividends'] = 0;
      syncRouteUrl(); updateSortHeaders();
      if (id === 'live-quotes-body') renderLiveQuotes();
      else if (id === 'dividends-body') renderDividendLedger();
      else if (report) render();
    });
    heading.replaceChildren(button);
  });
}

const routeMeta = {
  overview: 'Portfolio overview',
  performance: 'Portfolio performance',
  drawdown: 'Portfolio drawdown',
  returns: 'Returns calendar',
  'monthly-bridge': 'Monthly portfolio bridge',
  'portfolio-comparison': 'Portfolio comparison',
  waterfall: 'Performance waterfall',
  allocation: 'Allocation & concentration',
  holdings: 'Holdings & cash',
  dividends: 'Received dividends',
  performers: 'Top gainers & decliners',
  'live-quotes': 'Live quotes',
  instrument: 'Instrument detail'
};

function routeUrl() {
  const params = new URLSearchParams();
  params.set('view', portfolioView);
  if (reportingCurrencies.includes(reportingCurrency)) params.set('currency', reportingCurrency);
  if (byId('from').value) params.set('from', byId('from').value);
  if (byId('to').value) params.set('to', byId('to').value);
  if (selectedBenchmark) params.set('benchmark', selectedBenchmark);
  if (mode !== 'return') params.set('mode', mode);
  if (activePreset) params.set('preset', activePreset);
  if (currentRoute === 'live-quotes' && selectedLiveQuote) params.set('quote', selectedLiveQuote);
  if (currentRoute === 'instrument' && instrumentCurrency === 'portfolio') params.set('priceCurrency', 'portfolio');
  if (instrumentChartMode !== 'price') params.set('instrumentChart', instrumentChartMode);
  if (allocationColor !== 'allocation') params.set('allocationColor', allocationColor);
  if (rankingBasis !== 'rate') params.set('basis', rankingBasis);
  if (currentRoute === 'allocation' && allocationDate) params.set('asof', allocationDate);
  if (currentRoute === 'allocation' && allocationGrouping !== 'position') params.set('group', allocationGrouping);
  if (securitySearch) params.set('q', securitySearch);
  if (excludedGroups.size) params.set('exclude', [...excludedGroups].sort().join(','));
  if (rankingLimit !== '10') params.set('entries', rankingLimit);
  if (waterfallMode !== 'calculation') params.set('waterfall', waterfallMode);
  if (Object.keys(tableSorts).length) params.set('sort', Object.entries(tableSorts).map(([id, sort]) => `${id}:${sort.column}:${sort.direction}`).join(','));
  const route = currentRoute === 'instrument' ? `instrument/${encodeURIComponent(selectedInstrument)}` : currentRoute;
  return `#/${route}${params.size ? `?${params}` : ''}`;
}

function saveEntryState() {
  if (restoringScroll || !history.state?.appEntry) return;
  const tableScrolls = {};
  for (const scroller of document.querySelectorAll('.table-scroll')) {
    const id = scroller.querySelector('tbody[id], svg[id]')?.id;
    if (id && scroller.scrollLeft) tableScrolls[id] = scroller.scrollLeft;
  }
  history.replaceState({ ...history.state, routeKey: location.hash, scrollY: window.scrollY, selected, instrumentSelected, drawdownSelected, drawdownEpisodeKey, tableScrolls, activityPages: { ...activityPages } }, '', location.href);
}

function syncRouteUrl() {
  const url = routeUrl();
  history.replaceState({ ...history.state, appEntry: true, routeKey: url,
    scrollY: restoringScroll ? (history.state?.scrollY || 0) : window.scrollY, selected, instrumentSelected, drawdownSelected }, '', url);
  const filters = url.includes('?') ? url.slice(url.indexOf('?')) : '';
  for (const anchor of document.querySelectorAll('a[href^="#/"]:not([data-fixed-period])')) anchor.setAttribute('href', anchor.hash.split('?')[0] + filters);
  if (report) {
    periodLink('week-link', 'performance', report.week.openingDate, report.week.closingDate);
    periodLink('month-link', 'performance', report.month.openingDate, report.month.closingDate, 'MTD');
    periodLink('year-link', 'performance', report.year.openingDate, report.year.closingDate, 'YTD');
    const yearStart = iso(monthsBefore(report.today, 12));
    periodLink('dividend-year-link', 'dividends', yearStart, report.today, '1Y');
    byId('dividend-empty-action').hidden = report.dividends.length > 0
      || report.period.openingDate <= yearStart && report.period.closingDate === report.today;
    if (currentRoute === 'allocation') byId('allocation-holdings').href = allocationTarget('holdings');
  }
}

function periodLink(id, route, from, to, preset) {
  const params = new URLSearchParams(routeUrl().split('?')[1] || '');
  params.set('from', from); params.set('to', to);
  params.delete('asof');
  if (preset) params.set('preset', preset); else params.delete('preset');
  byId(id).href = `#/${route}?${params}`;
}

function setSectionMenu(open, focusToggle = false) {
  const toggle = byId('section-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  if (focusToggle) toggle.focus();
}
byId('section-toggle').addEventListener('click', event => setSectionMenu(event.currentTarget.getAttribute('aria-expanded') !== 'true'));

function showRoute() {
  hideWaterfallTooltip();
  const quotePage = currentRoute === 'live-quotes';
  if (currentRoute === 'portfolio-comparison') byId('view-selector-label').hidden = true;
  byId('portfolio-scope').hidden = quotePage;
  byId('warnings').hidden = quotePage;
  byId('instrument-icon').hidden = currentRoute !== 'instrument';
  const instrumentPage = currentRoute === 'instrument';
  document.body.classList.toggle('instrument-page', instrumentPage);
  document.body.classList.toggle('overview-page', currentRoute === 'overview');
  byId('instrument-current').hidden = !instrumentPage;
  const dateMenu = byId('instrument-date-menu'), dateControls = byId('date-controls');
  const hasPeriod = !['live-quotes', 'allocation'].includes(currentRoute);
  dateMenu.hidden = !hasPeriod;
  byId('allocation-context').hidden = currentRoute !== 'allocation';
  if (currentRoute === 'allocation' && report) text('allocation-context', `As of ${dateLabel(report.asOf)}`);
  if (report && hasPeriod) {
    const range = `${dateLabel(report.period.openingDate)} – ${dateLabel(report.period.closingDate)}`;
    text('period-context', range);
    dateMenu.querySelector('summary').setAttribute('aria-label', `Select date range · ${range}`);
  }
  if (hasPeriod) byId('instrument-date-popover').append(dateControls);
  else dateMenu.open = false;
  byId('market-menu').hidden = currentRoute !== 'overview';
  if (currentRoute !== 'overview') byId('market-menu').open = false;
  byId('date-to-label').hidden = currentRoute === 'overview';
  text('date-menu-title', currentRoute === 'overview' ? 'Period ending today' : 'Date range');
  document.body.classList.toggle('quote-page', quotePage);
  text('portfolio-label', quotePage ? 'Independent, read-only quote watchlist' : report?.label || 'Loading portfolio…');
  const refreshLabel = quotePage ? 'Refresh quotes' : 'Refresh dashboard';
  byId('refresh').setAttribute('aria-label', refreshLabel); byId('refresh').title = refreshLabel;
  const title = routeMeta[currentRoute] || routeMeta.overview;
  text('page-title', currentRoute === 'instrument' && report?.instrument?.name ? report.instrument.name : title);
  text('current-section', currentRoute === 'instrument' ? 'Holdings' : title);
  for (const section of document.querySelectorAll('[data-page]')) {
    section.hidden = section.dataset.page !== currentRoute || section.id === 'warnings' && !report?.warnings?.length;
  }
  byId('security-filter').hidden = !['holdings', 'performers'].includes(currentRoute);
  byId('date-controls').hidden = !hasPeriod;
  for (const link of document.querySelectorAll('nav [data-route]')) {
    const active = link.dataset.route === currentRoute || currentRoute === 'instrument' && link.dataset.route === 'holdings';
    link.classList.toggle('nav-active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
}

function parseRoute() {
  const match = location.hash.match(/^#\/(overview|performance|holdings|allocation|dividends|performers|waterfall|returns|monthly-bridge|portfolio-comparison|drawdown|live-quotes|instrument\/([^?]+))(?:\?(.*))?$/);
  if (!match) return { page: 'overview', instrument: '', params: new URLSearchParams() };
  const page = match[1].startsWith('instrument/') ? 'instrument' : match[1];
  let instrument = '';
  try { instrument = page === 'instrument' ? decodeURIComponent(match[2]) : ''; } catch { instrument = ''; }
  return { page, instrument, params: new URLSearchParams(match[3] || '') };
}

async function enterRoute() {
  stopAllocationPlayback();
  const key = `${location.hash}|${history.state?.entryId || ''}`;
  if (key === currentRouteKey) return;
  currentRouteKey = key;
  savedViewRequest?.abort();
  const generation = ++routeGeneration;
  const saved = history.state || {};
  const restore = saved.routeKey === location.hash ? Number(saved.scrollY || 0) : 0;
  clearTimeout(scrollTimer);
  clearTimeout(allocationTimer); allocationTimer = null;
  restoringScroll = true;
  const route = parseRoute();
  portfolioView = ['primary', 'secondary', 'combined'].includes(route.params.get('view')) ? route.params.get('view') : 'primary';
  if (route.page === 'portfolio-comparison') portfolioView = !report || report.views?.includes('combined') ? 'combined' : 'primary';
  byId('view-selector').value = portfolioView;
  reportingCurrency = reportingCurrencies.includes(route.params.get('currency')) ? route.params.get('currency') : null;
  updateCurrencyOptions();
  currentRoute = route.page; selectedInstrument = route.instrument;
  if (currentRoute !== 'drawdown') drawdownContributionRequest?.controller.abort();
  allocationColor = route.params.get('allocationColor') === 'performance' ? 'performance' : 'allocation';
  const grouping = route.params.get('group');
  allocationGrouping = currentRoute === 'allocation' && exposureGroupings.includes(grouping) ? grouping : 'position';
  instrumentChartMode = route.params.get('instrumentChart') === 'return' ? 'return' : 'price';
  instrumentCurrency = route.params.get('priceCurrency') === 'portfolio' ? 'portfolio' : 'native';
  if (currentRoute === 'allocation') allocationDate = route.params.get('asof') || allocationDate || route.params.get('to') || report?.today || '';
  selectedLiveQuote = route.params.get('quote') || selectedLiveQuote;
  selectedBenchmark = route.params.get('benchmark') || '';
  const requestedMode = route.params.get('mode');
  mode = chartModes.includes(requestedMode) ? requestedMode : 'return';
  activePreset = route.params.get('preset') || null;
  rankingBasis = route.params.get('basis') === 'gain' ? 'gain' : 'rate';
  updateChoiceButtons();
  excludedGroups = new Set((route.params.get('exclude') || '').split(',').filter(Boolean));
  securitySearch = (route.params.get('q') || '').slice(0, 120);
  byId('security-search').value = securitySearch;
  rankingLimit = ['10', '25', '50', 'all'].includes(route.params.get('entries')) ? route.params.get('entries') : '10';
  byId('ranking-limit').value = rankingLimit;
  waterfallMode = route.params.get('waterfall') === 'contributions' ? 'contributions' : 'calculation';
  updateChoiceButtons();
  tableSorts = {};
  for (const value of (route.params.get('sort') || '').slice(0, 1000).split(',')) {
    const [id, column, direction] = value.split(':');
    if (Object.hasOwn(sortColumns, id) && /^\d+$/.test(column || '') && Number(column) < sortColumns[id].length && ['asc', 'desc'].includes(direction)) tableSorts[id] = { column: Number(column), direction };
  }
  updateSortHeaders();
  const from = route.params.get('from'), to = route.params.get('to');
  if (from) byId('from').value = from;
  if (to) byId('to').value = to;
  if (report && (!from || !to)) {
    byId('from').value = from || report.period.openingDate;
    byId('to').value = to || report.period.closingDate;
  }
  if (!history.state?.appEntry) history.replaceState({ appEntry: true, canAppBack: false, routeKey: location.hash }, '', location.href);
  if (Number.isInteger(saved.selected)) { selected = saved.selected; hasChartSelection = true; }
  instrumentSelected = Number.isInteger(saved.instrumentSelected) ? saved.instrumentSelected : instrumentSelected;
  drawdownSelected = Number.isInteger(saved.drawdownSelected) ? saved.drawdownSelected : drawdownSelected;
  drawdownEpisodeKey = saved.drawdownEpisodeKey ?? null;
  setSectionMenu(false);
  showRoute();
  const data = await load(from || byId('from').value, to || byId('to').value);
  if (generation !== routeGeneration) return;
  if (currentRoute === 'instrument' && saved.activityPages) {
    for (const kind of ['dividends', 'transactions']) {
      activityPages[kind] = Number.isInteger(saved.activityPages[kind]) ? saved.activityPages[kind] : 0;
      renderActivityTable(kind);
    }
  }
  showRoute();
  syncRouteUrl();
  currentRouteKey = `${location.hash}|${history.state?.entryId || ''}`;
  selected = Number.isInteger(saved.selected) ? saved.selected : selected;
  if (report) { updateCursor(); }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (generation !== routeGeneration) return;
    restoringScroll = true; window.scrollTo(0, restore);
    for (const [id, left] of Object.entries(saved.tableScrolls || {})) {
      if (Number.isFinite(left)) byId(id)?.closest('.table-scroll')?.scrollTo({ left });
    }
    setTimeout(() => {
      if (generation !== routeGeneration) return;
      restoringScroll = false;
      saveEntryState();
    }, 220);
  }));
  return data;
}

function navigate(href) {
  const url = new URL(href, location.href);
  let hash = url.hash;
  if (!hash.includes('?') && location.hash.includes('?')) hash += location.hash.slice(location.hash.indexOf('?'));
  if (!hash.startsWith('#/')) return;
  saveEntryState();
  const newState = { appEntry: true, canAppBack: true, routeKey: hash, scrollY: 0, selected, instrumentSelected, drawdownSelected,
    entryId: `${Date.now()}-${Math.random()}` };
  history.pushState(newState, '', hash);
  currentRouteKey = '';
  enterRoute();
}

document.addEventListener('click', event => {
  if (event.target.closest('a.skip[href="#main"]')) {
    event.preventDefault();
    byId('main').tabIndex = -1;
    byId('main').focus();
    return;
  }
  const anchor = event.target.closest('a[href^="#/"]');
  if (!anchor || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (anchor.id === 'instrument-back' && history.state?.canAppBack) { saveEntryState(); history.back(); return; }
  if (anchor.closest('#section-nav') && byId('section-toggle').getAttribute('aria-expanded') === 'true') setSectionMenu(false, true);
  navigate(anchor.href);
});
window.addEventListener('popstate', enterRoute);
window.addEventListener('hashchange', enterRoute);
window.history.scrollRestoration = 'manual';
let scrollTimer;
window.addEventListener('scroll', () => {
  if (restoringScroll) return;
  clearTimeout(scrollTimer); scrollTimer = setTimeout(saveEntryState, 120);
}, { passive: true });

function render() {
  text('portfolio-label', report.label);
  text('valuation-note', `Daily valuations in ${report.currency} · prices from the loaded file`);
  byId('demo-badge').hidden = !report.demo;
  renderTotalValue(report.totalValue);
  text('total-date', `As of ${dateLabel(report.asOf)}`);
  text('day-gain', money(report.day.gain, true));
  tone('day-gain', report.day.gain);
  for (const key of ['day', 'week', 'month', 'year']) {
    const period = report[key];
    text(key + '-return', percent(period.rate));
    tone(key + '-return', period.rate);
  }
  text('day-dates', `${dateLabel(report.day.openingDate)} → ${dateLabel(report.day.closingDate)}`);
  const weekDates = `${dateLabel(report.week.openingDate)} → ${dateLabel(report.week.closingDate)}`;
  byId('week-link').title = weekDates;
  renderOverviewPeriodGains();
  const dividends = report.dividends.reduce((sum, dividend) => sum + dividend.net, 0);
  text('dividend-total', money(dividends));
  text('dividend-count', `${report.dividends.length} received payment${report.dividends.length === 1 ? '' : 's'}`);
  text('period-dates', `${dateLabel(report.period.openingDate)} — ${dateLabel(report.period.closingDate)}`);
  text('value-change', money(report.period.valueChange, true));
  text('net-flows', money(report.period.netFlows, true));
  text('investment-gain', money(report.period.gain, true));
  if (currentRoute !== 'allocation') {
    byId('from').value = report.period.openingDate; byId('to').value = report.period.closingDate;
  } else if (!byId('from').value || !byId('to').value) {
    const [year, month, day] = report.today.split('-').map(Number);
    byId('to').value = report.today;
    byId('from').value = iso(new Date(Date.UTC(year - 1, month - 1, Math.min(day, new Date(Date.UTC(year - 1, month, 0)).getUTCDate()), 12)));
  }
  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  text('day-label', report.asOf === localToday ? 'Today’s performance' : 'Daily performance');
  byId('from').max = report.period.closingDate;
  byId('to').max = localToday;
  for (const button of document.querySelectorAll('[data-period]')) button.setAttribute('aria-pressed', String(button.dataset.period === activePreset));
  renderNotifications();
  renderPortfolioScope();
  const holdings = byId('holdings-body');
  holdings.replaceChildren();
  const visibleHoldings = report.holdings.filter(matchesSecurity);
  text('holding-count', `${visibleHoldings.length} of ${report.holdings.length} positions`);
  for (const holding of sortedRows('holdings-body', visibleHoldings)) {
    const row = document.createElement('tr');
    const nameCell = document.createElement('td');
    nameCell.append(assetIcon(holding.name, holding.icon || report.icons?.[holding.uuid]));
    if (holding.type === 'security' && holding.uuid) {
      const link = document.createElement('a'); link.className = 'instrument-link';
      const filters = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?')) : '';
      link.href = `#/instrument/${encodeURIComponent(holding.uuid)}${filters}`;
      link.textContent = holding.name;
      nameCell.append(link);
    } else nameCell.append(document.createTextNode(holding.name));
    row.append(nameCell);
    cell(row, money(holding.value), true);
    cell(row, weight(holding.weight), true);
    cell(row, holding.quoteDate ? dateLabel(holding.quoteDate) : '—');
    const livePrice = document.createElement('td'), liveValue = document.createElement('td');
    livePrice.className = 'holding-live-price numeric'; liveValue.className = 'holding-live-value numeric';
    livePrice.dataset.uuid = holding.uuid || ''; liveValue.dataset.uuid = holding.uuid || '';
    row.append(livePrice, liveValue);
    holdings.append(row);
  }
  if (!visibleHoldings.length) emptyRow(holdings, 6, securitySearch ? 'No positions match your search.' : 'No holdings or cash accounts at this valuation date.');
  renderHoldingsLive();
  renderOverviewLive();
  renderInstrument(report.instrument);
  if (!livePerformersPeriod()) renderRankings(report.rankings);
  renderWaterfall(report.waterfall);
  renderReturnsCalendar();
  if (currentRoute === 'monthly-bridge') renderMonthlyBridge();
  if (currentRoute === 'portfolio-comparison') renderPortfolioComparison();
  renderDrawdown();
  renderAllocation();
  if (currentRoute === 'dividends') renderDividendIncome(dividends);
  text('revision', `Snapshot ${report.revision.slice(0, 12)} · loaded ${new Date(report.loadedAt).toLocaleString()}`);
  renderBenchmarkOptions();
  renderFreshness();
  setMarket(report.market);
  drawChart();
  byId('dashboard').hidden = false;
  showRoute();
}

function monthLabel(month, format = 'short') {
  return new Date(month + '-01T12:00:00Z').toLocaleDateString(undefined, { month: format, year: format === 'short' ? '2-digit' : 'numeric', timeZone: 'UTC' });
}

function renderDividendIncome(total) {
  const { openingDate, closingDate } = report.period;
  const range = JSON.stringify([portfolioView, report.currency, openingDate, closingDate, report.scope?.excluded]);
  if (range !== dividendRange) {
    dividendRange = range;
    dividendMonth = dividendPayer = '';
  }

  text('dividend-period-net', money(total));
  text('dividend-period-payments', `${report.dividends.length} booked payments`);
  const trailing = report.dividendIncome;
  text('dividend-trailing-net', Number.isFinite(trailing?.net) ? money(trailing.net) : 'Unavailable');
  text('dividend-trailing-dates', trailing ? `${dateLabel(trailing.openingDate)} – ${dateLabel(trailing.closingDate)}` : '');

  const monthly = new Map(), payers = new Map();
  for (const payment of report.dividends) {
    const month = payment.date.slice(0, 7);
    monthly.set(month, (monthly.get(month) || 0) + payment.net);
    payers.set(payment.security, (payers.get(payment.security) || 0) + payment.net);
  }
  if (!monthly.has(dividendMonth)) dividendMonth = '';
  if (!payers.has(dividendPayer)) dividendPayer = '';
  renderDividendMonths(monthly, openingDate, closingDate);
  renderDividendPayers(payers);
  renderDividendLedger();
}

function renderDividendMonths(monthly, openingDate, closingDate) {
  const chart = byId('dividend-months');
  const previousScroll = chart.scrollLeft;
  chart.replaceChildren();
  if (!monthly.size) {
    text('dividend-month-scale', '');
    chart.textContent = 'No payments in this period.';
    return;
  }

  const values = [...monthly.values()];
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  text('dividend-month-scale', `${money(low)} to ${money(high)}`);
  const scale = high - low || 1;
  const zero = high === low ? 100 : high / scale * 100;
  chart.style.setProperty('--dividend-zero', `${zero}%`);
  const date = new Date(openingDate + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  date.setUTCDate(1);
  for (let month = iso(date).slice(0, 7); month <= closingDate.slice(0, 7); month = iso(date).slice(0, 7)) {
    const amount = monthly.get(month) ?? 0;
    const label = monthLabel(month);
    const button = document.createElement('button'), plot = document.createElement('span');
    const bar = document.createElement('span'), caption = document.createElement('span');
    button.type = 'button';
    button.dataset.month = month;
    button.disabled = !monthly.has(month);
    const detail = `${monthLabel(month, 'long')} · ${button.disabled ? 'No payments' : money(amount)}`;
    button.title = detail;
    button.setAttribute('aria-label', detail);
    plot.className = 'dividend-plot';
    bar.className = amount < 0 ? 'dividend-bar negative' : 'dividend-bar';
    bar.style.top = `${amount > 0 ? zero - amount / scale * 100 : zero}%`;
    bar.style.height = `${Math.abs(amount) / scale * 100}%`;
    if (!button.disabled) plot.append(bar);
    caption.textContent = label;
    button.append(plot, caption);
    button.addEventListener('click', () => {
      dividendMonth = dividendMonth === month ? '' : month;
      renderDividendLedger();
    });
    chart.append(button);
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  chart.scrollLeft = previousScroll;
}

function renderDividendPayers(payers) {
  const list = byId('dividend-payers');
  list.replaceChildren();
  const top = [...payers].filter(([, net]) => net > 0)
    .sort(([name, net], [other, otherNet]) => otherNet - net || name.localeCompare(other)).slice(0, 5);
  for (const [payer, net] of top) {
    const item = document.createElement('li'), button = document.createElement('button');
    const name = document.createElement('span'), amount = document.createElement('strong');
    button.type = 'button';
    button.dataset.payer = payer;
    name.textContent = payer;
    amount.textContent = money(net);
    button.append(name, amount);
    button.addEventListener('click', () => {
      dividendPayer = dividendPayer === payer ? '' : payer;
      renderDividendLedger();
    });
    item.append(button); list.append(item);
  }
  if (!top.length) {
    const empty = document.createElement('li'); empty.textContent = 'No positive net payments in this period.'; list.append(empty);
  }
}

function renderDividendLedger() {
  const income = byId('dividends-body');
  income.replaceChildren();
  text('income-currency', `All amounts in ${report.currency}`);
  const payments = report.dividends.filter(dividend => (!dividendMonth || dividend.date.startsWith(dividendMonth))
    && (!dividendPayer || dividend.security === dividendPayer));
  for (const dividend of sortedRows('dividends-body', payments)) {
    const row = document.createElement('tr');
    cell(row, dateLabel(dividend.date), false, dividend.account);
    cell(row, dividend.security, false, dividend.originalCurrency !== report.currency ? `Original net: ${new Intl.NumberFormat(undefined, { style: 'currency', currency: dividend.originalCurrency }).format(dividend.originalNet / 100)}` : null);
    for (const field of ['gross', 'taxes', 'fees', 'net']) cell(row, money(dividend[field]), true);
    income.append(row);
  }
  if (!payments.length) emptyRow(income, 6, report.dividends.length ? 'No payments match these filters.' : 'No dividend payments in this period.');
  const filters = [dividendMonth && monthLabel(dividendMonth, 'long'), dividendPayer].filter(Boolean);
  const selection = filters.length ? ` · ${filters.join(' · ')} · ${money(payments.reduce((sum, payment) => sum + payment.net, 0))} net` : '';
  text('dividend-payment-summary', `${payments.length} of ${report.dividends.length} payments${selection}`);
  byId('dividend-clear').hidden = !filters.length;
  for (const button of byId('dividend-months').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.month === dividendMonth));
  for (const button of byId('dividend-payers').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.payer === dividendPayer));
}

byId('dividend-clear').addEventListener('click', () => {
  dividendMonth = dividendPayer = '';
  renderDividendLedger();
  byId('dividend-payment-summary').focus();
});

const liveTime = value => new Date(value).toLocaleTimeString(undefined, { hour12: false });
// Round presentation only; valuations and returns retain the original quote precision.
const livePriceFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const livePriceNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });

function renderTotalValue(value, animate = false) {
  const cell = byId('total-value');
  cell.classList.toggle('value-masked', discreetMode);
  if (discreetMode) {
    cell.textContent = '••••••';
    cell.setAttribute('aria-label', 'Portfolio value hidden');
    cell.dataset.value = ''; cell.dataset.direction = ''; cell.dataset.changedAt = '';
    cell.classList.remove('quote-up', 'quote-down');
  } else {
    cell.removeAttribute('aria-label');
    cell.textContent = money(value);
    cell.classList.add('live-price');
    if (animate) renderQuotePulse(cell, value, Number.isSafeInteger(value));
  }
}

function renderOverviewPeriodGains() {
  for (const key of ['week', 'month', 'year']) {
    const id = key + '-gain';
    const cell = byId(id);
    const gain = report[key].gain;
    cell.classList.toggle('value-masked', discreetMode);
    text(id, discreetMode ? '••••••' : money(gain, true));
    tone(id, discreetMode ? 0 : gain);
    if (discreetMode) cell.setAttribute('aria-label', `${byId(key + '-link').getAttribute('aria-label')} gain hidden`);
    else cell.removeAttribute('aria-label');
  }
}

function updateDiscreetMode() {
  const button = byId('discreet-mode');
  button.setAttribute('aria-pressed', String(discreetMode));
  button.title = discreetMode ? 'Show total portfolio value' : 'Hide total portfolio value';
  if (report) {
    renderOverviewPeriodGains();
    renderOverviewLive();
  }
}

byId('discreet-mode').addEventListener('click', () => {
  discreetMode = !discreetMode;
  try { localStorage.setItem(discreetPreferenceKey, String(discreetMode)); } catch { /* Keep the session preference. */ }
  updateDiscreetMode();
});
window.addEventListener('storage', event => {
  if (event.key !== discreetPreferenceKey && event.key !== null) return;
  discreetMode = event.newValue === 'true'; updateDiscreetMode();
});
updateDiscreetMode();

function renderQuotePulse(cell, value, valid) {
  const previous = cell.dataset.value ? Number(cell.dataset.value) : null;
  const changed = valid && previous !== null && value !== previous;
  if (changed) {
    cell.dataset.direction = value > previous ? 'up' : 'down';
    cell.dataset.changedAt = String(performance.now());
    cell.classList.remove('quote-up', 'quote-down');
    void cell.offsetWidth; // Restart the pulse for every new tick, including successive moves in one direction.
    cell.classList.add(`quote-${cell.dataset.direction}`);
  } else if (!valid || performance.now() - Number(cell.dataset.changedAt || 0) > 1300) {
    cell.dataset.direction = '';
    cell.classList.remove('quote-up', 'quote-down');
  }
  cell.dataset.value = valid ? String(value) : '';
}

function renderLivePrice(cell, value, currency, field) {
  const valid = Number.isFinite(value) && value > 0;
  if (!cell.firstElementChild) {
    const arrow = document.createElement('span');
    arrow.className = 'quote-direction'; arrow.setAttribute('aria-hidden', 'true');
    cell.replaceChildren(arrow, document.createElement('span'));
  }
  renderQuotePulse(cell, valid ? Number(livePriceNumber.format(value)) : null, valid);
  const direction = cell.dataset.direction;
  cell.firstElementChild.textContent = direction === 'up' ? '↑' : direction === 'down' ? '↓' : String.fromCharCode(160);
  const formatted = valid ? livePriceFormat.format(value) : '—';
  cell.lastElementChild.textContent = formatted;
  cell.classList.add('numeric', 'live-price');
  cell.setAttribute('aria-label', `${field}: ${formatted} ${currency}${direction ? `, ${direction} since previous update` : ''}`);
}


function renderPortfolioScope() {
  const options = report.scope?.options || [];
  const description = excludedGroups.size ? `Portfolio filters · ${excludedGroups.size} excluded` : 'Portfolio filters · all groups included';
  byId('scope-summary').setAttribute('aria-label', description);
  byId('scope-summary').title = description;
  text('scope-context', excludedGroups.size ? `${excludedGroups.size} excluded` : 'All groups');
  const holder = byId('scope-options');
  const key = JSON.stringify([options, [...excludedGroups].sort()]);
  if (holder.dataset.key === key) return;
  holder.dataset.key = key; holder.replaceChildren();
  for (const type of [...new Set(options.map(option => option.type))]) {
    const fieldset = document.createElement('fieldset'), legend = document.createElement('legend');
    legend.textContent = type; fieldset.append(legend);
    for (const option of options.filter(option => option.type === type)) {
      const label = document.createElement('label'), checkbox = document.createElement('input');
      checkbox.type = 'checkbox'; checkbox.checked = excludedGroups.has(option.id); checkbox.value = option.id;
      checkbox.addEventListener('change', () => {
        stopAllocationPlayback();
        if (checkbox.checked) excludedGroups.add(option.id); else excludedGroups.delete(option.id);
        syncRouteUrl(); load(byId('from').value, byId('to').value);
      });
      label.append(checkbox, document.createTextNode(`Exclude ${option.name}`)); fieldset.append(label);
    }
    holder.append(fieldset);
  }
}

let readWarnings = new Set(), warningPortfolio = null;
function notificationItems() {
  const items = (report?.warnings || []).map(message => ({ key: message, message }));
  const quotes = market?.quotes, fx = market?.fx;
  if (quotes?.providerFailures) {
    const message = `${quotes.providerFailures} provider checks failed in the last confirmed run; previous prices for those feeds were retained.`;
    items.push({ key: `provider:${quotes.lastSuccessAt || 'unknown'}:${message}`, message });
  }
  if (quotes?.error) items.push({ key: `quote-error:${quotes.error}`, message: quotes.error });
  if (fx?.error) items.push({ key: `fx-error:${fx.error}`, message: fx.error });
  if (fx?.rateDate && new Date(fx.rateDate + 'T12:00:00Z') < new Date(Date.now() - 8 * 86400000))
    items.push({ key: `fx-stale:${fx.rateDate}`, message: 'Saved ECB rates are more than seven days old.' });
  return items;
}
function renderNotifications() {
  if (!report) return;
  const key = `portfolio-web-read-warnings:${report.label}`;
  if (warningPortfolio !== key) {
    warningPortfolio = key; readWarnings = new Set();
    try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(saved)) readWarnings = new Set(saved.filter(item => typeof item === 'string')); } catch { /* Storage can be disabled. */ }
  }
  const unread = notificationItems().filter(item => !readWarnings.has(item.key));
  text('warning-summary', unread.length ? `${unread.length} unread notification${unread.length === 1 ? '' : 's'}` : 'No unread notifications.');
  byId('warning-indicator').hidden = unread.length === 0;
  const summary = byId('warnings').querySelector('summary');
  summary.setAttribute('aria-label', unread.length ? `Notifications · ${unread.length} unread` : 'Notifications · none unread');
  const list = byId('warning-list'); list.replaceChildren();
  for (const item of unread) { const li = document.createElement('li'); li.textContent = item.message; list.append(li); }
  byId('mark-warnings-read').disabled = unread.length === 0;
}
byId('mark-warnings-read').addEventListener('click', () => {
  for (const item of notificationItems()) readWarnings.add(item.key);
  try { localStorage.setItem(warningPortfolio, JSON.stringify([...readWarnings])); } catch { /* Keep the session state. */ }
  renderNotifications();
});
for (const menu of document.querySelectorAll('.topbar-menu')) menu.addEventListener('toggle', () => {
  if (menu.open) for (const other of document.querySelectorAll('.topbar-menu')) if (other !== menu) other.open = false;
});
document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('.topbar-menu[open]')) if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (byId('section-toggle').getAttribute('aria-expanded') === 'true') setSectionMenu(false, true);
  for (const menu of document.querySelectorAll('.topbar-menu[open]')) { menu.open = false; menu.querySelector('summary').focus(); }
});
byId('scope-reset').addEventListener('click', () => {
  stopAllocationPlayback(); excludedGroups.clear(); syncRouteUrl(); load(byId('from').value, byId('to').value);
});

function holdingBrokerQuote(holding) {
  const feed = market?.liveQuotes;
  if (report.asOf !== report.today) return { message: 'Historical date' };
  if (feed?.mode !== 'ibkr') return { message: feed?.mode === 'demo' ? 'Simulation only' : 'Not connected' };
  const aliases = report.quoteKeys?.[holding.uuid] || [holding.uuid];
  let entry;
  for (const key of aliases) {
    const matches = (feed.quotes || []).filter(item => item.quote.key === key);
    if (matches.length > 1) return { message: 'Not mapped' };
    if (matches.length === 1) { entry = matches[0]; break; }
  }
  if (!entry) return { message: 'Not mapped' };
  const quote = entry.quote;
  if (quote.currency !== holding.quoteCurrency || !Number.isSafeInteger(quote.conId) || quote.conId <= 0) return { message: 'Identity mismatch' };
  if (quote.status === 'not_subscribed') return { message: 'Market-data permission needed' };
  if (quote.status === 'unresolved') return { message: 'Contract unresolved' };
  if (quote.status === 'waiting') return { message: 'Waiting for quote' };
  const received = Date.parse(quote.receivedAt), heartbeat = Date.parse(feed.generatedAt);
  if (quote.status !== 'active' || !Number.isFinite(received) || received > Date.now() + 60000) return { message: 'Quote unavailable' };
  if (holding.quoteDate && quote.receivedAt.slice(0, 10) < holding.quoteDate) return { message: 'Saved price is newer' };
  if (!['real_time', 'delayed', 'frozen', 'delayed_frozen'].includes(quote.marketDataType)
      || !Number.isFinite(quote.last) || quote.last <= 0 || !Number.isSafeInteger(holding.shares)) return { message: 'Price unavailable' };
  const stale = entry.stale || liveConnectionError || !feed.connected || !feed.available || !Number.isFinite(heartbeat)
    || Date.now() - received > 60000 || Date.now() - heartbeat > 8000;
  return { quote, stale, message: `${quote.marketDataType.replaceAll('_', ' ')} · ${quote.currency} · received ${new Date(received).toLocaleString()}${stale ? ' · stale' : ''}` };
}

function holdingFundsmithNav(holding) {
  const nav = market?.fundsmith;
  if (report.asOf !== report.today || !nav || nav.currency !== holding.quoteCurrency
      || !Number.isFinite(Number(nav.price)) || Number(nav.price) <= 0 || nav.date > report.today
      || holding.quoteDate && nav.date < holding.quoteDate) return null;
  const aliases = report.quoteKeys?.[holding.uuid] || [holding.uuid];
  if (!aliases.some(id => report.fundsmithIds?.includes(id))) return null;
  return { price: Number(nav.price), date: nav.date,
    message: `Fundsmith published NAV · ${nav.currency} · dated ${dateLabel(nav.date)}` };
}

function liveFxPair(from, to) {
  if (from === to) return { rate: 1, delayed: false };
  const feed = market?.liveQuotes;
  if (report.asOf !== report.today || feed?.mode !== 'ibkr') return null;
  const matches = (feed.quotes || []).filter(({ quote: q }) => q.key === `fx:${from}:${to}` || q.key === `fx:${to}:${from}`);
  if (matches.length !== 1) return null;
  const entry = matches[0], q = entry.quote;
  if (q.secType !== 'CASH' || !Number.isSafeInteger(q.conId) || q.conId <= 0
      || q.key !== `fx:${q.symbol}:${q.currency}` || !['real_time', 'delayed'].includes(q.marketDataType)
      || q.status !== 'active' || !Number.isFinite(Date.parse(q.receivedAt)) || Date.parse(q.receivedAt) > Date.now() + 60000
      || (market?.fx?.rateDate && q.receivedAt.slice(0, 10) < market.fx.rateDate) || !Number.isFinite(q.bid) || q.bid <= 0
      || !Number.isFinite(q.ask) || q.ask < q.bid) return null;
  const midpoint = q.bid / 2 + q.ask / 2;
  const rate = q.symbol === from ? midpoint : 1 / midpoint;
  const previousClose = Number.isFinite(q.previousClose) && q.previousClose > 0
    ? (q.symbol === from ? q.previousClose : 1 / q.previousClose) : null;
  const stale = entry.stale || liveConnectionError || !feed.connected || !feed.available || Date.now() - Date.parse(q.receivedAt) > 60000 || Date.now() - Date.parse(feed.generatedAt) > 8000;
  return Number.isFinite(rate) && rate > 0 ? { rate, previousClose, delayed: q.marketDataType === 'delayed', stale, receivedAt: q.receivedAt } : null;
}

function liveFxRate(currency) {
  const from = currency === 'GBX' ? 'GBP' : currency;
  const to = report.currency === 'GBX' ? 'GBP' : report.currency;
  if (!from || !to || from === to) return null;
  let result = liveFxPair(from, to);
  if (!result) {
    const source = liveFxPair(from, 'USD'), target = liveFxPair(to, 'USD');
    if (source && target) result = { rate: source.rate / target.rate,
      previousClose: source.previousClose && target.previousClose ? source.previousClose / target.previousClose : null,
      delayed: source.delayed || target.delayed, stale: source.stale || target.stale,
      receivedAt: source.receivedAt < target.receivedAt ? source.receivedAt : target.receivedAt };
  }
  if (!result) return null;
  const rate = result.rate * (report.currency === 'GBX' ? 100 : 1) / (currency === 'GBX' ? 100 : 1);
  const previousClose = result.previousClose * (report.currency === 'GBX' ? 100 : 1) / (currency === 'GBX' ? 100 : 1);
  return Number.isFinite(rate) && rate > 0 ? { ...result, rate, previousClose: Number.isFinite(previousClose) && previousClose > 0 ? previousClose : null } : null;
}

function brokerDayPerformance(holding) {
  const broker = holdingBrokerQuote(holding);
  if (!broker.quote || !Number.isFinite(broker.quote.previousClose) || broker.quote.previousClose <= 0) return null;
  const fx = holding.quoteCurrency === report.currency ? { rate: 1, previousClose: 1 } : liveFxRate(holding.quoteCurrency);
  if (!fx || !Number.isFinite(fx.previousClose) || fx.previousClose <= 0) return null;
  const current = broker.quote.last * fx.rate, previous = broker.quote.previousClose * fx.previousClose;
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return { rate: current / previous - 1, gain: Math.round((current - previous) * holding.shares / 1e8 * 100) };
}

function renderDailyBreakdown(gain) {
  if (currentRoute !== 'overview') return;
  const inputs = report.dailyAttribution;
  let price = 0, currency = 0, covered = 0;
  for (const position of inputs?.eligible || []) {
    const broker = position.uuid ? holdingBrokerQuote(position).quote : null;
    const nav = position.uuid && !broker ? holdingFundsmithNav(position) : null;
    const closingPrice = broker?.last ?? nav?.price ?? position.closingPrice;
    const closingFx = liveFxRate(position.quoteCurrency)?.rate ?? position.closingFxRate;
    if (!Number.isFinite(closingPrice) || !Number.isFinite(closingFx)) continue;
    const units = position.shares / 1e8;
    const opening = Math.round(position.openingPrice * units * position.openingFxRate * 100);
    const atOpeningFx = Math.round(closingPrice * units * position.openingFxRate * 100);
    const closing = Math.round(closingPrice * units * closingFx * 100);
    if (![opening, atOpeningFx, closing].every(Number.isSafeInteger)) continue;
    price += atOpeningFx - opening;
    currency += closing - atOpeningFx;
    covered++;
  }
  for (const [id, value] of [['price', covered ? price : null], ['fx', covered ? currency : null],
    ['other', gain - price - currency], ['total', gain]]) {
    text('day-breakdown-' + id, value == null ? '—' : money(value, true));
    tone('day-breakdown-' + id, value);
  }
  text('day-breakdown-coverage', inputs
    ? `${covered} of ${inputs.positions} closing positions and cash balances covered · saved opening values, live closing inputs where available`
    : 'Price and currency inputs unavailable for this period.');
}

function renderOverviewLive() {
  if (!report) return;
  let total = report.totalValue, covered = 0, fundsmithCovered = 0, delayed = 0, fxCovered = 0, delayedFx = 0, staleCount = 0, oldest = null;
  let fundsmithDate = null;
  const dailyAdjustments = new Map();
  for (const holding of report.holdings) {
    const fx = report.asOf === report.today && holding.quoteCurrency !== report.currency ? liveFxRate(holding.quoteCurrency) : null;
    const parts = holding.valuationParts?.length ? holding.valuationParts : [holding];
    let value = holding.value, broker = {}, fundsmith = null, adjusted = false;
    for (const part of parts) {
      const source = { ...holding, ...part };
      const partBroker = holding.type === 'security' ? holdingBrokerQuote(source) : {};
      const partFundsmith = holding.type === 'security' && !partBroker.quote ? holdingFundsmithNav(source) : null;
      const rate = fx?.rate ?? part.valuationFxRate;
      if (!Number.isFinite(rate) || rate <= 0) continue;
      let partValue;
      if (partBroker.quote || partFundsmith) partValue = Math.round((partBroker.quote?.last ?? partFundsmith.price) * part.shares / 1e8 * rate * 100);
      else if (fx && Number.isFinite(part.valuationFxRate) && part.valuationFxRate > 0)
        partValue = Math.round(part.value / part.valuationFxRate * rate);
      else continue;
      if (!Number.isSafeInteger(partValue)) continue;
      value += partValue - part.value;
      adjusted = true;
      if (partBroker.quote) broker = partBroker;
      if (partFundsmith) fundsmith = partFundsmith;
    }
    if (!adjusted) continue;
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value - holding.value)) continue;
    total += value - holding.value;
    if (holding.type === 'security' && holding.uuid) dailyAdjustments.set(holding.uuid, (dailyAdjustments.get(holding.uuid) || 0) + value - holding.value);
    if (broker.quote) {
      covered++;
      if (broker.stale) staleCount++;
      if (!oldest || broker.quote.receivedAt < oldest) oldest = broker.quote.receivedAt;
      if (broker.quote.marketDataType !== 'real_time') delayed++;
    }
    if (fundsmith) {
      fundsmithCovered++;
      if (!fundsmithDate || fundsmith.date < fundsmithDate) fundsmithDate = fundsmith.date;
    }
    if (fx) { fxCovered++; if (fx.delayed) delayedFx++; if (fx.stale) staleCount++; if (!oldest || fx.receivedAt < oldest) oldest = fx.receivedAt; }
  }
  const totalCell = byId('total-value');
  const basis = JSON.stringify([report.asOf, report.currency, report.scope?.excluded || []]);
  if (totalCell.dataset.basis !== basis) {
    totalCell.dataset.basis = basis;
    totalCell.dataset.value = '';
    totalCell.dataset.changedAt = '';
    totalCell.classList.remove('quote-up', 'quote-down');
  }

  const intraday = report.asOf === report.today && (covered > 0 || fundsmithCovered > 0 || fxCovered > 0);
  const delta = intraday ? total - report.totalValue : 0;
  const gain = report.day.gain + delta;
  renderDailyBreakdown(gain);
  const factor = report.day.closingValueReturnFactor;
  const rate = delta === 0 ? report.day.rate : Number.isFinite(report.day.rate) && Number.isFinite(factor)
    ? report.day.rate + delta * factor : null;
  text('day-gain', money(gain, true)); tone('day-gain', gain);
  text('day-return', percent(Number.isFinite(rate) ? rate : null)); tone('day-return', rate);
  for (const [id, value] of [['day-gain', gain], ['day-return', Number.isFinite(rate) ? Number(livePriceNumber.format(rate * 100)) : null]]) {
    const cell = byId(id);
    if (cell.dataset.basis !== basis) {
      cell.dataset.basis = basis; cell.dataset.value = ''; cell.dataset.changedAt = '';
      cell.classList.remove('quote-up', 'quote-down');
    }
    cell.classList.add('live-price');
    renderQuotePulse(cell, value, Number.isFinite(value));
  }
  text('day-live-status', intraday
    ? `${oldest ? `Oldest quote received ${new Date(oldest).toLocaleString()}` : ''}${fundsmithDate ? `${oldest ? ' · ' : ''}Fundsmith NAV dated ${dateLabel(fundsmithDate)}` : ''}${delayed || delayedFx ? ' · includes delayed data' : ''}${staleCount ? ' · includes stale data' : ''}`
    : report.asOf !== report.today ? 'Historical view · saved prices' : 'Live quotes unavailable · using saved prices');
  text('day-label', report.asOf === report.today ? (intraday ? `Today’s performance · ${covered || fxCovered ? 'IBKR' : 'Fundsmith NAV'}` : 'Today’s performance') : 'Daily performance');
  text('day-dates', `${dateLabel(report.day.openingDate)} → ${dateLabel(report.day.closingDate)}${intraday ? ' · intraday estimate' : ''}`);
  renderTotalValue(total, true);
  text('total-value-label', covered || fxCovered ? 'Portfolio value with IBKR quotes' : fundsmithCovered ? 'Portfolio value with Fundsmith NAV' : 'Total portfolio value');
  text('total-date', covered || fundsmithCovered || fxCovered
    ? `${covered} IBKR position${covered === 1 ? '' : 's'} and ${fundsmithCovered} Fundsmith position${fundsmithCovered === 1 ? '' : 's'} repriced · ${delayed ? `${delayed} delayed / frozen · ` : ''}${fxCovered ? `${fxCovered} positions with IBKR FX midpoint${delayedFx ? ' (includes delayed)' : ''}; saved FX elsewhere` : 'saved FX'}; stored prices for remaining positions. Charts and longer-period performance use saved prices.`
    : `As of ${dateLabel(report.asOf)} · stored prices`);
  renderDailyPerformers(dailyAdjustments, gain, rate);
  if (livePerformersPeriod()) {
    const securities = dailyPerformerRows(report.rankings?.securities || [], dailyAdjustments);
    renderRankings({ securities }, gain, rate, intraday
      ? `Intraday estimate · current prices and FX where available${delayed || delayedFx ? ' · includes delayed data' : ''}${staleCount ? ' · includes stale data' : ''}`
      : 'Live quotes unavailable · using saved prices');
  }
}

function livePerformersPeriod() {
  return currentRoute === 'performers' && report && report.asOf === report.today
    && report.period.openingDate === report.day.openingDate;
}

function impactCell(row, impact) {
  cell(row, percentagePoints(impact), true);
  if (Number.isFinite(impact) && impact !== 0) row.lastElementChild.classList.add(impact > 0 ? 'positive' : 'negative');
}

function dailyPerformerRows(securities, adjustments) {
  const currentHoldings = new Map();
  if (report.asOf === report.today) {
    for (const holding of report.holdings) if (holding.uuid && !currentHoldings.has(holding.uuid)) currentHoldings.set(holding.uuid, holding);
  }
  return securities.map(row => {
    if (!Number.isSafeInteger(row.gain)) return row;
    const holding = currentHoldings.get(row.uuid);
    const brokerDay = holding ? brokerDayPerformance(holding) : null;
    if (brokerDay && Number.isSafeInteger(brokerDay.gain)) return { ...row, gain: brokerDay.gain, rate: brokerDay.rate };
    const adjustment = report.asOf === report.today ? adjustments.get(row.uuid) || 0 : 0;
    const rate = adjustment === 0 ? row.rate : Number.isFinite(row.rate) && Number.isFinite(row.closingValueReturnFactor)
      ? row.rate + adjustment * row.closingValueReturnFactor : null;
    return { ...row, gain: row.gain + adjustment, rate: Number.isFinite(rate) ? rate : null };
  });
}

function renderDailyPerformers(adjustments, totalGain, portfolioReturn) {
  if (currentRoute !== 'overview' || !report) return;
  const data = report.dailyRankings;
  if (!data) {
    text('daily-performers-status', 'Daily performers are unavailable. Use Refresh dashboard to try again.');
    for (const id of ['daily-gainers-body', 'daily-losers-body']) byId(id).replaceChildren();
    byId('daily-performers-panel').dataset.renderKey = '';
    return;
  }
  const valid = dailyPerformerRows(data.securities, adjustments).filter(row => Number.isSafeInteger(row.gain));
  const unavailable = data.securities.length - valid.length;
  const compare = direction => (a, b) => direction * (a.gain - b.gain) || a.name.localeCompare(b.name) || a.uuid.localeCompare(b.uuid);
  const gainers = valid.filter(row => row.gain > 0).sort(compare(-1)).slice(0, 5);
  const losers = valid.filter(row => row.gain < 0).sort(compare(1)).slice(0, 5);
  const filters = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?')) : '';
  const key = JSON.stringify([report.asOf, report.currency, report.scope?.excluded, gainers, losers, unavailable, filters, totalGain, portfolioReturn]);
  const panel = byId('daily-performers-panel');
  const message = `${dateLabel(report.day.openingDate)} → ${dateLabel(report.day.closingDate)} · ${report.currency}, including currency moves. ${report.asOf === report.today ? 'Uses live prices and FX where available, with saved data elsewhere. See Today’s performance for quote freshness.' : 'Uses saved historical prices and time-weighted returns.'}${unavailable ? ` ${unavailable} securities unavailable.` : ''}`;
  if (byId('daily-performers-status').textContent !== message) text('daily-performers-status', message);
  if (panel.dataset.renderKey === key) return;
  panel.dataset.renderKey = key;
  const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.security : null;
  const maxGain = Math.max(1, ...gainers.map(item => item.gain), ...losers.map(item => -item.gain));
  for (const [id, rows, empty] of [['daily-gainers-body', gainers, 'No gains in this period.'], ['daily-losers-body', losers, 'No losses in this period.']]) {
    const body = byId(id); body.replaceChildren();
    for (const item of rows) {
      const row = document.createElement('tr'), name = document.createElement('td'), link = document.createElement('a');
      link.className = 'instrument-link'; link.dataset.security = item.uuid;
      link.href = `#/instrument/${encodeURIComponent(item.uuid)}${filters}`; link.textContent = item.name;
      name.append(assetIcon(item.name, report.icons?.[item.uuid]), link); row.append(name);
      cell(row, Number.isFinite(item.rate) ? percent(item.rate) : 'Unavailable', true);
      if (Number.isFinite(item.rate) && item.rate !== 0) row.lastElementChild.classList.add(item.rate > 0 ? 'positive' : 'negative');
      cell(row, money(item.gain, true), true);
      row.lastElementChild.classList.add(item.gain > 0 ? 'positive' : 'negative');
      const bar = document.createElement('span');
      bar.className = 'daily-move-bar';
      bar.style.width = `${Math.abs(item.gain) / maxGain * 100}%`;
      bar.setAttribute('aria-hidden', 'true');
      row.lastElementChild.append(bar);
      impactCell(row, portfolioImpact(item.gain, totalGain, portfolioReturn));
      body.append(row);
    }
    if (!rows.length) emptyRow(body, 4, empty);
  }
  if (focused) [...panel.querySelectorAll('a[data-security]')].find(link => link.dataset.security === focused)?.focus({ preventScroll: true });
}

function renderHoldingsLive() {
  if (!report || currentRoute !== 'holdings') return;
  let covered = 0;
  const holdings = new Map(report.holdings.filter(item => item.uuid).map(item => [item.uuid, item]));
  for (const cell of document.querySelectorAll('.holding-live-price')) {
    const holding = holdings.get(cell.dataset.uuid);
    const value = cell.parentElement.querySelector('.holding-live-value');
    if (!holding) { cell.textContent = '—'; value.textContent = '—'; continue; }
    const broker = holdingBrokerQuote(holding);
    const fundsmith = broker.quote ? null : holdingFundsmithNav(holding);
    if (!broker.quote && !fundsmith) { cell.textContent = broker.message; cell.classList.remove('quote-up', 'quote-down'); cell.dataset.value = ''; value.textContent = '—'; continue; }
    covered++;
    let tick = cell.querySelector('.holding-live-tick'), meta = cell.querySelector('small');
    if (!tick) {
      tick = document.createElement('span'); tick.className = 'holding-live-tick'; meta = document.createElement('small');
      cell.replaceChildren(tick, meta);
    }
    const price = broker.quote?.last ?? fundsmith.price;
    renderLivePrice(tick, price, holding.quoteCurrency, broker.quote ? 'IBKR price' : 'Fundsmith NAV');
    meta.textContent = broker.quote ? broker.message : fundsmith.message;
    const amount = price * holding.shares / 1e8;
    value.textContent = Number.isFinite(amount) ? new Intl.NumberFormat(undefined, { style: 'currency', currency: holding.quoteCurrency }).format(amount) : 'Unavailable';
  }
  text('holdings-live-status', `${covered} of ${holdings.size} securities have a validated source price. IBKR receipt times and Fundsmith NAV dates are shown below. Position values use stored quantities and instrument currencies. Today’s indicative performance includes eligible source prices.`);
}

function liveDailyChange(quote) {
  if (!Number.isFinite(quote.last) || quote.last <= 0 || !Number.isFinite(quote.previousClose) || quote.previousClose <= 0) return null;
  const change = quote.last / quote.previousClose - 1;
  return Number.isFinite(change) ? change : null;
}

function renderLiveQuotes() {
  const feed = market?.liveQuotes;
  if (!feed) return;
  if (liveMode !== feed.mode) { liveMode = feed.mode; liveRowsKey = ''; liveFrozenHistory = null; liveHoveredTime = null; }
  const simulated = feed.mode === 'demo';
  text('live-source', simulated ? 'SIMULATED · NO IBKR CONNECTION' : 'IBKR QUOTE WATCHLIST');
  text('live-description', simulated
    ? 'These are generated sample prices, not IBKR market data. They are separate from your portfolio valuations.'
    : 'Quote-only watchlist. Prices are separate from saved portfolio valuations. Gateway login and market-data permissions determine availability.');
  text('live-status', !feed.configured ? 'Quote collector not configured' : simulated
    ? feed.available ? 'Simulation running' : 'Simulation paused' : feed.connected ? 'Connected to IBKR Gateway' : 'Waiting for IBKR Gateway');
  text('live-heartbeat', feed.generatedAt ? `Collector updated ${liveTime(feed.generatedAt)} · this page checks once per second while visible` : 'Waiting for the collector’s first snapshot.');
  const error = liveConnectionError ? 'Connection to the web server is unavailable. Last received quotes are shown.' : feed.error;
  byId('live-error').hidden = !error;
  text('live-error', error || '');
  const entries = sortedRows('live-quotes-body', feed.quotes || []);
  if (!entries.some(entry => entry.quote.key === selectedLiveQuote)) {
    selectedLiveQuote = entries[0]?.quote.key || '';
    liveFrozenHistory = null;
  }
  const key = JSON.stringify(entries.map(entry => entry.quote.key));
  const body = byId('live-quotes-body');
  if (key !== liveRowsKey) {
    liveRowsKey = key;
    body.replaceChildren();
    for (const { quote } of entries) {
      const row = document.createElement('tr');
      row.dataset.quote = quote.key;
      const name = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'instrument-link';
      button.addEventListener('click', () => {
        selectedLiveQuote = quote.key; liveFrozenHistory = null; liveHoveredTime = null;
        syncRouteUrl(); renderLiveQuotes();
      });
      name.append(button); row.append(name);
      for (let i = 0; i < 9; i++) cell(row, '');
      body.append(row);
    }
    if (!entries.length) emptyRow(body, 10, 'No quotes received yet.');
  }
  const typeNames = { real_time: 'Real-time', delayed: 'Delayed', frozen: 'Frozen', delayed_frozen: 'Delayed frozen', unknown: 'Awaiting data type' };
  const states = { waiting: 'Waiting for quotes', unavailable: 'Unavailable', unresolved: 'Contract not resolved', not_subscribed: 'Not subscribed' };
  entries.forEach(({ quote, stale }, index) => {
    const cells = body.rows[index].cells;
    cells[0].firstChild.textContent = quote.name;
    cells[0].firstChild.setAttribute('aria-pressed', String(quote.key === selectedLiveQuote));
    cells[1].textContent = quote.currency;
    ['last', 'bid', 'ask'].forEach((field, i) => renderLivePrice(cells[i === 0 ? 2 : i + 3], quote[field], quote.currency, field));
    const change = liveDailyChange(quote), changeCell = cells[3];
    changeCell.classList.add('numeric', 'live-daily-change', 'live-price');
    renderQuotePulse(changeCell, change, change !== null);
    changeCell.textContent = change === null ? '—' : new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(change);
    changeCell.classList.toggle('positive', change > 0);
    changeCell.classList.toggle('negative', change < 0);
    changeCell.title = change === null ? 'Previous close or last trade unavailable' : `Compared with IBKR previous close: ${livePriceFormat.format(quote.previousClose)} ${quote.currency}${stale || liveConnectionError ? ' · stale quote' : ''}`;
    renderLivePrice(cells[6], quote.dayHigh, quote.currency, 'Daily high');
    renderLivePrice(cells[7], quote.dayLow, quote.currency, 'Daily low');
    cells[8].textContent = quote.receivedAt ? liveTime(quote.receivedAt) : '—';
    cells[8].title = quote.receivedAt || '';
    cells[9].textContent = `${simulated ? 'Simulated ' : ''}${typeNames[quote.marketDataType] || 'Unknown'}${quote.status !== 'active' ? ` · ${states[quote.status] || 'Unavailable'}` : stale ? ' · stale' : ''}`;
  });
  const selectedQuote = entries.find(entry => entry.quote.key === selectedLiveQuote)?.quote;
  text('live-selected-name', selectedQuote ? `${selectedQuote.name} · ${selectedQuote.currency}` : 'Observed last price');
  const history = liveFrozenHistory || selectedQuote?.history || [];
  let selectedIndex = history.length - 1;
  if (liveHoveredTime) {
    const found = history.findIndex(point => point.time === liveHoveredTime);
    if (found >= 0) selectedIndex = found;
  }
  const format = value => new Intl.NumberFormat(undefined, { style: 'currency', currency: selectedQuote?.currency || 'USD', maximumFractionDigits: 2 }).format(value);
  liveQuoteChart = new TimeSeriesChart(byId('live-chart'));
  liveQuoteChart.draw({ points: history.map(point => ({ date: point.time, value: point.value })), format,
    formatTime: time => liveTime(time), formatDate: liveTime, selected: selectedIndex,
    output: byId('live-chart-detail'), title: simulated ? 'Simulated observed quote prices' : 'Observed IBKR last prices',
    empty: 'No last-trade price history available for this instrument.',
    onSelect: index => {
      if (!liveFrozenHistory) liveFrozenHistory = history.slice();
      liveHoveredTime = liveFrozenHistory[index]?.time;
      byId('live-follow').disabled = false;
      text('live-chart-mode', 'Chart paused for inspection; the watchlist continues updating.');
    } });
  byId('live-follow').disabled = !liveFrozenHistory || history.length === 0;
  text('live-chart-mode', liveFrozenHistory ? 'Chart paused for inspection; the watchlist continues updating.' : 'Following the latest observed price.');
}

async function checkLiveQuotes() {
  if (document.hidden || (!livePerformersPeriod() && !['live-quotes', 'holdings', 'overview', 'instrument'].includes(currentRoute)) || livePollBusy) return;
  livePollBusy = true;
  try {
    await pollMarket();
  } catch {
    liveConnectionError = true;
    if (currentRoute === 'live-quotes') renderLiveQuotes();
    renderHoldingsLive();
    renderOverviewLive();
    if (currentRoute === 'instrument' && report) renderInstrument(report.instrument);
  } finally { livePollBusy = false; }
}

byId('live-follow').addEventListener('click', () => { liveFrozenHistory = null; liveHoveredTime = null; renderLiveQuotes(); });

function allocationTarget(route) {
  const params = new URLSearchParams(routeUrl().split('?')[1] || '');
  const date = report.asOf || allocationDate;
  params.set('to', date); params.delete('asof');
  if (!params.get('from') || params.get('from') >= date) params.set('from', iso(new Date(Date.parse(date + 'T12:00:00Z') - 86400000)));
  return `#/${route}?${params}`;
}
function renderAllocationTimeline() {
  if (currentRoute !== 'allocation') return;
  if (!allocationDate) allocationDate = report.asOf;
  const date = byId('allocation-date'), slider = byId('allocation-position');
  date.min = report.inceptionDate; date.max = report.today; date.value = allocationDate;
  const first = Date.parse(report.inceptionDate + 'T12:00:00Z');
  slider.max = String(Math.max(0, Math.round((Date.parse(report.today + 'T12:00:00Z') - first) / 86400000)));
  slider.value = String(Math.max(0, Math.round((Date.parse(allocationDate + 'T12:00:00Z') - first) / 86400000)));
  slider.setAttribute('aria-valuetext', dateLabel(allocationDate));
  text('allocation-start', dateLabel(report.inceptionDate)); text('allocation-end', dateLabel(report.today));
  text('allocation-date-status', `Showing allocation at ${dateLabel(report.asOf)}`);
  text('allocation-context', `As of ${dateLabel(report.asOf)}`);
}
function selectAllocationDate(date, immediate = false, playback = false) {
  if (!playback) stopAllocationPlayback();
  if (!report || date < report.inceptionDate || date > report.today || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  allocationDate = date;
  byId('allocation-date').value = date;
  byId('allocation-position').value = String(Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(report.inceptionDate + 'T12:00:00Z')) / 86400000));
  byId('allocation-position').setAttribute('aria-valuetext', dateLabel(date));
  syncRouteUrl(); clearTimeout(allocationTimer); allocationTimer = null;
  if (report.asOf === date && !busy) return;
  text('allocation-date-status', `Loading ${dateLabel(date)}; chart still shows ${dateLabel(report.asOf)}`);
  if (playback && !allocationPerformanceMode()) return showBufferedAllocation(date);
  const refresh = () => { allocationTimer = null; return currentRoute === 'allocation' ? load() : null; };
  if (immediate) return refresh(); else allocationTimer = setTimeout(refresh, 250);
}
function allocationCacheIdentity() {
  return JSON.stringify([report.revision, report.fxVersion, report.currency, [...excludedGroups].sort(), allocationGrouping]);
}
async function fetchAllocationFrames(date) {
  const key = allocationCacheIdentity();
  if (allocationFrameKey !== key) { allocationFrames.clear(); allocationFrameKey = key; }
  if (allocationFrames.size && date < [...allocationFrames.keys()].sort()[0]) allocationFrames.clear();
  if (allocationFrames.has(date)) return allocationFrames.get(date);
  if (allocationFramePromise) {
    await allocationFramePromise;
    if (allocationFrames.has(date)) return allocationFrames.get(date);
  }
  const controller = new AbortController(); allocationFrameController = controller;
  const end = iso(new Date(Math.min(Date.parse(report.today + 'T12:00:00Z'), Date.parse(date + 'T12:00:00Z') + 30 * 86400000)));
  const params = new URLSearchParams({ frames: 'true', from: date, to: end });
  params.set('view', portfolioView);
  if (allocationGrouping !== 'position') params.set('exposure', allocationGrouping);
  if (reportingCurrencies.includes(reportingCurrency)) params.set('currency', reportingCurrency);
  if (excludedGroups.size) params.set('exclude', [...excludedGroups].sort().join(','));
  const pending = (async () => {
    const response = await fetch(`/api/dashboard?${params}`, { cache: 'no-store', signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Allocation history unavailable.');
    if (controller.signal.aborted || key !== allocationCacheIdentity()
        || data.revision !== report.revision || data.fxVersion !== report.fxVersion || data.currency !== report.currency
        || JSON.stringify(data.scope?.excluded || []) !== JSON.stringify([...excludedGroups].sort())) throw new Error('Portfolio changed during playback; refresh before playing again.');
    for (const frame of data.frames) allocationFrames.set(frame.date, frame);
    // Bound memory for long histories and stop retaining frames from earlier windows.
    if (allocationFrames.size > 186) {
      const oldest = [...allocationFrames.keys()].sort().slice(0, allocationFrames.size - 186);
      oldest.forEach(day => allocationFrames.delete(day));
    }
  })();
  allocationFramePromise = pending;
  try { await pending; }
  finally {
    if (allocationFrameController === controller) { allocationFrameController = null; allocationFramePromise = null; }
  }
  return allocationFrames.get(date);
}
async function showBufferedAllocation(date) {
  const generation = allocationPlaybackGeneration;
  try {
    const frame = await fetchAllocationFrames(date);
    if (!allocationPlaying || generation !== allocationPlaybackGeneration || currentRoute !== 'allocation') return null;
    if (!frame) throw new Error('Allocation date unavailable.');
    report = { ...report, asOf: frame.date, totalValue: frame.totalValue, holdings: frame.holdings,
      exposure: frame.exposure, exposureGrouping: allocationGrouping };
    allocationTransition = Number(byId('allocation-speed').value);
    renderAllocation(); allocationTransition = 0;
    // Keep a window of daily native valuations ahead of the player.
    const ahead = iso(new Date(Math.min(Date.parse(report.today + 'T12:00:00Z'), Date.parse(date + 'T12:00:00Z') + 15 * 86400000)));
    if (!allocationFramePromise && !allocationFrames.has(ahead)) {
      fetchAllocationFrames(ahead).catch(error => {
        if (error.name !== 'AbortError' && allocationPlaying && generation === allocationPlaybackGeneration) {
          stopAllocationPlayback(); text('allocation-date-status', error.message);
        }
      });
    }
    return frame;
  } catch (error) {
    if (error.name !== 'AbortError') { text('error', error.message || 'Could not load allocation history.'); byId('error').hidden = false; }
    return null;
  }
}

function stopAllocationPlayback() {
  const wasPlaying = allocationPlaying;
  allocationPlaying = false; allocationPlaybackGeneration++;
  clearTimeout(allocationPlaybackTimer); allocationPlaybackTimer = null;
  allocationFrameController?.abort(); allocationFrameController = null; allocationFramePromise = null;
  if (wasPlaying && report && currentRoute === 'allocation') { allocationDate = report.asOf; renderAllocationTimeline(); }
  text('allocation-play', '▶ Play'); byId('allocation-play').setAttribute('aria-pressed', 'false');
}
function nextAllocationDate(date) {
  const next = new Date(date + 'T12:00:00Z'), pace = byId('allocation-pace').value;
  if (pace === 'day') next.setUTCDate(next.getUTCDate() + 1);
  else {
    const day = next.getUTCDate(); next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + (pace === 'year' ? 12 : 1));
    next.setUTCDate(Math.min(day, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
  }
  return iso(next) > report.today ? report.today : iso(next);
}
byId('allocation-play').addEventListener('click', () => {
  if (allocationPlaying) { stopAllocationPlayback(); allocationDate = report.asOf; renderAllocationTimeline(); syncRouteUrl(); return; }
  if (!report || busy || currentRoute !== 'allocation') return;
  allocationPlaying = true; const generation = ++allocationPlaybackGeneration;
  text('allocation-play', 'Ⅱ Pause'); byId('allocation-play').setAttribute('aria-pressed', 'true');
  const advance = async (restart = false) => {
    if (!allocationPlaying || generation !== allocationPlaybackGeneration || currentRoute !== 'allocation') return;
    const next = restart ? report.inceptionDate : nextAllocationDate(allocationDate || report.asOf);
    const data = await selectAllocationDate(next, true, true);
    if (!allocationPlaying || generation !== allocationPlaybackGeneration) return;
    if (!data) { allocationDate = report.asOf; renderAllocationTimeline(); stopAllocationPlayback(); return; }
    if (next >= report.today) { stopAllocationPlayback(); return; }
    allocationPlaybackTimer = setTimeout(advance, Number(byId('allocation-speed').value));
  };
  advance((allocationDate || report.asOf) >= report.today);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopAllocationPlayback(); if (currentRoute === 'allocation') syncRouteUrl(); } });

byId('allocation-position').addEventListener('input', event => selectAllocationDate(iso(new Date(Date.parse(report.inceptionDate + 'T12:00:00Z') + Number(event.target.value) * 86400000))));
byId('allocation-position').addEventListener('change', () => { if (allocationTimer) selectAllocationDate(allocationDate, true); });
byId('allocation-date').addEventListener('change', event => { if (event.target.checkValidity()) selectAllocationDate(event.target.value, true); });
byId('allocation-today').addEventListener('click', () => selectAllocationDate(report.today, true));

byId('allocation-grouping').addEventListener('change', event => {
  stopAllocationPlayback();
  allocationGrouping = event.target.value;
  syncRouteUrl();
  renderAllocation();
  if (allocationGrouping !== 'position' || allocationPerformanceMode()) load();
});

function allocationPerformanceMode() { return allocationGrouping === 'position' && allocationColor === 'performance'; }
function allocationPerformanceColor(rate) {
  if (!Number.isFinite(rate)) return '#526479';
  if (rate === 0) return '#414554';
  const colors = rate < 0 ? ['#754047', '#a83c45', '#d33340'] : ['#326653', '#228554', '#16a05a'];
  return colors[Math.min(2, Math.max(0, Math.floor(Math.abs(rate) / 0.01) - 1))];
}
function allocationPerformanceLabel(rate) {
  return Number.isFinite(rate) ? new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(rate) : '—';
}
for (const button of document.querySelectorAll('[data-allocation-color]')) button.addEventListener('click', () => {
  stopAllocationPlayback();
  allocationColor = button.dataset.allocationColor;
  syncRouteUrl(); renderAllocation();
  if (allocationPerformanceMode()) load();
});

// Binary treemap partitions absolute native valuations; it does not calculate investment returns.
function allocationTiles(items, x, y, width, height, result = []) {
  if (!items.length) return result;
  if (items.length === 1) { result.push({ item: items[0], x, y, width, height }); return result; }
  const total = items.reduce((sum, item) => sum + Math.abs(item.value), 0);
  let subtotal = Math.abs(items[0].value), split = 1;
  while (split < items.length - 1 && Math.abs(subtotal + Math.abs(items[split].value) - total / 2) < Math.abs(subtotal - total / 2)) subtotal += Math.abs(items[split++].value);
  const fraction = subtotal / total;
  if (width >= height) {
    allocationTiles(items.slice(0, split), x, y, width * fraction, height, result);
    allocationTiles(items.slice(split), x + width * fraction, y, width * (1 - fraction), height, result);
  } else {
    allocationTiles(items.slice(0, split), x, y, width, height * fraction, result);
    allocationTiles(items.slice(split), x, y + height * fraction, width, height * (1 - fraction), result);
  }
  return result;
}
// Logos share the same white backing in both SVG charts.
function chartLogo(url, x, y, size) {
  if (!url || !/^\/api\/icon\?id=[0-9a-f-]{36}(?:&v=[0-9a-f]{64})?$/i.test(url)) return null;
  const group = svgElement('g', { class: 'chart-logo', 'aria-hidden': true });
  const inset = Math.max(4, size * .12);
  group.append(svgElement('rect', { x, y, width: size, height: size, rx: Math.min(7, size / 5), class: 'chart-logo-box' }));
  const image = svgElement('image', { href: iconUrl(url), x: x + inset, y: y + inset, width: size - inset * 2, height: size - inset * 2, preserveAspectRatio: 'xMidYMid meet' });
  image.addEventListener('error', () => group.remove());
  group.append(image);
  return group;
}

function allocationLabelLayout(width, height, hasLogo) {
  const availableWidth = Math.max(0, width - 16), availableHeight = Math.max(0, height - 16);
  if (!hasLogo) return { size: 0, name: availableWidth >= 80 && availableHeight >= 50,
    percentage: availableWidth >= 50 && availableHeight >= 18, amount: availableWidth >= 160 && availableHeight >= 144 };
  // Remove text before reducing the 40px logo box; 24px leaves a readable 16px image.
  const size = Math.min(40, availableWidth, availableHeight);
  if (size < 24) return { size: 0, name: false, percentage: false, amount: false };
  const percentage = size === 40 && availableWidth >= 54 && availableHeight >= 64;
  const name = percentage && availableWidth >= 100 && availableHeight >= 96;
  return { size, name, percentage, amount: name && availableWidth >= 160 && availableHeight >= 144 };
}

function renderAllocationLabel(group, defs, tile, index, share) {
  const item = tile.item, logo = item.icon || report.icons?.[item.uuid];
  const layout = allocationLabelLayout(tile.width, tile.height, Boolean(logo));
  const clip = svgElement('clipPath', { id: `allocation-clip-${index}` });
  clip.append(svgElement('rect', { x: tile.x + 8, y: tile.y + 8, width: Math.max(0, tile.width - 16), height: Math.max(0, tile.height - 16) }));
  defs.append(clip);
  const labels = svgElement('g', { 'clip-path': `url(#allocation-clip-${index})`, 'aria-hidden': true });
  const characters = Math.max(1, Math.floor((tile.width - 24) / 7.5));
  const words = item.name.match(new RegExp(`.{1,${characters}}(?:\\s|$)|\\S{1,${characters}}`, 'g')) || [item.name];
  const lineCount = layout.name ? Math.min(words.length, tile.height >= 144 ? 2 : 1) : 0;
  const blocks = [layout.size, lineCount * 18, layout.percentage ? 16 : 0, layout.amount ? 16 : 0].filter(Boolean);
  const totalHeight = blocks.reduce((sum, value) => sum + value, 0) + Math.max(0, blocks.length - 1) * 8;
  let top = tile.y + (tile.height - totalHeight) / 2;
  const center = tile.x + tile.width / 2;
  if (layout.size) {
    const image = chartLogo(logo, center - layout.size / 2, top, layout.size);
    if (image) labels.append(image);
    top += layout.size + 8;
  }
  words.slice(0, lineCount).forEach((word, line) => {
    const label = line === lineCount - 1 && words.length > lineCount ? `${word.trim().slice(0, characters - 1)}…` : word.trim();
    labels.append(svgElement('text', { x: center, y: top + 14 + line * 18, 'text-anchor': 'middle', class: 'allocation-name' }, label));
  });
  if (lineCount) top += lineCount * 18 + 8;
  if (layout.percentage) {
    labels.append(svgElement('text', { x: center, y: top + 13, 'text-anchor': 'middle', class: 'allocation-size allocation-percentage' }, allocationPerformanceMode() ? allocationPerformanceLabel(item.dailyRate) : weight(share)));
    top += 24;
  }
  if (layout.amount) labels.append(svgElement('text', { x: center, y: top + 13, 'text-anchor': 'middle', class: 'allocation-size allocation-amount' }, money(item.value)));
  group.append(labels);
}

function appendExposureMembers(row, entries, groupId) {
  const list = document.createElement('ul'); list.className = 'exposure-members';
  const members = entries.slice().sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.name.localeCompare(b.name));
  for (const [index, holding] of members.entries()) {
    const item = document.createElement('li'), label = document.createElement(holding.uuid ? 'a' : 'span');
    label.textContent = holding.name;
    if (holding.uuid) {
      label.className = 'instrument-link';
      label.href = allocationTarget(`instrument/${encodeURIComponent(holding.uuid)}`);
      label.dataset.exposureFocus = `${groupId}:${index}`;
    }
    const value = document.createElement('span'); value.textContent = money(holding.value);
    item.append(label, value); list.append(item);
  }
  if (!members.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No holdings in this class at the selected date.';
    list.append(empty);
  }
  row.append(list);
}

function renderAllocationDrift(groups) {
  const container = byId('allocation-drift-rows');
  const targets = report.allocationTargets;
  const open = new Set([...container.querySelectorAll('details[open]')].map(row => row.dataset.group));
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.exposureFocus : null;
  container.replaceChildren();
  if (!targets?.categories?.length) {
    text('allocation-drift-status', targets?.message || 'Saved targets are unavailable.');
    return;
  }
  const net = group => group ? group.positive - group.negative : 0;
  const classified = [...groups.values()].filter(group => group.id !== 'unclassified').reduce((sum, group) => sum + net(group), 0);
  text('allocation-drift-status', classified > 0
    ? `Actual weights use ${money(classified)} of classified net value. Unclassified holdings are excluded from the weights. Targets come from the saved plan and stay fixed when you change dates or filters.`
    : 'Actual weights are unavailable because classified net value is zero or negative.');
  const rows = targets.categories.map(target => {
    const group = groups.get(target.group);
    const actual = classified > 0 ? net(group) / classified : null;
    return { ...target, members: group?.members || [], actual, gap: actual === null ? null : actual - target.weight };
  }).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.label.localeCompare(b.label));
  for (const target of rows) {
    const row = document.createElement('details'), summary = document.createElement('summary');
    const name = document.createElement('span'), metrics = document.createElement('dl');
    const id = target.group;
    row.className = 'exposure-row';
    row.dataset.group = id;
    row.open = open.has(id);
    summary.className = 'allocation-drift-row';
    summary.dataset.exposureFocus = id;
    name.textContent = target.label;
    for (const [key, label, value] of [['target', 'Target', weight(target.weight)], ['actual', 'Actual', weight(target.actual)],
      ['gap', 'Drift', percentagePoints(target.gap)]]) {
      const metric = document.createElement('div'), term = document.createElement('dt'), amount = document.createElement('dd');
      term.textContent = label;
      amount.textContent = value;
      metric.dataset.driftMetric = key;
      metric.append(term, amount);
      metrics.append(metric);
    }
    summary.append(name, metrics);
    row.append(summary);
    appendExposureMembers(row, target.members, id);
    container.append(row);
  }
  if (focused) [...container.querySelectorAll('summary, a')].find(element => element.dataset.exposureFocus === focused)?.focus({ preventScroll: true });
}

function renderRankedExposure(positions) {
  byId('allocation-grouping').value = allocationGrouping;
  const container = byId('exposure-rows');
  const grouped = allocationGrouping !== 'position';
  const assetClasses = allocationGrouping === 'asset-class';
  byId('allocation-drift').hidden = !assetClasses;
  const description = 'Bars and percentages use gross exposure (the sum of absolute values). Amounts are signed net values. Red marks negative exposure.';
  if (grouped && report.exposureGrouping !== allocationGrouping) {
    text('exposure-description', 'Loading exposure for the selected grouping…');
    container.replaceChildren();
    delete container.dataset.renderKey;
    byId('allocation-drift-rows').replaceChildren();
    text('allocation-drift-status', 'Loading saved targets…');
    return;
  }

  const slices = grouped ? report.exposure || [] : positions.map(item => ({
    group: item.id || item.uuid || item.name, label: item.name, name: item.name, uuid: item.uuid, value: item.value
  }));
  const key = JSON.stringify([allocationGrouping, report.currency, report.asOf, slices, report.allocationTargets, routeUrl()]);
  if (key === container.dataset.renderKey) return;
  const scrollTop = container.scrollTop;
  const expanded = new Set([...container.querySelectorAll('details[open]')].map(item => item.dataset.group));
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.exposureFocus : null;
  container.dataset.renderKey = key;
  container.replaceChildren();

  const groups = new Map();
  let gross = 0;
  for (const slice of slices) {
    if (!groups.has(slice.group)) groups.set(slice.group, { id: slice.group, name: slice.label, members: [], positive: 0, negative: 0 });
    const group = groups.get(slice.group);
    group.members.push(slice);
    group.positive += Math.max(0, slice.value);
    group.negative += Math.max(0, -slice.value);
    gross += Math.abs(slice.value);
  }
  if (assetClasses) renderAllocationDrift(groups);
  text('exposure-description', gross ? `Gross exposure ${money(gross)} · Net portfolio value ${money(report.totalValue)}. ${description}`
    : 'No non-zero exposure at this valuation date.');
  const magnitude = group => group.positive + group.negative;
  const ranked = [...groups.values()].sort((a, b) => magnitude(b) - magnitude(a) || a.name.localeCompare(b.name));
  const maximum = ranked.length ? magnitude(ranked[0]) : 1;
  for (const group of ranked) {
    const member = group.members[0];
    const row = document.createElement(grouped ? 'details' : 'div');
    row.className = 'exposure-row';
    row.dataset.group = group.id;
    const heading = document.createElement(grouped ? 'summary' : 'div');
    heading.className = 'exposure-row-heading';
    heading.dataset.exposureFocus = group.id;
    const name = document.createElement(!grouped && member.uuid ? 'a' : 'span');
    name.textContent = group.name;
    if (name.tagName === 'A') {
      name.className = 'instrument-link';
      name.href = allocationTarget(`instrument/${encodeURIComponent(member.uuid)}`);
      name.dataset.exposureFocus = group.id;
    }
    const amount = document.createElement('span');
    amount.className = 'exposure-amount';
    const net = group.positive - group.negative;
    amount.textContent = `${money(net)} · ${weight(magnitude(group) / gross)}`;
    if (group.positive && group.negative) amount.title = `Gross exposure ${money(magnitude(group))}`;
    const track = document.createElement('span');
    track.className = 'exposure-track';
    track.setAttribute('aria-hidden', 'true');
    for (const [kind, value] of [['positive', group.positive], ['negative', group.negative]]) {
      const bar = document.createElement('span');
      bar.className = kind;
      bar.style.width = `${value / maximum * 100}%`;
      track.append(bar);
    }
    heading.append(name, amount, track);
    row.append(heading);
    if (grouped) {
      row.open = expanded.has(group.id);
      appendExposureMembers(row, group.members, group.id);
    }
    container.append(row);
  }
  container.scrollTop = scrollTop;
  if (focused) [...container.querySelectorAll('summary, a')].find(element => element.dataset.exposureFocus === focused)?.focus({ preventScroll: true });
}

function renderAllocation() {
  renderAllocationTimeline();
  const performanceMode = allocationPerformanceMode();
  for (const button of document.querySelectorAll('[data-allocation-color]')) button.setAttribute('aria-pressed', String(button.dataset.allocationColor === allocationColor));
  byId('allocation-category-legend').hidden = performanceMode;
  byId('allocation-performance-legend').hidden = !performanceMode;
  const rates = new Map((report.dailyRankings?.securities || []).map(row => [row.uuid, row.rate]));
  const positions = (report.holdings || []).filter(item => Number.isFinite(item.value) && item.value !== 0)
    .map(item => {
      const brokerDay = item.type === 'security' ? brokerDayPerformance(item) : null;
      return { ...item, dailyRate: item.type === 'security' ? brokerDay?.rate ?? rates.get(item.uuid) : null,
        dailySource: brokerDay ? 'IBKR previous close' : 'saved prices' };
    }).sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.name.localeCompare(b.name));
  const gross = positions.reduce((sum, item) => sum + Math.abs(item.value), 0);
  if (currentRoute === 'allocation') {
    renderRankedExposure(positions);
    byId('allocation-treemap').hidden = allocationGrouping !== 'position';
  }
  const cash = positions.filter(item => item.type === 'cash').reduce((sum, item) => sum + item.value, 0);
  const largest = positions[0];
  text('allocation-largest', largest?.name || 'No positions');
  text('allocation-largest-weight', largest ? `${weight(Math.abs(largest.value) / gross)} of gross exposure` : 'No non-zero holdings');
  text('allocation-top-five', gross ? weight(positions.slice(0, 5).reduce((sum, item) => sum + Math.abs(item.value), 0) / gross) : '—');
  text('allocation-cash', money(cash));
  text('allocation-cash-weight', report.totalValue === 0 ? 'Net portfolio weight unavailable at zero value' : `${weight(cash / report.totalValue)} of net portfolio value`);
  text('allocation-summary', `${dateLabel(report.asOf)} · ${positions.length} non-zero positions · Gross exposure ${money(gross)} · Net portfolio value ${money(report.totalValue)}`);
  if (currentRoute === 'allocation' && allocationGrouping !== 'position') return;
  const svg = byId('allocation-chart');
  const previousTiles = new Map([...svg.querySelectorAll('.allocation-tile')].map(group => {
    const rect = group.querySelector('rect');
    return [group.dataset.key, { x: Number(rect.getAttribute('x')) - 2, y: Number(rect.getAttribute('y')) - 2,
      width: Number(rect.getAttribute('width')) + 4, height: Number(rect.getAttribute('height')) + 4 }];
  }));
  svg.replaceChildren();
  const mobile = window.matchMedia('(max-width:760px)').matches;
  const width = Math.max(650, Math.min(1100, window.innerWidth - (mobile ? 84 : 370))), height = 420;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.minWidth = `${width}px`;
  text('allocation-detail', gross ? 'Hover or focus a position to inspect it. Select a security to open its details.' : 'No non-zero holdings at this valuation date.');
  if (!gross) {
    svg.append(svgElement('text', { x: width / 2, y: height / 2, 'text-anchor': 'middle', class: 'axis-label' }, 'No non-zero holdings at this valuation date.')); return;
  }
  const items = performanceMode ? positions.slice() : positions.slice(0, 20), groups = new Map();
  for (const item of performanceMode ? [] : positions.slice(20)) {
    const key = `${item.type === 'cash' ? 'cash' : 'securities'}:${item.value < 0 ? 'negative' : 'positive'}`;
    const group = groups.get(key) || { name: `Other ${item.value < 0 ? 'negative' : 'positive'} ${item.type === 'cash' ? 'cash positions' : 'securities'}`, type: item.type, value: 0, count: 0 };
    group.value += item.value; group.count++; groups.set(key, group);
  }
  items.push(...groups.values());
  const defs = svgElement('defs', {}), pattern = svgElement('pattern', { id: 'allocation-negative', width: 10, height: 10, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(35)' });
  pattern.append(svgElement('rect', { width: 10, height: 10, fill: '#934052' }), svgElement('line', { x1: 0, x2: 0, y1: 0, y2: 10, stroke: '#bb6374', 'stroke-width': 3 }));
  defs.append(pattern); svg.append(defs);
  const palette = ['#286e62', '#3c6382', '#56618d', '#695b83', '#2b7581'];
  allocationTiles(items, 0, 0, width, height).forEach((tile, index) => {
    const item = tile.item, share = Math.abs(item.value) / gross, netWeight = report.totalValue === 0 ? null : item.value / report.totalValue;
    const description = `${item.name}: ${money(item.value)} · ${weight(share)} of gross exposure · ${netWeight == null ? 'net weight unavailable' : `${weight(netWeight)} net portfolio weight`}${item.count ? ` · ${item.count} grouped positions` : ''}${performanceMode ? ` · Daily return: ${allocationPerformanceLabel(item.dailyRate)} (${item.dailySource})` : ''}`;
    const group = svgElement('g', { tabindex: 0, role: item.uuid ? 'link' : 'img', class: 'allocation-tile', 'aria-label': `${description}${item.uuid ? '. Open security details' : ''}`, 'data-allocation-value': item.value });
    group.dataset.key = item.uuid || item.id || item.name;
    const fill = performanceMode ? allocationPerformanceColor(item.dailyRate) : item.value < 0 ? 'url(#allocation-negative)' : item.type === 'cash' ? '#526479' : palette[index % palette.length];
    group.append(svgElement('title', {}, description), svgElement('rect', { x: tile.x + 2, y: tile.y + 2, width: Math.max(0, tile.width - 4), height: Math.max(0, tile.height - 4), rx: 7, fill }));
    renderAllocationLabel(group, defs, tile, index, share);
    const previous = previousTiles.get(group.dataset.key);
    if (allocationTransition && previous && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      group.style.transformOrigin = `${tile.x}px ${tile.y}px`;
      group.animate([{ transform: `translate(${previous.x - tile.x}px, ${previous.y - tile.y}px) scale(${previous.width / tile.width}, ${previous.height / tile.height})` },
        { transform: 'none' }], { duration: allocationTransition, easing: 'linear' });
    }
    const inspect = () => text('allocation-detail', description);
    group.addEventListener('pointerenter', inspect); group.addEventListener('focus', inspect);
    if (item.uuid) {
      const open = () => navigate(allocationTarget(`instrument/${encodeURIComponent(item.uuid)}`));
      group.addEventListener('click', open);
      group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
    }
    svg.append(group);
  });
}

function drawdownEpisodes(points) {
  const episodes = [];
  let peak = null, episode = null, gap = false;
  for (const [index, point] of points.entries()) {
    if (!Number.isFinite(point.value)) {
      gap = true;
      if (episode) episode.gap = true;
      continue;
    }
    if (point.value >= 0) {
      if (episode) {
        episode.recovery = index;
        episodes.push(episode);
        episode = null;
      }
      peak = index;
      gap = false;
      continue;
    }
    episode ??= { key: point.date, first: index, peak, trough: index, end: index, recovery: null, gap };
    if (point.value < points[episode.trough].value) episode.trough = index;
    episode.end = index;
  }
  if (episode) episodes.push(episode);
  return episodes.sort((a, b) => points[a.trough].value - points[b.trough].value || a.first - b.first);
}

function highlightDrawdownEpisode(episode) {
  const chart = drawdownChart;
  chart.svg.querySelector('.drawdown-episode-band')?.remove();
  if (!episode) return;
  const first = chart.x(chart.timeMap[episode.peak ?? episode.first]);
  const last = chart.x(chart.timeMap[episode.recovery ?? episode.end]);
  const left = first === last ? Math.max(chart.left, first - 2) : first;
  const width = first === last ? Math.min(chart.right - left, 4) : last - first;
  chart.svg.insertBefore(svgElement('rect', {
    x: left, y: chart.top, width, height: chart.bottom - chart.top, class: 'drawdown-episode-band',
    'aria-hidden': true
  }), chart.svg.querySelector('.grid-line'));
}

function renderDrawdownPurchaseChart(purchases, points, episode) {
  const daily = new Map();
  for (const purchase of purchases) {
    if (!daily.has(purchase.date)) daily.set(purchase.date, { amount: 0, missing: 0, count: 0 });
    const day = daily.get(purchase.date);
    day.count++;
    if (purchase.reportingAmount == null) day.missing++;
    else day.amount += purchase.reportingAmount;
  }
  const start = episode.peak ?? episode.first;
  const zoom = points.slice(start, (episode.recovery ?? episode.end) + 1);
  const trough = points[episode.trough];
  const describe = day => {
    if (!day) return 'No purchases';
    const count = `${day.count} ${day.count === 1 ? 'purchase' : 'purchases'}`;
    const amount = day.missing === day.count ? 'FX unavailable'
      : day.missing ? `${money(day.amount)} converted · partial FX` : money(day.amount);
    return `${count} · ${amount}`;
  };
  const svg = byId('drawdown-purchase-chart');
  const chart = new TimeSeriesChart(svg);
  const plot = byId('drawdown-purchase-plot');
  plot.hidden = false;
  chart.draw({
    points: zoom, format: percent, includeZero: true, area: true, areaBaseline: 0,
    title: 'Selected drawdown and daily purchases',
    description: 'Use the arrow keys to inspect daily drawdown and purchase totals. The dashed line marks the trough.',
    output: byId('drawdown-purchase-detail'), selected: episode.trough - start,
    extraDetail: index => {
      const point = zoom[index];
      return [point === trough ? 'Trough' : null, describe(daily.get(point.date))].filter(Boolean).join(' · ');
    }
  });
  const troughX = chart.x(seriesTime(trough.date));
  svg.insertBefore(svgElement('line', {
    x1: troughX, x2: troughX, y1: chart.top, y2: chart.bottom, class: 'drawdown-trough-line',
    'aria-hidden': true
  }), chart.cursor);
  const depths = new Map(zoom.map(point => [point.date, point.value]));
  const largest = Math.max(1, ...Array.from(daily.values(), day => day.amount));
  let missingDepth = false, missingFx = false;
  for (const [date, day] of daily) {
    const depth = depths.get(date);
    missingDepth ||= !Number.isFinite(depth);
    missingFx ||= day.missing > 0;
    const marker = svgElement('circle', {
      cx: chart.x(seriesTime(date)), cy: Number.isFinite(depth) ? chart.y(depth) : chart.bottom + 14,
      r: Math.max(3, 14 * Math.sqrt(day.amount / largest)),
      class: day.missing ? 'drawdown-purchase-marker incomplete' : 'drawdown-purchase-marker'
    });
    marker.append(svgElement('title', {}, `${dateLabel(date)} · ${describe(day)}`));
    svg.append(marker);
  }
  const legend = [`Dashed line marks the trough on ${dateLabel(trough.date)}.`];
  if (daily.size) legend.push('Larger circles show larger daily purchases in this episode.');
  if (missingFx) legend.push('Hollow circles indicate missing FX.');
  if (missingDepth) legend.push('Circles below the plot indicate missing drawdown data.');
  text('drawdown-purchase-legend', legend.join(' '));
}

function renderDrawdownPurchases(purchases, points, episode) {
  renderDrawdownPurchaseChart(purchases, points, episode);
  const body = byId('drawdown-purchases-body');
  const trough = points[episode.trough].date;
  const depths = new Map(points.map(point => [point.date, point.value]));
  const dates = `${dateLabel(points[episode.first].date)} – ${dateLabel(points[episode.end].date)}`;
  let total = 0, throughTrough = 0, missing = 0;
  let valuedCost = 0, gain = 0, valuedCount = 0;
  for (const purchase of purchases) {
    const row = document.createElement('tr');
    const depth = depths.get(purchase.date);
    const days = Math.round((seriesTime(purchase.date) - seriesTime(trough)) / 86400000);
    const timing = days === 0 ? 'At trough' : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days < 0 ? 'before' : 'after'}`;
    cell(row, dateLabel(purchase.date));
    cell(row, purchase.security);
    if (purchase.reportingAmount == null) {
      missing++;
      const original = new Intl.NumberFormat(undefined, { style: 'currency', currency: purchase.currency }).format(purchase.amount / 100);
      cell(row, original, true, 'Reporting FX unavailable');
    } else {
      total += purchase.reportingAmount;
      if (days <= 0) throughTrough += purchase.reportingAmount;
      cell(row, money(purchase.reportingAmount), true);
    }
    cell(row, Number.isFinite(depth) ? percent(depth) : 'Unavailable', true);
    cell(row, timing);
    if (purchase.reportingAmount > 0 && Number.isFinite(purchase.endingValue)) {
      const tradeGain = purchase.endingValue - purchase.reportingAmount;
      valuedCost += purchase.reportingAmount;
      gain += tradeGain;
      valuedCount++;
      cell(row, money(tradeGain, true), true, percent(tradeGain / purchase.reportingAmount));
    } else cell(row, 'Unavailable', true);
    body.append(row);
  }
  body.closest('.table-scroll').hidden = !purchases.length;
  const totals = missing === purchases.length ? 'Reporting currency totals unavailable'
    : `${money(total)} purchased · ${money(throughTrough)} through the trough`;
  const fxNote = missing ? ` · Missing FX for ${missing} ${missing === 1 ? 'purchase' : 'purchases'}` : '';
  const returnNote = byId('drawdown-purchases-return');
  returnNote.hidden = !purchases.length;
  const end = dateLabel(points[episode.recovery ?? episode.end].date);
  const result = valuedCount ? `${money(gain, true)} (${percent(gain / valuedCost)})` : 'Unavailable';
  const coverage = valuedCount < purchases.length ? ` · Valued ${valuedCount} of ${purchases.length} purchases` : '';
  const endpoint = episode.recovery == null ? 'Through' : 'At recovery on';
  returnNote.textContent = `${endpoint} ${end} · ${result}${coverage}. Price and currency gain/loss if the shares were held through that date, excluding dividends, fees and taxes.`;
  const gapNote = episode.gap ? ' · Drawdown data has gaps' : '';
  text('drawdown-purchases-status', `${dates} · ${purchases.length ? totals + fxNote : 'No purchases in this episode.'}${gapNote}`);
}

async function showDrawdownContributions(episode, points) {
  const panel = byId('drawdown-contributions');
  panel.hidden = !episode;
  byId('drawdown-purchases').hidden = !episode;
  if (!episode) {
    drawdownContributionRequest?.controller.abort();
    drawdownContributionRequest = null;
    return;
  }
  const from = points[episode.peak]?.date, to = points[episode.trough].date;
  const params = new URLSearchParams({ view: portfolioView, from, to, waterfall: 'contributions' });
  if (reportingCurrencies.includes(reportingCurrency)) params.set('currency', reportingCurrency);
  if (excludedGroups.size) params.set('exclude', [...excludedGroups].sort().join(','));
  const purchaseParams = new URLSearchParams(params);
  purchaseParams.set('purchasesTo', points[episode.end].date);
  purchaseParams.set('purchaseValuationDate', points[episode.recovery ?? episode.end].date);
  const key = JSON.stringify([report.revision, report.loadedAt, report.fxVersion, purchaseParams.toString()]);
  if (drawdownContributionRequest?.key === key && !drawdownContributionRequest.controller.signal.aborted) return;
  drawdownContributionRequest?.controller.abort();
  const controller = new AbortController();
  drawdownContributionRequest = { key, controller };

  const losses = byId('drawdown-loss-contributions'), gains = byId('drawdown-gain-contributions');
  byId('drawdown-purchase-plot').hidden = true;
  byId('drawdown-purchases-return').hidden = true;
  const purchaseBody = byId('drawdown-purchases-body');
  purchaseBody.replaceChildren();
  purchaseBody.closest('.table-scroll').hidden = true;
  losses.replaceChildren();
  gains.replaceChildren();
  const lists = panel.querySelector('.drawdown-contribution-lists');
  lists.hidden = true;
  const link = byId('drawdown-waterfall-link');
  link.hidden = !from;
  if (!from) {
    text('drawdown-purchases-status', 'The peak date is unavailable for this episode.');
    text('drawdown-contributions-status', 'The peak date is unavailable for this episode.');
    return;
  }
  link.href = `#/waterfall?${params}`;
  const dates = `${dateLabel(from)} – ${dateLabel(to)}`;
  text('drawdown-contributions-status', `${dates} · Calculating contributions…`);
  text('drawdown-purchases-status', 'Loading purchases…');
  try {
    const response = await fetch(`/api/dashboard?${purchaseParams}`, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) });
    const data = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok || !data.waterfall?.entries) throw new Error(data.message || data.waterfall?.message || 'Contributions are unavailable.');
    if (data.revision !== report.revision || data.loadedAt !== report.loadedAt || data.fxVersion !== report.fxVersion)
      throw new Error('The portfolio changed. Refresh this page or open the full waterfall.');
    if (Array.isArray(data.positionPurchases)) renderDrawdownPurchases(data.positionPurchases, points, episode);
    else text('drawdown-purchases-status', 'Purchase details are unavailable.');
    const changes = data.waterfall.entries.filter(entry => entry.kind === 'CHANGE' && entry.amount !== 0);
    for (const [list, sign] of [[losses, -1], [gains, 1]]) {
      const top = changes.filter(entry => Math.sign(entry.amount) === sign)
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 5);
      for (const entry of top) {
        const row = document.createElement('li'), name = document.createElement('span'), amount = document.createElement('strong');
        name.textContent = entry.label;
        amount.textContent = money(entry.amount, true);
        amount.className = sign < 0 ? 'negative' : 'positive';
        row.append(name, amount);
        list.append(row);
      }
      if (!top.length) {
        const row = document.createElement('li');
        row.textContent = 'None in this period.';
        list.append(row);
      }
    }
    lists.hidden = !changes.length;
    text('drawdown-contributions-status', `${dates} · ${data.waterfall.message || (changes.length ? report.currency : 'No contributions in this period.')}`);
  } catch (error) {
    if (controller.signal.aborted) return;
    drawdownContributionRequest = null;
    text('drawdown-purchases-status', 'Purchase details are unavailable.');
    text('drawdown-contributions-status', `${dates} · ${error.name === 'TimeoutError' ? 'Contribution request timed out.' : error.message}`);
  }
}

function renderDrawdownEpisodes(points) {
  const body = byId('drawdown-episodes-body');
  const scroll = body.closest('.table-scroll');
  const scrollTop = scroll.scrollTop;
  const episodes = drawdownEpisodes(points);
  const focusedKey = body.contains(document.activeElement) ? document.activeElement.dataset.episode : null;
  body.replaceChildren();
  const selectedEpisode = episodes.find(episode => episode.key === drawdownEpisodeKey);
  if (!selectedEpisode) drawdownEpisodeKey = null;
  highlightDrawdownEpisode(selectedEpisode);
  showDrawdownContributions(selectedEpisode, points);
  const label = index => index == null ? 'Not observed' : dateLabel(points[index].date);
  const days = (start, end) => (seriesTime(points[end].date) - seriesTime(points[start].date)) / 86400000;
  const duration = count => `${count} day${count === 1 ? '' : 's'}`;
  for (const episode of episodes) {
    const row = document.createElement('tr'), loss = document.createElement('td'), button = document.createElement('button');
    button.type = 'button';
    button.className = 'drawdown-episode-button negative';
    button.dataset.episode = episode.key;
    button.textContent = percent(points[episode.trough].value);
    button.setAttribute('aria-label', `Highlight ${button.textContent} drawdown · trough ${label(episode.trough)}`);
    button.setAttribute('aria-pressed', String(episode === selectedEpisode));
    loss.append(button);
    row.append(loss);
    cell(row, label(episode.peak));
    cell(row, label(episode.trough));
    const ongoing = episode.recovery == null && episode.end === points.length - 1;
    cell(row, episode.recovery != null ? label(episode.recovery) : ongoing ? 'Still below peak' : 'Status unavailable');
    cell(row, episode.gap ? 'Uncertain · data gap' : episode.recovery != null
      ? duration(days(episode.trough, episode.recovery)) : ongoing ? `${duration(days(episode.trough, episode.end))} so far` : 'Unavailable');
    row.addEventListener('click', () => {
      drawdownEpisodeKey = drawdownEpisodeKey === episode.key ? null : episode.key;
      for (const choice of body.querySelectorAll('button')) choice.setAttribute('aria-pressed', String(choice.dataset.episode === drawdownEpisodeKey));
      highlightDrawdownEpisode(drawdownEpisodeKey ? episode : null);
      showDrawdownContributions(drawdownEpisodeKey ? episode : null, points);
      if (drawdownEpisodeKey) {
        drawdownChart.select(episode.trough);
        drawdownChart.svg.scrollIntoView({ block: 'nearest' });
      } else saveEntryState();
    });
    body.append(row);
    if (episode.key === focusedKey) button.focus({ preventScroll: true });
  }
  if (!episodes.length) emptyRow(body, 5, points.some(point => Number.isFinite(point.value))
    ? 'No drawdown episodes in this period.' : 'No drawdown data available.');
  scroll.scrollTop = scrollTop;
}

function renderDrawdown() {
  const data = report.drawdown;
  text('drawdown-maximum', data?.maximum == null ? 'Unavailable' : percent(-data.maximum));
  text('drawdown-current', data?.current == null ? 'Unavailable' : percent(data.current));
  text('drawdown-duration', data?.longestWithoutNewHigh == null ? 'Unavailable' : `${data.longestWithoutNewHigh} calendar days`);
  tone('drawdown-maximum', -(data?.maximum || 0)); tone('drawdown-current', data?.current || 0);
  text('drawdown-summary', !data ? 'Drawdown unavailable for this period.' : data.maximum === 0
    ? 'No decline from a high within the selected period.'
    : `Largest decline: peak ${dateLabel(data.peakDate)} → trough ${dateLabel(data.troughDate)}. Both dates are inside the selected period.`);
  const points = (data?.series || []).map(point => ({ date: point.date, value: point.rate }));
  drawdownChart = new TimeSeriesChart(byId('drawdown-chart'));
  drawdownChart.draw({ points,
    format: percent, includeZero: true, area: true, areaBaseline: 0, output: byId('drawdown-detail'), selected: drawdownSelected,
    title: 'Portfolio time-weighted drawdown', empty: 'No drawdown data available.',
    onSelect: index => { drawdownSelected = index; saveEntryState(); } });
  if (currentRoute === 'drawdown') renderDrawdownEpisodes(points);
}

// Compounding cumulative native TTWROR endpoints preserves the engine's flow adjustment.
function intervalReturn(opening, closing) {
  if (!Number.isFinite(opening?.rate) || !Number.isFinite(closing?.rate) || opening.rate <= -1) return null;
  const value = (1 + closing.rate) / (1 + opening.rate) - 1;
  return Number.isFinite(value) ? value : null;
}
function calendarPeriods(points, keyLength) {
  const periods = new Map();
  for (let i = 1; i < points.length; i++) {
    const point = points[i], key = point.date.slice(0, keyLength);
    if (!periods.has(key)) periods.set(key, { opening: points[i - 1], closing: point });
    else periods.get(key).closing = point;
  }
  return periods;
}

function isPartialMonth(key, opening, closing) {
  const [year, month] = key.split('-').map(Number);
  return opening.date !== iso(new Date(Date.UTC(year, month - 1, 0)))
    || closing.date !== iso(new Date(Date.UTC(year, month, 0)));
}

function renderMonthlyBridge() {
  const list = byId('monthly-bridge-months');
  const months = [...calendarPeriods(report.series || [], 7)].reverse().map(([key, { opening, closing }]) => {
    const flows = closing.investedCapital - opening.investedCapital;
    const gain = closing.value - opening.value - flows;
    const available = [opening.value, closing.value, opening.investedCapital, closing.investedCapital, flows, gain].every(Number.isSafeInteger);
    return { key, opening, closing, flows: available ? flows : null, gain: available ? gain : null };
  });
  list.replaceChildren();
  text('monthly-bridge-summary', months.length
    ? `${months.length} month${months.length === 1 ? '' : 's'} · ${report.currency}`
    : 'No monthly valuation intervals in this period.');
  const maximum = Math.max(1, ...months.flatMap(month => [Math.abs(month.flows), Math.abs(month.gain)]));
  for (const { key, opening, closing, flows, gain } of months) {
    const row = document.createElement('li'), heading = document.createElement('h2'), link = document.createElement('a');
    const valuations = document.createElement('dl');
    const partial = isPartialMonth(key, opening, closing);
    const params = new URLSearchParams(routeUrl().split('?')[1] || '');
    params.set('from', opening.date); params.set('to', closing.date);
    params.delete('preset'); params.delete('waterfall');
    link.href = `#/waterfall?${params}`;
    link.dataset.fixedPeriod = '';
    link.textContent = monthLabel(key, 'long') + (partial ? '*' : '');
    link.title = `${dateLabel(opening.date)} – ${dateLabel(closing.date)} · Open waterfall`;
    heading.append(link);
    for (const [kind, label, amount] of [['opening', 'Opening value', opening.value], ['closing', 'Closing value', closing.value],
      ['flows', 'Net contributions', flows], ['gain', 'Investment gain / loss', gain]]) {
      const metric = document.createElement('div'), term = document.createElement('dt'), value = document.createElement('dd');
      metric.dataset.bridgeMetric = kind;
      const movement = kind === 'flows' || kind === 'gain';
      term.textContent = label;
      value.textContent = Number.isSafeInteger(amount) ? money(amount, movement) : 'Unavailable';
      metric.append(term, value);
      if (movement && Number.isSafeInteger(amount)) {
        const track = document.createElement('span'), bar = document.createElement('span');
        track.className = 'monthly-bridge-track';
        track.setAttribute('aria-hidden', 'true');
        bar.className = amount < 0 ? 'negative' : 'positive';
        const size = Math.abs(amount) / maximum * 50;
        bar.style.width = `${size}%`;
        bar.style.left = `${amount < 0 ? 50 - size : 50}%`;
        track.append(bar);
        metric.append(track);
      }
      valuations.append(metric);
    }
    row.append(heading, valuations);
    list.append(row);
  }
}

function renderPortfolioComparison() {
  const body = byId('portfolio-comparison-body');
  body.replaceChildren();
  const columns = ['primary', 'secondary', 'combined'].map(view => report.comparison?.find(item => item.view === view));
  const available = columns.every(Boolean);
  byId('portfolio-comparison-results').hidden = !available;
  text('portfolio-comparison-status', available
    ? `${dateLabel(report.period.openingDate)} – ${dateLabel(report.period.closingDate)} · ${report.currency}`
    : 'Portfolio comparison requires both a Primary and a Secondary portfolio.');
  if (!available) return;

  const measures = [
    ['Opening value', item => item.openingValue, value => money(value)],
    ['Closing value', item => item.closingValue, value => money(value)],
    ['Investment gain / loss', item => item.period.gain, value => money(value, true), true],
    ['Net contributions', item => item.period.netFlows, value => money(value, true)],
    ['Return', item => item.period.rate, percent, true],
    ['Maximum drawdown', item => item.maximumDrawdown == null ? null : -item.maximumDrawdown, percent, true]
  ];
  for (const [label, read, format, signed] of measures) {
    const row = document.createElement('tr'), heading = document.createElement('th');
    heading.scope = 'row'; heading.textContent = label;
    row.append(heading);
    for (const column of columns) {
      const value = read(column);
      cell(row, Number.isFinite(value) ? format(value) : 'Unavailable', true);
      if (signed && value) row.lastElementChild.classList.add(value > 0 ? 'positive' : 'negative');
    }
    body.append(row);
  }
}

function renderReturnsCalendar() {
  const points = report.series || [], body = byId('returns-body');
  body.replaceChildren();
  const months = calendarPeriods(points, 7), years = calendarPeriods(points, 4);
  const result = intervalReturn(points[0], points.at(-1));
  const available = [...months.values()].map(period => intervalReturn(period.opening, period.closing)).filter(Number.isFinite);
  const positive = available.filter(value => value > 0).length;
  text('returns-summary', `${report.period.openingDate} → ${report.period.closingDate} · ${percent(result)} for the selected period · ${positive} positive, ${available.filter(value => value < 0).length} negative and ${available.filter(value => value === 0).length} flat months (including partial months)`);
  const paintCell = (row, period, key, annual = false) => {
    const td = document.createElement('td');
    if (!period) { td.textContent = '—'; td.className = 'return-outside'; row.append(td); return; }
    const value = intervalReturn(period.opening, period.closing);
    const partial = annual ? period.opening.date !== `${Number(key) - 1}-12-31` || period.closing.date !== `${key}-12-31`
      : isPartialMonth(key, period.opening, period.closing);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'return-cell';
    button.textContent = value == null ? 'N/A' : `${percent(value)}${partial ? '*' : ''}`;
    button.title = `${key}: ${period.opening.date} → ${period.closing.date}${partial ? ' (partial period)' : ''}. Open performance chart.`;
    button.setAttribute('aria-label', `${key}: ${value == null ? 'Unavailable' : percent(value)}${partial ? ', partial period' : ''}. Open performance chart`);
    if (value != null) {
      button.classList.add(value > 0 ? 'return-profit' : value < 0 ? 'return-loss' : 'return-flat');
      button.style.setProperty('--return-strength', String(Math.min(.8, .12 + Math.abs(value) * 3)));
    }
    button.addEventListener('click', () => {
      const params = new URLSearchParams(routeUrl().split('?')[1] || '');
      params.set('from', period.opening.date); params.set('to', period.closing.date); params.delete('preset');
      navigate(`#/performance?${params}`);
    });
    td.append(button); row.append(td);
  };
  for (const [year, period] of [...years].reverse()) {
    const row = document.createElement('tr'), heading = document.createElement('th');
    heading.scope = 'row'; heading.textContent = year; row.append(heading);
    for (let month = 1; month <= 12; month++) {
      const key = `${year}-${String(month).padStart(2, '0')}`; paintCell(row, months.get(key), key);
    }
    paintCell(row, period, year, true); body.append(row);
  }
  if (!years.size) emptyRow(body, 14, 'No daily performance points available in this period.');
}

function updateChoiceButtons() {
  for (const button of document.querySelectorAll('[data-ranking-basis]')) button.setAttribute('aria-pressed', String(button.dataset.rankingBasis === rankingBasis));
  for (const button of document.querySelectorAll('[data-waterfall-mode]')) button.setAttribute('aria-pressed', String(button.dataset.waterfallMode === waterfallMode));
}
function hideWaterfallTooltip() { byId('waterfall-tooltip').hidden = true; }
function showWaterfallTooltip(label, event, group) {
  const tooltip = byId('waterfall-tooltip');
  tooltip.textContent = label; tooltip.hidden = false;
  const bar = group.getBoundingClientRect(), box = tooltip.getBoundingClientRect();
  const x = event?.clientX ?? bar.left + bar.width / 2;
  const y = event?.clientY ?? bar.top;
  tooltip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - box.width - 8))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(y + 14, innerHeight - box.height - 8))}px`;
}
window.addEventListener('scroll', hideWaterfallTooltip, true);
window.addEventListener('resize', hideWaterfallTooltip);
document.addEventListener('keydown', event => { if (event.key === 'Escape') hideWaterfallTooltip(); });

function renderWaterfall(data) {
  hideWaterfallTooltip();
  const svg = byId('waterfall-chart'), body = byId('waterfall-body');
  svg.replaceChildren(); body.replaceChildren();
  const entries = data?.entries || [];
  text('waterfall-summary', data?.message || `${report.period.openingDate} → ${report.period.closingDate} · ${report.currency} · ${waterfallMode === 'calculation' ? 'Opening value to closing value' : 'Contributions to investment gain / loss'}`);
  text('waterfall-detail', entries.length ? 'Hover or focus a bar to inspect its exact amount.' : 'No breakdown available.');
  if (!entries.length) { emptyRow(body, 2, data?.message || 'No breakdown available.'); return; }
  let running = 0;
  const bars = entries.map(entry => {
    const start = entry.kind === 'CHANGE' ? running : 0;
    const end = entry.kind === 'CHANGE' ? running + entry.amount : entry.amount;
    if (entry.kind === 'START' || entry.kind === 'CHANGE') running = end;
    return { ...entry, start, end };
  });
  const low = Math.min(0, ...bars.flatMap(bar => [bar.start, bar.end]));
  const high = Math.max(0, ...bars.flatMap(bar => [bar.start, bar.end]));
  const span = high - low || 1;
  const width = Math.max(900, entries.length * 112 + 120), height = 420, left = 115, right = width - 25;
  const y = value => 285 - (value - low) / span * 240;
  const step = (right - left) / bars.length;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.width = '100%'; svg.style.minWidth = `${width}px`; svg.style.maxWidth = 'none';
  svg.setAttribute('aria-label', 'Performance waterfall in portfolio reporting currency');
  for (let i = 0; i <= 4; i++) {
    const value = low + span * i / 4, py = y(value);
    svg.append(svgElement('line', { x1: left, x2: right, y1: py, y2: py, class: 'waterfall-grid' }));
    svg.append(svgElement('text', { x: left - 10, y: py + 4, 'text-anchor': 'end', class: 'waterfall-axis' }, money(value)));
  }
  bars.forEach((bar, index) => {
    const x = left + index * step + step * .2, barWidth = step * .6;
    const group = svgElement('g', { tabindex: '0', role: bar.uuid ? 'link' : 'img', class: 'waterfall-bar',
      'aria-label': `${bar.label}: ${money(bar.amount, bar.kind === 'CHANGE')}${bar.uuid ? '. Open security details' : ''}` });
    group.setAttribute('aria-describedby', 'waterfall-tooltip');
    const total = bar.kind !== 'CHANGE';
    group.append(svgElement('rect', { x, y: Math.min(y(bar.start), y(bar.end)) - (bar.start === bar.end ? 1 : 0), width: barWidth,
      height: Math.max(2, Math.abs(y(bar.start) - y(bar.end))), class: total ? 'waterfall-total' : bar.amount >= 0 ? 'waterfall-positive' : 'waterfall-negative' }));
    const logo = chartLogo(report.icons?.[bar.uuid], x + (barWidth - 32) / 2, 301, 32);
    if (logo) group.append(logo);
    const words = bar.label.match(/.{1,17}(?:\s|$)|\S{1,17}/g) || [bar.label];
    words.slice(0, 4).forEach((word, line) => group.append(svgElement('text', { x: x + barWidth / 2, y: (logo ? 351 : 315) + line * 17, 'text-anchor': 'middle', class: 'waterfall-label' }, word.trim())));
    const description = `${bar.label}: ${money(bar.amount, !total)}`;
    const inspect = event => { text('waterfall-detail', description); showWaterfallTooltip(description, event, group); };
    group.addEventListener('pointerenter', inspect);
    group.addEventListener('pointermove', inspect);
    group.addEventListener('pointerleave', hideWaterfallTooltip);
    group.addEventListener('focus', () => inspect());
    group.addEventListener('blur', hideWaterfallTooltip);
    if (bar.uuid) {
      const open = () => navigate(`#/instrument/${encodeURIComponent(bar.uuid)}`);
      group.addEventListener('click', open);
      group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
    }
    svg.append(group);
    if (index < bars.length - 1) svg.append(svgElement('line', { x1: x + barWidth, x2: left + (index + 1) * step + step * .2, y1: y(bar.end), y2: y(bar.end), class: 'waterfall-connector' }));
  });
  for (const entry of sortedRows('waterfall-body', entries)) {
    const row = document.createElement('tr'); cell(row, entry.label); cell(row, money(entry.amount, entry.kind === 'CHANGE'), true); body.append(row);
  }
}

function matchesSecurity(row) { return !securitySearch || (row.name || '').toLocaleLowerCase().includes(securitySearch.toLocaleLowerCase().trim()); }

function renderRankings(rankings, totalGain = report.period.gain, portfolioReturn = report.period.rate, source = '') {
  const key = rankingBasis;
  const items = (rankings?.securities || []).map(row => ({ ...row, impact: portfolioImpact(row.gain, totalGain, portfolioReturn) }));
  const rows = items.filter(matchesSecurity);
  const valid = rows.filter(row => Number.isFinite(row[key]));
  const compare = direction => (a, b) => direction * (a[key] - b[key])
    || (a.name || '').localeCompare(b.name || '') || a.uuid.localeCompare(b.uuid);
  const fill = (id, items, empty) => {
    const body = byId(id);
    body.replaceChildren();
    if (!items.length) { emptyRow(body, 4, empty); return; }
    for (const item of sortedRows(id, items)) {
      const row = document.createElement('tr');
      const name = document.createElement('td');
      const link = document.createElement('a');
      const filters = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?')) : '';
      link.className = 'instrument-link';
      link.href = `#/instrument/${encodeURIComponent(item.uuid)}${filters}`;
      link.textContent = item.name || 'Unnamed security';
      name.append(assetIcon(item.name, report.icons?.[item.uuid]), link);
      row.append(name);
      cell(row, percent(item.rate), true);
      cell(row, item.gain == null ? 'Unavailable' : money(item.gain, true), true);
      impactCell(row, item.impact);
      body.append(row);
    }
  };
  fill('gainers-body', valid.filter(row => row[key] > 0).sort(compare(-1)).slice(0, rankingLimit === 'all' ? undefined : Number(rankingLimit)),
    `No positive ${key === 'rate' ? 'returns' : 'gains'} in this period.`);
  fill('decliners-body', valid.filter(row => row[key] < 0).sort(compare(1)).slice(0, rankingLimit === 'all' ? undefined : Number(rankingLimit)),
    `No negative ${key === 'rate' ? 'returns' : 'gains'} in this period.`);
  if (currentRoute === 'performance' && byId('performance-impact').open) {
    const largest = items.filter(row => Number.isFinite(row.gain) && row.gain !== 0)
      .sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain) || (a.name || '').localeCompare(b.name || '')).slice(0, 10);
    fill('performance-impact-body', largest, rankings ? 'No non-zero security contributions in this period.' : 'Loading security contributions…');
  }
  const neutral = valid.filter(row => row[key] === 0).length;
  text('ranking-source', source || 'Uses saved prices and exchange rates.');
  text('ranking-summary', `${dateLabel(report.period.openingDate)} → ${dateLabel(report.period.closingDate)} · Showing ${Math.min(valid.filter(row => row[key] > 0).length, rankingLimit === 'all' ? Infinity : Number(rankingLimit))} gainers and ${Math.min(valid.filter(row => row[key] < 0).length, rankingLimit === 'all' ? Infinity : Number(rankingLimit))} decliners · ${valid.length} securities with results · ${rows.length - valid.length} unavailable for this measure · ${neutral} unchanged`);
  for (const heading of document.querySelectorAll('[data-ranking-currency]')) sortLabel(heading, `Gain / loss (${report.currency})`);
}

byId('performance-impact').addEventListener('toggle', () => {
  if (currentRoute !== 'performance' || !byId('performance-impact').open || !report) return;
  renderRankings(report.rankings);
  if (!report.rankings || busy) load(report.period.openingDate, report.period.closingDate);
});

function originalMoney(value, currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value / 100);
}

function renderSecurityActivity(activity) {
  const key = `${selectedInstrument}:${report.period.openingDate}:${report.period.closingDate}`;
  if (key !== activityKey) {
    activityKey = key;
    activityPages.dividends = activityPages.transactions = 0;
  }
  securityActivity = activity || { dividends: [], transactions: [] };
  renderActivityTable('dividends');
  renderActivityTable('transactions');
}

function renderActivityTable(kind) {
  const items = sortedRows(`security-${kind}-body`, securityActivity?.[kind] || []);
  const pageCount = Math.max(1, Math.ceil(items.length / activityPageSize));
  activityPages[kind] = Math.max(0, Math.min(pageCount - 1, activityPages[kind]));
  const body = byId(`security-${kind}-body`);
  body.replaceChildren();
  const start = activityPages[kind] * activityPageSize;
  for (const entry of items.slice(start, start + activityPageSize)) {
    const row = document.createElement('tr');
    const formatted = amount => originalMoney(amount, entry.currency);
    if (kind === 'dividends') {
      cell(row, dateLabel(entry.date), false, entry.account);
      for (const field of ['gross', 'taxes', 'fees', 'net']) cell(row, formatted(entry[field]), true);
      cell(row, entry.reportingNet == null ? 'Unavailable' : money(entry.reportingNet), true);
    } else {
      cell(row, dateLabel(entry.date.slice(0, 10)), false, entry.date.slice(11, 16));
      cell(row, entry.type, false, entry.owner);
      cell(row, entry.shares == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(entry.shares / 1e8), true);
      cell(row, formatted(entry.amount), true);
      cell(row, formatted(entry.taxes), true);
      cell(row, formatted(entry.fees), true);
      cell(row, entry.reportingAmount == null ? 'Unavailable' : money(entry.reportingAmount), true);
    }
    body.append(row);
  }
  if (!items.length) emptyRow(body, kind === 'dividends' ? 6 : 7,
    kind === 'dividends' ? 'No dividends were paid in the selected period.' : 'No transactions in the selected period.');
  text(`security-${kind}-count`, `${items.length} ${kind === 'dividends' ? 'payments' : 'transactions'}`);
  text(`security-${kind}-page`, items.length ? `${start + 1}–${Math.min(start + activityPageSize, items.length)} of ${items.length}` : '0 results');
  byId(`security-${kind}-previous`).disabled = activityPages[kind] === 0;
  byId(`security-${kind}-next`).disabled = activityPages[kind] + 1 >= pageCount;
  for (const label of document.querySelectorAll('[data-activity-currency]')) sortLabel(label, `In ${report.currency}`);
}

function renderInstrument(instrument) {
  hideInstrumentTooltip();
  const panel = byId('instrument-panel');
  panel.hidden = !selectedInstrument;
  if (!selectedInstrument) return;
  byId('instrument-icon').replaceChildren(assetIcon(instrument?.name, report.icons?.[instrument?.uuid]));
  renderInstrumentPriceStatus();
  renderSecurityActivity(instrument?.activity);
  if (!instrument) {
    text('instrument-name', 'Instrument unavailable'); text('instrument-message', 'The selected instrument detail is unavailable.');
    byId('instrument-currency-choice').hidden = true; byId('instrument-fx-note').hidden = true;
    for (const id of ['instrument-period', 'instrument-shares', 'instrument-value', 'instrument-ttwror', 'instrument-irr', 'instrument-gain', 'instrument-dividends', 'instrument-currency']) text(id, 'Unavailable');
    byId('instrument-chart').replaceChildren(); return;
  }
  text('instrument-name', instrument.name || 'Instrument unavailable');
  text('instrument-period', `${dateLabel(report.period.openingDate)} – ${dateLabel(report.period.closingDate)} · held quantity`);
  const states = [];
  if (instrument.shares === 0) states.push('No position at the selected closing date.');
  else if (instrument.value === null) states.push('Position held at the selected date; closing valuation is unavailable because a quote is missing.');
  else states.push(`Position at ${dateLabel(report.asOf)} · quote ${instrument.quoteDate ? dateLabel(instrument.quoteDate) : 'unavailable'}.`);
  if (instrument.message) states.push(instrument.message);
  text('instrument-message', states.join(' '));
  text('instrument-shares', new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(instrument.shares / 1e8));
  text('instrument-value', instrument.value === null ? (instrument.shares === 0 ? 'No position' : 'Unavailable') : money(instrument.value));
  text('instrument-ttwror', percent(instrument.twror));
  text('instrument-irr', percent(instrument.irr));
  text('instrument-gain', instrument.gain === null ? 'Unavailable' : money(instrument.gain, true));
  text('instrument-dividends', money(instrument.dividends));
  const canConvert = Boolean(instrument.currency && report.currency && instrument.currency !== report.currency);
  const totalReturn = instrumentChartMode === 'return';
  const converted = !totalReturn && canConvert && instrumentCurrency === 'portfolio';
  for (const button of document.querySelectorAll('[data-instrument-chart]')) button.setAttribute('aria-pressed', String(button.dataset.instrumentChart === instrumentChartMode));
  text('instrument-chart-explanation', totalReturn ? `Your holding’s cumulative time-weighted total return in ${report.currency}, including distributions, taxes and fees, with trades adjusted as flows. Uses saved prices; this is not a hypothetical buy-and-hold return.` : 'Price history is not investment return. Today’s broker previous close and current quote align both source lines when available; older quotes remain visible in the header with their actual timestamp.');
  const currency = converted ? report.currency : instrument.currency;
  text('instrument-currency', totalReturn ? `Total return · ${report.currency}` : currency || 'currency unavailable');
  byId('instrument-currency-choice').hidden = !canConvert || totalReturn;
  for (const button of document.querySelectorAll('[data-instrument-currency]')) {
    button.textContent = button.dataset.instrumentCurrency === 'native' ? `Instrument · ${instrument.currency}` : `Portfolio · ${report.currency}`;
    button.setAttribute('aria-pressed', String(button.dataset.instrumentCurrency === (converted ? 'portfolio' : 'native')));
  }
  const sourcePrices = instrument.sourcePrices && typeof instrument.sourcePrices === 'object' ? instrument.sourcePrices : null;
  const sharedHistory = Array.isArray(sourcePrices?.Primary) || Array.isArray(sourcePrices?.Secondary);
  const missingFx = converted ? (sharedHistory ? ['Primary', 'Secondary'].flatMap(name => sourcePrices[name] || []).filter(p => !Number.isFinite(p.reportingPrice)).length : (instrument.prices || []).filter(p => !Number.isFinite(p.reportingPrice)).length) : 0;
  const fxNote = byId('instrument-fx-note'); fxNote.hidden = !converted;
  fxNote.textContent = `Stored prices use the exchange rate on each quote date; the latest broker price uses a live exchange rate when available.${missingFx ? ` ${missingFx} quote${missingFx === 1 ? '' : 's'} unavailable because exchange rates are missing; gaps are shown.` : ''}`;
  const focusedEvent = document.activeElement?.dataset?.eventKey;
  instrumentChart = new TimeSeriesChart(byId('instrument-chart'));
  const format = value => new Intl.NumberFormat(undefined, { ...(currency ? { style: 'currency', currency } : {}), maximumFractionDigits: 6 }).format(value);
  const formatAxis = (value, step) => {
    let digits = 0;
    while (digits < 8 && Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-7) digits++;
    return new Intl.NumberFormat(undefined, { ...(currency ? { style: 'currency', currency } : {}),
      minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  };
  const toChartPoints = prices => (prices || []).map(p => ({ date: p.date, value: converted ? (Number.isFinite(p.reportingPrice) ? p.reportingPrice / instrument.quoteScale : null) : p.price / instrument.quoteScale }));
  const primarySource = sharedHistory ? (Array.isArray(sourcePrices.Primary) && sourcePrices.Primary.length ? 'Primary'
    : Array.isArray(sourcePrices.Secondary) && sourcePrices.Secondary.length ? 'Secondary'
      : Array.isArray(sourcePrices.Primary) ? 'Primary' : 'Secondary') : null;
  const points = sharedHistory ? toChartPoints(primarySource ? sourcePrices[primarySource] : []) : toChartPoints(instrument.prices);
  const sourceSeries = sharedHistory ? ['Primary', 'Secondary'].filter(name => name !== primarySource && Array.isArray(sourcePrices[name])).map(name => ({
    name, className: name === 'Secondary' ? 'instrument-source-secondary' : 'instrument-source-primary', points: toChartPoints(sourcePrices[name])
  })) : [];
  const primaryClass = sharedHistory ? (primarySource === 'Secondary' ? 'instrument-source-secondary' : 'instrument-source-primary') : 'chart-line';
  const sourceLegend = byId('instrument-source-legend');
  sourceLegend.hidden = !sharedHistory || totalReturn;
  if (sharedHistory) {
    sourceLegend.querySelector('.source-primary').parentElement.hidden = !Array.isArray(sourcePrices.Primary);
    sourceLegend.querySelector('.source-secondary').parentElement.hidden = !Array.isArray(sourcePrices.Secondary);
  }
  const broker = instrumentBrokerQuote(instrument);
  const fx = converted ? liveFxRate(instrument.currency) : { rate: 1 };
  if (!totalReturn && broker.quote && broker.quote.receivedAt.slice(0, 10) === report.today && fx && report.today >= report.period.openingDate && report.today <= report.period.closingDate) {
    const point = { date: report.today, value: broker.quote.last * fx.rate };
    for (const line of [points, ...sourceSeries.map(series => series.points)]) {
      const previousFx = converted ? fx.previousClose : 1;
      if (Number.isFinite(broker.quote.previousClose) && broker.quote.previousClose > 0 && Number.isFinite(previousFx) && previousFx > 0
          && report.day.openingDate >= report.period.openingDate && report.day.openingDate < report.today) {
        const previous = { date: report.day.openingDate, value: broker.quote.previousClose * previousFx };
        const priorIndex = line.findIndex(p => p.date === previous.date);
        if (priorIndex >= 0) line[priorIndex] = previous; else line.push(previous);
      }
      const index = line.findIndex(p => p.date === report.today);
      if (index >= 0) line[index] = point; else line.push(point);
      line.sort((a, b) => a.date.localeCompare(b.date));
    }
  }
  const entries = (instrument.entryPrices || []).map(entry => ({
    date: entry.date, value: entry.shares > 0 ? (converted ? entry.reportingPrice : entry.nativePrice) / instrument.quoteScale : null
  }));
  if (!totalReturn && points.some(p => Number.isFinite(p.value)) && entries.some(p => Number.isFinite(p.value))) {
    const segments = [];
    for (const [index, entry] of entries.entries()) {
      if (!Number.isFinite(entry.value)) continue;
      const date = entries[index + 1]?.date || report.period.closingDate;
      segments.push(entry, { date, value: entry.value }, { date, value: null });
    }
    sourceSeries.push({ name: 'Average entry', className: 'instrument-entry', points: segments,
      sampleAt: date => entries.findLast(entry => entry.date <= date) });
    const latest = entries.at(-1);
    const level = Number.isFinite(latest.value) ? ` · ${format(latest.value)} at period end` : '';
    byId('instrument-chart-explanation').prepend(`Dashed line · Average entry excluding fees and taxes${level}. `);
  }
  const held = (instrument.entryPrices || []).map(entry => ({ date: entry.date, value: entry.shares / 1e8 }));
  const peak = Math.max(0, ...held.map(point => point.value));
  if (peak > 0) {
    if (held[0].date > report.period.openingDate) held.unshift({ date: report.period.openingDate, value: 0 });
    if (held.at(-1).date < report.period.closingDate) held.push({ date: report.period.closingDate, value: held.at(-1).value });
    byId('instrument-chart-explanation').prepend('Purple steps show shares held on the right axis. ');
  }
  const shareFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });
  const enabled = new Set([...document.querySelectorAll('[data-event-kind]:checked')].flatMap(input => input.dataset.eventKind.split(',')));
  const events = (instrument.events || []).filter(event => enabled.has(event.kind) && event.date >= report.period.openingDate && event.date <= report.period.closingDate)
    .map(event => {
      const price = converted ? event.reportingPrice : event.nativePrice;
      const value = Number.isFinite(price) ? price / instrument.quoteScale : null;
      return { ...event, value, priceLabel: value == null ? null : format(value), label: value == null ? event.label : `${event.label} · ${format(value)} per share` };
    });
  instrumentChart.draw({ points: totalReturn ? (instrument.totalReturn || []) : points, primaryClass: totalReturn ? 'chart-line' : primaryClass, series: totalReturn ? [] : sourceSeries,
    bottomInset: events.some(event => event.kind === 'dividend') ? 8 : 0,
    axisValues: totalReturn ? [] : events.map(event => event.value),
    rightAxis: peak > 0 ? { points: held, peak, label: 'Shares', className: 'instrument-held' } : null,
    extraDetail: index => peak > 0 ? `Shares held: ${shareFormat.format(held.findLast(p => p.date <= instrumentChart.points[index].date)?.value ?? 0)}` : null,
    format: totalReturn ? percent : format, formatAxis: totalReturn ? percent : formatAxis, niceAxis: true, output: byId('instrument-chart-detail'), selected: instrumentSelected,
    empty: totalReturn ? 'Total return unavailable for this period; check holdings and saved prices.' : converted && missingFx ? 'No converted prices available; exchange rates are missing.' : 'No stored quotes in the selected period.',
    title: totalReturn ? `Holding total return in ${report.currency}` : `Price history in ${currency || 'instrument units'}`,
    domain: [report.period.openingDate, report.period.closingDate],
    onSelect: index => { instrumentSelected = index; saveEntryState(); } });
  const lastEntry = entries.at(-1);
  if (!totalReturn && lastEntry?.date === report.period.closingDate && Number.isFinite(lastEntry.value)
      && instrumentChart.svg.querySelector('.instrument-entry')) {
    instrumentChart.svg.append(svgElement('circle', { cx: instrumentChart.x(seriesTime(lastEntry.date)),
      cy: instrumentChart.y(lastEntry.value), r: 3, class: 'instrument-entry-end' }));
  }
  renderInstrumentEvents(events, totalReturn);
  if (focusedEvent) [...instrumentChart.svg.querySelectorAll('[data-event-key]')].find(element => element.dataset.eventKey === focusedEvent)?.focus({ preventScroll: true });
}

for (const button of document.querySelectorAll('[data-instrument-chart]')) button.addEventListener('click', () => {
  instrumentChartMode = button.dataset.instrumentChart;
  instrumentSelected = 0; syncRouteUrl(); renderInstrument(report.instrument);
});
for (const input of document.querySelectorAll('[data-event-kind]')) input.addEventListener('change', () => renderInstrument(report.instrument));
function hideInstrumentTooltip() {
  byId('instrument-tooltip').hidden = true;
}

window.addEventListener('scroll', hideInstrumentTooltip, true);
window.addEventListener('resize', hideInstrumentTooltip);
document.addEventListener('keydown', event => { if (event.key === 'Escape') hideInstrumentTooltip(); });
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.instrument-event')) hideInstrumentTooltip();
});

function summarizeDividends(entries) {
  if (entries.length < 2 || !entries.every(event => event.details?.type === 'DIVIDEND')) return entries;
  const totals = new Map();
  for (const { details } of entries) {
    const { currency } = details;
    if (!totals.has(currency)) totals.set(currency, { type: 'DIVIDEND', currency, count: 0, gross: 0, taxes: 0, fees: 0, amount: 0 });
    const total = totals.get(currency);
    total.count++;
    for (const field of ['gross', 'taxes', 'fees', 'amount']) total[field] += details[field];
  }
  return [...totals.values()].map(details => {
    const payments = details.count === 1 ? '1 payment' : `${details.count} payments`;
    return { kind: 'dividend', date: entries[0].date, details, payments,
      label: `${payments} · Net dividend ${originalMoney(details.amount, details.currency)}` };
  });
}

function showInstrumentTooltip(marker, entries) {
  const tooltip = byId('instrument-tooltip');
  tooltip.replaceChildren();
  tooltip.dataset.kind = entries[0].kind;
  const add = (parent, tag, value) => {
    const element = document.createElement(tag);
    element.textContent = value;
    parent.append(element);
    return element;
  };
  const titles = { BUY: 'Buy', SELL: 'Sell', DELIVERY_INBOUND: 'Inbound delivery', DELIVERY_OUTBOUND: 'Outbound delivery', DIVIDEND: 'Dividend' };
  for (const event of entries) {
    const info = event.details;
    const header = add(tooltip, 'header', '');
    add(header, 'strong', titles[info?.type] || (event.kind === 'corporate' ? 'Corporate action' : 'Event'));
    add(header, 'span', dateLabel(event.date));
    if (!info) {
      add(tooltip, 'div', event.label);
      continue;
    }
    add(tooltip, 'small', [event.payments || info.account, info.currency].filter(Boolean).join(' · '));
    const list = add(tooltip, 'dl', '');
    const row = (label, value) => { add(list, 'dt', label); add(list, 'dd', value); };
    const amount = value => originalMoney(value, info.currency);
    if (info.shares) row('Shares', new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(info.shares / 1e8));
    if (event.priceLabel) row('Price per share', event.priceLabel);
    row(event.kind === 'dividend' ? 'Gross dividend' : 'Gross value', amount(info.gross));
    if (info.taxes || event.kind === 'dividend') row('Taxes', amount(info.taxes));
    if (info.fees || event.kind === 'dividend') row('Fees', amount(info.fees));
    row(({ BUY: 'Total paid', SELL: 'Net proceeds', DIVIDEND: 'Net dividend' })[info.type] || 'Delivery value', amount(info.amount));
  }
  tooltip.hidden = false;
  const anchor = marker.getBoundingClientRect(), box = tooltip.getBoundingClientRect();
  const left = anchor.left + anchor.width / 2 - box.width / 2;
  const top = anchor.top >= box.height + 20 ? anchor.top - box.height - 12 : anchor.bottom + 12;
  tooltip.style.left = `${Math.max(8, Math.min(left, innerWidth - box.width - 8))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(top, innerHeight - box.height - 8))}px`;
}

function renderInstrumentEvents(visible, totalReturn) {
  text('instrument-event-detail', visible.length ? 'Focus or select a chart marker for event details.' : 'No enabled events in this period.');
  const list = byId('instrument-events'); list.replaceChildren();
  const groups = new Map();
  for (const event of visible) {
    const key = `${selectedInstrument}:${event.date}:${event.kind}:${event.value ?? ""}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  for (const [key, entries] of groups) {
    const event = entries[0], summary = summarizeDividends(entries);
    const description = `${dateLabel(event.date)} · ${summary.map(item => item.label).join('; ')}`;
    for (const item of entries) {
      const row = document.createElement('li');
      row.textContent = [dateLabel(item.date), item.details?.account, item.label].filter(Boolean).join(' · ');
      list.append(row);
    }
    if (!instrumentChart.points.some(point => Number.isFinite(point.value)) || !instrumentChart.x || !Number.isFinite(instrumentChart.first)) continue;
    const x = instrumentChart.x(seriesTime(event.date));
    const dividend = event.kind === 'dividend';
    const lane = ['corporate', 'buy', 'sell'].indexOf(event.kind);
    const trade = event.kind === 'buy' || event.kind === 'sell';
    const y = dividend ? instrumentChart.bottom + 12
      : trade && !totalReturn && event.value != null ? instrumentChart.y(event.value) : instrumentChart.top + 12 + lane * 23;
    const group = svgElement('g', { tabindex: 0, role: 'button', class: `instrument-event event-${event.kind}`, 'aria-label': description, 'data-event-key': key });
    group.setAttribute('aria-describedby', 'instrument-tooltip');
    if (trade) {
      const offset = event.kind === 'buy' ? 10 : -10;
      group.append(svgElement('polygon', { points: `${x},${y} ${x - 6},${y + offset} ${x + 6},${y + offset}` }));
    } else {
      group.append(svgElement('circle', { cx: x, cy: y, r: dividend ? 7 : 9 }),
        svgElement('text', { x, y, 'dominant-baseline': 'central', 'text-anchor': 'middle' }, dividend ? 'D' : 'C'));
    }
    const inspect = () => {
      selectedInstrumentEvent = key;
      text('instrument-event-detail', description);
      showInstrumentTooltip(group, summary);
    };
    if (selectedInstrumentEvent === key) text('instrument-event-detail', description);
    group.addEventListener('blur', hideInstrumentTooltip);
    group.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') hideInstrumentTooltip(); });
    group.addEventListener('focus', inspect); group.addEventListener('pointerenter', inspect);
    group.addEventListener('click', inspect);
    group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); inspect(); } });
    instrumentChart.svg.append(group);
  }
  text('instrument-events-count', `${visible.length} events · D dividends (payment date), ▲ buys / inbound deliveries, ▼ sells / outbound deliveries, C corporate actions / notes`);
  if (!visible.length) text('instrument-event-detail', 'No enabled events in this period.');
}

function instrumentBrokerQuote(instrument) {
  return holdingBrokerQuote({ uuid: instrument.uuid, quoteCurrency: instrument.currency,
    quoteDate: instrument.quoteDate, shares: instrument.shares });
}

function latestStoredInstrumentPrice(instrument) {
  const sources = instrument.sourcePrices || {};
  const points = [instrument.prices || [], sources.Primary || [], sources.Secondary || []];
  let latest = null;
  for (const series of points) for (const point of series) {
    if (!latest || point.date > latest.date) latest = point;
  }
  return latest;
}

function renderInstrumentPriceStatus() {
  if (currentRoute !== 'instrument' || !report) return;
  const instrument = report.instrument, status = byId('instrument-price-status');
  if (!instrument) { byId('instrument-current').hidden = true; return; }
  const broker = instrumentBrokerQuote(instrument);
  const fundsmith = broker.quote ? null : holdingFundsmithNav({ uuid: instrument.uuid,
    quoteCurrency: instrument.currency, quoteDate: instrument.quoteDate });
  const saved = latestStoredInstrumentPrice(instrument);
  const price = broker.quote?.last ?? fundsmith?.price ?? (saved ? saved.price / instrument.quoteScale : null);
  text('instrument-current-price', Number.isFinite(price) ? new Intl.NumberFormat(undefined, { ...(instrument.currency ? { style: 'currency', currency: instrument.currency } : {}), maximumFractionDigits: 6 }).format(price) : 'Price unavailable');
  const change = broker.quote ? liveDailyChange(broker.quote) : null;
  const dayChange = byId('instrument-day-change');
  dayChange.textContent = change === null ? '—' : `${new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(change)}`;
  dayChange.classList.toggle('positive', change !== null && change > 0);
  dayChange.classList.toggle('negative', change !== null && change < 0);
  dayChange.title = change === null ? 'Daily change unavailable; broker previous close or quote is missing' : `Compared with IBKR previous close: ${livePriceFormat.format(broker.quote.previousClose)} ${broker.quote.currency}`;
  let label = 'Saved', detail = saved ? `Saved price dated ${dateLabel(saved.date)}` : 'No saved price in the selected period';
  if (broker.quote) {
    label = broker.stale ? 'Stale' : broker.quote.marketDataType === 'real_time' ? 'Live'
      : broker.quote.marketDataType === 'delayed' ? 'Delayed' : 'Frozen';
    detail = `IBKR ${broker.message}`;
  } else if (fundsmith) {
    label = 'Published';
    detail = fundsmith.message;
  }
  byId('instrument-current').hidden = false; status.dataset.state = label.toLowerCase(); status.textContent = label;
  status.title = detail;
  status.setAttribute('aria-label', `${label} quote. ${status.title}`);
}

for (const button of document.querySelectorAll('[data-instrument-currency]')) button.addEventListener('click', () => {
  instrumentCurrency = button.dataset.instrumentCurrency;
  syncRouteUrl();
  renderInstrument(report.instrument);
});

function setMarket(data) {
  if (data && (!market || data.observedAt >= market.observedAt)) {
    market = data;
    marketConnectionError = false;
  }
  renderMarket();
  if (currentRoute === 'live-quotes') renderLiveQuotes();
  renderHoldingsLive();
  renderOverviewLive();
  if (currentRoute === 'allocation' && allocationPerformanceMode()) renderAllocation();
  if (currentRoute === 'instrument' && report) renderInstrument(report.instrument);
}

function renderMarket() {
  const quotes = market?.quotes;
  const fx = market?.fx;
  const showTime = value => new Date(value).toLocaleString();
  byId('refresh-prices').disabled = priceRequestPending || marketConnectionError || !quotes?.canRequest;
  if (quotes) {
    let status = quotes.lastSuccessAt ? `Last confirmed run: ${showTime(quotes.lastSuccessAt)}` : 'No confirmed quote run is available yet.';
    if (quotes.state === 'queued') status = 'Quote update queued for the existing updater.';
    if (quotes.state === 'running') status = 'The existing quote updater is running…';
    text('quote-status', status);
    text('quote-schedule', quotes.schedule || 'Existing updater schedule');
    if (priceRequestPending) {
      text('price-action', 'Requesting a guarded price update…');
    } else if (marketConnectionError) {
      text('price-action', 'Could not check the price updater. Existing portfolio data remains available.');
    } else if (priceActionError) {
      text('price-action', priceActionError);
    } else if (!quotes.canRequest && !['queued', 'running'].includes(quotes.state) && quotes.nextAllowedAt && new Date(quotes.nextAllowedAt) > new Date()) {
      text('price-action', `Another price request is available after ${showTime(quotes.nextAllowedAt)}.`);
    } else if (['complete', 'partial'].includes(quotes.state)) {
      text('price-action', 'The updater finished. Saved quotes appear after Drive sync and the next portfolio reload.');
    } else if (['queued', 'running'].includes(quotes.state)) {
      text('price-action', 'Existing prices remain available while the updater checks, validates, and saves any changes.');
    } else {
      text('price-action', quotes.error || 'Request a quote check using the existing updater.');
    }
  }
  const coverage = report?.priceCoverage;
  if (coverage) {
    text('quote-coverage', `At ${dateLabel(coverage.valuationDate)}: ${coverage.securities} securities · ${coverage.missing} missing prices · ${coverage.olderThanSevenDays} older than 7 days${coverage.latestQuoteDate ? ` · latest quote ${dateLabel(coverage.latestQuoteDate)}` : ''}`);
  }
  if (fx) {
    text('fx-status', fx.running ? 'Checking ECB exchange rates…' : fx.lastSuccessAt ? `Last successful check: ${showTime(fx.lastSuccessAt)}` : 'Using saved ECB rates; first online check is pending.');
    text('fx-coverage', `${fx.rateDate ? `ECB data through ${dateLabel(fx.rateDate)}. ` : ''}Automatic checks every 6 hours.${report?.fxVersion && report.fxVersion !== fx.version ? ' Updated rates are waiting to be applied to this report.' : ''}`);
  } else {
    text('fx-status', 'Using saved workspace rates');
    text('fx-coverage', 'Automatic FX refresh is not configured for this instance.');
  }
  renderNotifications();
}

let marketRequest;
function pollMarket() {
  marketRequest ??= fetch('/api/price-updates', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
    .then(response => {
      if (!response.ok) throw new Error('Price status unavailable');
      return response.json();
    })
    .then(data => {
      liveConnectionError = false;
      setMarket(data);
      return data;
    })
    .finally(() => { marketRequest = null; });
  return marketRequest;
}

async function checkMarket() {
  if (document.hidden) return;
  try {
    const data = await pollMarket();
    if (currentRoute !== 'live-quotes' && report && data.fx && report.fxVersion !== data.fx.version) load(report.period.openingDate, report.period.closingDate, true);
  } catch {
    marketConnectionError = true;
    renderMarket();
  }
}

function renderBenchmarkOptions() {
  const selector = byId('benchmark');
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'No benchmark';
  selector.replaceChildren(none);
  for (const benchmark of report.benchmarks || []) {
    const option = document.createElement('option');
    option.value = benchmark.uuid;
    option.textContent = `${benchmark.name} · ${benchmark.currency || 'index units'}`;
    selector.append(option);
  }
  if (selectedBenchmark && !(report.benchmarks || []).some(option => option.uuid === selectedBenchmark)) {
    const missing = document.createElement('option');
    missing.value = selectedBenchmark;
    missing.textContent = 'Selected benchmark unavailable';
    selector.append(missing);
  }
  selector.value = selectedBenchmark;
}

function renderBenchmarkDetails() {
  const benchmark = report.benchmark;
  const shown = mode === 'return' && benchmark && !benchmark.error;
  byId('benchmark-legend').hidden = !shown;
  if (shown) {
    text('legend-portfolio-return', percent(report.period.rate));
    text('legend-benchmark-name', benchmark.name);
    text('legend-benchmark-return', percent(benchmark.rate));
  }
  let description = 'Choose a security or index already in this portfolio. No new quotes are downloaded.';
  if (benchmark) {
    const basis = benchmark.reportingCurrency
      ? `in ${benchmark.reportingCurrency}${benchmark.sourceCurrency !== benchmark.reportingCurrency ? ` (converted from ${benchmark.sourceCurrency})` : ''}`
      : 'in native index units; currency unspecified, no FX adjustment';
    description = `Stored price-series return ${basis}. Distributions are not added separately; a total-return index may already include them.`;
    if (benchmark.closingQuoteDate) description += ` Last quote: ${dateLabel(benchmark.closingQuoteDate)}.`;
    if (mode === 'value') description = 'Benchmark comparisons are available in Return and Relative return. ' + description;
  }
  text('benchmark-description', description);
  const warning = benchmark ? [benchmark.error, ...(benchmark.warnings || [])].filter(Boolean).join(' ') : '';
  byId('benchmark-warning').hidden = !warning;
  text('benchmark-warning', warning);
}

function renderFreshness() {
  const refresh = report.refresh;
  const updated = new Date(report.loadedAt).toLocaleString();
  const checked = refresh?.lastCheckedAt ? new Date(refresh.lastCheckedAt).toLocaleTimeString() : null;
  text('refresh-info', `Portfolio updated ${updated}${refresh?.automatic ? ` · checked ${checked} · auto-check every ${refresh.intervalSeconds}s` : ''}${refresh?.pending ? ' · waiting for the file to finish syncing' : ''}`);
  const error = refreshConnectionError || refresh?.error;
  byId('refresh-error').hidden = !error;
  text('refresh-error', error || '');
  text('refresh-mode', refresh?.automatic ? 'Read-only · automatic portfolio refresh' : 'Read-only snapshot');
}

function svgElement(name, attributes, content) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (content !== undefined) element.textContent = content;
  return element;
}

function seriesTime(value) {
  return Date.parse(value.length === 10 ? value + 'T12:00:00Z' : value);
}

class TimeSeriesChart {
  constructor(svg) {
    this.svg = svg;
    if (svg.chartInstance) return svg.chartInstance;
    svg.chartInstance = this;
    svg.tabIndex = 0;
    svg.addEventListener('pointermove', event => this.pointerSelect(event));
    svg.addEventListener('pointerdown', event => { if (event.pointerType !== 'mouse') this.pointerSelect(event); });
    svg.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !this.points?.length) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? this.points.length - 1 : this.index + (event.key === 'ArrowLeft' ? -1 : 1);
      this.select(Math.max(0, Math.min(this.points.length - 1, next)));
    });
    return this;
  }

  draw(config) {
    this.config = config; this.points = config.points || [];
    this.timeMap = [];
    this.index = Math.max(0, Math.min(this.points.length - 1, config.selected || 0));
    const svg = this.svg; svg.replaceChildren();
    if (svg.id === 'instrument-chart') {
      svg.setAttribute('aria-label', config.title);
      svg.setAttribute('aria-describedby', `${svg.id}-description`);
    } else {
      svg.setAttribute('aria-labelledby', `${svg.id}-title ${svg.id}-description`);
      svg.append(svgElement('title', { id: `${svg.id}-title` }, config.title || 'Time series'));
    }
    svg.append(svgElement('desc', { id: `${svg.id}-description` }, config.description || 'Move the pointer over the chart to inspect exact values. Use arrow keys to move between dates.'));
    const mobile = window.matchMedia('(max-width:760px)').matches;
    this.width = config.width || (mobile ? 500 : 800); this.height = config.height || (mobile ? 270 : 300);
    svg.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);
    this.left = mobile ? 70 : 85; this.right = this.width - (mobile ? 18 : 25); this.top = 22; this.bottom = this.height - 40 - (config.bottomInset || 0);
    if (config.rightAxis) this.right = this.width - 76;
    const times = this.points.map(p => seriesTime(p.date));
    this.first = config.domain ? seriesTime(config.domain[0]) : Math.min(...times); this.last = config.domain ? seriesTime(config.domain[1]) : Math.max(...times);
    this.x = time => this.left + (time - this.first) / Math.max(1, this.last - this.first) * (this.right - this.left);
    const series = config.series || [];
    const values = [...this.points.map(p => p.value), ...series.flatMap(s => s.points.map(p => p.value)), ...(config.axisValues || [])]
      .filter(v => Number.isFinite(v));
    if (!this.points.length || !values.length) {
      svg.append(svgElement('text', { x: this.width / 2, y: this.height / 2, 'text-anchor': 'middle', class: 'axis-label' }, config.empty || 'No chart data available.'));
      if (config.output) config.output.textContent = config.empty || 'No chart data available.';
      return;
    }
    let low = Math.min(...values), high = Math.max(...values);
    if (config.includeZero) { low = Math.min(low, 0); high = Math.max(high, 0); }
    if (config.symmetricZero) {
      high = Math.max(Math.abs(low), Math.abs(high)) || 0.01;
      low = -high;
    }
    let yTicks;
    if (config.niceAxis) {
      const span = high - low || Math.abs(high) * 0.1 || 1;
      low -= span * 0.03; high += span * 0.03;
      const rawStep = (high - low) / 6, magnitude = 10 ** Math.floor(Math.log10(rawStep));
      const step = ([1, 2, 2.5, 5, 10].find(n => n * magnitude >= rawStep) || 10) * magnitude;
      const first = Math.floor(low / step), last = Math.ceil(high / step);
      low = first * step; high = last * step;
      yTicks = Array.from({ length: last - first + 1 }, (_, i) => ({ value: (first + i) * step, step }));
    } else {
      const pad = (high - low || Math.abs(high) || 1) * 0.12; low -= pad; high += pad;
      yTicks = Array.from({ length: 5 }, (_, i) => ({ value: low + (high - low) * i / 4 }));
    }
    this.y = value => this.bottom - (value - low) / (high - low) * (this.bottom - this.top);
    for (const { value, step } of yTicks) {
      svg.append(svgElement('line', { x1: this.left, x2: this.right, y1: this.y(value), y2: this.y(value), class: 'grid-line' }));
      svg.append(svgElement('text', { x: this.left - 8, y: this.y(value) + 4, 'text-anchor': 'end', class: 'axis-label' }, (config.formatAxis || config.format)(value, step)));
    }
    if (low < 0 && high > 0) svg.append(svgElement('line', { x1: this.left, x2: this.right, y1: this.y(0), y2: this.y(0), class: 'zero-line' }));
    if (config.rightAxis) this.drawRightAxis(config.rightAxis);
    this.drawPath(this.points, config.primaryClass || 'chart-line');
    for (const item of series) this.drawPath(item.points, item.className || 'benchmark-line', item.step);
    const ticks = mobile ? 3 : 5;
    for (let i = 0; i < ticks; i++) {
      const time = this.first + (this.last - this.first) * i / (ticks - 1);
      const date = new Date(time).toISOString().slice(0, 10);
      const label = config.formatTime ? config.formatTime(time) : new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
      svg.append(svgElement('text', { x: this.x(time), y: this.height - 12, 'text-anchor': 'middle', class: 'axis-label' }, label));
    }
    if (config.area && this.points.every(point => Number.isFinite(point.value))) {
      let area = this.points.map((point, index) => `${index ? 'L' : 'M'}${this.x(times[index]).toFixed(2)},${this.y(point.value).toFixed(2)} `).join('');
      const baseline = Number.isFinite(config.areaBaseline) ? this.y(config.areaBaseline) : this.bottom;
      area += `L${this.x(this.last)},${baseline} L${this.x(this.first)},${baseline} Z`;
      svg.append(svgElement('path', { d: area, class: 'chart-area' }));
    }
    this.cursor = svgElement('line', { y1: this.top, y2: this.bottom, class: 'cursor-line' }); svg.append(this.cursor);
    this.dot = svgElement('circle', { r: 5, class: 'cursor-dot' }); svg.append(this.dot);
    if (this.points.length === 1 && Number.isFinite(this.points[0].value)) svg.append(svgElement('circle', { cx: this.x(times[0]), cy: this.y(this.points[0].value), r: 3, class: 'cursor-dot' }));
    this.timeMap = times; this.drawSelection();
  }

  drawRightAxis({ points, peak, label, className }) {
    const minimum = Math.min(...points.map(point => point.value));
    const padding = (peak - minimum) * .12 || peak * .05;
    const low = Math.max(0, minimum - padding), high = peak + padding;
    const rawStep = (high - low) / 5;
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const step = [1, 2, 2.5, 5, 10].find(n => n * magnitude >= rawStep) * magnitude;
    const y = value => this.bottom - (value - low) / (high - low) * (this.bottom - this.top);
    const digits = Math.max(3, Math.ceil(Math.log10(high / step)) + 1);
    const format = new Intl.NumberFormat(undefined, high < 100000
      ? { maximumFractionDigits: Math.max(0, 1 - Math.floor(Math.log10(step))) }
      : { notation: 'compact', maximumSignificantDigits: digits + 1 });
    const attrs = { x: this.right + 8, class: `axis-label ${className}-label` };
    this.svg.append(svgElement('text', { ...attrs, y: this.top - 10 }, label));
    for (let i = Math.ceil(low / step); i <= Math.floor(high / step); i++)
      this.svg.append(svgElement('text', { ...attrs, y: y(i * step) + 4 }, format.format(i * step)));
    this.drawPath(points, className, true, y);
  }

  drawPath(points, className, step = false, y = this.y) {
    let path = '', previous = false;
    for (const point of points) {
      const value = point.value, time = seriesTime(point.date);
      if (!Number.isFinite(value)) { previous = false; continue; }
      path += previous && step ? `H${this.x(time).toFixed(2)} V${y(value).toFixed(2)} ` : `${previous ? 'L' : 'M'}${this.x(time).toFixed(2)},${y(value).toFixed(2)} `; previous = true;
    }
    if (path) this.svg.append(svgElement('path', { d: path, class: className }));
  }

  pointerSelect(event) {
    if (!this.points?.length || !this.timeMap?.length) return;
    // The SVG viewBox excludes CSS padding and may be letterboxed.
    const transform = this.svg.getScreenCTM();
    if (!transform) return;
    const viewX = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse()).x;
    const time = this.first + Math.max(0, Math.min(1, (viewX - this.left) / (this.right - this.left))) * (this.last - this.first);
    let nearest = 0;
    for (let i = 1; i < this.timeMap.length; i++) if (Math.abs(this.timeMap[i] - time) < Math.abs(this.timeMap[nearest] - time)) nearest = i;
    this.select(nearest);
  }

  select(index) { this.index = index; this.drawSelection(); this.config.onSelect?.(index); }

  drawSelection() {
    if (!this.points?.length || !this.timeMap?.length || !this.cursor) return;
    const point = this.points[this.index], time = this.timeMap[this.index], x = this.x(time);
    this.cursor.setAttribute('x1', x); this.cursor.setAttribute('x2', x);
    if (Number.isFinite(point.value)) {
      this.dot.setAttribute('cx', x); this.dot.setAttribute('cy', this.y(point.value)); this.dot.setAttribute('visibility', 'visible');
    } else this.dot.setAttribute('visibility', 'hidden');
    const detail = `${(this.config.formatDate || dateLabel)(point.date)} · ${Number.isFinite(point.value) ? this.config.format(point.value) : 'Unavailable'}`;
    const seriesDetails = (this.config.series || []).map(series => {
      const sample = series.sampleAt ? series.sampleAt(point.date) : series.points.find(candidate => candidate.date === point.date);
      return sample && Number.isFinite(sample.value) ? `${series.name}: ${this.config.format(sample.value)}` : null;
    }).filter(Boolean);
    const exact = [detail, ...seriesDetails, this.config.extraDetail?.(this.index)].filter(Boolean).join(' · ');
    if (this.config.output) this.config.output.textContent = exact;
  }
}

let portfolioChart;
function drawChart() {
  if (!report) return;
  renderBenchmarkDetails();
  if (!hasChartSelection) { selected = report.series.length - 1; hasChartSelection = true; }
  selected = Math.max(0, Math.min(report.series.length - 1, selected));
  const relative = mode === 'relative';
  const valueMode = mode === 'value';
  const benchmark = report.benchmark;
  const benchmarkSeries = benchmark && !benchmark.error ? benchmark.series : [];
  const benchmarkRates = relative ? new Map(benchmarkSeries.map(point => [point.date, point.rate])) : null;
  const relativeRate = (portfolio, comparison) => Number.isFinite(portfolio) && Number.isFinite(comparison) ? portfolio - comparison : null;
  const points = report.series.map(point => ({
    date: point.date,
    value: relative ? relativeRate(point.rate, benchmarkRates.get(point.date)) : valueMode ? point.value : point.rate
  }));
  const series = mode === 'return' && benchmarkSeries.length ? [{
    name: benchmark.name, className: 'benchmark-line', points: benchmarkSeries.map(point => ({ date: point.date, value: point.rate }))
  }] : mode === 'value' ? [{ name: 'Opening value + net contributions', className: 'capital-line', step: true, points: report.series.map(point => ({ date: point.date, value: point.investedCapital })) }] : [];
  byId('value-legend').hidden = !valueMode;
  const closingRate = relative ? relativeRate(report.period.rate, benchmarkRates.get(report.period.closingDate)) : report.period.rate;
  text('period-rate', relative ? percentagePoints(closingRate) : percent(closingRate));
  tone('period-rate', closingRate);
  text('period-gain', relative ? (benchmark ? `vs ${benchmark.name}` : '') : `${money(report.period.gain, true)} investment gain / loss`);
  const formatter = relative ? percentagePoints : valueMode ? value => money(value) : percent;
  const title = relative ? 'Return relative to benchmark' : valueMode ? 'Portfolio value' : 'Portfolio time-weighted return';
  portfolioChart = new TimeSeriesChart(byId('chart'));
  portfolioChart.draw({ points, series, format: formatter, includeZero: !valueMode, symmetricZero: relative,
    area: true, areaBaseline: relative ? 0 : undefined, selected,
    empty: relative ? (selectedBenchmark ? 'Relative return is unavailable for this period.' : 'Choose a benchmark to see relative return.') : undefined,
    extraDetail: index => {
      const point = report.series[index];
      if (relative) return `Portfolio: ${percent(point.rate ?? null)} · ${benchmark.name}: ${percent(benchmarkRates.get(point.date) ?? null)}`;
      return valueMode && Number.isFinite(point.investedCapital) ? `Investment gain / loss: ${money(point.value - point.investedCapital, true)}` : '';
    },
    output: byId('chart-detail'), title,
    description: `${title} from ${report.period.openingDate} to ${report.period.closingDate}.`,
    onSelect: index => { selected = index; saveEntryState(); } });
  for (const measure of chartModes) byId('mode-' + measure).setAttribute('aria-pressed', String(mode === measure));
  text('chart-explanation', relative
    ? 'Portfolio time-weighted return minus the benchmark’s cumulative return, in percentage points. Above zero means ahead of the benchmark. Gaps mark dates with missing returns.'
    : mode === 'return'
    ? 'Time-weighted return (TTWROR) adjusts for deposits and withdrawals. Currency gains exclude net external flows.'
    : `Portfolio value in ${report.currency}, including cash. The dashed line starts at the opening value and adds external deposits minus withdrawals, including securities delivered in or out at their recorded value. The gap is investment gain / loss for this period; trades and dividends are not new contributions.`);
}

function updateCursor() {
  if (portfolioChart && report?.series.length) portfolioChart.select(Math.max(0, Math.min(report.series.length - 1, selected)));
}

async function load(from, to, silent = false) {
  const requestedView = portfolioView;
  const requestedClosingDate = to;
  // The overview is a current valuation. Let the server choose today, including after midnight.
  if (currentRoute === 'overview') to = undefined;
  if (currentRoute === 'allocation' && allocationDate) {
    to = allocationDate; from = iso(new Date(Date.parse(to + 'T12:00:00Z') - 86400000));
  }
  if (busy && silent) return null;
  requestController?.abort();
  const controller = new AbortController();
  requestController = controller;
  busy = true;
  if (byId('saved-views').open) updateSavedViewOptions();
  if (!silent) {
    byId('error').hidden = true;
    text('status', 'Calculating portfolio…');
    byId('dashboard').setAttribute('aria-busy', 'true');
    document.querySelectorAll('#dates button, #dates input, [data-period], #benchmark').forEach(element => { element.disabled = true; });
  }
  try {
    const params = new URLSearchParams();
    params.set('view', portfolioView);
    if (reportingCurrencies.includes(reportingCurrency)) params.set('currency', reportingCurrency);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (selectedBenchmark) params.set('benchmark', selectedBenchmark);
    if (excludedGroups.size) params.set('exclude', [...excludedGroups].sort().join(','));
    if (selectedInstrument) params.set('instrument', selectedInstrument);
    if (currentRoute === 'performers' || currentRoute === 'performance' && byId('performance-impact').open) params.set('rankings', 'true');
    if (currentRoute === 'overview' || currentRoute === 'allocation' && allocationPerformanceMode()) params.set('rankings', 'day');
    if (currentRoute === 'overview') params.set('attribution', 'true');
    if (currentRoute === 'waterfall') params.set('waterfall', waterfallMode);
    if (currentRoute === 'portfolio-comparison') params.set('comparison', 'true');
    if (currentRoute === 'allocation' && allocationGrouping !== 'position') params.set('exposure', allocationGrouping);
    if (currentRoute === 'dividends') params.set('income', 'true');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
    const response = await fetch('/api/dashboard' + (params.size ? '?' + params : ''), { cache: 'no-store', signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Could not load portfolio.');
    if (requestController !== controller) return null;
    updateViewOptions(data.views);
    if (requestedView !== portfolioView) { syncRouteUrl(); return load(from, to, silent); }
    if (currentRoute === 'performers' && data.asOf === data.today
        && data.period.openingDate > data.day.openingDate && data.period.openingDate < data.asOf) {
      activePreset = '1D';
      byId('from').value = data.day.openingDate;
      byId('to').value = data.asOf;
      syncRouteUrl();
      return load(data.day.openingDate, data.asOf, silent);
    }
    const unchanged = silent && report && report.revision === data.revision && report.loadedAt === data.loadedAt
      && report.period.openingDate === data.period.openingDate && report.period.closingDate === data.period.closingDate
      && report.benchmark?.uuid === data.benchmark?.uuid && report.fxVersion === data.fxVersion
      && Boolean(report.rankings) === Boolean(data.rankings)
      && report.currency === data.currency && report.dividendIncome?.closingDate === data.dividendIncome?.closingDate
      && report.instrument?.uuid === data.instrument?.uuid
      && JSON.stringify(report.scope?.excluded) === JSON.stringify(data.scope?.excluded);

    refreshConnectionError = null;
    if (currentRoute === 'overview' && requestedClosingDate && requestedClosingDate !== data.today) activePreset = null;
    data.exposureGrouping = params.get('exposure');
    report = data;
    const inferredCurrency = !reportingCurrency && reportingCurrencies.includes(data.currency);
    if (!reportingCurrency) reportingCurrency = inferredCurrency ? data.currency : null;
    updateCurrencyOptions();
    if (unchanged) { renderNotifications(); renderFreshness(); setMarket(data.market); }
    else render();
    if (currentRoute === 'overview' || inferredCurrency) syncRouteUrl();
    if (!silent) text('status', '');
    return data;
  } catch (error) {
    if (error.name === 'AbortError' || requestController !== controller) return;
    if (silent && report) {
      refreshConnectionError = 'Could not check for updates. Showing the last loaded portfolio; the connection will be retried.';
      renderFreshness();
    } else {
      text('error', error.message || 'Cannot reach the portfolio server.');
      byId('error').hidden = false;
      text('status', report ? 'The previously loaded figures remain displayed.' : 'Portfolio unavailable.');
    }
    return null;
  } finally {
    if (requestController === controller) {
      busy = false;
      if (byId('saved-views').open) updateSavedViewOptions();
      byId('dashboard').setAttribute('aria-busy', 'false');
      document.querySelectorAll('#dates button, #dates input, [data-period], #benchmark').forEach(element => { element.disabled = false; });
      renderMarket();
      if (selectedInstrument) { renderActivityTable('dividends'); renderActivityTable('transactions'); }
      if (currentRoute === 'live-quotes') renderLiveQuotes();
    }
  }
}

for (const kind of ['dividends', 'transactions']) {
  for (const [action, step] of [['previous', -1], ['next', 1]]) {
    byId(`security-${kind}-${action}`).addEventListener('click', () => { activityPages[kind] += step; renderActivityTable(kind); saveEntryState(); });
  }
}

byId('dates').addEventListener('submit', event => {
  event.preventDefault(); activePreset = null;
  byId('instrument-date-menu').open = false;
  syncRouteUrl();
  load(byId('from').value, byId('to').value);
});
byId('refresh').addEventListener('click', () => currentRoute === 'live-quotes' ? checkLiveQuotes() : load(report?.period.openingDate, report?.period.closingDate));
byId('benchmark').addEventListener('change', event => {
  selectedBenchmark = event.target.value;
  if (selectedBenchmark && mode !== 'relative') mode = 'return';
  syncRouteUrl();
  load(report?.period.openingDate, report?.period.closingDate);
});
byId('refresh-prices').addEventListener('click', async () => {
  if (priceRequestPending) return;
  priceRequestPending = true;
  priceActionError = null;
  byId('refresh-prices').disabled = true;
  text('price-action', 'Requesting a guarded price update…');
  try {
    const response = await fetch('/api/price-updates', { method: 'POST', headers: { 'X-Portfolio-Action': 'refresh-prices' } });
    const data = await response.json();
    if (data.quotes) setMarket(data);
    else if (!response.ok) throw new Error(data.message || 'Price update unavailable');
  } catch (error) {
    priceActionError = error.message || 'The update could not be requested. Existing prices remain available.';
  } finally {
    priceRequestPending = false;
    renderMarket();
  }
});
function monthsBefore(date, months) {
  const start = new Date(date + 'T12:00:00Z');
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(day, lastDay));
  return start;
}

function presetOpeningDate(preset, date, context) {
  const end = new Date(date + 'T12:00:00Z');
  switch (preset) {
    case 'YTD': return iso(new Date(Date.UTC(end.getUTCFullYear() - 1, 11, 31, 12)));
    case 'MTD': return iso(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0, 12)));
    case '1D': return context.day.openingDate;
    case 'MAX': return iso(new Date(Math.min(Date.parse(context.inceptionDate + 'T12:00:00Z'), end.getTime() - 86400000)));
    default: return iso(monthsBefore(date, Number(preset.slice(0, -1)) * (preset.endsWith('Y') ? 12 : 1)));
  }
}

const savedViewsStorageKey = 'portfolio.savedViews';
const savedViewPresets = new Set([...document.querySelectorAll('[data-period]')].map(button => button.dataset.period));
function readSavedViews() {
  try {
    const entries = JSON.parse(localStorage.getItem(savedViewsStorageKey) || '[]');
    return Array.isArray(entries) ? entries.filter(entry => entry && typeof entry.name === 'string'
      && typeof entry.hash === 'string' && entry.hash.startsWith('#/')) : [];
  } catch { return []; }
}
let savedViews = readSavedViews();

function rollingSavedViewPreset() {
  if (!report || currentRoute === 'live-quotes') return null;
  if (currentRoute === 'allocation') return report.asOf === report.today ? 'today' : null;
  if (savedViewPresets.has(activePreset)) return activePreset;
  const { openingDate, closingDate } = report.period;
  return openingDate === presetOpeningDate('1Y', closingDate, report) ? '1Y' : null;
}

function updateSavedViewOptions(reset = false) {
  const preset = rollingSavedViewPreset();
  const dates = byId('saved-view-dates');
  byId('saved-view-date-option').hidden = !preset;
  dates.options[0].textContent = currentRoute === 'overview' ? 'Keep opening date' : 'Keep exact dates';
  if (reset || !preset) dates.value = preset ? 'rolling' : 'fixed';
  byId('save-view-button').disabled = !report || busy || !byId('error').hidden;
}

function renderSavedViews() {
  const list = byId('saved-view-list');
  list.replaceChildren();
  if (!savedViews.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No saved views yet.';
    list.append(empty);
  }
  for (const view of savedViews) {
    const row = document.createElement('li');
    const open = document.createElement('button'), remove = document.createElement('button');
    open.type = remove.type = 'button';
    open.className = 'saved-view-open';
    open.textContent = view.name;
    if (view.preset) {
      const preset = document.createElement('small');
      preset.textContent = view.preset === 'today' ? 'Latest valuation' : `${view.preset} · rolling`;
      open.append(preset);
    }
    open.addEventListener('click', () => openSavedView(view));
    remove.className = 'button secondary';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${view.name}`);
    remove.addEventListener('click', () => {
      savedViewRequest?.abort();
      savedViews = savedViews.filter(item => item !== view);
      persistSavedViews('View removed.');
      byId('saved-view-name').focus();
    });
    row.append(open, remove);
    list.append(row);
  }
}

function persistSavedViews(message) {
  try { localStorage.setItem(savedViewsStorageKey, JSON.stringify(savedViews)); }
  catch { message += ' Browser storage is unavailable. Changes apply to this tab only.'; }
  renderSavedViews();
  text('saved-view-status', message);
}

async function openSavedView(view) {
  savedViewRequest?.abort();
  const menu = byId('saved-views');
  if (view.preset !== 'today' && !savedViewPresets.has(view.preset)) {
    menu.open = false;
    menu.querySelector('summary').focus();
    navigate(view.hash);
    return;
  }

  const controller = new AbortController();
  savedViewRequest = controller;
  const [path, query] = view.hash.split('?');
  const params = new URLSearchParams(query);
  const contextParams = new URLSearchParams();
  for (const key of ['view', 'currency', 'exclude']) if (params.has(key)) contextParams.set(key, params.get(key));
  text('saved-view-status', 'Updating the saved date range…');
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const response = await fetch(`/api/dashboard?${contextParams}`, { cache: 'no-store', signal });
    const context = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok) throw new Error(context.message || 'Saved view unavailable.');
    if (view.preset === 'today') params.set('asof', context.today);
    else {
      params.set('from', presetOpeningDate(view.preset, context.today, context));
      params.set('to', context.today);
      params.set('preset', view.preset);
    }
    savedViewRequest = null;
    menu.open = false;
    menu.querySelector('summary').focus();
    navigate(`${path}?${params}`);
  } catch (error) {
    if (controller.signal.aborted) return;
    text('saved-view-status', error.name === 'TimeoutError' ? 'The saved view request timed out.' : error.message);
  }
}

byId('saved-views').addEventListener('toggle', event => {
  if (event.currentTarget.open) {
    renderSavedViews();
    updateSavedViewOptions(true);
    text('saved-view-status', '');
  }
});
byId('save-view').addEventListener('submit', event => {
  event.preventDefault();
  if (byId('save-view-button').disabled) return;
  const input = byId('saved-view-name'), name = input.value.trim();
  if (!name || savedViews.some(view => view.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    text('saved-view-status', name ? 'A saved view already has this name.' : 'Enter a name for the current view.');
    input.focus();
    return;
  }
  const preset = byId('saved-view-dates').value === 'rolling' ? rollingSavedViewPreset() : null;
  savedViews.push({ name, hash: routeUrl(), preset });
  input.value = '';
  persistSavedViews('View saved.');
});
window.addEventListener('storage', event => {
  if (event.key !== savedViewsStorageKey) return;
  savedViews = readSavedViews();
  if (byId('saved-views').open) renderSavedViews();
});

for (const button of document.querySelectorAll('[data-period]')) {
  button.addEventListener('click', () => {
    if (!report) return;
    activePreset = button.dataset.period;
    const end = report.asOf, start = presetOpeningDate(activePreset, end, report);
    byId('from').value = start; byId('to').value = end;
    byId('instrument-date-menu').open = false;
    syncRouteUrl();
    load(start, end);
  });
}
for (const button of document.querySelectorAll('[data-ranking-basis]')) button.addEventListener('click', () => { rankingBasis = button.dataset.rankingBasis; updateChoiceButtons(); syncRouteUrl(); refreshRankings(); });
for (const measure of chartModes) byId('mode-' + measure).addEventListener('click', () => { mode = measure; syncRouteUrl(); drawChart(); });
window.matchMedia('(max-width:760px)').addEventListener('change', () => {
  drawChart();
  if (currentRoute === 'drawdown' && report) renderDrawdown();
  if (currentRoute === 'live-quotes') renderLiveQuotes();
  if (currentRoute === 'allocation') renderAllocation();
});
function checkForUpdates() {
  if (allocationPlaying) return;
  if (report && !document.hidden && currentRoute !== 'live-quotes' && !allocationPlaying) load(report.period.openingDate, report.period.closingDate, true);
}
window.setInterval(checkLiveQuotes, 1000);
window.setInterval(checkForUpdates, 30000);
window.setInterval(checkMarket, 10000);
document.addEventListener('visibilitychange', checkForUpdates);
document.addEventListener('visibilitychange', checkMarket);
document.addEventListener('visibilitychange', checkLiveQuotes);
if (!location.hash) history.replaceState({ appEntry: true, canAppBack: false, routeKey: '#/overview' }, '', '#/overview');
enterRoute();

function refreshRankings() {
  if (!report) return;
  if (livePerformersPeriod()) renderOverviewLive();
  else renderRankings(report.rankings);
}

byId('ranking-limit').addEventListener('change', event => { rankingLimit = event.target.value; syncRouteUrl(); refreshRankings(); });
byId('view-selector').addEventListener('change', event => {
  const nextView = event.target.value;
  if (!['primary', 'secondary', 'combined'].includes(nextView) || nextView === portfolioView) return;
  const from = byId('from').value, to = byId('to').value;
  portfolioView = nextView;
  selectedBenchmark = ''; excludedGroups = new Set(); selectedInstrument = ''; selectedLiveQuote = '';
  securitySearch = ''; byId('security-search').value = '';
  selected = 0; instrumentSelected = 0; drawdownSelected = 0; tableSorts = {};
  allocationFrames.clear(); allocationFrameKey = ''; allocationFrameController?.abort(); allocationFramePromise = null;
  const route = currentRoute === 'instrument' ? 'holdings' : currentRoute;
  const params = new URLSearchParams({ view: portfolioView });
  if (reportingCurrencies.includes(reportingCurrency)) params.set('currency', reportingCurrency);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const hash = `#/${route}?${params}`;
  history.pushState({ appEntry: true, canAppBack: false, routeKey: hash, scrollY: 0, selected: 0, instrumentSelected: 0, drawdownSelected: 0 }, '', hash);
  currentRouteKey = '';
  enterRoute();
});
byId('currency-selector').addEventListener('change', event => {
  const nextCurrency = event.target.value;
  if (!reportingCurrencies.includes(nextCurrency) || nextCurrency === reportingCurrency) return;
  reportingCurrency = nextCurrency;
  allocationFrames.clear(); allocationFrameKey = ''; allocationFrameController?.abort(); allocationFramePromise = null;
  syncRouteUrl();
  load(byId('from').value, byId('to').value);
});
for (const button of document.querySelectorAll('[data-waterfall-mode]')) button.addEventListener('click', () => {
  if (waterfallMode === button.dataset.waterfallMode) return;
  waterfallMode = button.dataset.waterfallMode; updateChoiceButtons(); syncRouteUrl(); load(byId('from').value, byId('to').value);
});

byId('security-search').addEventListener('input', event => { securitySearch = event.target.value.slice(0, 120); syncRouteUrl(); if (report) render(); });
byId('clear-security-search').addEventListener('click', () => { securitySearch = ''; byId('security-search').value = ''; syncRouteUrl(); if (report) render(); byId('security-search').focus(); });
