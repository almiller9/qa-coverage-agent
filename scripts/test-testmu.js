/**
 * Smoke test for the TestMu / LambdaTest API connection.
 * Run: node scripts/test-testmu.js
 *
 * Prints raw API responses to verify field names and available projects.
 */
import "dotenv/config";
import { TestmuConnector } from "../src/connectors/testmu.js";

const projectId = process.env.TESTMU_PROJECT_ID;

if (!process.env.TESTMU_USERNAME || !process.env.TESTMU_API_TOKEN) {
  console.error("Missing TESTMU_USERNAME or TESTMU_API_TOKEN in .env");
  process.exit(1);
}

const connector = new TestmuConnector(projectId);

async function run() {
  console.log("=== TestMu API Smoke Test ===\n");

  // 1. List all projects (shows what's available for multi-project setup)
  console.log("1. All projects in your account:");
  try {
    const projects = await connector.listProjects();
    projects.forEach((p) => {
      const marker = p.id === projectId ? " ← (current TESTMU_PROJECT_ID)" : "";
      console.log(`   [${p.id}] ${p.name} — ${p.testCaseCount} test cases${marker}`);
    });
  } catch (err) {
    console.error("   FAILED:", err.response?.status, err.response?.data ?? err.message);
  }

  if (!projectId || projectId === "your_testmu_project_id") {
    console.log("\nTESTMU_PROJECT_ID not set — skipping project-specific tests.");
    console.log("Add TESTMU_PROJECT_ID=<id> to .env and re-run.");
    return;
  }

  // 2. List folders in the configured project
  console.log(`\n2. Folders in project ${projectId}:`);
  try {
    const folders = await connector.listFolders();
    if (folders.length === 0) {
      console.log("   No folders found (test cases may be at root level)");
    } else {
      folders.slice(0, 5).forEach((f) => console.log(`   [${f.id}] ${f.name} — ${f.testCaseCount} cases`));
      if (folders.length > 5) console.log(`   ... and ${folders.length - 5} more`);
    }
  } catch (err) {
    console.error("   FAILED:", err.response?.status, err.response?.data ?? err.message);
  }

  // 3. Sample test cases
  console.log(`\n3. Sample test cases (first 3):`);
  try {
    const cases = await connector.listTestCases({ limit: 3 });
    cases.forEach((tc) => {
      console.log(`   [${tc.internalId}] ${tc.title}`);
      console.log(`        priority=${tc.priority}  automation=${tc.automationStatus}  jiraLinks=${JSON.stringify(tc.jiraLinks)}`);
    });
    if (cases.length === 0) console.log("   No test cases found");
  } catch (err) {
    console.error("   FAILED:", err.response?.status, err.response?.data ?? err.message);
  }

  // 4. List builds/runs
  console.log(`\n4. Recent builds/runs:`);
  try {
    const builds = await connector.listBuilds();
    if (builds.length === 0) {
      console.log("   No builds found");
    } else {
      builds.slice(0, 3).forEach((b) => {
        console.log(`   [${b.id}] ${b.name} — status=${b.status} passed=${b.passed} failed=${b.failed}`);
      });
    }
  } catch (err) {
    console.error("   FAILED:", err.response?.status, err.response?.data ?? err.message);
  }

  console.log("\n=== Done ===");
}

run();
