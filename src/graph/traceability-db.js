import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../data");

export class TraceabilityDB {
  constructor(projectId) {
    if (!projectId) throw new Error("TraceabilityDB requires a projectId");
    // Each project gets its own SQLite file under data/
    const dbPath = path.join(DB_DIR, `traceability_${projectId}.db`);
    mkdirSync(DB_DIR, { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this._init();
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS requirements (
        id TEXT PRIMARY KEY,
        title TEXT,
        url TEXT,
        body TEXT
      );

      CREATE TABLE IF NOT EXISTS stories (
        key TEXT PRIMARY KEY,
        summary TEXT,
        type TEXT,
        status TEXT,
        labels TEXT,
        components TEXT,
        acceptance_criteria TEXT
      );

      CREATE TABLE IF NOT EXISTS test_cases (
        key TEXT PRIMARY KEY,
        summary TEXT,
        story_key TEXT,
        code_module TEXT,
        suite_id TEXT,
        suite_name TEXT,
        automation_status TEXT,
        priority TEXT,
        tags TEXT,
        last_run_status TEXT,
        last_run_at TEXT
      );

      CREATE TABLE IF NOT EXISTS test_story_links (
        test_key TEXT,
        story_key TEXT,
        PRIMARY KEY (test_key, story_key)
      );

      CREATE TABLE IF NOT EXISTS code_modules (
        file_path TEXT PRIMARY KEY,
        line_pct REAL,
        branch_pct REAL,
        function_pct REAL,
        covered INTEGER
      );

      CREATE TABLE IF NOT EXISTS req_story_links (
        req_id TEXT,
        story_key TEXT,
        match_type TEXT,
        similarity REAL,
        PRIMARY KEY (req_id, story_key)
      );

      CREATE TABLE IF NOT EXISTS test_module_links (
        test_key TEXT,
        file_path TEXT,
        PRIMARY KEY (test_key, file_path)
      );
    `);
  }

  upsertRequirement({ id, title, url, body }) {
    this.db.prepare(`INSERT OR REPLACE INTO requirements VALUES (?, ?, ?, ?)`).run(id, title, url, body);
  }

  upsertStory(story) {
    this.db.prepare(`INSERT OR REPLACE INTO stories VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      story.key,
      story.summary,
      story.type,
      story.status,
      JSON.stringify(story.labels),
      JSON.stringify(story.components),
      story.acceptanceCriteria ?? null,
    );
  }

  upsertTestCase(tc) {
    this.db.prepare(`
      INSERT OR REPLACE INTO test_cases
        (key, summary, story_key, suite_id, suite_name, automation_status, priority, tags)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tc.key ?? tc.id,
      tc.summary ?? tc.title,
      tc.storyKey ?? null,
      tc.suiteId ?? null,
      tc.suiteName ?? null,
      tc.automationStatus ?? null,
      tc.priority ?? null,
      JSON.stringify(tc.tags ?? []),
    );
  }

  linkTestToStory(testKey, storyKey) {
    this.db.prepare(`INSERT OR IGNORE INTO test_story_links VALUES (?, ?)`).run(testKey, storyKey);
  }

  updateTestCaseRunStatus(testKey, status, executedAt) {
    this.db.prepare(`UPDATE test_cases SET last_run_status = ?, last_run_at = ? WHERE key = ?`).run(status, executedAt, testKey);
  }

  upsertCodeModule(mod) {
    this.db.prepare(`INSERT OR REPLACE INTO code_modules VALUES (?, ?, ?, ?, ?)`).run(
      mod.filePath,
      mod.lines?.pct ?? 0,
      mod.branches?.pct ?? 0,
      mod.functions?.pct ?? 0,
      mod.covered ? 1 : 0,
    );
  }

  linkReqToStory(reqId, storyKey, matchType, similarity = 1.0) {
    this.db.prepare(`INSERT OR REPLACE INTO req_story_links VALUES (?, ?, ?, ?)`).run(reqId, storyKey, matchType, similarity);
  }

  linkTestToModule(testKey, filePath) {
    this.db.prepare(`INSERT OR REPLACE INTO test_module_links VALUES (?, ?)`).run(testKey, filePath);
  }

  getOrphanRequirements() {
    return this.db.prepare(`
      SELECT r.* FROM requirements r
      LEFT JOIN req_story_links l ON r.id = l.req_id
      WHERE l.req_id IS NULL
    `).all();
  }

  getOrphanStories() {
    return this.db.prepare(`
      SELECT s.* FROM stories s
      LEFT JOIN test_story_links tsl ON s.key = tsl.story_key
      WHERE tsl.story_key IS NULL
    `).all();
  }

  getTestCoverageByStory(storyKey) {
    return this.db.prepare(`
      SELECT tc.key, tc.summary, tc.automation_status, tc.priority,
             tc.last_run_status, tc.last_run_at, tc.suite_name
      FROM test_cases tc
      JOIN test_story_links tsl ON tc.key = tsl.test_key
      WHERE tsl.story_key = ?
    `).all(storyKey);
  }

  getCoverageSummaryByAutomation() {
    return this.db.prepare(`
      SELECT
        automation_status,
        COUNT(*) as total,
        SUM(CASE WHEN last_run_status = 'passed' THEN 1 ELSE 0 END) as passed,
        SUM(CASE WHEN last_run_status = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN last_run_status IS NULL OR last_run_status = 'untested' THEN 1 ELSE 0 END) as untested
      FROM test_cases
      GROUP BY automation_status
    `).all();
  }

  getUncoveredModules() {
    return this.db.prepare(`SELECT * FROM code_modules WHERE covered = 0 ORDER BY line_pct ASC`).all();
  }

  getFullTraceability() {
    return this.db.prepare(`
      SELECT
        r.title AS requirement,
        r.url AS req_url,
        rsl.match_type,
        s.key AS story_key,
        s.summary AS story_summary,
        s.status AS story_status,
        tc.key AS test_key,
        tc.summary AS test_summary,
        cm.file_path,
        cm.line_pct,
        cm.covered
      FROM requirements r
      LEFT JOIN req_story_links rsl ON r.id = rsl.req_id
      LEFT JOIN stories s ON rsl.story_key = s.key
      LEFT JOIN test_cases tc ON s.key = tc.story_key
      LEFT JOIN test_module_links tml ON tc.key = tml.test_key
      LEFT JOIN code_modules cm ON tml.file_path = cm.file_path
    `).all();
  }
}
