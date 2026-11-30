Advisory only. Nothing in this file is implemented.

# Paid data and service consultancy log

Each entry records a question about whether a paid product could do something the free build does
not. Procurement is outside the build. An entry is a recommendation for a finance reviewer, not a
commitment.

## 2026-11-30: Peer sensitivity check (Benchmark)

**Problem.** A finance analyst sees a KPI status (for example "in line with peers") and needs to
know whether that conclusion holds if the peer group changes. The free build now shows three peer
definitions side by side, using CMS Hospital Provider Cost Report data. These public cohorts are
whole-hospital and descriptive: no case-mix index, no service-line detail, no wage adjustment, and
fiscal periods and cost allocations differ between filers.

**Chosen free path.** Use the CMS cost report export the project already ships. Benchmark three
preset cohorts (national facility type + bed size, then adding ownership or state) with the existing
engine. Withhold figures below 10 usable peers, and state the caveats in the panel. Incremental cost:
$0. No API key, payment card, dataset purchase or model call.

**Possible licensed upgrades.** Service-line or case-mix-adjusted benchmarks from subscription
products that draw on member or customer data instead of public cost reports:

| Option | What it would add | Pricing as published | Checked |
| --- | --- | --- | --- |
| Strata Decision, StrataSphere comparative analytics | Benchmarks drawn from a network of participating health systems' cost and KPI data | Not published. Strata's 2019 launch release said StrataSphere had no added cost for existing Strata clients, which implies a Strata software subscription is the entry point. | 2026-11-30 |
| Milliman HECS | Severity-adjusted comparisons of hospital contracts and costs | Not published | 2026-11-30 |
| Vizient or Definitive Healthcare benchmarking | Case-mix-adjusted and service-line benchmarks (product scope not verified for this entry) | Not published (no price found in a public search) | 2026-11-30 |

**Trigger for adoption.** Buy data only if a finance reviewer can name a specific decision that the
current public cohorts cannot support. Examples: setting a service-line cost target, or defending a
cost-per-case gap to a board when acuity differs from peers. Being curious whether an adjusted figure
would look different is not a trigger.

**Data licensing and portability risks.**

- Member-network data is usually licensed for internal use only. It could not be shipped in the
  public browser demo or committed to this public repository.
- Benchmarks built on a vendor's customer network (Strata says it uses its own customers' data, not
  public datasets) are tied to that vendor's definitions. Results may not be reproducible or
  portable if the subscription ends.
- Most of these products require submitting your own hospital's data, which brings data-sharing
  agreements and governance review.
- Proprietary case-mix adjustment methods are not always documented in enough detail to reproduce
  the arithmetic the way this project does for every KPI.

**Recommendation.** No paid upgrade recommended for this slice. The comparison panel answers its
question with public data and states its limits. Revisit only if a reviewer names a decision that
needs case-mix or service-line adjustment.

**Sources.**

- [Strata comparative analytics](https://www.stratadecision.com/solutions/data/comparative-analytics)
- [Strata Decision launches StrataSphere (GlobeNewswire, 2019-10-22)](https://www.globenewswire.com/news-release/2019/10/22/1933176/0/en/Strata-Decision-Technology-Launches-StrataSphere.html)
- [Milliman HECS](https://us.milliman.com/Products/HECS)
- [BerryDunn hospital portal (selectable CMS comparison groups)](https://hospitalportal.berrydunn.com/)
- [CMS Hospital Provider Cost Report](https://data.cms.gov/provider-compliance/cost-reports/hospital-provider-cost-report)
