import axios from "axios";

export class ConfluenceConnector {
  constructor(spaceKey) {
    // Confluence lives on the same Atlassian instance as Jira — always derive from Jira config
    const jiraHost = new URL(process.env.JIRA_BASE_URL ?? "https://example.atlassian.net").hostname;
    this.baseUrl = `https://${jiraHost}/wiki`;
    this.auth = {
      username: process.env.JIRA_EMAIL,
      password: process.env.JIRA_API_TOKEN,
    };
    this.spaceKey = spaceKey ?? null;
  }

  // List all Confluence spaces the user has access to (paginated)
  async listSpaces() {
    const all = [];
    let start = 0;
    const limit = 50;
    while (true) {
      const res = await axios.get(`${this.baseUrl}/rest/api/space`, {
        auth: this.auth,
        params: { limit, start, expand: "description.plain" },
      });
      const results = res.data.results ?? [];
      all.push(...results.map((s) => ({
        key: s.key,
        name: s.name,
        description: s.description?.plain?.value?.slice(0, 100) ?? "",
        url: `${this.baseUrl}/spaces/${s.key}`,
      })));
      if (results.length < limit) break;
      start += limit;
    }
    return all;
  }

  // Fetch a page and all its descendants
  async getPagesUnder(rootPageId) {
    const pages = [];
    await this._collectDescendants(rootPageId, pages);
    return pages;
  }

  async getPageContent(pageId) {
    const res = await axios.get(`${this.baseUrl}/rest/api/content/${pageId}`, {
      auth: this.auth,
      params: { expand: "body.storage,version,ancestors,title" },
    });
    return {
      id: res.data.id,
      title: res.data.title,
      url: `${this.baseUrl}/pages/viewpage.action?pageId=${pageId}`,
      body: this._stripHtml(res.data.body.storage.value),
      ancestors: res.data.ancestors.map((a) => a.title),
    };
  }

  // Search Confluence using CQL — finds pages mentioning a Jira key or keyword
  async search(query, limit = 10) {
    const cql = `space = "${this.spaceKey}" AND (text ~ "${query}" OR title ~ "${query}") ORDER BY lastModified DESC`;
    const res = await axios.get(`${this.baseUrl}/rest/api/content/search`, {
      auth: this.auth,
      params: { cql, limit, expand: "body.storage,ancestors" },
    });

    return (res.data.results ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      url: `${this.baseUrl}/pages/viewpage.action?pageId=${p.id}`,
      body: this._stripHtml(p.body?.storage?.value ?? "").slice(0, 1000),
      ancestors: (p.ancestors ?? []).map((a) => a.title),
    }));
  }

  // Get children of a page (one level)
  async getChildren(pageId) {
    const res = await axios.get(`${this.baseUrl}/rest/api/content/${pageId}/child/page`, {
      auth: this.auth,
      params: { limit: 50, expand: "body.storage,ancestors" },
    });
    return (res.data.results ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      url: `${this.baseUrl}/pages/viewpage.action?pageId=${p.id}`,
      ancestors: (p.ancestors ?? []).map((a) => a.title),
    }));
  }

  async _collectDescendants(pageId, acc) {
    const res = await axios.get(`${this.baseUrl}/rest/api/content/${pageId}/child/page`, {
      auth: this.auth,
      params: { limit: 50 },
    });
    for (const child of res.data.results) {
      const page = await this.getPageContent(child.id);
      acc.push(page);
      await this._collectDescendants(child.id, acc);
    }
  }

  _stripHtml(html) {
    return html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
}
