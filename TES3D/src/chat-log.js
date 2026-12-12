/* -------------------------------------------------------------------------
   Campus chat log — a running transcript of the shared world.

   Speech bubbles disappear after a few seconds; this column keeps the
   conversation readable while you walk around. It listens to nothing on its
   own: `main.js` pushes every local and remote message in with `add()`, and
   the panel just renders, scrolls and tracks unread messages while closed.

   History is in-memory for the session (cap `max`) so nothing is written to
   localStorage.
   ------------------------------------------------------------------------- */

const MAX_ENTRIES = 200;

function clockLabel(at) {
  const date = at instanceof Date ? at : new Date(at || Date.now());
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function createChatLog({ onSend, getLocalName, max = MAX_ENTRIES } = {}) {
  const panel = document.getElementById('chat-panel');
  const list = document.getElementById('chat-panel-list');
  const empty = document.getElementById('chat-panel-empty');
  const form = document.getElementById('chat-panel-form');
  const input = document.getElementById('chat-panel-input');
  const closeBtn = document.getElementById('chat-panel-close');
  const toggles = Array.from(document.querySelectorAll('[data-chat-toggle]'));
  const unreadEls = Array.from(document.querySelectorAll('[data-chat-unread]'));
  const countEl = document.getElementById('chat-panel-count');

  if (!panel || !list || !form || !input || toggles.length === 0) {
    // The panel is optional: keep the campus alive if its markup is missing.
    return {
      add() {},
      open() {},
      close() {},
      isOpen: () => false,
      dispose() {},
      entries: () => [],
    };
  }

  const entries = [];
  let open = false;
  let unread = 0;
  let hideTimer = 0;

  const isNearBottom = () =>
    list.scrollHeight - list.scrollTop - list.clientHeight < 48;

  const scrollToBottom = () => {
    list.scrollTop = list.scrollHeight;
  };

  const renderUnread = () => {
    for (const el of unreadEls) {
      el.hidden = unread === 0;
      el.textContent = unread > 9 ? '9+' : String(unread);
    }
    for (const btn of toggles) btn.classList.toggle('has-unread', unread > 0);
  };

  const renderCount = () => {
    if (!countEl) return;
    countEl.textContent = entries.length === 0 ? 'No messages yet' : `${entries.length} message${entries.length === 1 ? '' : 's'}`;
  };

  function itemNode(entry) {
    const li = document.createElement('li');
    li.className = 'chat-log-item';
    if (entry.self) li.classList.add('is-self');

    const meta = document.createElement('div');
    meta.className = 'chat-log-meta';

    const name = document.createElement('span');
    name.className = 'chat-log-name';
    name.textContent = entry.name;
    if (entry.color) name.style.color = entry.color;

    const time = document.createElement('time');
    time.className = 'chat-log-time';
    time.dateTime = new Date(entry.at).toISOString();
    time.textContent = clockLabel(entry.at);

    meta.append(name, time);
    if (entry.self) {
      const you = document.createElement('span');
      you.className = 'chat-log-you';
      you.textContent = 'you';
      meta.append(you);
    }

    const text = document.createElement('p');
    text.className = 'chat-log-text';
    text.textContent = entry.text;

    li.append(meta, text);
    return li;
  }

  function trim() {
    while (entries.length > max) {
      const oldest = entries.shift();
      oldest?.node?.remove();
    }
  }

  function add({ name, text, self = false, color = '', at = new Date() } = {}) {
    const body = String(text ?? '').trim();
    if (!body) return null;

    const entry = {
      name: String(name || getLocalName?.() || 'Visitor').slice(0, 24),
      text: body.slice(0, 200),
      self: !!self,
      color,
      at: at instanceof Date ? at : new Date(at),
    };

    const stick = open && isNearBottom();
    entry.node = itemNode(entry);
    entries.push(entry);
    trim();
    list.append(entry.node);
    if (empty) empty.hidden = true;
    renderCount();

    if (stick) scrollToBottom();
    if (!open && !entry.self) {
      unread += 1;
      renderUnread();
    }
    return entry;
  }

  function setOpen(next) {
    const want = !!next;
    if (want === open) {
      if (want) input.focus();
      return;
    }
    open = want;
    window.clearTimeout(hideTimer);

    if (open) {
      panel.hidden = false;
      requestAnimationFrame(() => panel.classList.add('is-open'));
      unread = 0;
      renderUnread();
      scrollToBottom();
      input.focus({ preventScroll: true });
    } else {
      panel.classList.remove('is-open');
      hideTimer = window.setTimeout(() => {
        if (!open) panel.hidden = true;
      }, 190);
      input.blur();
    }
    for (const btn of toggles) {
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.classList.toggle('is-active', open);
    }
  }

  const openPanel = () => setOpen(true);
  const closePanel = () => setOpen(false);
  const togglePanel = () => setOpen(!open);

  for (const btn of toggles) btn.addEventListener('click', togglePanel);
  closeBtn?.addEventListener('click', closePanel);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (onSend) onSend(text);
    input.focus();
  });

  // Keep focus in the panel while it is open, but never swallow the world.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closePanel();
    }
  });

  renderCount();
  renderUnread();

  return {
    add,
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    isOpen: () => open,
    entries: () => entries.slice(),
    dispose() {
      for (const btn of toggles) btn.removeEventListener('click', togglePanel);
      closeBtn?.removeEventListener('click', closePanel);
      window.clearTimeout(hideTimer);
      for (const entry of entries) entry.node?.remove();
      entries.length = 0;
    },
  };
}
