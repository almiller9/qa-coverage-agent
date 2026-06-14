import axios from "axios";

export class TestmuConnector {
  constructor(projectId) {
    const username = process.env.TESTMU_USERNAME;
    const token = process.env.TESTMU_API_TOKEN;
    const basicAuth = Buffer.from(`${username}:${token}`).toString("base64");

    this.client = axios.create({
      baseURL: "https://test-manager-api.lambdatest.com/api/v1",
      headers: {
        Authorization: `Basic ${basicAuth}`,
        "Content-Type": "application/json",
      },
    });
    // Accept explicit project ID, fall back to env var
    this.projectId = projectId ?? process.env.TESTMU_PROJECT_ID;
  }

  // ── Projects ─────────────────────────────────────────────────────────────

  async listProjects() {
    const all = [];
    let page = 1;
    while (true) {
      const res = await this.client.get("/projects", { params: { page, limit: 20 } });
      const batch = res.data.data ?? res.data;
      all.push(...batch);
      const { last_page } = res.data.pagination ?? {};
      if (!last_page || page >= last_page) break;
      page++;
    }
    return all.map((p) => ({
      id: p.project_id,
      name: p.name,
      description: p.description,
      testCaseCount: p.test_case_count ?? 0,
      status: p.status,
      isHidden: p.is_hidden ?? false,
    }));
  }

  // ── Folders ───────────────────────────────────────────────────────────────
  // TestMu API folder paths vary by account/plan — try known variants gracefully.

  async listFolders() {
    const candidates = [
      `/projects/${this.projectId}/folders`,
      `/projects/${this.projectId}/test-suites`,
      `/projects/${this.projectId}/suites`,
    ];
    for (const url of candidates) {
      try {
        const res = await this.client.get(url);
        return (res.data.data ?? res.data).map(this._normalizeFolder);
      } catch (err) {
        if (err.response?.status !== 404) throw err;
      }
    }
    return []; // folders not available on this account/plan
  }

  // ── Test Cases ────────────────────────────────────────────────────────────

  async listTestCases({ folderId, page = 1, limit = 100 } = {}) {
    const params = { page, limit };
    const url = folderId
      ? `/projects/${this.projectId}/folders/${folderId}/test-cases`
      : `/projects/${this.projectId}/test-cases`;

    const res = await this.client.get(url, { params });
    const items = res.data.data ?? res.data;
    return (Array.isArray(items) ? items : []).map(this._normalizeTestCase);
  }

  async getAllTestCases() {
    const all = [];
    let page = 1;
    while (true) {
      const batch = await this.listTestCases({ page, limit: 100 });
      if (batch.length === 0) break;
      all.push(...batch);
      if (batch.length < 100) break;
      page++;
    }
    return all;
  }

  async getTestCase(testCaseId) {
    const res = await this.client.get(`/projects/${this.projectId}/test-cases/${testCaseId}`);
    return this._normalizeTestCase(res.data.data ?? res.data);
  }

  // ── Test Builds / Runs ────────────────────────────────────────────────────

  async listBuilds() {
    const candidates = [
      `/projects/${this.projectId}/builds`,
      `/projects/${this.projectId}/test-runs`,
      `/projects/${this.projectId}/runs`,
    ];
    for (const url of candidates) {
      try {
        const res = await this.client.get(url);
        return (res.data.data ?? res.data).map(this._normalizeBuild);
      } catch (err) {
        if (err.response?.status !== 404) throw err;
      }
    }
    return []; // run history not available on this account/plan
  }

  async getBuildResults(buildId) {
    const candidates = [
      `/projects/${this.projectId}/builds/${buildId}/test-cases`,
      `/projects/${this.projectId}/test-runs/${buildId}/results`,
      `/projects/${this.projectId}/runs/${buildId}/results`,
    ];
    for (const url of candidates) {
      try {
        const res = await this.client.get(url);
        return (res.data.data ?? res.data).map((r) => ({
          testCaseId: r.test_case_id,
          testCaseName: r.title ?? r.name,
          status: r.status,
          executedAt: r.updated_at ?? r.executed_at,
          assignee: r.assignee?.name,
        }));
      } catch (err) {
        if (err.response?.status !== 404) throw err;
      }
    }
    return [];
  }

  // ── Jira Integration ──────────────────────────────────────────────────────

  async getTestCasesForJiraIssue(jiraKey) {
    try {
      const res = await this.client.get(`/projects/${this.projectId}/test-cases`, {
        params: { jira_issue_key: jiraKey },
      });
      return (res.data.data ?? res.data).map(this._normalizeTestCase);
    } catch {
      // Fallback: fetch all and filter locally
      const all = await this.getAllTestCases();
      return all.filter((tc) => tc.jiraLinks?.includes(jiraKey));
    }
  }

  // ── Normalizers ───────────────────────────────────────────────────────────

  _normalizeTestCase(tc) {
    return {
      id: tc.test_case_id ?? tc.id,
      internalId: tc.internal_id,           // e.g. "TC-5561"
      title: tc.title ?? tc.name,
      folderId: tc.folder_id ?? tc.folderId ?? null,
      status: tc.status,
      priority: tc.priority,
      type: tc.type ?? tc.test_type ?? null,
      automationStatus: tc.automation_status ?? null, // "Not Automated" | "Automated"
      steps: (tc.steps ?? []).map((s) => s.description ?? s.step ?? s),
      jiraLinks: (tc.jira_issues ?? tc.linked_issues ?? []).map((j) => j.key ?? j),
      tags: (tc.tags ?? []).map((t) => t.name ?? t),
      createdAt: tc.created_at ?? tc.createdAt,
      updatedAt: tc.updated_at ?? tc.updatedAt,
    };
  }

  _normalizeFolder(f) {
    return {
      id: f.folder_id ?? f.id,
      name: f.name ?? f.title,
      parentId: f.parent_id ?? f.parentId ?? null,
      testCaseCount: f.test_case_count ?? f.count ?? 0,
    };
  }

  _normalizeBuild(b) {
    return {
      id: b.build_id ?? b.id,
      name: b.name ?? b.title,
      status: b.status,
      createdAt: b.created_at ?? b.createdAt,
      totalCases: b.total ?? b.total_cases ?? 0,
      passed: b.passed ?? 0,
      failed: b.failed ?? 0,
      skipped: b.skipped ?? 0,
      untested: b.untested ?? 0,
    };
  }
}
