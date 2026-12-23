"use strict";
const {spawnSync} = require("node:child_process");
const manifest = require("../admin-codebase-migration.json");

function assertMigrated(inventory) {
  if (!Array.isArray(inventory)) throw Error("Invalid Firebase function inventory");
  const missing = manifest.functions.filter((id) => !inventory.some((fn) =>
    fn.id === id && fn.region === manifest.region &&
    fn.codebase === manifest.codebase && fn.platform === "gcfv2"));
  if (missing.length) throw Error("Admin migration not complete. Deploy the Admin codebase first; default deploy blocked to protect: " + missing.join(", "));
}
module.exports = {assertMigrated};
if (require.main === module) {
  const project = process.env.PROJECT_ID || process.env.GCLOUD_PROJECT;
  if (!project) throw Error("Firebase project unknown; default deployment blocked.");
  if (project === manifest.project) {
    const result = spawnSync("firebase", ["functions:list", "--project", project, "--json"], {encoding: "utf8", maxBuffer: 16 * 1024 * 1024});
    if (result.status !== 0) throw Error("Cannot verify Admin ownership; default deployment blocked.");
    let inventory;
    try { inventory = JSON.parse(result.stdout); } catch { throw Error("Cannot parse Firebase inventory; default deploy blocked."); }
    if (inventory.status !== "success") throw Error("Firebase inventory failed; default deploy blocked.");
    assertMigrated(inventory.result);
    console.log("Admin codebase ownership verified.");
  }
}
