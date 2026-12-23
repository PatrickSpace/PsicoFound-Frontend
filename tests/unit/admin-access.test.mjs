import { test } from "node:test";
import assert from "node:assert/strict";
import {canAccessAdmin} from "../../src/admin/access.js";
const user={uid:"admin-test",emailVerified:true};
test("admin requires verified identity and explicit role",()=>{
 assert.equal(canAccessAdmin(user,{roles:["admin"],accountStatus:"active"}),true);
 assert.equal(canAccessAdmin(user,{roles:["patient","psychologist"]}),false);
 assert.equal(canAccessAdmin(user,null),false);
 assert.equal(canAccessAdmin(null,{roles:["admin"]}),false);
 assert.equal(canAccessAdmin({...user,emailVerified:false},{roles:["admin"]}),false);
 assert.equal(canAccessAdmin(user,{roles:["admin"],accountStatus:"suspended"}),false);
});
