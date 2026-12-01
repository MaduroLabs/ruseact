import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryRoot = mkdtempSync(path.join(tmpdir(), "ruseact-public-api-types-"));

try {
  writeFileSync(path.join(temporaryRoot, "fixture.ts"), `
import { type ReactiveCore, type ReactiveRuntime } from "ruseact";
import {
  createRoot,
  type AutomaticRendererRoot,
  type ExecutionReport,
  type RendererResult,
  type RendererRoot,
  type RootOptions,
} from "ruseact-dom";

declare const container: Element;
declare const legacyRuntime: ReactiveCore;
declare const automaticRuntime: ReactiveRuntime;

const manual: RendererResult<RendererRoot> = createRoot(container, legacyRuntime);
const explicitManual: RendererResult<RendererRoot> = createRoot(container, legacyRuntime, { execution: "manual" });
const explicitUndefined: RendererResult<RendererRoot> = createRoot(container, legacyRuntime, undefined);
const options: RootOptions = {
  execution: "automatic",
  onExecutionReport(report: ExecutionReport) {
    const status = report.executionStatus;
    void status;
  },
};
const automatic: RendererResult<AutomaticRendererRoot> = createRoot(container, automaticRuntime, {
  execution: "automatic",
  onExecutionReport: options.onExecutionReport,
});
const unionOptions: RootOptions = Math.random() > 0.5
  ? { execution: "manual" }
  : { execution: "automatic" };
const unionRoot: RendererResult<RendererRoot | AutomaticRendererRoot> = createRoot(container, automaticRuntime, unionOptions);
if (automatic.ok) {
  const status = automatic.value.executionStatus;
  automatic.value.resume();
  void status;
}
void manual;
void explicitManual;
void explicitUndefined;
void unionRoot;

// @ts-expect-error automatic mode requires the notification-capable runtime type.
createRoot(container, legacyRuntime, { execution: "automatic" });
// @ts-expect-error execution mode is a closed public option.
const invalidOptions: RootOptions = { execution: "invalid" };
void invalidOptions;
`);
  writeFileSync(path.join(temporaryRoot, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      baseUrl: repositoryRoot,
      paths: {
        ruseact: ["packages/ruseact/src/index.ts"],
        "ruseact-dom": ["packages/ruseact-dom/src/index.ts"],
      },
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    },
    include: ["fixture.ts"],
  }, null, 2));
  execFileSync(path.join(repositoryRoot, "node_modules", ".bin", "tsc"), ["--project", "tsconfig.json"], {
    cwd: temporaryRoot,
    stdio: "inherit",
  });
  console.log("public root API TypeScript contract passed");
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
