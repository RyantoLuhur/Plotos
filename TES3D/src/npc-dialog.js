/* -------------------------------------------------------------------------
   NPC dialogue overlay — a bottom "visual novel" box for the octopus guide.
   Pure DOM, no LLM. Renders one node at a time and moves through the static
   tree in npc-dialog-data.js. Choices are picked by click or number keys.

   The tree and the speaker are passed in so the campus can host more than one
   Otty (spawn guide + Hub concierge) without sharing a single DIALOG.
   ------------------------------------------------------------------------- */

export function createNpcDialog({ dialog, npc, onAction } = {}) {
  const DIALOG = dialog;
  const NPC = npc || { name: 'Otty', title: 'Plotos Guide' };
  const overlay = document.createElement('div');
  overlay.className = 'npc-dialog';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="npc-dialog-backdrop" data-close></div>
    <div class="npc-dialog-box" role="dialog" aria-modal="true" aria-label="${NPC.name}, ${NPC.title}">
      <div class="npc-dialog-head">
        <div class="npc-portrait" aria-hidden="true"><span>${NPC.portrait || '🐙'}</span></div>
        <div class="npc-dialog-title">
          <strong>${NPC.name}</strong>
          <span>${NPC.title}</span>
        </div>
        <button type="button" class="npc-dialog-close" data-close aria-label="Close dialogue">✕</button>
      </div>
      <p class="npc-dialog-text" aria-live="polite"></p>
      <div class="npc-dialog-choices"></div>
      <div class="npc-dialog-foot">
        <span>Click a choice, or press 1–9</span>
        <span>Esc to leave</span>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const box = overlay.querySelector('.npc-dialog-box');
  const textEl = overlay.querySelector('.npc-dialog-text');
  const choicesEl = overlay.querySelector('.npc-dialog-choices');

  let isOpen = false;
  let choices = [];
  let closeTimer = 0;

  function render(id) {
    const nodes = DIALOG || {};
    const node = nodes[id] || nodes.fallback || { text: '', choices: [] };
    textEl.textContent = node.text;
    choicesEl.innerHTML = '';
    choices = node.choices || [];

    choices.forEach((choice, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'npc-choice';
      btn.dataset.index = String(i);

      const num = document.createElement('span');
      num.className = 'npc-choice-num';
      num.textContent = String(i + 1);

      const label = document.createElement('span');
      label.className = 'npc-choice-label';
      label.textContent = choice.label;

      btn.append(num, label);
      btn.addEventListener('click', () => choose(i));
      choicesEl.appendChild(btn);
    });

    // Replay the small reveal animation on every new line.
    textEl.classList.remove('is-fresh');
    void textEl.offsetWidth;
    textEl.classList.add('is-fresh');
  }

  function choose(index) {
    const choice = choices[index];
    if (!choice) return;

    if (choice.action) {
      onAction?.(choice.action);
      if (choice.action.type === 'close') {
        close();
        return;
      }
    }

    if (choice.next) {
      render(choice.next);
      return;
    }

    // A bare action (e.g. teleport) with no follow-up node ends the chat.
    if (choice.action && choice.action.type !== 'close') {
      close();
    }
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    clearTimeout(closeTimer);
    render('root');
    overlay.classList.add('is-visible');
    void overlay.offsetWidth; // restart the entrance transition
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      overlay.querySelector('.npc-choice')?.focus({ preventScroll: true });
    });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      if (!isOpen) overlay.classList.remove('is-visible');
    }, 260);
  }

  function onKeyDown(e) {
    if (!isOpen) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }

    if (/^[1-9]$/.test(e.key)) {
      const index = Number(e.key) - 1;
      if (index < choices.length) {
        e.preventDefault();
        choose(index);
      }
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...choicesEl.querySelectorAll('.npc-choice')];
      if (!items.length) return;
      e.preventDefault();
      const current = items.indexOf(document.activeElement);
      let next = e.key === 'ArrowDown' ? current + 1 : current - 1;
      if (current === -1) next = 0;
      if (next < 0) next = items.length - 1;
      if (next >= items.length) next = 0;
      items[next].focus({ preventScroll: true });
    }
  }

  // Clicking the backdrop or the ✕ closes; clicks inside the box stay put.
  overlay.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', close);
  });
  box.addEventListener('click', (e) => e.stopPropagation());

  window.addEventListener('keydown', onKeyDown);

  return {
    open,
    close,
    isOpen: () => isOpen,
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      clearTimeout(closeTimer);
      overlay.remove();
    },
  };
}
