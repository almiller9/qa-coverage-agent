import { ChromaClient } from "chromadb";

export class VectorStore {
  constructor(projectId) {
    if (!projectId) throw new Error("VectorStore requires a projectId");
    this.projectId = projectId;
    // Each project gets its own namespaced collections
    this.collections = {
      confluence: `confluence_${projectId}`,
      jira: `jira_${projectId}`,
      testmu: `testmu_${projectId}`,
    };
    this.client = new ChromaClient({
      host: process.env.CHROMA_HOST ?? "localhost",
      port: parseInt(process.env.CHROMA_PORT ?? "8000"),
    });
  }

  async upsertConfluencePages(pages) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.confluence });
    await col.upsert({
      ids: pages.map((p) => p.id),
      documents: pages.map((p) => `${p.title}\n\n${p.body}`),
      metadatas: pages.map((p) => ({ title: p.title, url: p.url, ancestors: JSON.stringify(p.ancestors) })),
    });
    console.log(`Upserted ${pages.length} Confluence pages`);
  }

  async upsertJiraStories(stories) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.jira });
    await col.upsert({
      ids: stories.map((s) => s.key),
      documents: stories.map((s) => `${s.summary}\n\nAcceptance Criteria:\n${s.acceptanceCriteria}`),
      metadatas: stories.map((s) => ({
        key: s.key,
        type: s.type,
        status: s.status,
        labels: JSON.stringify(s.labels),
        components: JSON.stringify(s.components),
      })),
    });
    console.log(`Upserted ${stories.length} Jira stories`);
  }

  async upsertTestCases(testCases) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.testmu });
    await col.upsert({
      ids: testCases.map((t) => String(t.id)),
      documents: testCases.map((t) => `${t.title}\n\nSteps:\n${t.steps.join("\n")}\n\nTags: ${t.tags.join(", ")}`),
      metadatas: testCases.map((t) => ({
        title: t.title,
        folderId: String(t.folderId ?? ""),
        automationStatus: t.automationStatus ?? "Not Automated",
        priority: t.priority ?? "",
        jiraLinks: JSON.stringify(t.jiraLinks),
      })),
    });
    console.log(`Upserted ${testCases.length} TestMu test cases`);
  }

  async queryConfluence(text, nResults = 5) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.confluence });
    const results = await col.query({ queryTexts: [text], nResults });
    return this._formatResults(results);
  }

  async queryJira(text, nResults = 5) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.jira });
    const results = await col.query({ queryTexts: [text], nResults });
    return this._formatResults(results);
  }

  async queryTestCases(text, nResults = 5) {
    const col = await this.client.getOrCreateCollection({ name: this.collections.testmu });
    const results = await col.query({ queryTexts: [text], nResults });
    return this._formatResults(results);
  }

  _formatResults(results) {
    return (results.ids[0] ?? []).map((id, i) => ({
      id,
      document: results.documents[0][i],
      metadata: results.metadatas[0][i],
      distance: results.distances[0][i],
    }));
  }
}
