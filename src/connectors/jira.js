import axios from "axios";

export class JiraConnector {
  constructor() {
    this.baseUrl = process.env.JIRA_BASE_URL;
    this.auth = {
      username: process.env.JIRA_EMAIL,
      password: process.env.JIRA_API_TOKEN,
    };
    // Support multiple project keys: JIRA_PROJECT_KEYS=CBPR,CSPR
    this.projectKeys = (process.env.JIRA_PROJECT_KEYS ?? process.env.JIRA_PROJECT_KEY ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
  }

  // Build a JQL project filter that covers all configured projects
  _projectJQL() {
    if (this.projectKeys.length === 0) throw new Error("No Jira project keys configured (JIRA_PROJECT_KEYS)");
    return this.projectKeys.map((k) => `project = "${k}"`).join(" OR ");
  }

  async getStories({ label } = {}) {
    let jql = `(${this._projectJQL()}) AND issuetype in (Story, Task, Bug) ORDER BY created DESC`;
    if (label) jql = `(${this._projectJQL()}) AND labels = "${label}" AND issuetype in (Story, Task, Bug) ORDER BY created DESC`;
    return this._fetchAll(jql, "summary,description,status,labels,components,issuetype,subtasks,parent");
  }

  async getEpics({ label } = {}) {
    let jql = `(${this._projectJQL()}) AND issuetype = Epic ORDER BY created DESC`;
    if (label) jql = `(${this._projectJQL()}) AND labels = "${label}" AND issuetype = Epic ORDER BY created DESC`;
    return this._fetchAll(jql, "summary,description,status,labels");
  }

  // Cursor-based pagination for the new /search/jql endpoint
  async _fetchAll(jql, fields, pageSize = 100) {
    const all = [];
    let nextPageToken = undefined;

    while (true) {
      const params = { jql, fields, maxResults: pageSize };
      if (nextPageToken) params.nextPageToken = nextPageToken;

      const res = await axios.get(`${this.baseUrl}/rest/api/3/search/jql`, {
        auth: this.auth,
        params,
      });

      const issues = res.data.issues ?? [];
      all.push(...issues.map(this._normalizeIssue));

      nextPageToken = res.data.nextPageToken;
      if (!nextPageToken || issues.length < pageSize) break;
    }

    return all;
  }

  async getIssue(issueKey) {
    const res = await axios.get(`${this.baseUrl}/rest/api/3/issue/${issueKey}`, {
      auth: this.auth,
      params: { fields: "summary,description,status,labels,components,issuetype,issuelinks,subtasks,comment" },
    });
    return this._normalizeIssue(res.data);
  }

  // Fetch all stories/tasks/bugs under any issue — handles Initiative, Epic, or Story entry points
  async getStoriesUnderScope(issueKey) {
    const root = await this.getIssue(issueKey);
    const stories = [];

    if (root.type === "Story" || root.type === "Task" || root.type === "Bug") {
      return [root];
    }

    // Fetch direct children (works for Initiative → Epic and Epic → Story)
    const children = await this._fetchAll(
      `parent = "${issueKey}" ORDER BY created ASC`,
      "summary,description,status,labels,components,issuetype"
    );

    for (const child of children) {
      if (child.type === "Epic") {
        // Expand epic → stories
        const epicStories = await this._fetchAll(
          `parent = "${child.key}" ORDER BY created ASC`,
          "summary,description,status,labels,components,issuetype"
        );
        stories.push(...epicStories);
      } else {
        stories.push(child);
      }
    }

    return stories;
  }

  async getLinkedTestCases(issueKey) {
    const res = await axios.get(`${this.baseUrl}/rest/api/3/issue/${issueKey}`, {
      auth: this.auth,
      params: { fields: "issuelinks,subtasks" },
    });
    const links = res.data.fields.issuelinks ?? [];
    return links
      .filter((l) => l.inwardIssue?.fields?.issuetype?.name === "Test" || l.outwardIssue?.fields?.issuetype?.name === "Test")
      .map((l) => l.inwardIssue ?? l.outwardIssue)
      .map((i) => ({ key: i.key, summary: i.fields.summary }));
  }

  // Legacy alias kept for compatibility
  async getStoriesForFeature(label, maxResults = 200) {
    return this.getStories({ label, maxResults });
  }

  _normalizeIssue(issue) {
    const f = issue.fields;
    // Acceptance criteria lives in different custom fields across Jira configurations
    const acField =
      f.customfield_10016 ??
      f.customfield_10014 ??
      f.acceptanceCriteria ??
      null;

    // Extract plain text from Atlassian Document Format if needed
    const extractText = (val) => {
      if (!val) return "";
      if (typeof val === "string") return val;
      if (val.content) {
        return val.content
          .flatMap((block) => block.content ?? [])
          .map((node) => node.text ?? "")
          .join(" ");
      }
      return JSON.stringify(val);
    };

    return {
      key: issue.key,
      project: issue.key.split("-")[0],
      type: f.issuetype?.name,
      summary: f.summary,
      status: f.status?.name,
      labels: f.labels ?? [],
      components: (f.components ?? []).map((c) => c.name),
      acceptanceCriteria: extractText(acField),
      description: extractText(f.description),
    };
  }
}
