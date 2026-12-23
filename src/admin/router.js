import { createRouter, createWebHistory } from "vue-router";
export const adminMenu = [
  { path: "/admin/operaciones", label: "Centro de operaciones", component: () => import("@/views/admin/OperationsCenterView.vue") },
  { path: "/admin/usuarios", label: "Usuarios y permisos", component: () => import("@/views/admin/UsersAdminView.vue") },
  { path: "/psicologos", label: "Psicólogos", component: () => import("@/views/PsicologosView.vue") },
  { path: "/admin/solicitudes-psicologos", label: "Solicitudes profesionales", component: () => import("@/views/admin/PsychologistRequestsView.vue") },
  { path: "/admin/soporte", label: "Soporte y privacidad", component: () => import("@/views/admin/SupportRequestsView.vue") },
  { path: "/admin/conciliacion", label: "Pagos y devoluciones", component: () => import("@/views/admin/PaymentOperationsView.vue") },
  { path: "/admin/cobros", label: "Tarifas y cobros", component: () => import("@/views/admin/PaymentRatesView.vue") },
  { path: "/admin/alertas", label: "Alertas operativas", component: () => import("@/views/admin/OperationalAlertsView.vue") },
  { path: "/admin/documentos-legales", label: "Documentos legales", component: () => import("@/views/admin/LegalDocumentsView.vue") },
];
export default createRouter({history: createWebHistory(), routes: [
  ...adminMenu.map(({path,component}) => ({path,component})),
  {path:"/privacidad",meta:{legalKind:"privacy"},component:()=>import("@/views/legal/PublicLegalView.vue")},
  {path:"/terminos",meta:{legalKind:"terms"},component:()=>import("@/views/legal/PublicLegalView.vue")},
  {path:"/",redirect:"/admin/operaciones"},
  {path:"/:pathMatch(.*)*",redirect:"/admin/operaciones"},
]});
