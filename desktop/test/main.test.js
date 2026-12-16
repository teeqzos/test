'use strict';
// Проверка логики приложения без настоящего Electron: подставляем его «двойник» и запускаем реальный src/main.js.
const Module = require('node:module');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

let passed = 0, failed = 0;
const ok = (c, name, extra = '') => { if (c) { passed++; console.log('  ✓', name); } else { failed++; console.log('  ✗ FAIL:', name, extra); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, `получено ${JSON.stringify(a)}, ожидалось ${JSON.stringify(b)}`);
const tick = () => new Promise((r) => setImmediate(r));
const SRC = path.join(__dirname, '..', 'src');

/* ───────── config.js ───────── */
const cfg = require(path.join(SRC, 'config.js'));
console.log('\n■ Разбор адреса сервера и ссылок');
eq(cfg.normalizeServerUrl('meet.example.ru'), 'https://meet.example.ru', 'адрес без схемы получает https');
eq(cfg.normalizeServerUrl('  https://Meet.Example.ru/some/path?x=1 '), 'https://meet.example.ru', 'путь и параметры отбрасываются');
eq(cfg.normalizeServerUrl('localhost:3000'), 'http://localhost:3000', 'localhost — http разрешён');
eq(cfg.normalizeServerUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000', '127.0.0.1 — http разрешён');
eq(cfg.normalizeServerUrl('http://meet.example.ru'), null, 'http для чужого сервера запрещён (небезопасно)');
for (const bad of ['', '   ', 'javascript:alert(1)', 'file:///C:/x', 'ftp://x.ru', 'a b', null, undefined, 42, 'https://', 'x'.repeat(400)]) eq(cfg.normalizeServerUrl(bad), null, `недопустимый адрес отклонён: ${JSON.stringify(bad)?.slice(0, 30)}`);
ok(cfg.isSameOrigin('https://meet.example.ru/room/x', 'https://meet.example.ru'), 'тот же сайт распознаётся');
ok(!cfg.isSameOrigin('https://evil.example.ru/', 'https://meet.example.ru'), 'другой сайт не распознаётся');
ok(!cfg.isSameOrigin('https://meet.example.ru.evil.com/', 'https://meet.example.ru'), 'похожий домен не проходит');
eq(cfg.parseDeepLink('meetspace://room/abc-defg-hij'), '/room/abc-defg-hij', 'ссылка meetspace://room/... → путь');
eq(cfg.parseDeepLink('MEETSPACE://room/abc-defg-hij'), '/room/abc-defg-hij', 'регистр схемы не важен');
for (const bad of ['meetspace://room/', 'meetspace://room/a', 'meetspace://room/../../etc', 'meetspace://room/a b c', 'meetspace://other/abc', 'https://room/abc', 'meetspace://room/abc/extra', null]) eq(cfg.parseDeepLink(bad), null, `плохая ссылка отклонена: ${bad}`);
eq(cfg.findDeepLink(['C:\\app.exe', '--flag', 'meetspace://room/xyz']), 'meetspace://room/xyz', 'ссылка находится в аргументах запуска');
ok(cfg.isSafeExternal('https://example.com') && !cfg.isSafeExternal('file:///C:/Windows') && !cfg.isSafeExternal('javascript:1') && !cfg.isSafeExternal('ms-msdt:/x'), 'во внешний браузер уходят только http(s)');

/* ───────── подстановка Electron ───────── */
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-desktop-'));
const calls = { windows: [], external: [], switches: [], quit: 0, protocol: null, menu: null, dialogs: [], dialogResponse: 0 };
const appHandlers = {}; const ipcHandle = {}; const ipcOn = {};
let lock = true;

class FakeWC {
  constructor() { this.h = {}; this.loaded = []; this.openHandler = null; }
  on(ev, fn) { (this.h[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { (this.h[ev] || []).forEach((f) => f(...a)); }
  setWindowOpenHandler(fn) { this.openHandler = fn; }
  loadURL(u) { this.loaded.push(u); }
  getURL() { return this.loaded[this.loaded.length - 1] || ''; }
}
class FakeWindow {
  constructor(options) { this.options = options; this.webContents = new FakeWC(); this.h = {}; this.closed = false; this.file = null; calls.windows.push(this); }
  once(ev, fn) { (this.h[ev] ||= []).push(fn); }
  on(ev, fn) { (this.h[ev] ||= []).push(fn); }
  emit(ev) { (this.h[ev] || []).forEach((f) => f()); }
  loadURL(u) { this.webContents.loadURL(u); }
  loadFile(f) { this.file = path.basename(f); }
  show() { this.shown = true; }
  close() { if (this.closed) return; this.emit('close'); this.closed = true; this.emit('closed'); }
  maximize() {} isMaximized() { return false; } isMinimized() { return false; } restore() {} focus() { this.focused = true; }
  getBounds() { return { x: 5, y: 6, width: 1300, height: 800 }; } isDestroyed() { return this.closed; } setMenuBarVisibility() {}
}
const ses = { setPermissionRequestHandler(f) { this.req = f; }, setPermissionCheckHandler(f) { this.chk = f; }, setDisplayMediaRequestHandler(f, o) { this.display = f; this.displayOpts = o; } };
const sources = [
  { id: 'screen:0:0', name: 'Экран 1', thumbnail: { toDataURL: () => 'data:image/png;base64,AA' } },
  { id: 'window:42:0', name: 'Блокнот', thumbnail: { toDataURL: () => 'data:image/png;base64,BB' } },
];
const electron = {
  app: {
    requestSingleInstanceLock: () => lock, quit: () => { calls.quit++; }, getPath: () => userData, getVersion: () => '1.0.0', isPackaged: false,
    setAppUserModelId() {}, commandLine: { appendSwitch: (k, v) => calls.switches.push([k, v]) }, setAsDefaultProtocolClient: (...a) => { calls.protocol = a; },
    on: (ev, fn) => { appHandlers[ev] = fn; }, whenReady: () => Promise.resolve(),
  },
  BrowserWindow: FakeWindow,
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: (t) => { calls.menu = t; } },
  shell: { openExternal: (u) => calls.external.push(u) },
  session: { defaultSession: ses },
  dialog: { showMessageBox: async (_w, o) => { calls.dialogs.push(o); return { response: calls.dialogResponse }; } },
  ipcMain: { handle: (ch, fn) => { ipcHandle[ch] = fn; }, on: (ch, fn) => { ipcOn[ch] = fn; } },
  desktopCapturer: { getSources: async () => sources },
  contextBridge: { exposeInMainWorld: (k, v) => { calls.exposed = calls.exposed || {}; calls.exposed[k] = v; } },
  ipcRenderer: { invoke() {}, send() {} },
};
const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : origLoad.call(this, request, ...rest); };

const loadMain = () => { for (const k of Object.keys(require.cache)) if (k.startsWith(SRC)) delete require.cache[k]; require(path.join(SRC, 'main.js')); };

(async () => {
  delete process.env.MEETSPACE_URL;
  process.argv = [process.argv[0], 'app', 'meetspace://room/abc-defg-hij'];

  console.log('\n■ Первый запуск');
  loadMain(); await tick(); await tick();
  ok(!!appHandlers['second-instance'] && !!appHandlers['window-all-closed'], 'обработчики приложения зарегистрированы');
  eq(calls.protocol, ['meetspace'], 'ссылки meetspace:// привязаны к приложению');
  ok(calls.switches.some(([k]) => k === 'autoplay-policy'), 'звук собеседников воспроизводится сразу');
  const setup = calls.windows.find((w) => w.file === 'setup.html');
  ok(!!setup && calls.windows.length === 1, 'без сохранённого адреса открывается окно настройки (главного окна ещё нет)');
  ok(setup.options.webPreferences.contextIsolation === true && setup.options.webPreferences.nodeIntegration === false && setup.options.webPreferences.sandbox === true, 'окно настройки изолировано (contextIsolation, sandbox, без Node)');
  const ev = (w) => ({ sender: w.webContents });
  eq(await ipcHandle['setup:get'](ev(setup)), 'http://localhost:3000', 'в окне предлагается адрес по умолчанию');
  eq(await ipcHandle['setup:get']({ sender: {} }), '', 'чужой отправитель адрес не получает');
  let r = await ipcHandle['setup:save'](ev(setup), 'javascript:alert(1)');
  ok(r.ok === false && /корректный адрес/.test(r.error), 'недопустимый адрес не сохраняется, показывается понятная ошибка');
  r = await ipcHandle['setup:save']({ sender: {} }, 'meet.example.ru');
  ok(r.ok === false, 'сохранить адрес может только окно настройки');
  ok(calls.windows.filter((w) => w.file !== 'setup.html').length === 0, 'после неудачных попыток главное окно не открыто');
  r = await ipcHandle['setup:save'](ev(setup), 'meet.example.ru');
  ok(r.ok === true, 'корректный адрес принят');
  eq(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).serverUrl, 'https://meet.example.ru', 'адрес сохранён в настройках');
  ok(calls.quit === 0, 'закрытие окна настройки после сохранения не завершает приложение');

  console.log('\n■ Главное окно');
  const main = calls.windows.find((w) => w.options.title === 'MeetSpace');
  ok(!!main, 'главное окно создано');
  const wp = main.options.webPreferences;
  ok(wp.contextIsolation === true && wp.nodeIntegration === false && wp.sandbox === true && wp.webSecurity === true, 'безопасные настройки окна: изоляция, sandbox, без Node.js');
  ok(path.basename(wp.preload) === 'preload.js' && wp.additionalArguments.includes('--meetspace-version=1.0.0'), 'подключён preload и передана версия');
  eq(main.webContents.loaded[0], 'https://meet.example.ru/room/abc-defg-hij', 'ссылка meetspace://room/... из запуска открывает нужную комнату на вашем сервере');
  main.emit('ready-to-show'); ok(main.shown === true, 'окно показывается, когда страница готова');
  const labels = (calls.menu || []).map((m) => m.label); ok(labels.includes('Файл') && labels.includes('Вид'), 'меню построено');
  ok(JSON.stringify(calls.menu).includes('Сменить адрес сервера'), 'в меню есть «Сменить адрес сервера…»');

  console.log('\n■ Права страницы');
  const perm = (p, origin) => new Promise((res) => ses.req({ getURL: () => origin }, p, res, { requestingUrl: origin }));
  ok(await perm('media', 'https://meet.example.ru/room/x'), 'камера и микрофон — нашему сайту разрешены');
  ok(await perm('display-capture', 'https://meet.example.ru/'), 'показ экрана — нашему сайту разрешён');
  ok(!(await perm('media', 'https://evil.example.com/')), 'камера и микрофон — чужому сайту запрещены');
  ok(!(await perm('geolocation', 'https://meet.example.ru/')), 'геолокация не разрешается даже нашему сайту');
  ok(!(await perm('openExternal', 'https://meet.example.ru/')), 'прочие права по умолчанию запрещены');
  ok(ses.chk(null, 'media', 'https://meet.example.ru') && !ses.chk(null, 'media', 'https://evil.com'), 'проверка прав (check) ведёт себя так же');
  eq(ses.displayOpts, { useSystemPicker: false }, 'используется собственное окно выбора экрана');

  console.log('\n■ Выбор экрана для демонстрации');
  const ask = (url) => { let result; const done = new Promise((res) => ses.display({ frame: { url } }, (v) => { result = v; res(); })); return { done, get: () => result }; };
  const picker = () => calls.windows.filter((w) => w.file === 'picker.html').pop();
  let a = ask('https://meet.example.ru/room/x'); await tick();
  let pw = picker(); ok(!!pw && !pw.closed, 'при показе экрана открывается окно выбора');
  ok(pw.options.modal === true && pw.options.webPreferences.sandbox === true && !pw.options.webPreferences.nodeIntegration, 'окно выбора модальное и изолированное');
  eq(await ipcHandle['picker:sources']({ sender: {} }), [], 'чужой отправитель список экранов не получает');
  const list = await ipcHandle['picker:sources'](ev(pw));
  eq(list.map((s) => [s.id, s.isScreen]), [['screen:0:0', true], ['window:42:0', false]], 'список: экран и окно, с признаком типа');
  ok(list.every((s) => s.thumbnail.startsWith('data:image/png')), 'у каждого есть миниатюра');
  ipcOn['picker:choose']({ sender: {} }, { id: 'screen:0:0', audio: true }); ok(a.get() === undefined, 'выбор от чужого отправителя игнорируется');
  ipcOn['picker:choose'](ev(pw), { id: 'screen:0:0', audio: true }); await a.done;
  eq(a.get(), { video: sources[0], audio: 'loopback' }, 'экран + звук компьютера (loopback) переданы странице');
  ok(pw.closed, 'окно выбора закрылось');
  a = ask('https://meet.example.ru/'); await tick(); pw = picker(); await ipcHandle['picker:sources'](ev(pw));
  ipcOn['picker:choose'](ev(pw), { id: 'window:42:0', audio: false }); await a.done;
  eq(a.get(), { video: sources[1] }, 'без галочки звука передаётся только картинка окна');
  a = ask('https://meet.example.ru/'); await tick(); pw = picker(); ipcOn['picker:cancel'](ev(pw)); await a.done; eq(a.get(), {}, 'отмена → показ экрана не начинается');
  a = ask('https://meet.example.ru/'); await tick(); pw = picker(); pw.close(); await a.done; eq(a.get(), {}, 'закрытие окна крестиком = отмена');
  a = ask('https://meet.example.ru/'); await tick(); pw = picker(); await ipcHandle['picker:sources'](ev(pw)); ipcOn['picker:choose'](ev(pw), { id: 'screen:999', audio: true }); await a.done; eq(a.get(), {}, 'несуществующий источник не принимается');
  const before = calls.windows.length; a = ask('https://evil.example.com/'); await a.done;
  eq(a.get(), {}, 'чужой сайт показ экрана получить не может'); ok(calls.windows.length === before, 'и окно выбора ему не показывается');

  console.log('\n■ Навигация и внешние ссылки');
  const wc = main.webContents; const nav = (url) => { let prevented = false; wc.emit('will-navigate', { preventDefault: () => { prevented = true; } }, url); return prevented; };
  calls.external.length = 0;
  ok(!nav('https://meet.example.ru/room/zzz'), 'переходы внутри сайта разрешены');
  ok(nav('https://evil.example.com/phish') && calls.external.includes('https://evil.example.com/phish'), 'внешний сайт блокируется в окне и открывается в браузере');
  calls.external.length = 0; ok(nav('file:///C:/Windows/System32/cmd.exe') && calls.external.length === 0, 'file:// блокируется и никуда не открывается');
  ok(nav('javascript:alert(1)') && calls.external.length === 0, 'javascript: блокируется');
  let res = wc.openHandler({ url: 'https://evil.example.com/' }); ok(res.action === 'deny' && calls.external.includes('https://evil.example.com/'), 'новое окно на внешний сайт → браузер, своё окно не создаётся');
  const n0 = wc.loaded.length; res = wc.openHandler({ url: 'https://meet.example.ru/room/q' }); ok(res.action === 'deny' && wc.loaded.length === n0 + 1, 'новое окно на наш сайт → открывается в этом же окне');

  console.log('\n■ Нет соединения');
  const nLoad = wc.loaded.length; calls.dialogResponse = 0;
  wc.emit('did-fail-load', {}, -3, 'ABORTED', 'x', true); await tick(); ok(calls.dialogs.length === 0, 'отмена загрузки (-3) ошибкой не считается');
  wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'x', false); await tick(); ok(calls.dialogs.length === 0, 'ошибка вложенного кадра не показывается');
  wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'x', true); await tick(); await tick();
  ok(calls.dialogs.length === 1 && calls.dialogs[0].buttons.length === 3 && /meet\.example\.ru/.test(calls.dialogs[0].detail), 'при недоступном сайте — понятное окно: Повторить / Изменить адрес / Закрыть');
  ok(wc.loaded.length === nLoad + 1, '«Повторить» загружает сайт ещё раз');

  console.log('\n■ Второй запуск и ссылки');
  const n1 = wc.loaded.length;
  appHandlers['second-instance']({}, ['app.exe', 'meetspace://room/new-room-1']);
  eq(wc.loaded.length, n1 + 1, 'повторный запуск со ссылкой открывает комнату в уже открытом окне');
  eq(wc.getURL(), 'https://meet.example.ru/room/new-room-1', 'адрес комнаты верный');
  ok(main.focused === true, 'окно выводится на передний план');
  appHandlers['second-instance']({}, ['app.exe', 'meetspace://room/../../etc']); eq(wc.loaded.length, n1 + 1, 'некорректная ссылка игнорируется');
  appHandlers['second-instance']({}, ['app.exe']); eq(wc.loaded.length, n1 + 1, 'повторный запуск без ссылки только выводит окно вперёд');
  main.close(); const saved = JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
  eq(saved.bounds, { x: 5, y: 6, width: 1300, height: 800 }, 'размер и положение окна запоминаются');

  console.log('\n■ Preload');
  const bridge = calls; delete require.cache[path.join(SRC, 'preload.js')];
  process.argv.push('--meetspace-version=2.5.1'); require(path.join(SRC, 'preload.js'));
  const exp = bridge.exposed.meetspaceDesktop;
  ok(exp.isDesktop === true && exp.version === '2.5.1' && typeof exp.platform === 'string', 'странице передаются только: признак приложения, платформа и версия');
  ok(Object.isFrozen(exp) && Object.keys(exp).sort().join() === 'isDesktop,platform,version', 'объект заморожен и больше ничего не содержит (ни Node, ни IPC)');

  console.log('\n■ Только один экземпляр');
  lock = false; calls.quit = 0; delete appHandlers['second-instance']; loadMain(); await tick();
  ok(calls.quit === 1 && !appHandlers['second-instance'], 'при втором запуске приложение завершается и передаёт управление первому');

  Module._load = origLoad;
  console.log(`\nИтого: ${passed} проверок пройдено, ${failed} провалено`);
  fs.rmSync(userData, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
