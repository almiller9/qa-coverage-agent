/**
 * One-shot agent test — runs a single query and prints the result.
 * Usage: node scripts/test-agent.js "Analyze coverage for CBPR-87"
 */
import "dotenv/config";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { buildGeminiTools, executeTool } from "../src/agent/tools.js";

const projectId = process.env.TESTMU_PROJECT_ID;
const query = process.argv[2] ?? "Analyze coverage for CBPR-87";

if (!process.env.GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY in .env");
  process.exit(1);
}

console.log(`Query: ${query}`);
console.log(`Project: ${projectId}\n`);

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({
  model: "gemini-2.5-flash",
  tools: [{ functionDeclarations: buildGeminiTools(projectId) }],
  systemInstruction: `You are a QA Coverage Agent. When given a Jira scope key, call analyze_scope to fetch stories and test cases, then match them semantically and report covered stories, gaps, and orphaned tests. Always show test case IDs.`,
});

const session = model.startChat();
let result = await session.sendMessage(query);
let response = result.response;

while (true) {
  const calls = response.functionCalls();
  if (!calls || calls.length === 0) break;

  const toolResults = [];
  for (const call of calls) {
    console.log(`[tool] ${call.name}(${JSON.stringify(call.args)})`);
    try {
      const output = await executeTool(call.name, call.args, projectId);
      toolResults.push({ functionResponse: { name: call.name, response: { result: output } } });
    } catch (err) {
      console.error(`  Error: ${err.message}`);
      toolResults.push({ functionResponse: { name: call.name, response: { error: err.message } } });
    }
  }

  result = await session.sendMessage(toolResults);
  response = result.response;
}

console.log("\n=== Agent Response ===\n");
console.log(response.text());
