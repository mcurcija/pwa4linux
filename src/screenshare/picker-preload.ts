// Preload for the X11 screen-share picker (sandboxed, contextIsolation). Like src/preload.ts
// it can only require('electron'), so the channel names are repeated here. The page itself
// runs no script (its CSP forbids it); this file builds the list and reports the choice.

import { ipcRenderer } from 'electron';

/** Must match screenshare/install.ts. */
const SOURCES_CHANNEL = 'pwa4linux:picker-sources';
const CHOICE_CHANNEL = 'pwa4linux:picker-choice';

interface Item {
  id: string;
  kind: 'screen' | 'window';
  name: string;
  thumbnail: string;
}

let selected: string | undefined;
let answered = false;

function answer(id: string | null): void {
  if (answered) return;
  answered = true;
  ipcRenderer.send(CHOICE_CHANNEL, id);
}

function render(items: Item[]): void {
  const share = document.getElementById('share') as HTMLButtonElement;
  const buttons: HTMLButtonElement[] = [];
  for (const item of items) {
    const button = document.createElement('button');
    button.className = 'source';
    button.setAttribute('aria-pressed', 'false');
    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    if (item.thumbnail !== '') img.src = item.thumbnail;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.name;
    name.title = item.name;
    button.append(img, name);
    button.addEventListener('click', () => {
      selected = item.id;
      for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
      share.disabled = false;
    });
    button.addEventListener('dblclick', () => answer(item.id));
    buttons.push(button);
    document.getElementById(item.kind === 'screen' ? 'screens' : 'windows')?.append(button);
  }
  buttons[0]?.focus();
}

window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('share')?.addEventListener('click', () => {
    if (selected !== undefined) answer(selected);
  });
  document.getElementById('cancel')?.addEventListener('click', () => answer(null));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') answer(null);
  });
});

ipcRenderer.once(SOURCES_CHANNEL, (_event, title: unknown, items: unknown) => {
  const show = (): void => {
    if (typeof title === 'string') {
      document.title = title;
      const h1 = document.getElementById('title');
      if (h1) h1.textContent = title;
    }
    if (Array.isArray(items)) render(items as Item[]);
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', show, { once: true });
  } else {
    show();
  }
});
