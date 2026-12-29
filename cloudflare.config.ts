import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'hao-admin',
    compatibilityDate: '2026-12-29',
    domains: ['admin.zhihaol.eu.org'],
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none'
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true
      }
    }
  }
});
