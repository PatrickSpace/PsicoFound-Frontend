<template>
  <v-app class="lurems-admin" data-user-role="admin">
    <main v-if="checking || !permitted" class="admin-auth">
      <section class="admin-login-brand" aria-label="Lurems Admin">
        <div class="admin-login-brand-content"><img :src="logo" alt="" width="77" height="77"><p class="admin-login-brand-name">Lurems</p><p>Administración interna</p></div>
      </section>
      <section class="admin-login-content">
        <div class="admin-login">
          <span class="admin-login-icon"><v-icon size="26">mdi-lock-outline</v-icon></span>
          <h1>{{ checking ? "Verificando acceso" : "Administración de Lurems" }}</h1>
          <p v-if="checking" role="status">Validando tus permisos de administrador…</p>
          <template v-else>
            <p>Solo cuentas existentes con permisos de administrador. No hay registro público.</p>
            <p v-if="error" role="alert" class="admin-error">{{ error }}</p>
            <form v-if="!authStore.currentUser" @submit.prevent="login">
              <button type="button" class="admin-button primary google" :disabled="busy" @click="google"><span class="admin-google-mark">G</span> Continuar con Google <v-icon size="18">mdi-chevron-right</v-icon></button>
              <div class="admin-login-divider"><span>o accede con tu correo</span></div>
              <label for="email">Correo electrónico</label><input id="email" v-model.trim="email" type="email" autocomplete="username" required>
              <label for="password">Contraseña</label><input id="password" v-model="password" type="password" autocomplete="current-password" required>
              <button type="submit" class="admin-button secondary" :disabled="busy">Iniciar sesión</button>
            </form>
            <template v-else><button class="admin-button primary" @click="verify">Revisar permisos</button><button class="admin-button secondary" @click="logout">Cerrar sesión</button></template>
            <small class="admin-login-access"><v-icon size="17">mdi-shield-check-outline</v-icon>Acceso exclusivo para administradores</small>
          </template>
        </div>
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
import logo from "./isotipo-negativo.png";
import { formatDiagnostic } from "./diagnostics";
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
    if (!canAccessAdmin(user,snapshot.data())) throw Object.assign(new Error("Access denied"),{code:"admin/access-denied"});
    await ctx.loadForUser(user.uid,{force:true});
    if (id!==generation || authStore.currentUser?.uid!==user.uid) return;
    if (!canAccessAdmin(user,ctx.userProfile)) throw Object.assign(new Error("Access denied"),{code:"admin/access-denied"});
    ctx.setActiveMode("admin");approvedUid.value=user.uid;
  } catch (cause) { if(id===generation) error.value=formatDiagnostic(cause,"admin.verifyAccess","No se pudo verificar un perfil administrador activo con correo verificado. Revisa tus permisos o vuelve a intentarlo."); }
  finally {if(id===generation) checking.value=false;}
}
watch(()=>authStore.currentUser?.uid,verify);
watch(()=>ctx.userProfile,profile=>{if(approvedUid.value && !canAccessAdmin(authStore.currentUser,profile)){approvedUid.value="";error.value=formatDiagnostic({code:"admin/access-revoked"},"admin.verifyAccess","Tu acceso de administrador ya no está disponible.");}});
onMounted(async()=>{try {await setPersistence(auth,browserSessionPersistence);await authStore.initAuth();await verify();}catch(cause){checking.value=false;error.value=formatDiagnostic(cause,"auth.initialize","No se pudo iniciar el servicio de identidad."); }});
async function authenticate(action,operation){busy.value=true;error.value="";try{await action();}catch(e){error.value=formatDiagnostic(e,operation,e?.code === "auth/unauthorized-domain" ? "El dominio todavía no está autorizado para Google. Usa tu acceso existente por correo." : "No se pudo iniciar sesión. Revisa tus credenciales e inténtalo nuevamente.");}finally{password.value="";busy.value=false;}}
const login=()=>authenticate(()=>signInWithEmailAndPassword(auth,email.value,password.value),"auth.signInWithEmailAndPassword");
const google=()=>authenticate(()=>signInWithPopup(auth,new GoogleAuthProvider()),"auth.signInWithGoogle");
async function logout(){approvedUid.value="";await signOut(auth);}
</script>
