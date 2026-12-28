const {localClosureExpiry23Enabled} =
  require("../src/appointments/closure23Gate");
const {runClosureExpiry23QA} = require("../src/appointments/closure23Expiry");
const {runLocalQa, reportQaFailure} = require("./run-local-qa");

const cursorArgument = process.argv.find((arg) => arg.startsWith("--cursor="));
let cursor = cursorArgument ? JSON.parse(cursorArgument.slice(9)) : undefined;
runLocalQa(localClosureExpiry23Enabled, async (app) => {
  const report = await runClosureExpiry23QA(app, {cursor});
  cursor = report.nextCursor;
  return report;
}).catch(reportQaFailure);
