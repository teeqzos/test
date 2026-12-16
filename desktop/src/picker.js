'use strict';
let sources = [];
let tab = 'screen';
let selected = null;

const list = document.getElementById('list');
const ok = document.getElementById('ok');

function render() {
  list.textContent = '';
  const items = sources.filter((s) => (tab === 'screen' ? s.isScreen : !s.isScreen));
  if (!items.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = tab === 'screen' ? 'Экраны не найдены.' : 'Открытых окон не найдено.';
    list.appendChild(d);
    return;
  }
  for (const s of items) {
    const b = document.createElement('button');
    b.className = 'card' + (selected === s.id ? ' on' : '');
    const img = document.createElement('img');
    img.src = s.thumbnail;
    img.alt = '';
    const t = document.createElement('span');
    t.textContent = s.name;
    b.append(img, t);
    b.addEventListener('click', () => { selected = s.id; ok.disabled = false; render(); });
    b.addEventListener('dblclick', () => { selected = s.id; confirm(); });
    list.appendChild(b);
  }
}

function confirm() {
  if (!selected) return;
  window.meetspaceUi.choose(selected, document.getElementById('audio').checked);
}

document.getElementById('tab-screen').addEventListener('click', (e) => { tab = 'screen'; selected = null; ok.disabled = true; document.getElementById('tab-window').classList.remove('on'); e.target.classList.add('on'); render(); });
document.getElementById('tab-window').addEventListener('click', (e) => { tab = 'window'; selected = null; ok.disabled = true; document.getElementById('tab-screen').classList.remove('on'); e.target.classList.add('on'); render(); });
document.getElementById('cancel').addEventListener('click', () => window.meetspaceUi.cancel());
ok.addEventListener('click', confirm);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.meetspaceUi.cancel(); if (e.key === 'Enter') confirm(); });

window.meetspaceUi.getSources().then((r) => {
  sources = r;
  render();
}).catch(() => { list.textContent = 'Не удалось получить список экранов.'; });
