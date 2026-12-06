// SPDX-License-Identifier: GPL-3.0-only
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { connectSocket } from './realtime/socket.js';
import { router } from './router.js';
import { initTheme } from './theme.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/utilities.css';

initTheme();
createApp(App).use(createPinia()).use(router).mount('#app');
connectSocket();
