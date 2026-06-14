import { VectorStore } from "../ingestion/vector-store.js";
import { TraceabilityDB } from "../graph/traceability-db.js";
import { TestmuConnector } from "../connectors/testmu.js";
import { JiraConnector } from "../connectors/jira.js";
import { ConfluenceConnector } from "../connectors/confluence.js";

// Gemini-compatible tool definitions (uppercase types, parameters not input_schema)
export function buildGeminiTools(projectId) {
  return buildTools(projectId).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: convertSchema(t.input_schema),
  }));
}

function convertSchema(schema) {
  if (!schema) return { type: "OBJECT", properties: {} };
  return {
    type: (schema.type ?? "object").toUpperCase(),
    description: schema.description,
    properties: Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([k, v]) => [
        k,
        {
          type: (v.type ?? "string").toUpperCase(),
          description: v.description,
          ...(v.enum ? { enum: v.enum } : {}),
        },
      ])
    ),
    required: schema.required ?? [],
  };
}

// Anthropic-compatible tool definitions
export function buildTools(projectId) {
  return [
    {
      name: "search_confluence",
      description: "Search Confluence requirements and specification pages by semantic similarity. Use when the user asks about business requirements, specs, or feature documentation.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Natural language query about requirements or feature specs" },
          n_results: { type: "number", description: "Number of results to return (default 5)" },
        },
        required: ["query"],
      },
    },
    {
      name: "search_jira",
      description: "Search Jira stories and acceptance criteria by semantic similarity. Use when the user asks about user stories, acceptance criteria, or feature work.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Natural language query about user stories or features" },
          n_results: { type: "number", description: "Number of results to return (default 5)" },
        },
        required: ["query"],
      },
    },
    {
      name: "get_coverage_gaps",
      description: "Get a summary of coverage gaps: requirements without stories, stories without test cases, and code modules with low coverage.",
      input_schema: {
        type: "object",
        properties: {
          gap_type: {
            type: "string",
            enum: ["requirements", "stories", "code", "all"],
            description: "Which type of gap to query",
          },
        },
        required: ["gap_type"],
      },
    },
    {
      name: "get_traceability",
      description: "Get the full traceability chain: Confluence requirement → Jira story → test case → code module. Use to answer 'what tests cover X' or 'is Y tested'.",
      input_schema: {
        type: "object",
        properties: {
          filter: { type: "string", description: "Optional keyword to filter results by requirement title or story summary" },
        },
        required: [],
      },
    },
    {
      name: "search_testmu",
      description: "Search TestMu test cases by semantic similarity. Use when the user asks which test cases exist for a feature, or wants to see test coverage by tag or folder.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Natural language query about test cases or testing scenarios" },
          n_results: { type: "number", description: "Number of results to return (default 5)" },
        },
        required: ["query"],
      },
    },
    {
      name: "get_story_test_coverage",
      description: "Get all TestMu test cases linked to a specific Jira story key, including last run status and automation status.",
      input_schema: {
        type: "object",
        properties: {
          story_key: { type: "string", description: "Jira issue key, e.g. PROJ-123" },
        },
        required: ["story_key"],
      },
    },
    {
      name: "get_automation_coverage_summary",
      description: "Get a breakdown of test cases by automation status (Automated vs Not Automated) and last run results.",
      input_schema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "list_testmu_projects",
      description: "List all available TestMu projects. Use when the user asks to switch projects or wants to know what projects are available.",
      input_schema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "analyze_scope",
      description: "Given a Jira issue key (Story, Epic, or Initiative), fetch all stories in scope and all TestMu test cases, then return them together so you can identify coverage gaps. This is the primary entry point when a QA engineer provides a scope of work.",
      input_schema: {
        type: "object",
        properties: {
          issue_key: {
            type: "string",
            description: "Jira issue key for the scope of work, e.g. CBPR-87, CBPR-166, CSPR-1234",
          },
        },
        required: ["issue_key"],
      },
    },
  ];
}

