import "dotenv/config";
import readline from "readline";
import { TestmuConnector } from "../connectors/testmu.js";
import { ConfluenceConnector } from "../connectors/confluence.js";
import { buildGeminiTools, buildTools, executeTool } from "./tools.js";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));

// ── Project selection ─────────────────────────────────────────────────────────

async function selectProject() {
  const flagIdx = process.argv.indexOf("--project");
  if (flagIdx !== -1 && process.argv[flagIdx + 1]) return process.argv[flagIdx + 1];
  if (process.env.TESTMU_PROJECT_ID) return process.env.TESTMU_PROJECT_ID;

  const connector = new TestmuConnector();
  let projects;
  try {
    projects = await connector.listProjects();
  } catch (err) {
    console.error(`Failed to fetch TestMu projects: ${err.message}`);
    process.exit(1);
  }

  const noise = /^demo-|^kane_|^SMARTUI-|^DEMO\s|^test-|^clidemo$|^CLI demo$|^LambdaTest|^KaneAI|^Auteur|^Pilot$/i;
  const visible = projects.filter((p) => !p.isHidden && !noise.test(p.name));
  if (visible.length === 0) { console.error("No projects found."); process.exit(1); }

  console.log("\nAvailable TestMu projects:");
  visible.forEach((p, i) => console.log(`  [${i + 1}] ${p.name}  (id: ${p.id})`));

  const answer = await ask("\nSelect a project number (or paste a project ID): ");
  const num = parseInt(answer.trim());
  if (!isNaN(num) && num >= 1 && num <= visible.length) return visible[num - 1].id;
  if (answer.trim().length > 0) return answer.trim();
  console.error("Invalid selection"); process.exit(1);
}

// ── Confluence space selection ────────────────────────────────────────────────

async function selectConfluenceSpace() {
  const flagIdx = process.argv.indexOf("--space");
  if (flagIdx !== -1 && process.argv[flagIdx + 1]) return process.argv[flagIdx + 1];

  const confluence = new ConfluenceConnector();
  let spaces;
  try {
    spaces = await confluence.listSpaces();
  } catch (err) {
    console.warn(`Could not fetch Confluence spaces: ${err.message}`);
    return null;
  }

  // Filter out noise spaces
  const skip = /personal|sample|itsm trial|demo desk|hr\b|learning/i;
  const relevant = spaces.filter((s) => !skip.test(s.name));

  console.log("\nAvailable Confluence spaces (first 20):");
  relevant.slice(0, 20).forEach((s, i) => {
    console.log(`  [${i + 1}] [${s.key}] ${s.name}`);
  });
  if (relevant.length > 20) console.log(`  ... and ${relevant.length - 20} more`);

  const answer = await ask("\nSelect a space number, type a space key (e.g. CreditBrid), or press Enter to skip: ");
  if (!answer.trim()) return null;
  const num = parseInt(answer.trim());
  if (!isNaN(num) && num >= 1 && num <= Math.min(20, relevant.length)) return relevant[num - 1].key;
  return answer.trim();
}

// ── System prompt ─────────────────────────────────────────────────────────────

function buildSystemPrompt(projectId, spaceKey) {
  return `You are a QA Coverage Agent. QA engineers give you a Jira scope of work (Initiative, Epic, or Story key) and you analyze what test coverage exists.

Your primary workflow:
1. When given a Jira key (e.g. CBPR-87), call analyze_scope to fetch all stories in scope, TestMu test cases, and relevant Confluence pages
2. Use Confluence context to fill in missing detail where Jira stories have sparse descriptions
3. Match stories to test cases by semantic similarity of story summaries/descriptions AND Confluence requirements
4. Report: covered stories, GAPS (no test cases), and orphaned test cases

Coverage report format:
- Summary: X of Y stories covered (Z%)
- COVERED: [story key] [summary] → matched test cases with IDs
- GAP: [story key] [summary] → no test cases found (note if Confluence has more detail)
- ORPHANED TESTS: test cases with no matching story in scope

Rules:
- A story is "covered" if at least one test case clearly tests that functionality
- Use Confluence page content to clarify ambiguous story descriptions before concluding a gap
- Always show test case IDs (e.g. TC-5561) when citing a match
- Note which covered stories only have manual tests (automation risk)
- For large scopes (50+ stories), summarize by epic/theme first

Current TestMu project: ${projectId}
Current Confluence space: ${spaceKey ?? "not selected"}`;
}

