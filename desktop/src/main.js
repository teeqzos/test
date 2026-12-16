'use strict';
/**
 * MeetSpace для Windows — тонкая оболочка над вашим сайтом.
 * Окно загружает тот же сайт, что открывается в браузере, поэтому комнаты, участники и настройки сервера — общие.
 * Сверху приложение добавляет то, чего нет в браузере: окно выбора экрана/окна со звуком компьютера,
 * ссылки meetspace://room/..., признак «это приложение» для включения «Улучшения картинки» на странице.
 */
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, shell, session, dialog, ipcMain, desktopCapturer } = require('electron');
const { normalizeServerUrl, isSameOrigin, parseDeepLink, findDeepLink, isSafeExternal } = require('./config');

const PROTOCOL = 'meetspace';
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'notifications']);

let mainWindow = null;
let pickerWindow = null;
let setupWindow = null;
let serverUrl = null;
let pendingPath = null;
let pickerResolve = null;
let sourcesById = new Map();
let errorDialogOpen = false;

/* ───────────── настройки ───────────── */

const configFile = () => path.join(app.getPath('userData'), 'config.json');

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(configFile()), { recursive: true });
    fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
  } catch {
    /* не критично */
  }
}

function defaultServer() {
  try {
    return normalizeServerUrl(JSON.parse(fs.readFileSync(path.join(__dirname, 'app-config.json'), 'utf8')).serverUrl);
  } catch {
    return null;
  }
}

/** Адрес сервера: переменная MEETSPACE_URL (для разработки) → сохранённый в настройках. */
function resolveServerUrl() {
  return normalizeServerUrl(process.env.MEETSPACE_URL) || normalizeServerUrl(readConfig().serverUrl);
}

/* ───────────── окна ───────────── */

const iconPath = () => path.join(__dirname, '..', 'build', 'icon.png');

function createMainWindow() {
  const cfg = readConfig();
  const b = cfg.bounds || {};
  mainWindow = new BrowserWindow({
    width: b.width || 1360,
    height: b.height || 860,
    x: b.x,
    y: b.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#131314',
    title: 'MeetSpace',
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false, // видеовстреча не должна «замирать», когда окно свёрнуто
      additionalArguments: [`--meetspace-version=${app.getVersion()}`],
    },
  });
  if (cfg.maximized) mainWindow.maximize();

  mainWindow.once('ready-to-show', () => mainWindow && mainWindow.show());
  mainWindow.on('close', saveBounds);
  mainWindow.on('closed', () => { mainWindow = null; });

  const wc = mainWindow.webContents;
  // Новые окна: наш сайт открываем в этом же окне, всё остальное — в браузере по умолчанию.
  wc.setWindowOpenHandler(({ url }) => {
    if (isSameOrigin(url, serverUrl)) wc.loadURL(url);
    else if (isSafeExternal(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (isSameOrigin(url, serverUrl)) return;
    event.preventDefault();
    if (isSafeExternal(url)) shell.openExternal(url);
  });
  wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) showLoadError(description);
  });

  loadStart();
}

function loadStart() {
  if (!mainWindow || !serverUrl) return;
  const target = serverUrl + (pendingPath || '/');
  pendingPath = null;
  mainWindow.loadURL(target);
}

function saveBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const cfg = readConfig();
  cfg.maximized = mainWindow.isMaximized();
  if (!cfg.maximized) cfg.bounds = mainWindow.getBounds();
  writeConfig(cfg);
}

async function showLoadError(description) {
  if (errorDialogOpen || !mainWindow) return;
  errorDialogOpen = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Нет соединения',
      message: 'Не удалось открыть сайт MeetSpace',
      detail: `${serverUrl}\n\n${description}\n\nПроверьте интернет и адрес сервера.`,
      buttons: ['Повторить', 'Изменить адрес сервера', 'Закрыть'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) loadStart();
    else if (response === 1) openSetup(false);
    else app.quit();
  } finally {
    errorDialogOpen = false;
  }
}

