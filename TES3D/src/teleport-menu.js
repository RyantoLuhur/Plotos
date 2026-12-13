/* -------------------------------------------------------------------------
   Plotos teleport menu — a navbar dropdown replacing the old minimap/map.
   Click "Teleport" to open a list of destinations; pick one and the avatar
   jumps straight there. Zero dependencies.
   ------------------------------------------------------------------------- */

export function createTeleportMenu({
  spots,
  teleport,
  buttonId = 'btn-teleport',
  listId = 'teleport-menu-list',
  containerSelector = '.teleport-menu',
}) {
  const btn = document.getElementById(buttonId);
  const list = document.getElementById(listId);
  if (!btn || !list || !teleport) return null;

  let open = false;

  const render = () => {
    list.innerHTML = spots
      .map(
        (s) =>
          `<li role="option" tabindex="-1" class="teleport-item" data-key="${s.key}">${s.label}</li>`
      )
      .join('');
  };

  const setOpen = (next) => {
    open = next;
    btn.setAttribute('aria-expanded', String(next));
    list.hidden = !next;
    if (next) {
      const first = list.querySelector('.teleport-item');
      if (first) first.focus();
    }
  };

  const close = () => setOpen(false);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!open);
  });

  // Keyboard: Enter/Space toggles; Escape closes; arrows move focus.
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      const items = list.querySelectorAll('.teleport-item');
      if (!items.length) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      const idx = [...items].findIndex((i) => i === document.activeElement);
      const next = (idx + dir + items.length) % items.length;
      items[next].focus();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      btn.focus();
    }
  });

  list.addEventListener('click', (e) => {
    const item = e.target.closest('.teleport-item');
    if (!item) return;
    teleport(item.dataset.key);
    close();
    btn.focus();
  });

  list.addEventListener('keydown', (e) => {
    const items = [...list.querySelectorAll('.teleport-item')];
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
      btn.focus();
    }
  });

  // Clicking anywhere else closes the dropdown. Keep a named reference so
  // dispose() can remove this exact handler (OPT-021).
  const onDocumentPointerDown = (e) => {
    if (open && !e.target.closest(containerSelector)) close();
  };
  document.addEventListener('pointerdown', onDocumentPointerDown);

  render();

  return {
    isOpen: () => open,
    dispose: () => {
      document.removeEventListener('pointerdown', onDocumentPointerDown);
      btn.replaceWith(btn.cloneNode(true));
      list.remove();
    },
  };
}
