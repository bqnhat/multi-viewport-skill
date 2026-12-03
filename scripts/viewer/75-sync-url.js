  const hrefOf = (w) => w.location.pathname + w.location.search + w.location.hash;
  const routerOf = (d) => {
    const root = d.querySelector('#app');
    return root?.__vue_app__?.config?.globalProperties?.$router ?? root?.__vue__?.$router ?? null;
  };
  const followUrl = (leader) => {
    setTimeout(() => {
      for (const cell of followers(leader)) {
        queueOn(cell, async () => {
          await sleep(150);
          if (!hookOn(leader) || !hookOn(cell) || !sel.sync.url || (sync.actor !== leader && sync.owner !== leader)) return;
          const lw = leader.frame.contentWindow;
          const href = hrefOf(lw);
          if (cfg.loginPath && lw.location.pathname === cfg.loginPath) return;
          const w = cell.frame.contentWindow;
          if (hrefOf(w) === href) return;
          cell.syncUrl = href;
          cell.syncNote = `↪ ${href.length > 60 ? `${href.slice(0, 59)}…` : href}`;
          const router = routerOf(w.document);
          if (router) router.push(href).catch(() => {});
          else w.location.assign(href);
          const open = (win) =>
            [...win.document.querySelectorAll('.v-overlay--active, [role="dialog"]')].filter((el) => shown(win, el)).length;
          for (let extra = open(w) - open(lw); extra > 0; extra--) {
            const into = w.document.activeElement ?? w.document.body;
            into.dispatchEvent(
              new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }),
            );
          }
          paint();
        });
      }
    }, 0);
  };
