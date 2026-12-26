const {localClosureExpiry23Enabled} =
  require("../src/appointments/closure23Gate");
const {runClosureExpiry23QA} = require("../src/appointments/closure23Expiry");
const {runLocalQa, reportQaFailure} = require("./run-local-qa");

let cursor;
runLocalQa(localClosureExpiry23Enabled, async (app) => {
  const {nextCursor, ...report} = await runClosureExpiry23QA(app, {cursor});
  cursor = nextCursor;
  return report;
}).catch(reportQaFailure);
