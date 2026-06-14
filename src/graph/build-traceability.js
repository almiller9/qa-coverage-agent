import "dotenv/config";
import { TraceabilityDB } from "./traceability-db.js";
import { VectorStore } from "../ingestion/vector-store.js";

const db = new TraceabilityDB();
const vectorStore = new VectorStore();

console.log("Building traceability links between requirements and stories...");

const requirements = db.db.prepare("SELECT * FROM requirements").all();
const stories = db.db.prepare("SELECT * FROM stories").all();

// For each requirement, find semantically similar Jira stories
// Similarity threshold: distance < 0.4 (ChromaDB uses L2 by default; lower = more similar)
const SIMILARITY_THRESHOLD = 0.4;

let linksCreated = 0;
for (const req of requirements) {
  const matches = await vectorStore.queryJira(`${req.title}\n${req.body.slice(0, 500)}`, 5);
  for (const match of matches) {
    if (match.distance < SIMILARITY_THRESHOLD) {
      db.linkReqToStory(req.id, match.id, "semantic", 1 - match.distance);
      linksCreated++;
    }
  }
}

console.log(`Created ${linksCreated} semantic req→story links`);

// Report orphans
const orphanReqs = db.getOrphanRequirements();
const orphanStories = db.getOrphanStories();
const uncoveredModules = db.getUncoveredModules();

console.log(`\nOrphan requirements (no linked story): ${orphanReqs.length}`);
console.log(`Stories without test cases: ${orphanStories.length}`);
console.log(`Code modules below 80% coverage: ${uncoveredModules.length}`);
console.log("\nRun `npm run report:generate` to produce the full gap report.");
