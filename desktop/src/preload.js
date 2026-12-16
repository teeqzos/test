'use strict';
// Preload основного окна: страница получает ТОЛЬКО признак «это приложение». Больше ничего (ни Node, ни IPC) ей не открывается.
const { contextBridge } = require('electron');

const versionArg = process.argv.find((a) => a.startsWith('--meetspace-version='));

contextBridge.exposeInMainWorld(
  'meetspaceDesktop',
  Object.freeze({
    isDesktop: true,
    platform: process.platform,
    version: versionArg ? versionArg.split('=')[1] : '0.0.0',
  })
);
