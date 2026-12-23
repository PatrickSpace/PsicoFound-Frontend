import {test} from "node:test";
import assert from "node:assert/strict";
import {formatDiagnostic,diagnosticError} from "../../src/admin/diagnostics.js";
test("administrators see operation, error code and server reference without sensitive payload",()=>{
 const error={code:"functions/internal",message:"secret@example.com password=123",details:{correlationId:"72194970-5b2b-4f2e-990e-e4c49f205b73",token:"secret"},status:500};
 const result=formatDiagnostic(error,"getAdministrativeAccountRequests");
 for(const expected of ["functions/internal","getAdministrativeAccountRequests","72194970-5b2b-4f2e-990e-e4c49f205b73","HTTP: 500"])assert.ok(result.includes(expected));
 assert.ok(!result.includes("secret")&&!result.includes("password"));
 assert.equal(diagnosticError(error,"getAdministrativeAccountRequests").message,result);
});
test("unknown and malformed metadata fail safely",()=>{
 const result=formatDiagnostic({code:"secret token",details:{correlationId:"bad-token"}},"invalid operation");
 assert.match(result,/Operación: admin · Código: unknown/); assert.ok(!result.includes("token"));
});