function openSetup(first) {
  if (setupWindow) { setupWindow.focus(); return; }
  setupWindow = new BrowserWindow({
    parent: !first && mainWindow ? mainWindow : undefined,
    modal: !first && !!mainWindow,
    width: 520,
    height: 340,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Адрес сервера',
    autoHideMenuBar: true,
    backgroundColor: '#fbfaf8',
    webPreferences: { preload: path.join(__dirname, 'ui-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  setupWindow.setMenuBarVisibility(false);
  setupWindow.on('closed', () => {
    setupWindow = null;
    if (!serverUrl) app.quit(); // при первом запуске без адреса работать нечего
  });
  setupWindow.loadFile(path.join(__dirname, 'setup.html'));
}

/* ───────────── выбор экрана (демонстрация) ───────────── */

function pickSource() {
  return new Promise((resolve) => {
    if (pickerWindow) { resolve(null); return; }
    pickerResolve = resolve;
    pickerWindow = new BrowserWindow({
      parent: mainWindow || undefined,
      modal: !!mainWindow,
      width: 780,
      height: 580,
      minWidth: 560,
      minHeight: 420,
      title: 'Что показать',
      autoHideMenuBar: true,
      backgroundColor: '#202124',
      show: false,
      webPreferences: { preload: path.join(__dirname, 'ui-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    pickerWindow.setMenuBarVisibility(false);
    pickerWindow.once('ready-to-show', () => pickerWindow && pickerWindow.show());
    pickerWindow.on('closed', () => { pickerWindow = null; finishPicker(null); });
    pickerWindow.loadFile(path.join(__dirname, 'picker.html'));
  });
}

function finishPicker(value) {
  if (pickerResolve) {
    const resolve = pickerResolve;
    pickerResolve = null;
    resolve(value);
  }
  if (pickerWindow) {
    const w = pickerWindow;
    pickerWindow = null;
    w.close();
  }
}

async function handleDisplayMedia(request, callback) {
  const from = (request && request.frame && request.frame.url) || '';
  if (!isSameOrigin(from, serverUrl)) { callback({}); return; }
  try {
    const choice = await pickSource();
    if (!choice) { callback({}); return; }
    // audio: 'loopback' — звук всего компьютера (Windows). Нужен тем, кто показывает видео или игру.
    callback(choice.audio ? { video: choice.source, audio: 'loopback' } : { video: choice.source });
  } catch {
    callback({});
  }
}

/* ───────────── права и сессия ───────────── */

function setupSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = (details && details.requestingUrl) || (wc && wc.getURL && wc.getURL()) || '';
    callback(ALLOWED_PERMISSIONS.has(permission) && isSameOrigin(origin, serverUrl));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => ALLOWED_PERMISSIONS.has(permission) && isSameOrigin(requestingOrigin || '', serverUrl));
  ses.setDisplayMediaRequestHandler(handleDisplayMedia, { useSystemPicker: false });
}

/* ───────────── связь со служебными окнами ───────────── */

function registerIpc() {
  ipcMain.handle('picker:sources', async (event) => {
    if (!pickerWindow || event.sender !== pickerWindow.webContents) return [];
    const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 360, height: 200 }, fetchWindowIcons: false });
    sourcesById = new Map(list.map((s) => [s.id, s]));
    return list.map((s) => ({ id: s.id, name: s.name, isScreen: String(s.id).startsWith('screen:'), thumbnail: s.thumbnail.toDataURL() }));
  });
  ipcMain.on('picker:choose', (event, payload) => {
    if (!pickerWindow || event.sender !== pickerWindow.webContents) return;
    const source = payload && sourcesById.get(String(payload.id));
    finishPicker(source ? { source, audio: !!payload.audio } : null);
  });
  ipcMain.on('picker:cancel', (event) => {
    if (pickerWindow && event.sender === pickerWindow.webContents) finishPicker(null);
  });

  const fromSetup = (event) => !!setupWindow && event.sender === setupWindow.webContents;
  ipcMain.handle('setup:get', (event) => (fromSetup(event) ? serverUrl || defaultServer() || '' : ''));
  ipcMain.handle('setup:save', (event, input) => {
    if (!fromSetup(event)) return { ok: false, error: 'Недоступно.' };
    const url = normalizeServerUrl(input);
    if (!url) return { ok: false, error: 'Введите корректный адрес сайта, например meet.example.ru. Адрес с http:// допустим только для localhost.' };
    const cfg = readConfig();
    cfg.serverUrl = url;
    writeConfig(cfg);
    const first = !mainWindow;
    serverUrl = url;
    setupWindow.close();
    if (first) createMainWindow();
    else loadStart();
    return { ok: true };
  });
  ipcMain.on('setup:close', (event) => { if (fromSetup(event)) setupWindow.close(); });
}

/* ───────────── меню, ссылки, запуск ───────────── */

function buildMenu() {
  const view = [
    { role: 'reload', label: 'Перезагрузить' },
    { role: 'togglefullscreen', label: 'Во весь экран' },
    { type: 'separator' },
    { role: 'resetZoom', label: 'Масштаб 100%' },
    { role: 'zoomIn', label: 'Увеличить' },
    { role: 'zoomOut', label: 'Уменьшить' },
  ];
  if (!app.isPackaged) view.push({ type: 'separator' }, { role: 'toggleDevTools', label: 'Инструменты разработчика' });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Файл', submenu: [{ label: 'Сменить адрес сервера…', accelerator: 'CmdOrCtrl+Shift+S', click: () => openSetup(false) }, { type: 'separator' }, { role: 'quit', label: 'Выход' }] },
    { label: 'Вид', submenu: view },
    { label: 'Справка', submenu: [{ label: `MeetSpace ${app.getVersion()}`, enabled: false }, { label: 'Открыть сайт в браузере', click: () => { if (serverUrl) shell.openExternal(serverUrl); } }] },
  ]));
}

function handleLink(link) {
  const target = parseDeepLink(link);
  if (!target) return;
  pendingPath = target;
  if (mainWindow && serverUrl) loadStart();
}

function focusMain() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

async function boot() {
  serverUrl = resolveServerUrl();
  setupSession();
  registerIpc();
  buildMenu();
  pendingPath = parseDeepLink(findDeepLink(process.argv));
  if (!serverUrl) { openSetup(true); return; } // первый запуск: спрашиваем адрес сайта
  createMainWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('ru.meetspace.desktop');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // звук собеседников сразу после входа
  if (process.defaultApp) {
    if (process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
  app.on('second-instance', (_event, argv) => { handleLink(findDeepLink(argv)); focusMain(); });
  app.on('web-contents-created', (_e, contents) => contents.on('will-attach-webview', (event) => event.preventDefault()));
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(boot);
}
