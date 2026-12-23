<template>
  <main class="admin-moved">
    <v-card class="pa-6" max-width="500" variant="outlined">
      <h1 class="text-h5 mb-4">La administración tiene su propio espacio</h1>
      <p class="mb-5">Accede a Lurems Admin con tu cuenta administrativa. La aplicación de pacientes y psicólogos sigue siendo independiente.</p>
      <v-btn color="primary" :href="ADMIN_PORTAL_URL" block class="mb-3">Ir a Lurems Admin</v-btn>
      <v-btn variant="text" block @click="returnToLogin">Volver al ingreso</v-btn>
    </v-card>
  </main>
</template>
<script setup>
import {useRouter} from "vue-router";
import {signOut} from "firebase/auth";
import {auth} from "@/plugins/Firebase/firebase";
import {ADMIN_PORTAL_URL} from "@/utils/adminPortal";
const router=useRouter();
async function returnToLogin(){await auth.authStateReady();if(auth.currentUser)await signOut(auth);await router.replace("/login");}
</script>
<style scoped>
.admin-moved{min-height:100dvh;display:grid;place-items:center;padding:24px;}
</style>
