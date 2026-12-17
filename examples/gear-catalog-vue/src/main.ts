import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import CatalogView from './views/CatalogView.vue';
import SavedSelectionsView from './views/SavedSelectionsView.vue';
import './style.css';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: CatalogView },
    { path: '/selections/:id', component: SavedSelectionsView, props: true },
  ],
});

createApp(App).use(router).mount('#app');
