import "dotenv/config";
import { CoverageConnector } from "../connectors/coverage.js";
import { TraceabilityDB } from "../graph/traceability-db.js";

const coverage = new CoverageConnector();
const db = new TraceabilityDB();

console.log(`Loading coverage report from: ${process.env.COVERAGE_REPORT_PATH}`);

const modules = coverage.load();
console.log(`Found ${modules.length} modules in coverage report`);

for (const mod of modules) {
  db.upsertCodeModule(mod);
}

console.log("Code coverage ingestion complete");
console.log(`Covered: ${modules.filter((m) => m.covered).length} / ${modules.length} modules at >=80% line coverage`);