// ── LLM runners ───────────────────────────────────────────────────────────────

async function runGemini(projectId, spaceKey) {
  const { GoogleGenerativeAI } = await import("@google/generative-ai");
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: "gemini-2.5-flash",
    tools: [{ functionDeclarations: buildGeminiTools(projectId) }],
    systemInstruction: buildSystemPrompt(projectId, spaceKey),
  });
  const session = model.startChat();

  return async function chat(userMessage) {
    let result = await session.sendMessage(userMessage);
    let response = result.response;
    while (true) {
      const calls = response.functionCalls();
      if (!calls || calls.length === 0) break;
      const toolResults = [];
      for (const call of calls) {
        console.log(`  [tool] ${call.name}(${JSON.stringify(call.args)})`);
        try {
          const output = await executeTool(call.name, call.args, projectId, spaceKey);
          toolResults.push({ functionResponse: { name: call.name, response: { result: output } } });
        } catch (err) {
          toolResults.push({ functionResponse: { name: call.name, response: { error: err.message } } });
        }
      }
      result = await session.sendMessage(toolResults);
      response = result.response;
    }
    return response.text();
  };
}

async function runAnthropic(projectId, spaceKey) {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic();
  const history = [];

  return async function chat(userMessage) {
    history.push({ role: "user", content: userMessage });
    let response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 4096,
      system: buildSystemPrompt(projectId, spaceKey),
      tools: buildTools(projectId),
      messages: history,
    });
    while (response.stop_reason === "tool_use") {
      history.push({ role: "assistant", content: response.content });
      const toolResults = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        console.log(`  [tool] ${block.name}(${JSON.stringify(block.input)})`);
        try {
          const output = await executeTool(block.name, block.input, projectId, spaceKey);
          toolResults.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(output) });
        } catch (err) {
          toolResults.push({ type: "tool_result", tool_use_id: block.id, content: `Error: ${err.message}`, is_error: true });
        }
      }
      history.push({ role: "user", content: toolResults });
      response = await client.messages.create({
        model: "claude-sonnet-4-6",
        max_tokens: 4096,
        system: buildSystemPrompt(projectId, spaceKey),
        tools: buildTools(projectId),
        messages: history,
      });
    }
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    history.push({ role: "assistant", content: text });
    return text;
  };
}

// ── Entry point ───────────────────────────────────────────────────────────────

const projectId = await selectProject();
const spaceKey = await selectConfluenceSpace();
const provider = process.env.GEMINI_API_KEY ? "gemini" : process.env.ANTHROPIC_API_KEY ? "anthropic" : null;
if (!provider) { console.error("No LLM API key found. Set GEMINI_API_KEY or ANTHROPIC_API_KEY in .env"); process.exit(1); }

console.log(`\nQA Coverage Agent ready`);
console.log(`  TestMu project:    ${projectId}`);
console.log(`  Confluence space:  ${spaceKey ?? "(none — Jira context only)"}`);
console.log(`  Model:             ${provider}\n`);
console.log("Example queries:");
console.log("  - Analyze coverage for CBPR-87");
console.log("  - What stories under CBPR-166 have no test cases?");
console.log("  - Show gaps in CSPR-1234\n");

const chat = provider === "gemini" ? await runGemini(projectId, spaceKey) : await runAnthropic(projectId, spaceKey);

while (true) {
  const input = await ask("You: ");
  if (input.toLowerCase() === "exit") break;
  if (!input.trim()) continue;
  try {
    const response = await chat(input);
    console.log(`\nAgent: ${response}\n`);
  } catch (err) {
    console.error(`\nError: ${err.message}\n`);
  }
}

rl.close();
