# Hospital Ops Copilot

Financial benchmarking for US hospitals, built on the public CMS Hospital Provider Cost Report.
Pick a hospital, compare its KPIs with a peer group, size the gap to the median in dollars, and
ask follow-up questions in plain English. The question-answering runs on a local model through
[Ollama](https://ollama.com), so it needs no API key and sends no data anywhere.

**Demo:** https://sheikhrobinemon-usf.github.io/Hospital-Ops-Copilot/

The demo is a static site. The analytics run in the browser from a TypeScript port of the Python
engine, which a parity test suite checks against the Python output. Without a server there is no
language model, so the demo's copilot is the rule-based offline analyst described below.

![Overview screen](docs/images/web_overview.png)

## Features

Data covers 6,264 Medicare-certified hospitals, cost report years 2021 to 2024.

- Peer benchmarking on 19 KPIs: margins, cost and revenue per adjusted discharge, staffing,
  contract labor, occupancy, length of stay, payer mix, liquidity and revenue cycle. Each KPI shows
  the percentile rank, the peer median and the interquartile range. You choose the peer dimensions
  (facility type, bed size, ownership, urban/rural, state).
- A peer sensitivity check that shows whether a KPI's status changes across three peer definitions
  ([method](docs/methodology.md#peer-sensitivity-check)).
- Opportunity sizing: the dollar value of closing each gap to the peer median or top quartile, with
  the formula and assumptions shown and overlapping gaps counted once.
- Multi-year trends against the peer median.
- What-if scenarios for volume, payment rate, operating expense and labor cost.
- Capacity-constrained volume planning: demand growth is capped at the available bed-days, and only
  the volume that fits is priced ([method](docs/methodology.md#capacity-constrained-volume-planning)).
- Break-even volume: the inpatient discharges needed to reach a target operating margin, compared
  with what the reported beds allow. Revenue and cost per discharge and fixed costs can be replaced
  by explicit assumptions; when a discharge adds no contribution at the target, the result says so
  instead of showing a number ([method](docs/methodology.md#break-even-volume)).
- A fiscal-period check. Reports that do not cover a comparable 12 months are flagged, and are left
  out of annualized dollar figures and trend changes unless a documented 52/53-week adjustment
  applies ([method](docs/methodology.md#fiscal-period-comparability)).
- Market rankings on any KPI, filtered by state, facility type and size.
- A copilot for questions such as "Where are our biggest savings opportunities?" or "What happens to
  our margin if labor costs rise 4%?". The model picks analytics tools to call and explains their
  output; it does not do arithmetic. Each answer lists its sources (CMS report ID, fiscal period,
  fields) and is checked so that every number in it appears in the tool output.

## How the copilot avoids made-up numbers

Small local models misstate figures, and finance teams need numbers they can audit. So:

- All figures come from deterministic Python (pandas). The model only chooses tools and writes text.
- After each answer, every number in it is matched against the tool output. Numbers that cannot be
  matched are flagged in the UI.
- Sources are built from the tool calls, not from model text.
- If Ollama is not running, an offline analyst answers instead: a keyword router that calls the
  same tools and fills in fixed templates.

[docs/architecture.md](docs/architecture.md) describes the design and
[docs/methodology.md](docs/methodology.md) the benchmarking methods.

## Interfaces

- Web app ([`web/`](web/README.md)): Next.js, React, TypeScript, Tailwind CSS and TanStack Query.
- REST API (FastAPI): one endpoint per analysis, plus `/ask/stream` (server-sent events).
- CLI (`hoc`): download and build the data, ask questions, run the evaluations, and print the
  fiscal-period report (`hoc period-report`).
- Streamlit app (`hoc ui`): a simpler analyst view that does not need Node.js.

## Models

Defaults were chosen with this project's evaluation suite
([details](docs/model_selection.md)):

| Role | Default | Alternatives |
|---|---|---|
| Chat and tool calling | `qwen3.5:4b` (3.3 GB) | `qwen3.5:9b` or `gemma4:12b` with 12 GB+ VRAM; `llama3.2:3b` on low-end CPUs |
| Embeddings | `embeddinggemma` (622 MB) | `qwen3-embedding:0.6b`, `nomic-embed-text` |
| Retrieval | Hybrid BM25 + dense, reciprocal rank fusion | BM25 only (no model needed) |

Set `HOC_CHAT_MODEL` (for example `HOC_CHAT_MODEL=llama3.2:3b`) or pick a model in the copilot panel.

## Evaluation

<!-- EVAL_TABLE_START -->
| Model | Tool selection | Answer accuracy | Grounded answers | Mean grounding | p50 latency (CPU) |
|---|---|---|---|---|---|
| offline analyst (no LLM)* | 100% | 100% | 100% | 100% | 0 s |
| `qwen3.5:4b` | 100% | 100% | 100% | 100% | 59 s |
| `qwen3.5:2b` | 92% | 75% | 92% | 99% | 22 s |
| `granite4:3b` | 92% | 75% | 58% | 74% | 49 s |
| `llama3.2:3b` | 75% | 67% | 100% | 100% | 28 s |

Agent suite: 12 questions covering lookups, peer comparison, opportunities, trends, what-if scenarios, rankings, and definitions. *Tool selection*: the expected tool was called. *Answer accuracy*: every expected figure (computed from the data) and keyword appears in the answer. *Grounded answers*: every number in the answer traces to tool output.

\* The offline analyst is a keyword router that was debugged on these questions, so its score is an upper bound, not a held-out result. The LLM prompts were not tuned on this set.

Retrieval suite: 25 questions over the KPI glossary, methodology, and CMS data dictionary.

| Retriever | hit@1 | hit@3 | MRR | Query latency |
|---|---|---|---|---|
| bm25 | 0.84 | 0.96 | 0.893 | 0 ms |
| dense:nomic-embed-text | 0.88 | 0.96 | 0.913 | 56 ms |
| hybrid:nomic-embed-text | 0.88 | 0.96 | 0.921 | 53 ms |
| dense:embeddinggemma | 0.88 | 0.96 | 0.930 | 51 ms |
| hybrid:embeddinggemma | 0.92 | 0.96 | 0.948 | 53 ms |
| dense:qwen3-embedding:0.6b | 0.92 | 0.96 | 0.950 | 99 ms |
| hybrid:qwen3-embedding:0.6b | 0.92 | 0.96 | 0.941 | 100 ms |
<!-- EVAL_TABLE_END -->

Reproduce with `make eval-retrieval` and `make eval-agent`. Expected answers are computed from the
data at run time, so the suite stays valid when the dataset is refreshed.

## Run locally

Requires Python 3.11+ and Node.js 20+. For model-written answers, install
[Ollama](https://ollama.com/download) and pull the models:

```bash
git clone https://github.com/SheikhRobinEmon-USF/Hospital-Ops-Copilot.git && cd Hospital-Ops-Copilot
```

```bash
ollama pull qwen3.5:4b && ollama pull embeddinggemma
```

Then, from the project folder:

```bash
./scripts/dev.sh
```

The script installs missing dependencies, starts the API and the web app, and opens
http://localhost:3000. Ctrl+C stops both. Run it again after pulling new code. Without Ollama, the
copilot uses the offline analyst. The processed dataset is committed in `data/processed/`, so no
download is needed.

To run the parts separately: `hoc api` (API on port 8000), `cd web && npm run dev` (web app), and
`hoc ui` (Streamlit).

### Docker

```bash
docker compose up
```

This starts the web app (http://localhost:3000), the API (http://localhost:8000/docs), the Streamlit
view (http://localhost:8501) and Ollama. The first start pulls about 4 GB of models. Docker on a Mac
cannot use the GPU, so answers are slower than with a native Ollama install.

### CLI

```bash
hoc ask "How does Tampa General Hospital compare to its peers in 2023?"
```

```bash
hoc ask "What would a 4% labor cost increase do to our operating margin?" --ccn 240010
```

### API

```bash
curl "localhost:8000/hospitals/100128/benchmark?year=2023"
```

```bash
curl -X POST localhost:8000/ask -H "content-type: application/json" -d '{"question": "Where can we save money?", "ccn": "100128"}'
```

Endpoints: `/health`, `/models`, `/kpis`, `/hospitals/search`, `/hospitals/{ccn}`, `/hospitals/{ccn}/benchmark`,
`/hospitals/{ccn}/opportunities`, `/hospitals/{ccn}/trend`, `/hospitals/{ccn}/scenario`, `/hospitals/{ccn}/capacity`, `/hospitals/{ccn}/breakeven`,
`/hospitals/{ccn}/insights`, `/rankings/{kpi}`, `/ask`, and `/ask/stream` (server-sent events).

## Screens

| Benchmark | Copilot |
|---|---|
| ![Benchmark](docs/images/web_benchmark.png) | ![Copilot](docs/images/web_copilot.png) |
| **What-if** | **Light mode** |
| ![What-if](docs/images/web_scenario.png) | ![Light mode](docs/images/web_light.png) |

## Data

Source: [CMS Hospital Provider Cost Report](https://data.cms.gov/provider-compliance/cost-report/hospital-provider-cost-report),
a public use file built from HCRIS (form CMS-2552-10). It is US government data, in the public domain.

| | |
|---|---|
| Cost report years | 2021, 2022, 2023, 2024 |
| Hospital-years | 24,060 (6,264 hospitals) |
| Fields used | 63 of 117 |
| KPIs | 19, defined once in [`analytics/kpis.py`](src/hospital_ops_copilot/analytics/kpis.py) ([glossary](docs/kpi_glossary.md)) |

Limitations: cost reports are unaudited and filed per hospital (system-level cost sharing
can distort results); there is no case mix index, so cost per case is not acuity-adjusted; and the
operating margin counts only patient revenue, so read it with the total margin. See
[docs/methodology.md](docs/methodology.md#limitations).

## Project structure

```
web/           Next.js 16 web app (see web/README.md)
src/hospital_ops_copilot/
  data/        download from data.cms.gov, clean, derive KPIs
  analytics/   KPI catalogue, data store, benchmarking engine
  rag/         corpus and hybrid retriever
  llm/         Ollama client, tools, agent, grounding check, offline analyst
  api/         FastAPI service
  ui/          Streamlit app
evals/         retrieval and agent evaluation suites
tests/         unit and integration tests (synthetic data, no network)
docs/          architecture, methodology, KPI glossary, model selection, CMS source documents
```

## Deployment

Each push to `main` publishes the demo to GitHub Pages (`.github/workflows/deploy.yml`):

1. `hoc export-web` writes the browser dataset (compact fixed-point JSON), the KPI catalogue, the
   documentation corpus, a snapshot of the default view, and the parity fixtures.
2. `npm test` in `web/` checks that `web/src/engine` reproduces the Python results.
3. The web app is built as a static site with `NEXT_PUBLIC_ENGINE=browser` and published.

To run the parity tests locally: `cd web && npm run data && npm test`.

## Development

```bash
make test
```

```bash
make lint
```

CI runs Python lint and tests, an offline copilot smoke test, and the web app's lint, typecheck,
tests, production build and Storybook build.

## Disclaimer

An independent project using public CMS data only. Not affiliated with CMS or any hospital.
Benchmarks point to where to look; they are not financial advice.

## License

MIT, see [LICENSE](LICENSE).
