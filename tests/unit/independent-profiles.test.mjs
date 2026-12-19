import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {computed,reactive,ref} from "vue";
import {getUserRoles,APP_ROLES} from "../../src/utils/roles.js";

test("marked identity roles are authoritative, including role-less signup",()=>{
  assert.deepEqual(getUserRoles({independentProfiles:true,roles:[],rol:"patient"},{defaultPatient:true}),[]);
  assert.deepEqual(getUserRoles({independentProfiles:true,roles:["psychologist"],rol:"patient"},{defaultPatient:true}),["psychologist"]);
  assert.deepEqual(getUserRoles({roles:[],rol:"patient"},{defaultPatient:true}),["patient"]);
});
test("configuration offers activation instead of patient mode; fulfilled dual role appears after personal onboarding",()=>{
  const source=fs.readFileSync(new URL("../../src/store/appContext.js",import.meta.url),"utf8")
    .replace(/^import .*\n/gm,"").replace("export const","const");
  const store=new Function("computed","ref","defineStore","localStorage","APP_ROLES","getUserRoles",source+"\nreturn useAppContextStore")(
    computed,ref,(_key,setup)=>setup(),{getItem:()=>"patient",setItem(){}},APP_ROLES,getUserRoles);
  store.userProfile.value={independentProfiles:true,registrationIntent:"psychologist",professionalAccessStatus:"approved",roles:["psychologist"],patientOnboardingStatus:"not_requested"};
  store.therapistProfile.value={id:"professional",activo:true};
  assert.equal(store.hasPatientAccess.value,false);
  assert.equal(store.canActivatePatientProfile.value,true);
  store.setActiveMode("patient");
  assert.equal(store.activeMode.value,"psychologist");
  assert.deepEqual(store.availableModes.value.map(x=>x.value),["psychologist"]);
  store.userProfile.value={...store.userProfile.value,roles:["psychologist","patient"],patientOnboardingStatus:"complete"};
  assert.equal(store.hasPatientAccess.value,true);
  assert.equal(store.canActivatePatientProfile.value,false);
  store.setActiveMode("patient");
  assert.equal(store.activeMode.value,"patient");
  assert.deepEqual(store.availableModes.value.map(x=>x.value),["patient","psychologist"]);
});

test("patient form prefills personal data, requires explicit voluntary choice and follows normal survey on success",async()=>{
  const src=fs.readFileSync(new URL("../../src/views/onboarding/PatientOnboardingView.vue",import.meta.url),"utf8");
  const setup=src.split("<script setup>")[1].split("</script>")[0].replace(/^import\s+[\s\S]*?\bfrom\s+"[^"]+";\s*/gm,"");
  const user={uid:"person",displayName:"Fallback",email:"person@example.test"};
  const auth={currentUser:user};
  let init;
  const submitted=[];
  const appContext={canActivatePatientProfile:true,hasPsychologistAccess:true,loadForUser:async()=>{},setActiveMode:m=>submitted.push(m)};
  const data=new Function("computed","reactive","ref","onBeforeUnmount","onAuthStateChanged","auth","useRoute","useRouter","useAppContextStore","completePatientOnboarding","getUserById","getAccountAccessStatus","agendaDate","ageOnDate",setup+"\nreturn {form,confirmed,valid,submit,activation}")(
    computed,reactive,ref,()=>{},(_a,callback)=>{init=callback;return()=>{}},auth,()=>({query:{activation:"patient"}}),()=>({replace:async path=>submitted.push(path)}),()=>appContext,async payload=>{submitted.push(payload);return {nextRoute:"/encuesta"}},async()=>({nombre:"Nombre profesional",telefono:"900000001",pais:"Perú"}),async()=>({eligibility:{minimumAge:18}}),()=> "2026-12-17",()=>35);
  await init(user);
  assert.equal(data.form.nombre,"Nombre profesional");
  assert.equal(data.form.telefono,"900000001");
  assert.equal(data.form.fechaNacimiento,"");
  data.valid.value=true;
  data.form.fechaNacimiento="1990-01-01";
  await data.submit();
  assert.deepEqual(submitted,[]);
  data.confirmed.value=true;
  await data.submit();
  assert.equal(submitted[0].activatePatientProfile,true);
  assert.equal(submitted[0].nombre,"Nombre profesional");
  assert.deepEqual(submitted.slice(1),["patient","/encuesta"]);
});
