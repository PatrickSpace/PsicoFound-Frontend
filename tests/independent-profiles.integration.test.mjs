import {afterEach, beforeEach, test} from "node:test";
import assert from "node:assert/strict";
import {initializeApp,deleteApp} from "firebase/app";
import {getFirestore,connectFirestoreEmulator,doc,getDoc,setDoc,terminate,setLogLevel} from "firebase/firestore";
import {adminAuth,adminFirestore} from "./helpers/admin-sdk.mjs";
import {seedPatient,httpCall} from "./helpers/patient-http.mjs";
import {password,projectId} from "./helpers/followup-fixtures.mjs";
let app, db; const clients=[]; setLogLevel("silent");
const uid="profile25-professional";
const consent={legalAccepted:true,legalVersion:"review-2026-10-06",termsUrl:"https://example.test/terms",privacyUrl:"https://example.test/privacy"};
const application={professionalName:"Profesional sintético",licenseNumber:"TEST25",country:"Perú",phone:"900000001",specialties:["Ansiedad"],approaches:["Humanista"],modalities:["Remoto"],professionalSummary:"Prueba"};
const patient={nombre:"Profesional sintético",fechaNacimiento:"1990-01-01",telefono:"900000001",pais:"Perú",zonaHoraria:"America/Lima"};
beforeEach(async()=>{
  app=await seedPatient();db=adminFirestore.getFirestore(app);
  assert.equal(app.options.projectId,"demo-lurems-followup");
  await db.doc("runtime_controls/independent_profiles").set({enabled:true});
  try {await adminAuth.getAuth(app).createUser({uid,email:uid+"@example.test",password,emailVerified:true});}
  catch(e){if(e.code!=="auth/uid-already-exists")throw e;}
});
afterEach(async()=>{for(const [a,d] of clients.splice(0)){await terminate(d);await deleteApp(a);}});
function client(id){
  const a=initializeApp({projectId,apiKey:"synthetic-only"},`profile25-${clients.length}`);
  const d=getFirestore(a);connectFirestoreEmulator(d,"127.0.0.1",8080,{mockUserToken:{sub:id,user_id:id}});
  clients.push([a,d]);return d;
}
test("independent roles, explicit second enrollment, protected Firestore identity and clinical reads, professional permissions retained",async()=>{
  const d=client(uid);
  // Direct creation would let the client self-grant patient without enrollment.
  await assert.rejects(setDoc(doc(d,"users/"+uid),{id:uid,email:uid+"@example.test",nombre:"Falso",rol:"patient",roles:["patient"]}),{code:"permission-denied"});
  await httpCall(uid,"finalizeRegistration",{...consent,intent:"psychologist"});
  const {request}=await httpCall(uid,"submitPsychologistApplication",application);
  const approval=await httpCall("review-admin","reviewPsychologistApplication",{requestId:request.id,action:"approve"});
  const user=()=>db.doc("users/"+uid).get().then(x=>x.data());
  assert.deepEqual((await user()).roles,["psychologist"]);
  assert.equal((await user()).patientOnboardingStatus,"not_requested");
  await assert.rejects(setDoc(doc(d,"users/"+uid),{roles:["psychologist","patient"]},{merge:true}),{code:"permission-denied"});
  await assert.rejects(httpCall(uid,"startProfileChatConversation",{}),{code:"permission-denied"});
  await db.doc("profiles/"+uid).set({synthetic:true});
  await db.doc("conversations/"+uid+"/messages/test").set({synthetic:true});
  await db.doc("terapias/profile25-owned").set({pacienteUid:uid,terapeutaId:"therapist-a"});
  await db.doc("terapias/profile25-assigned").set({pacienteUid:"patient-b",terapeutaId:approval.therapistId});
  for(const path of ["profiles/"+uid,"conversations/"+uid+"/messages/test","terapias/profile25-owned"]) {
    await assert.rejects(getDoc(doc(d,path)),{code:"permission-denied"});
  }
  assert.equal((await getDoc(doc(d,"terapias/profile25-assigned"))).exists(),true);
  await assert.rejects(httpCall(uid,"completePatientOnboarding",patient),{code:"failed-precondition"});
  await assert.rejects(httpCall(uid,"completePatientOnboarding",{...patient,fechaNacimiento:"2020-01-01",activatePatientProfile:true}),{code:"failed-precondition"});
  assert.deepEqual((await user()).roles,["psychologist"]);
  const result=await httpCall(uid,"completePatientOnboarding",{...patient,activatePatientProfile:true});
  assert.equal(result.nextRoute,"/encuesta");
  assert.deepEqual((await user()).roles,["psychologist","patient"]);
  assert.equal((await user()).professionalProfileId,approval.therapistId);
  for(const path of ["profiles/"+uid,"conversations/"+uid+"/messages/test","terapias/profile25-owned","terapias/profile25-assigned"]) {
    assert.equal((await getDoc(doc(d,path))).exists(),true);
  }
  assert.equal((await httpCall(uid,"getAccountAccessStatus",{})).allowed,true);
  assert.deepEqual((await db.doc("users/professional-a").get()).data().roles,["patient","psychologist"]);
});
