// SPDX-License-Identifier: AGPL-3.0-only
// Lets `tsc` check the plain .js files that import .vue and .css modules (Vite handles both).
declare module '*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent;
  export default component;
}
declare module '*.css';
