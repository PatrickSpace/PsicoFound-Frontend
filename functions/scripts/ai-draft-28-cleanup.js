const {
  localAiDraftCleanup28Enabled, runAiDraftCleanup28QA,
} = require("../src/therapy/aiDraftCleanup28");
const {runLocalQa, reportQaFailure} = require("./run-local-qa");

let cursor;
runLocalQa(localAiDraftCleanup28Enabled, async (app) => {
  const page = await runAiDraftCleanup28QA(app, {cursor});
  cursor = page.nextCursor ?? undefined;
  // The scan cursor is internal and identifies a therapy. Never log it.
  return {scanned: page.scanned, archived: page.archived,
    more: Boolean(cursor)};
}).catch(reportQaFailure);
