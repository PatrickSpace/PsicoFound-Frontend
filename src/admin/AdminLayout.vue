<template>
  <div class="admin-shell">
    <a class="admin-skip" href="#admin-content">Ir al contenido</a>
    <button v-if="mobileOpen" class="admin-overlay" aria-label="Cerrar navegación" @click="mobileOpen=false"></button>
    <aside id="admin-sidebar" class="admin-sidebar" :class="{open:mobileOpen}" aria-label="Navegación principal">
      <router-link class="admin-workspace-brand" to="/admin/operaciones">
        <img :src="logo" alt=""><span><strong>Lurems</strong><small>Admin · Gestión interna</small></span>
      </router-link>
      <button class="admin-close admin-icon-button" aria-label="Cerrar navegación" @click="mobileOpen=false"><v-icon size="21">mdi-close</v-icon></button>
      <nav class="admin-nav" aria-label="Módulos">
        <div v-for="group in groups" :key="group.label" class="admin-nav-group">
          <span class="admin-nav-caption">{{ group.label }}</span>
          <router-link v-for="item in group.items" :key="item.path" :to="item.path" class="admin-nav-link">
            <v-icon size="19">{{ item.icon }}</v-icon><span>{{item.label}}</span>
          </router-link>
        </div>
      </nav>
      <div class="admin-sidebar-bottom">
        <a class="admin-nav-link admin-external" href="https://app.lurems.lat/" target="_blank" rel="noopener noreferrer"><v-icon size="19">mdi-view-dashboard-outline</v-icon>App Lurems <v-icon size="16">mdi-chevron-right</v-icon></a>
        <div class="admin-workspace-access"><v-icon size="18">mdi-shield-check-outline</v-icon>Espacio privado</div>
      </div>
    </aside>
    <div class="admin-main">
      <header class="admin-topbar">
        <button class="admin-icon-button admin-mobile" aria-label="Abrir navegación" aria-controls="admin-sidebar" :aria-expanded="mobileOpen" @click="mobileOpen=!mobileOpen"><v-icon size="22">mdi-menu</v-icon></button>
        <div class="admin-breadcrumb"><span>Admin</span><v-icon size="15">mdi-chevron-right</v-icon><strong>{{currentLabel}}</strong></div>
        <div class="admin-top-actions">
          <span class="admin-private-badge"><i/> Acceso restringido</span>
          <div class="admin-account" @keydown.esc="accountOpen=false">
            <button class="admin-account-button" type="button" aria-controls="admin-account-menu" :aria-expanded="accountOpen" @click="accountOpen=!accountOpen">
              <span class="admin-avatar">{{initials}}</span><span class="admin-account-text"><strong>{{userName}}</strong><small>Administrador</small></span><v-icon size="15" class="admin-chevron">mdi-chevron-right</v-icon>
            </button>
            <div v-if="accountOpen" id="admin-account-menu" class="admin-account-menu"><button type="button" class="admin-button secondary" @click="logout"><v-icon size="17">mdi-logout</v-icon> Cerrar sesión</button></div>
          </div>
        </div>
      </header>
      <main id="admin-content" class="admin-content" tabindex="-1"><slot/></main>
    </div>
  </div>
</template>
<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { signOut } from "firebase/auth";
import { auth } from "@/plugins/Firebase/firebase";
import { useAuthStore } from "@/store/auth";
import { adminMenu } from "./router";
import logo from "./isotipo-negativo.png";
const authStore=useAuthStore(), route=useRoute(), mobileOpen=ref(false),accountOpen=ref(false);
const userName=computed(()=>authStore.userName);
const initials=computed(()=>userName.value.trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join("")||"AD");
const navIcons=["mdi-view-dashboard-outline","mdi-account-group-outline","mdi-account-tie-outline","mdi-file-document-check-outline","mdi-shield-account-outline","mdi-cash-multiple","mdi-cog-outline","mdi-bell-outline","mdi-file-document-edit-outline"];
const entries=adminMenu.map((item,index)=>({...item,icon:navIcons[index]}));
const groups=[{label:"GENERAL",items:entries.slice(0,1)},{label:"GESTIÓN",items:entries.slice(1,5)},{label:"FINANZAS",items:entries.slice(5,7)},{label:"CONTROL",items:entries.slice(7)}];
const currentLabel=computed(()=>entries.find(item=>item.path===route.path)?.label||"Gestión interna");
watch(()=>route.fullPath,()=>{mobileOpen.value=false;accountOpen.value=false;});
async function logout(){accountOpen.value=false;await signOut(auth);}
</script>