export async function executeTool(name, input, projectId, spaceKey) {
  // Lazy-init scoped instances per call (could be cached in production)
  const vectorStore = new VectorStore(projectId);
  const db = new TraceabilityDB(projectId);
  const testmu = new TestmuConnector(projectId);

  switch (name) {
    case "search_confluence": {
      const results = await vectorStore.queryConfluence(input.query, input.n_results ?? 5);
      return results.map((r) => ({
        title: r.metadata.title,
        url: r.metadata.url,
        excerpt: r.document.slice(0, 400),
        relevance_score: (1 - r.distance).toFixed(2),
      }));
    }

    case "search_jira": {
      const results = await vectorStore.queryJira(input.query, input.n_results ?? 5);
      return results.map((r) => ({
        key: r.id,
        summary: r.metadata.summary,
        status: r.metadata.status,
        excerpt: r.document.slice(0, 400),
        relevance_score: (1 - r.distance).toFixed(2),
      }));
    }

    case "get_coverage_gaps": {
      const type = input.gap_type;
      const result = {};
      if (type === "requirements" || type === "all") {
        result.orphan_requirements = db.getOrphanRequirements().map((r) => ({ id: r.id, title: r.title, url: r.url }));
      }
      if (type === "stories" || type === "all") {
        result.stories_without_tests = db.getOrphanStories().map((s) => ({ key: s.key, summary: s.summary, status: s.status }));
      }
      if (type === "code" || type === "all") {
        result.uncovered_modules = db.getUncoveredModules().map((m) => ({ file: m.file_path, line_pct: m.line_pct }));
      }
      return result;
    }

    case "get_traceability": {
      let rows = db.getFullTraceability();
      if (input.filter) {
        const f = input.filter.toLowerCase();
        rows = rows.filter((r) => r.requirement?.toLowerCase().includes(f) || r.story_summary?.toLowerCase().includes(f));
      }
      return rows.slice(0, 50);
    }

    case "search_testmu": {
      const results = await vectorStore.queryTestCases(input.query, input.n_results ?? 5);
      return results.map((r) => ({
        id: r.id,
        title: r.metadata.title,
        automationStatus: r.metadata.automationStatus,
        priority: r.metadata.priority,
        jiraLinks: JSON.parse(r.metadata.jiraLinks ?? "[]"),
        excerpt: r.document.slice(0, 300),
        relevance_score: (1 - r.distance).toFixed(2),
      }));
    }

    case "get_story_test_coverage": {
      const tests = db.getTestCoverageByStory(input.story_key);
      return {
        storyKey: input.story_key,
        totalTests: tests.length,
        automated: tests.filter((t) => t.automation_status === "Automated").length,
        manual: tests.filter((t) => t.automation_status !== "Automated").length,
        lastRunPassed: tests.filter((t) => t.last_run_status === "passed").length,
        lastRunFailed: tests.filter((t) => t.last_run_status === "failed").length,
        untested: tests.filter((t) => !t.last_run_status || t.last_run_status === "untested").length,
        testCases: tests,
      };
    }

    case "get_automation_coverage_summary": {
      return db.getCoverageSummaryByAutomation();
    }

    case "list_testmu_projects": {
      const projects = await testmu.listProjects();
      return projects.map((p) => ({
        id: p.id,
        name: p.name,
        testCaseCount: p.testCaseCount,
        note: p.id === projectId ? "current session" : "restart agent with --project " + p.id + " to switch",
      }));
    }

    case "analyze_scope": {
      const jira = new JiraConnector();

      // Expand Jira hierarchy to get all stories in scope
      console.log(`  Fetching Jira scope for ${input.issue_key}...`);
      const rootIssue = await jira.getIssue(input.issue_key);
      const stories = await jira.getStoriesUnderScope(input.issue_key);
      console.log(`  Found ${stories.length} stories under ${input.issue_key}`);

      // Fetch all TestMu test cases for this session's project
      console.log(`  Fetching TestMu test cases...`);
      const testCases = await testmu.getAllTestCases();
      console.log(`  Found ${testCases.length} test cases`);

      // Optionally enrich with Confluence pages when a space is selected
      let confluencePages = [];
      if (spaceKey) {
        try {
          console.log(`  Searching Confluence space ${spaceKey} for ${input.issue_key}...`);
          const confluence = new ConfluenceConnector(spaceKey);
          // Search by the scope key itself, then by the root summary keywords
          const [byKey, bySummary] = await Promise.all([
            confluence.search(input.issue_key, 5),
            confluence.search(rootIssue.summary.split(" ").slice(0, 4).join(" "), 5),
          ]);
          // Deduplicate by page ID
          const seen = new Set();
          for (const page of [...byKey, ...bySummary]) {
            if (!seen.has(page.id)) { seen.add(page.id); confluencePages.push(page); }
          }
          console.log(`  Found ${confluencePages.length} relevant Confluence pages`);
        } catch (err) {
          console.warn(`  Confluence search failed: ${err.message}`);
        }
      }

      return {
        scope: {
          key: rootIssue.key,
          type: rootIssue.type,
          summary: rootIssue.summary,
          status: rootIssue.status,
        },
        stories: stories.map((s) => ({
          key: s.key,
          type: s.type,
          summary: s.summary,
          status: s.status,
          description: s.description?.slice(0, 300) || "",
        })),
        testCases: testCases.map((t) => ({
          id: t.internalId,
          title: t.title,
          automationStatus: t.automationStatus,
          priority: t.priority,
          tags: t.tags,
          jiraLinks: t.jiraLinks,
        })),
        confluenceContext: confluencePages.map((p) => ({
          title: p.title,
          url: p.url,
          excerpt: p.body.slice(0, 800),
        })),
        instructions: "Match each story to test cases by semantic similarity between story summary/description and test case title. Use confluenceContext pages to fill in detail where Jira descriptions are sparse. A test case covers a story if its title describes testing the same functionality. List stories with no matching test cases as GAPS.",
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
