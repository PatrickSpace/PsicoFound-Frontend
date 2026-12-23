import {test} from "node:test";
import assert from "node:assert/strict";
import {shouldRouteToAdmin,ADMIN_PORTAL_URL,ADMIN_MOVED_PATH} from "../../src/utils/adminPortal.js";
test("admin-only accounts use the independent admin portal",()=>{
 assert.equal(shouldRouteToAdmin({roles:["admin"]}),true);
 assert.equal(shouldRouteToAdmin({rol:"psicofound-admin"}),true);
 assert.equal(shouldRouteToAdmin({roles:["admin","patient"]}),false);
 assert.equal(shouldRouteToAdmin({roles:["admin","psychologist"]}),false);
 assert.equal(shouldRouteToAdmin({roles:["patient"]}),false);
 assert.equal(shouldRouteToAdmin(null),false);
 assert.equal(ADMIN_PORTAL_URL,"https://lurems-admin.web.app");
 assert.equal(ADMIN_MOVED_PATH,"/administracion");
});
