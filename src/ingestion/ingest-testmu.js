import "dotenv/config";
import { TestmuConnector } from "../connectors/testmu.js";
import { VectorStore } from "./vector-store.js";
import { TraceabilityDB } from "../graph/traceability-db.js";

// Accept project ID from CLI arg or env var
const projectId = process.argv[2] ?? process.env.TESTMU_PROJECT_ID;
if (!projectId) {
  console.error("Usage: node ingest-testmu.js <projectId>");
  console.error("Or set TESTMU_PROJECT_ID in .env");
  process.exit(1);
}

const testmu = new TestmuConnector(projectId);
const vectorStore = new VectorStore(projectId);
const db = new TraceabilityDB(projectId);

console.log(`Ingesting TestMu test cases for project: ${projectId}`);

const testCases = await testmu.getAllTestCases();
console.log(`Found ${testCases.length} test cases`);

// Embed test cases for semantic search
await vectorStore.upsertTestCases(testCases);

// Store in traceability graph
let linkedCount = 0;
for (const tc of testCases) {
  db.upsertTestCase({
    key: String(tc.id),
    summary: tc.title,
    storyKey: tc.jiraLinks[0] ?? null,
    suiteId: String(tc.folderId ?? ""),
    suiteName: "",
    automationStatus: tc.automationStatus ?? "Not Automated",
    priority: tc.priority ?? "",
    tags: tc.tags,
  });

  for (const jiraKey of tc.jiraLinks) {
    db.linkTestToStory(String(tc.id), jiraKey);
    linkedCount++;
  }
}

// Pull latest build results and update test case statuses
const builds = await testmu.listBuilds();
if (builds.length > 0) {
  const latest = builds[0];
  console.log(`\nLatest build: "${latest.name}" — ${latest.passed} passed, ${latest.failed} failed`);
  try {
    const results = await testmu.getBuildResults(latest.id);
    for (const result of results) {
      db.updateTestCaseRunStatus(String(result.testCaseId), result.status, result.executedAt);
    }
  } catch (err) {
    console.warn(`Could not fetch build results: ${err.message}`);
  }
}

const automatedCount = testCases.filter((t) => t.automationStatus === "Automated").length;
console.log(`\nTestMu ingestion complete`);
console.log(`  Test cases stored: ${testCases.length}`);
console.log(`  Jira links found:  ${linkedCount}`);
console.log(`  Automated:         ${automatedCount}`);
console.log(`  Not Automated:     ${testCases.length - automatedCount}`);
