<template><div class="admin-shell"><header><img :src="logo" alt="Lurems"><span class="tag">Admin</span><span class="spacer"></span><small>{{ userName }}</small><button @click="signOut(auth)">Salir</button></header>
  <div class="admin-body"><nav aria-label="Módulos de administración"><router-link v-for="item in adminMenu" :key="item.path" :to="item.path">{{item.label}}</router-link></nav><main><slot/></main></div></div></template>
<script setup>
import { computed } from "vue";
import { signOut } from "firebase/auth";
import { auth } from "@/plugins/Firebase/firebase";
import { useAuthStore } from "@/store/auth";
import { adminMenu } from "./router";
import logo from "@/assets/img/lurems-logo-principal-transparent.webp";
const authStore=useAuthStore(), userName=computed(()=>authStore.userName);
</script>
<style scoped>
.admin-shell{color:#234941;background:#f4f8f7;min-height:100dvh}.admin-shell header{display:flex;gap:14px;align-items:center;background:white;border-bottom:1px solid #d6e4e2;padding:14px 24px;position:sticky;top:0;z-index:20}.admin-shell header img{width:110px}.tag{background:#e0efec;padding:5px 10px;border-radius:5px;font-size:12px;font-weight:700}.spacer{flex:1}.admin-shell header button{color:#215b55;font-weight:600;padding:6px 10px;border:1px solid #c4dbd6;border-radius:6px}.admin-body{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:calc(100vh - 65px)}.admin-body nav{display:flex;flex-direction:column;gap:4px;padding:20px 12px;background:#fff;border-right:1px solid #d6e4e2}.admin-body nav a{color:#274a45;text-decoration:none;padding:10px 12px;border-radius:8px;font-size:14px}.admin-body nav a.router-link-active{background:#dceeea;font-weight:700}.admin-body main{padding:25px;min-width:0;max-width:1500px;width:100%;margin:auto 0;align-self:start}@media(max-width:720px){.admin-body{display:block}.admin-body nav{flex-direction:row;overflow:auto;white-space:nowrap;padding:10px;border-right:0;border-bottom:1px solid #d6e4e2}.admin-body main{padding:16px}.admin-shell header{padding:12px}.admin-shell header small{display:none}}
</style>
