# Benchmarking methodology

This page explains how Hospital Ops Copilot turns public CMS cost reports into benchmarks. The
copilot's retrieval layer indexes this page, so the assistant can cite it when it explains a result.

## Data source

All financial and operating data comes from the CMS Hospital Provider Cost Report public use file.
CMS builds it from the Healthcare Provider Cost Reporting Information System (HCRIS). Every
Medicare-certified hospital files a cost report each year on form CMS-2552-10. The file includes
facility characteristics, utilization, costs and charges, and financial statement data. CMS
publishes the data unedited, as hospitals submitted it. Cost reports are not audited financial
statements, and some fields are blank or misreported.

Each yearly file is labeled with a cost report year. Most reports in a file have fiscal years that
begin in that year. Hospitals use different fiscal year ends (for example June 30, September 30, or
December 31), so a "2023" report can cover different months for different hospitals.

## Hospital identity

Hospitals are identified by their six-digit CMS Certification Number (CCN). The CCN encodes the
state (first two digits) and the facility type (last four digits). CMS converts the facility type
to acronyms: STH is a short-term acute care hospital, CAH a critical access hospital, PH
psychiatric, RH rehabilitation, LTCH long-term care, and CH children's.

## Urban and rural indicator

The urban/rural field is the hospital's Medicare indicator from the cost report, not a geographic
classification. Some hospitals in metropolitan areas reclassify as rural for Medicare payment
purposes (42 CFR 412.103), so a large city hospital can show as rural. Treat the urban/rural peer
dimension with that in mind.

## Cleaning rules

1. One report per hospital per year. If a hospital filed more than one report for a year (for
   example after a change of ownership), the copilot keeps the report with the longest reporting
   period, then the latest end date.
