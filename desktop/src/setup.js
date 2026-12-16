'use strict';
const input = document.getElementById('url');
const err = document.getElementById('err');

window.meetspaceUi.getServer().then((v) => { if (v) { input.value = v; input.select(); } });

async function save() {
  err.textContent = '';
  const res = await window.meetspaceUi.saveServer(input.value);
  if (!res.ok) err.textContent = res.error;
}

document.getElementById('save').addEventListener('click', save);
document.getElementById('cancel').addEventListener('click', () => window.meetspaceUi.closeSetup());
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') window.meetspaceUi.closeSetup(); });
