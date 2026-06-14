/**
 * Smoke test for Jira API connection.
 * Run: node scripts/test-jira.js
 */
import "dotenv/config";
import { JiraConnector } from "../src/connectors/jira.js";

const jira = new JiraConnector();

if (!process.env.JIRA_BASE_URL || !process.env.JIRA_EMAIL || !process.env.JIRA_API_TOKEN) {
  console.error("Missing JIRA_BASE_URL, JIRA_EMAIL, or JIRA_API_TOKEN in .env");
  process.exit(1);
}

console.log(`=== Jira API Smoke Test ===`);
console.log(`Base URL:  ${process.env.JIRA_BASE_URL}`);
console.log(`Projects:  ${jira.projectKeys.join(", ")}\n`);

console.log("Fetching all stories (this may take a moment for large projects)...");
const allStories = await jira.getStories();
console.log(`Total stories/tasks/bugs: ${allStories.length}\n`);

for (const key of jira.projectKeys) {
  const stories = allStories.filter((s) => s.project === key);
  const withAC = stories.filter((s) => s.acceptanceCriteria?.trim()).length;
  const withDesc = stories.filter((s) => s.description?.trim()).length;
  const sample = stories[0];

  console.log(`--- ${key} ---`);
  console.log(`  Stories: ${stories.length}`);
  console.log(`  With acceptance criteria: ${withAC} (${Math.round(withAC / stories.length * 100) || 0}%)`);
  console.log(`  With description:         ${withDesc} (${Math.round(withDesc / stories.length * 100) || 0}%)`);
  if (sample) {
    console.log(`  Sample: [${sample.key}] ${sample.summary}`);
    console.log(`    Status: ${sample.status}  Type: ${sample.type}`);
    console.log(`    Labels: ${sample.labels.join(", ") || "(none)"}`);
  }
  console.log();
}

console.log("=== Done ===");
