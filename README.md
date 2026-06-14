# QA Coverage Agent — POC

AI agent that maps test coverage across code, Jira stories, and Confluence requirements, then surfaces gaps via a conversational interface and gap reports.

## Architecture

```
Confluence pages  ──┐
Jira stories/ACs  ──┼──► Ingestion ──► ChromaDB (embeddings) + SQLite (traceability graph)
Code coverage     ──┘                        │
                                             ▼
                                    Claude agent (tool-calling)
                                             │
                                    ┌────────┴────────┐
                               Chat CLI          Gap Report
```

## Setup

### 1. Prerequisites

- Node.js 18+
- [ChromaDB](https://docs.trychroma.com/getting-started) running locally: `pip install chromadb && chroma run --port 8000`
- Jira API token: https://id.atlassian.com/manage-profile/security/api-tokens
- Confluence API token: same as above
- Anthropic API key: https://console.anthropic.com

### 2. Install

```bash
cd qa-coverage-agent
npm install
cp .env.example .env
# Edit .env with your credentials and feature scope
```

### 3. Configure `.env`

Key settings:
- `POC_FEATURE_LABEL` — Jira label/component to scope the POC (e.g. `checkout`)
- `POC_CONFLUENCE_PAGE_ID` — root Confluence page ID for your requirements section
- `COVERAGE_REPORT_PATH` — path to your Jest/JaCoCo coverage output
- `COVERAGE_TYPE` — `jest` or `jacoco`

### 4. Generate coverage report from your codebase

**Jest:**
```bash
npx jest --coverage --coverageReporters=json-summary
# output: coverage/coverage-summary.json
```

**JaCoCo:** use your existing build pipeline, then point `COVERAGE_REPORT_PATH` at the JSON output.

## Usage

### Step 1: Ingest all data sources

```bash
npm run ingest:all
```

Or individually:
```bash
npm run ingest:jira        # Pull Jira stories + ACs
npm run ingest:confluence  # Pull Confluence requirement pages
npm run ingest:code        # Load coverage report
```

### Step 2: Build traceability graph

```bash
npm run graph:build
```

This runs semantic matching to link requirements → stories where explicit links don't exist.

### Step 3: Chat with the agent

```bash
npm run agent:start
```

Example queries:
- "What requirements don't have test coverage?"
- "What tests cover the checkout flow?"
- "Show me the traceability for payment processing"
- "Which stories are missing test cases?"

### Step 4: Generate gap report

```bash
npm run report:generate
# Writes gap-report-YYYY-MM-DD.md
```

## Project Structure

```
src/
  connectors/
    jira.js           # Jira REST API client
    confluence.js     # Confluence REST API client
    coverage.js       # Jest/JaCoCo coverage parser
  ingestion/
    ingest-jira.js    # Pull Jira → vector DB + SQLite
    ingest-confluence.js
    ingest-coverage.js
    vector-store.js   # ChromaDB wrapper
  graph/
    traceability-db.js  # SQLite schema + queries
    build-traceability.js  # Semantic linking pass
  agent/
    agent.js          # Conversational CLI agent
    tools.js          # Tool definitions + execution
  reporting/
    gap-report.js     # Markdown gap report generator
```

## Limitations (POC scope)

- Scoped to one feature area (one Jira label + one Confluence page tree)
- Semantic matching accuracy depends on how consistently ACs/requirements are written
- No CI integration yet — ingestion is a manual one-shot
- ChromaDB default embeddings; swap for OpenAI/Anthropic embeddings for better accuracy
- No Zephyr/Xray integration — test cases must be Jira issue type "Test" linked to stories

## Next Steps (post-POC)

- [ ] CI hook: re-ingest on merge to main
- [ ] Zephyr/Xray API connector for richer test management data
- [ ] Web UI / Slack bot interface
- [ ] Multi-feature scope (remove label filter)
- [ ] Stale test detection (tests linked to closed/deleted stories)
