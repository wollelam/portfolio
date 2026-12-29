# Portfolio Web review, December 2026

Reviewed revision `8caab6327` of `feature/native-web`. The review covered the Java web bundle, browser application, quote collector and their tests. The baseline passed 86 Java web tests, 32 browser suites and 17 collector tests. Passing those tests still left gaps in transaction and live valuation scenarios.

## Implementation status

The first two findings below are addressed in this change. Daily Performers, the one-day Performers view and the allocation heatmap share closing valuation adjustments. The instrument chart and transaction table retain the booked type through portfolio and classification filters. The remaining findings are follow-up work.

## Correctness priorities

1. **Daily performance.** With ten shares purchased today at 109, a previous close of 100 and a live price of 110, Daily Performers showed 100 of gain instead of 10. In `assets/app.js`, preserve the native gain and time-weighted return, including trades, income and costs. Apply only the change from saved to live closing valuation, using the native closing return factor. Keep broker price movement separately labelled. Cover previous-close quotes, intraday trading, partial sales, unavailable inputs and historical dates.
2. **Filtered transaction identity.** Excluding a trade's cash account made a buy appear as an inbound delivery in the chart and activity table. Native portfolio and classification filters legitimately convert transactions for performance. Carry the original type through those transformations for display, including transfers and weighted splits. Keep the filtered amounts and shares.
3. **Date boundaries.** A purchase on the opening date appears in chart events but is absent from activity. Chart markers cover both endpoints while performance uses the opening valuation and excludes opening-day flows. Clarify these intervals in the UI and test both endpoints before changing any totals.
4. **Exchange rates.** Review `DashboardService.validateReportingRates`, which checks the original scope including excluded and unused currencies. Test an unheld security with missing rates. Surface the source date when a historical conversion uses the first available observation from a later date. Align the conflicting stale FX descriptions in the web README with the intended last-known-price policy.
5. **Position history.** Reconcile the moving-average calculation in `DashboardService.entryPrices` against native positions and cost basis. Include splits, fractional holdings, partial sales, transfers, incomplete history and differently weighted accounts. Flag incomplete history when the closing quantities disagree.

## Portability

- **Fundsmith is deferred by owner decision.** Leave the existing integration alone. Do not invest in scraper changes. Revisit a common provider interface when a reliable quote source becomes available. The specific ISIN, fetch schedule and dashboard fields currently span Java and JavaScript.
- Publish supported reporting currencies from one source. CHF, DKK, THB and USD are duplicated across the API, browser and markup. A portfolio based in EUR can open with the selector hidden.
- Allow explicit taxonomy selection. `PortfolioScope.isAssetClass` uses an English name prefix and `AllocationExposure` picks the first match. Cover renamed, translated and multiple taxonomies.
- Keep provider-specific identity and price-unit checks in adapters. Expose source, currency, observation time and quality consistently. Consider configurable portfolio names and more than two sources only when needed.
- Preserve the safeguards around ambiguous security matches and balanced non-cash distributions. Document the note convention for spin-offs before generalising it.

## Maintenance and extensions

Keep native calculations, read-only snapshots and isolated browser tests. Extract valuation functions and page modules from `assets/app.js` incrementally. Centralise share and currency scaling. Split combined reporting, holdings and instrument history out of `DashboardService` behind reconciliation tests. Measure long-range dashboard and quote-status latency before changing the single HTTP worker or shared calculation state.

Start extensions with a data-quality view linking discrepancies to instruments and accounts. Useful follow-ups include realised and unrealised gains, dividend growth and withholding, costs, rolling risk and returns, attribution, allocation drift, concentration, instrument benchmarks and a running transaction balance.
