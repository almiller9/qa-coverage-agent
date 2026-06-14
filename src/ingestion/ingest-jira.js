import "dotenv/config";
import { JiraConnector } from "../connectors/jira.js";
import { VectorStore } from "./vector-store.js";
import { TraceabilityDB } from "../graph/traceability-db.js";

// Project ID scopes the local DB and vector store
const projectId = process.argv[2] ?? process.env.TESTMU_PROJECT_ID;
if (!projectId) {
  console.error("Usage: node ingest-jira.js <projectId>");
  process.exit(1);
}

const jira = new JiraConnector();
const vectorStore = new VectorStore(projectId);
const db = new TraceabilityDB(projectId);

const label = process.env.POC_FEATURE_LABEL || null;
const projects = jira.projectKeys;

console.log(`Ingesting Jira stories from projects: ${projects.join(", ")}`);
if (label) console.log(`Filtering by label: ${label}`);

const stories = await jira.getStories({ label });
console.log(`Found ${stories.length} stories across ${projects.join(", ")}`);

await vectorStore.upsertJiraStories(stories);

for (const story of stories) {
  db.upsertStory(story);
}

console.log(`\nJira ingestion complete`);
console.log(`  Stories stored: ${stories.length}`);

const byProject = projects.map((k) => `${k}: ${stories.filter((s) => s.project === k).length}`);
console.log(`  By project:     ${byProject.join(", ")}`);
