import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('the service list displays long descriptions in full without a tooltip', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  await vite.ssrLoadModule('/src/i18n/index.ts');
  const { ServicesTable } = await vite.ssrLoadModule('/src/pages/services/ServicesTable.tsx');
  const description = 'Scheduled reports, background imports, data exports and archival storage';
  const markup = renderToStaticMarkup(
    createElement(ServicesTable, {
      services: [{ uuid: 'sample', name: 'Example', type: 'vps', description }],
      selectedUuids: new Set(),
      accountOf: () => undefined,
      projectOf: () => undefined,
      serviceTypeLabel: () => 'Server',
      periodLabel: () => 'Monthly',
    }),
  );
  assert.ok(markup.includes(description));
});
