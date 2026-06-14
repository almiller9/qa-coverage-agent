import "dotenv/config";
import { ConfluenceConnector } from "../connectors/confluence.js";
import { VectorStore } from "./vector-store.js";
import { TraceabilityDB } from "../graph/traceability-db.js";

const confluence = new ConfluenceConnector();
const vectorStore = new VectorStore();
const db = new TraceabilityDB();

const rootPageId = process.env.POC_CONFLUENCE_PAGE_ID;
if (!rootPageId) throw new Error("Set POC_CONFLUENCE_PAGE_ID in .env");

console.log(`Ingesting Confluence pages under page ID: ${rootPageId}`);

const pages = await confluence.getPagesUnder(rootPageId);
console.log(`Found ${pages.length} pages`);

// Store in vector DB
await vectorStore.upsertConfluencePages(pages);

// Store in traceability graph
for (const page of pages) {
  db.upsertRequirement({ id: page.id, title: page.title, url: page.url, body: page.body });
}

console.log("Confluence ingestion complete");
