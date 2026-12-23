<template>
  <v-app data-user-role="admin">
    <main v-if="checking || !permitted" class="admin-auth">
      <section class="admin-login">
        <img :src="logo" alt="Lurems" class="admin-brand">
        <p class="eyebrow">LUREMS ADMIN · ACCESO INTERNO</p>
        <h1>{{ checking ? "Verificando acceso" : "Administración de Lurems" }}</h1>
        <p v-if="checking" role="status">Validando tus permisos de administrador…</p>
        <template v-else>
          <p>Solo cuentas existentes con permisos de administrador. No hay registro público.</p>
          <p v-if="error" role="alert" class="admin-error">{{ error }}</p>
          <form v-if="!authStore.currentUser" @submit.prevent="login">
            <label for="email">Correo electrónico</label><input id="email" v-model.trim="email" type="email" autocomplete="username" required>
            <label for="password">Contraseña</label><input id="password" v-model="password" type="password" autocomplete="current-password" required>
            <button type="submit" :disabled="busy">Iniciar sesión</button>
            <button type="button" class="secondary" :disabled="busy" @click="google">Continuar con Google</button>
          </form>
          <template v-else><button @click="verify">Revisar permisos</button><button class="secondary" @click="logout">Cerrar sesión</button></template>
        </template>
      </section>
    </main>
    <router-view v-else :key="approvedUid"/>
  </v-app>
</template>
<script setup>
import { computed, ref, watch, onMounted } from "vue";
import { browserSessionPersistence, setPersistence, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, signOut } from "firebase/auth";
import { doc, getDocFromServer } from "firebase/firestore";
import { auth } from "@/plugins/Firebase/firebase";
import { db } from "@/plugins/Firebase/firestore";
import { useAuthStore } from "@/store/auth";
import { useAppContextStore } from "@/store/appContext";
import { canAccessAdmin } from "./access";
import logo from "@/assets/img/lurems-logo-principal-transparent.webp";
const authStore=useAuthStore(), ctx=useAppContextStore();
const approvedUid=ref(""), checking=ref(true), error=ref(""), busy=ref(false), email=ref(""), password=ref("");
let generation=0;
const permitted=computed(()=>approvedUid.value===authStore.currentUser?.uid && ctx.loadedForUid===approvedUid.value && canAccessAdmin(authStore.currentUser,ctx.userProfile) && ctx.activeMode==="admin");
async function verify() {
  const id=++generation, user=authStore.currentUser;
  approvedUid.value="";checking.value=true;error.value="";
  try {
    if (!user) return;
    const snapshot=await getDocFromServer(doc(db,"users",user.uid));
    if (id!==generation) return;
    if (!canAccessAdmin(user,snapshot.data())) throw new Error("Access denied");
    await ctx.loadForUser(user.uid,{force:true});
    if (id!==generation || authStore.currentUser?.uid!==user.uid) return;
    if (!canAccessAdmin(user,ctx.userProfile)) throw new Error("Access denied");
    ctx.setActiveMode("admin");approvedUid.value=user.uid;
  } catch { if(id===generation) error.value="No se pudo verificar un perfil administrador activo con correo verificado. Revisa tus permisos o vuelve a intentarlo."; }
  finally {if(id===generation) checking.value=false;}
}
watch(()=>authStore.currentUser?.uid,verify);
watch(()=>ctx.userProfile,profile=>{if(approvedUid.value && !canAccessAdmin(authStore.currentUser,profile)){approvedUid.value="";error.value="Tu acceso de administrador ya no está disponible.";}});
onMounted(async()=>{try {await setPersistence(auth,browserSessionPersistence);await authStore.initAuth();await verify();}catch{checking.value=false;error.value="No se pudo iniciar el servicio de identidad."; }});
async function authenticate(action){busy.value=true;error.value="";try{await action();}catch(e){error.value=e?.code === "auth/unauthorized-domain" ? "El dominio todavía no está autorizado para Google. Usa tu acceso existente por correo." : "No se pudo iniciar sesión. Revisa tus credenciales e inténtalo nuevamente.";}finally{password.value="";busy.value=false;}}
const login=()=>authenticate(()=>signInWithEmailAndPassword(auth,email.value,password.value));
const google=()=>authenticate(()=>signInWithPopup(auth,new GoogleAuthProvider()));
async function logout(){approvedUid.value="";await signOut(auth);}
</script>
<style scoped>
.admin-auth{min-height:100dvh;display:grid;place-items:center;background:#f3f8f7;padding:24px;color:#183e3b}.admin-login{width:min(100%,460px);background:white;border:1px solid #dce7e6;border-radius:22px;padding:32px;box-shadow:0 18px 55px #183e3b10}.admin-brand{max-width:152px;margin-bottom:25px}.eyebrow{font-size:11px;font-weight:700;letter-spacing:1.2px;color:#508078}.admin-login h1{font-size:26px;line-height:1.25;margin:8px 0 14px}.admin-login p{font-size:14px;margin-bottom:18px}.admin-login label{display:block;font-size:13px;font-weight:600;margin-top:15px}.admin-login input{width:100%;border:1px solid #acc3bf;border-radius:8px;padding:12px;margin-top:5px}.admin-login button{margin-top:16px;width:100%;border-radius:8px;padding:12px;background:#215b55;color:white;font-weight:600}.admin-login button.secondary{background:white;color:#215b55;border:1px solid #acc3bf}.admin-error{color:#a12929;background:#fff3f1;border-radius:8px;padding:12px}
</style>