2. Reports covering fewer than 300 days are flagged `partial_year`. They are shown for the
   hospital itself but excluded from every peer group. Separately, every report gets a fiscal-period
   status (see [Fiscal-period comparability](#fiscal-period-comparability)).
3. KPI values outside a plausible range (for example an operating margin below -200% or an
   occupancy rate above 150%) are treated as reporting errors. The value is set to missing and the
   KPI name is recorded in the report's data quality flags.
4. Volume is adjusted for outpatient work. Adjusted discharges equal discharges times the ratio of
   total charges to inpatient charges. Adjusted patient days use the same factor. This is the
   standard industry approach to comparing hospitals with different outpatient mixes.

## Peer groups

A benchmark compares a hospital with peers from the same cost report year. By default, peers share
the hospital's facility type and bed size band (1-25, 26-99, 100-299, 300-499, or 500+ beds). Users
can add state, ownership (nonprofit, for-profit, government), and urban or rural location.

If a peer group has fewer than 10 hospitals, the copilot relaxes it, dropping dimensions in this
order: state, ownership, urban/rural, bed size. The benchmark output always states the final peer
definition, the number of peers, and any dimensions that were relaxed.

## Percentiles and status

For each KPI the copilot reports the peer 25th percentile, median, and 75th percentile, and the
hospital's percentile rank (the share of peers with a lower value). Status labels:

- "in line with peers": inside the interquartile range (25th to 75th percentile).
- "better than peers" or "worse than peers": outside the range, for KPIs with a clear favorable
  direction (for example lower cost per adjusted discharge is better).
- "above peer range" or "below peer range": outside the range for KPIs where neither direction is
  better, such as payer mix or uncompensated care.

Percentiles are descriptive. A 75th percentile cost does not prove inefficiency; it tells you where
to look.

## Peer sensitivity check

A status can depend on the peer definition. On the Benchmark view, the compare control on each KPI
row opens a panel that keeps the hospital, report year and KPI fixed and benchmarks three preset
peer groups with the same engine and status rules:

1. National: facility type + bed size (the default peer group).
2. Facility type + bed size + ownership.
3. Facility type + bed size + state.

For each preset the panel shows the requested filters, the effective cohort the engine used, any
relaxed filters, the total peers, and the peers with a usable value for the KPI. The hospital value,
median, middle 50% range, percentile and status are shown only when at least 10 peers have a usable
value. Below that, figures are withheld. A missing value in the hospital's own report, and a request
that failed to load, are each shown with their own message.

Presets that end up with the same effective cohort after relaxation are folded into one result that
lists each preset and its relaxed filters. "Status changes across peer groups" appears only when two
distinct eligible cohorts return different statuses. The panel links the CMS source with the cost
report year and report ID.

Worked example (public data): Albany Medical Center Hospital, New York (CCN 330013), 2024 cost
report (report ID 811021), operating expense per adjusted discharge of $25,654. Against 257
short-term hospitals with 500+ beds nationally, the value is inside the middle 50% ($17,320 to
$35,096) and in line with peers. Against the 18 such hospitals in New York it is below the middle
50% ($37,428 to $47,452), which reads as better than peers. The difference reflects the cohort, not
a new finding: the New York median for these hospitals ($39,406) is well above the national median
($24,656), and none of these figures are adjusted for case mix, wages, fiscal period or cost
allocation.

## Opportunity sizing

Opportunity sizing converts a gap to the peer median (or to the top quartile) into dollars:

- Unit cost: (current - target operating expense per adjusted discharge) x adjusted discharges.
- Staffing productivity: FTEs above the target FTEs per adjusted occupied bed, times the average
  salary per FTE (total salaries divided by FTEs). Benefits are excluded.
- Contract labor: the contract labor spend above the target ratio, times an assumed 25% premium
  for contract over employed staff.
- Revenue cycle: (current - target days in accounts receivable) x daily net patient revenue. This
  is a one-time cash release, not recurring savings.
- Length of stay: bed days freed by reaching the target average length of stay. Reported as
  capacity, not dollars, because the value depends on whether freed beds are refilled.
- Revenue yield: (target - current net patient revenue per adjusted discharge) x adjusted
  discharges. Largely driven by payer mix and contracts, so treat it as an upper bound.

Staffing and contract labor gaps are part of the unit-cost gap, so they are not added to it. The
headline recurring savings figure is the larger of the unit-cost gap and the combined labor gaps.

None of these estimates adjust for case mix, teaching status, or service lines. Academic medical
centers, trauma centers, and transplant programs have structurally higher costs per case than
community peers.

Dollar figures are annualized (x 365 / period days) only for reports with a comparable fiscal
period. For other reports they are withheld; see [Fiscal-period comparability](#fiscal-period-comparability).

## What-if scenarios

The scenario tool projects the operating margin from five levers:

- revenue = net patient revenue x (1 + volume change) x (1 + rate change)
- expense = operating expense x (1 + variable cost share x volume change + operating expense
  change) + salaries x labor cost change

The default variable cost share is 35%: when volume rises 10%, operating expense rises 3.5%. This is
a planning approximation; hospitals with detailed cost accounting should replace it with their own
figure.

## Capacity-constrained volume planning

The What-if view also asks whether a change in inpatient demand fits the hospital's bed capacity, and
prices only the part that fits. It is annual planning on reported totals for adults and pediatrics.
It does not forecast arrivals, set discharge timing or prescribe clinical staffing.

Inputs:

- **Demand change** (%), applied to the reported adult and pediatric discharges.
- **Average stay**: the report's own value (adult and pediatric days / discharges) or a stated
  assumption.
- **Available bed-days per year** (required): either a planning input the analyst supplies, such as
  usable or staffed beds x 365, or the reported "bed days available" from CMS Worksheet S-3. The
  reported figure is labelled as reported: it is not a verified count of staffed beds, and the tool
  never fills it in silently.

Arithmetic (inpatient counts only, never outpatient-adjusted discharges):

```
requested discharges = reported discharges x (1 + demand change)
requested days       = requested discharges x average stay
served days          = min(requested days, available bed-days)
unserved days        = requested days - served days
feasible discharges  = requested discharges x served days / requested days
```

Only the feasible volume is priced. Net patient revenue changes by the feasible discharge change
times the inpatient share of charges (inpatient charges / total charges), and operating expense moves
with volume at the What-if variable cost share. Payment rates, labor and other levers stay at zero.

Properties (test cases in `tests/fixtures/capacity_cases.json`, run against both engines):

- No change in demand at the reported stay, with capacity that covers it, reproduces the baseline
  exactly (no unserved days, no change in income).
- Served days never exceed available bed-days, and a tighter capacity never reduces unmet demand.
- Missing or invalid inputs (no capacity, demand change at or below -100%, stay outside 0 to 365
  days, capacity of zero) and reports without inpatient days or discharges hide the results instead
  of showing a number. Missing charges hide only the pricing.

Worked example (public data): Albany Medical Center Hospital, New York (CCN 330013), 2024 cost
report (report ID 811021). The report shows 181,650 adult and pediatric patient-days and 34,542
discharges against 203,862 reported bed days available (89.1% used). With demand up 15%:

| Capacity | Requested days | Served days | Unserved | Feasible stays | Priced income change |
| --- | --- | --- | --- | --- | --- |
| No limit (unconstrained projection) | 208,898 | 208,898 | 0 | 39,723 (+15.0%) | +$71.0M |
| Reported bed days available, 203,862 | 208,898 | 203,862 | 5,036 days (about 958 stays, 2.4%) | 38,766 (+12.2%) | +$57.9M |

An unconstrained projection would overstate the operating income gain by about $13.1M, because about
958 of the requested stays do not fit the reported bed days. In the model, operating margin moves from
-13.1% to -7.9% instead of -6.8%. All three outcomes are descriptive arithmetic, not a forecast. A
capacity input below the days the hospital already delivered (for example 85% of the reported figure)
reads as a volume loss, which is a prompt to check the input against the baseline.

## Break-even volume

The What-if volume lever asks what a volume change does to the margin. Break-even volume asks the reverse:
how many adult and pediatric inpatient discharges a hospital needs to reach a target operating margin,
and whether its beds allow that many.

Revenue and expense are split into a part that moves with discharges and a part that does not:

```
revenue(D) = other revenue + D x revenue per discharge
expense(D) = fixed costs   + D x variable cost per discharge

required discharges = (fixed costs - other revenue x (1 - target)) / (revenue per discharge x (1 - target) - variable cost per discharge)
capacity            = available bed-days / average stay
```

By default the per-discharge figures come from the report, on the same basis the capacity plan uses to
price volume: revenue per discharge is net patient revenue times the inpatient share of charges divided
by discharges, and variable cost per discharge is the What-if variable cost share times operating
expense times the same share divided by discharges. Fixed costs are the rest of operating expense, and
"other revenue" is the rest of net patient revenue (mostly outpatient). Each of the three can be
replaced by an explicit assumption, and the result labels which figures are assumptions.

The denominator is the contribution of one discharge at the target margin. If it is zero or negative,
more volume cannot reach the target and no discharge count is shown ("not reachable through volume").
Other results: "target met at current volume", "reachable within capacity", and "needs more volume
than capacity allows". Capacity is the reported bed days available divided by the report's average
stay, or a planning input.

Test cases: `tests/fixtures/breakeven_cases.json` (30 cases, expectations computed with exact
fractions), run against both engines, plus plan-level parity cases on real reports.

Worked example (public data): Albany Medical Center Hospital (CCN 330013), 2024 cost report. Net
patient revenue $1.26B, operating expense $1.43B, operating margin -13.1%, 34,542 discharges,
inpatient share of charges 62.1%. With a 35% variable cost share:

| | Value |
| --- | --- |
| Revenue per discharge | $22,682 |
| Variable cost per discharge | $8,979 |
| Fixed costs | $1.12B |
| Other revenue | $478.0M |
| Break-even discharges (0% margin) | 46,601 |
| Capacity (203,862 bed-days / 5.26-day stay) | 38,766 |
| Above capacity | 7,835 |

So at this cost structure, volume alone cannot bring the hospital to break-even within its reported
beds; the gap would need price, cost or length-of-stay changes. A 3% target needs 50,137 discharges.

Limits: per-discharge figures are averages for the whole hospital, not the marginal economics of a
service line; there is no case-mix adjustment; and the split between fixed and variable cost is an
assumption (the variable cost share), not something the cost report measures.

## Trends

Trends show each KPI for every available year next to that year's peer median, plus the change
from the first to the last comparable year. Percentage KPIs change in percentage points; other KPIs
change in percent. Years whose report period is not comparable are still plotted, marked with an
asterisk, and left out of the change.

## Fiscal-period comparability

A cost report covers the hospital's own fiscal year, and some reports cover far less or far more
than a year: new providers, changes of ownership, terminations, and changes of fiscal year end.
Annualizing a 4-month report, or comparing two reports that cover mostly different months, can
mislead. The guardrail (`analytics/periods.py`, ported to the browser in `web/src/engine/periods.ts`)
classifies every report:

| Status | Rule | Treatment |
|---|---|---|
| Standard | Exactly 12 calendar months (end = begin + 12 months - 1 day) | Compared as before; annual figures x 365 / period days |
| Adjusted | A 52/53-week year (364 or 371 days), or a 365/366-day window off the calendar-month grid | Compared, with the documented adjustment: annual figures x 365 / period days |
| Not comparable | Missing, unreadable or reversed dates, or any other length | Excluded from annualized comparisons |

Every view shows the fiscal start and end dates, the number of days, and the status. A report that
is not comparable is excluded from these annualized comparisons:

- Opportunity sizing: annual dollar figures (unit cost, staffing, contract labor, revenue yield) and
  the recurring total are withheld and marked "not annualized". The KPI gaps are still shown. The
  one-time A/R cash release uses daily revenue for the report's own period, so it is kept, and freed
  bed days are stated for the report's period instead of a year.
- Trends: the first-to-last change uses comparable reports only, and names the years it skipped.
- Capacity planning: a note says the volumes and capacity are for the report's own period.

Benchmark KPIs are ratios (per discharge, per day, or shares), so peer groups keep their existing
membership: full-year reports of at least 300 days. The benchmark instead reports a period check:
how many of the subject-vs-peer comparisons pass. A comparison passes when both periods are
comparable and the two windows overlap for at least half of the shorter period. For example, a
January-December report and a July-June report that starts in the same year overlap for 184 days
and pass. A January-December report and an October-September report overlap for 92 days and do not.

Measured on the full dataset (`hoc period-report --year 2021 2022 2023 2024`), each report against
every hospital in its default peer group:

| Year | Reports | Not standard | Benchmark comparisons | Pass the period check |
|---|---|---|---|---|
| 2021 | 5,984 | 2.5% | 5,068,373 | 81.5% |
| 2022 | 6,004 | 2.6% | 5,145,214 | 81.6% |
| 2023 | 6,046 | 4.1% | 5,080,562 | 80.3% |
| 2024 | 6,026 | 4.2% | 5,005,055 | 80.5% |

Most comparisons that fail do so because the windows are not aligned (different fiscal year ends),
not because a report is short. That is expected for ratio KPIs, which is why the check is reported
rather than enforced on peer groups.

Test cases: `tests/fixtures/period_cases.json` covers incompatible, standard, adjusted and boundary
periods. Reports that cover exactly 12 calendar months give the same opportunity dollars, benchmark
values, peer medians, percentiles and trend changes as before the check was added
(`tests/fixtures/period_standard_golden.json`).

## Limitations

- Cost reports lag. The most recent file has incomplete coverage, because hospitals file five
  months after fiscal year end and CMS processes them later.
- Cost reports are filed by individual hospitals. Health systems that share costs across
  facilities can show distorted single-hospital results.
- There is no case mix index in this file, so cost per case cannot be adjusted for acuity.
- Balance sheet fields (cash, receivables, liabilities) are often blank or reported at the system
  level, so liquidity KPIs have lower coverage.
