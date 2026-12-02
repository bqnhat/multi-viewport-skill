# example-shop (sample project file)

A made-up project that shows the shape of a project file. Copy it to
`references/projects/<your-repo>.md` and replace every value.

## App

| App | Directory | Viewer |
|---|---|---|
| Web (Vue 3 + Vuetify + Vite) | `web` | yes |

Dev server on port 5173. The API runs on `http://localhost:8080` under `/api/`. Login page `/login`.

## Hook

Reads are named `get-*` / `search-*`; every other POST is a write and is blocked.

```bash
node ~/.claude/skills/multi-viewport/scripts/viewer-host.mjs web --hook ~/.claude/skills/multi-viewport/scripts/write-block-hook.js
```

## Config

```js
({
  label: 'example-shop (5173)',
  initial: { view: 'grid', size: '375x667', frame: 'bars', page: 'Home' },
  ready: '.main-content > *',
  loginPath: '/login',
  pages: [
    { name: 'Home', path: '/home' },
    { name: 'Cart', path: '/cart' },
    { name: 'Orders', path: '/orders', tab: 'History' },
  ],
  scenarios: [
    {
      name: 'Checkout dialog',
      run: async (c) => {
        const open = c.find('button', { text: 'Checkout' });
        if (!open) return 'no checkout button at this size';
        await c.click(open);
        return 'dialog open';
      },
    },
  ],
  hookConfig: { allow: [/(^|\/)(get|search)-[\w-]+$/, /(^|\/)login$/] },
})
```

## Headless config

```js
const path = require('path');
module.exports = {
  baseUrl: 'http://localhost:4173',
  staticDir: path.join(__dirname, 'web/dist'),
  apiOrigin: 'http://localhost:8080',
  ready: '.main-content > *',
  loginPath: '/login',
  storageState: process.env.EXAMPLE_STORAGE_STATE,
  playwright: () => require('playwright'),
  cases: [
    { name: 'checkout', path: '/cart', steps: [['click', 'button.checkout']] },
    { name: 'filters', path: '/orders', steps: [['click', '.filter-toggle']] },
  ],
};
```
