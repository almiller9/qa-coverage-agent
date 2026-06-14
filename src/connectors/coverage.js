import fs from "fs";

export class CoverageConnector {
  constructor() {
    this.reportPath = process.env.COVERAGE_REPORT_PATH;
    this.type = process.env.COVERAGE_TYPE ?? "jest";
  }

  load() {
    if (!fs.existsSync(this.reportPath)) {
      throw new Error(`Coverage report not found at ${this.reportPath}. Run your test suite with coverage first.`);
    }
    const raw = JSON.parse(fs.readFileSync(this.reportPath, "utf8"));
    return this.type === "jest" ? this._parseJest(raw) : this._parseJaCoCo(raw);
  }

  _parseJest(raw) {
    const modules = [];
    for (const [filePath, stats] of Object.entries(raw)) {
      if (filePath === "total") continue;
      modules.push({
        filePath,
        lines: stats.lines,
        statements: stats.statements,
        functions: stats.functions,
        branches: stats.branches,
        covered: stats.lines.pct >= 80,
      });
    }
    return modules;
  }

  _parseJaCoCo(raw) {
    // Expects jacoco-summary JSON produced by jacoco-to-cobertura or similar
    return (raw.packages ?? []).flatMap((pkg) =>
      (pkg.classes ?? []).map((cls) => ({
        filePath: `${pkg.name}/${cls.name}`,
        lines: cls.line ?? { pct: 0 },
        statements: cls.instruction ?? { pct: 0 },
        functions: cls.method ?? { pct: 0 },
        branches: cls.branch ?? { pct: 0 },
        covered: (cls.line?.pct ?? 0) >= 80,
      }))
    );
  }
}
