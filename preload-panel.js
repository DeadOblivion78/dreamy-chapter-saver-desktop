'use strict';
// The side panel's only way to reach the app. Every call is checked again in the
// main process.
const {contextBridge, ipcRenderer, webUtils} = require('electron');
const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const subscribe = (channel, callback) => {
 const listener = (_event, value) => callback(value);
 ipcRenderer.on(channel, listener);
 return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('dreamyApp', {
 state: () => call('app:state'),
 start: input => call('app:start', input),
 stop: id => call('app:stop', id),
 availability: slug => call('app:availability', slug),
 chooseDir: () => call('app:choose-dir'),
 openDir: () => call('app:open-dir'),
 nav: action => call('app:nav', action),
 pathsFor: files => Array.from(files || []).map(file => {try {return webUtils.getPathForFile(file);} catch {return '';}}).filter(Boolean),
 epubAdd: paths => call('app:epub-add', paths),
 epubState: () => call('app:epub-state'),
 epubRemove: target => call('app:epub-remove', target),
 epubClear: () => call('app:epub-clear'),
 epubChooseDest: () => call('app:epub-choose-dest'),
 epubResetDest: () => call('app:epub-reset-dest'),
 epubPickFiles: () => call('app:epub-pick-files'),
 epubPickFolder: () => call('app:epub-pick-folder'),
 epubPreview: () => call('app:epub-preview'),
 epubApply: mode => call('app:epub-apply', mode),
 epubOpenFolder: () => call('app:epub-open-folder'),
 onEpubProgress: callback => subscribe('app:epub-progress', callback),
 toggleStyle: (id, enabled) => call('app:style-toggle', id, enabled),
 styleOptions: options => call('app:style-options', options),
 importStyles: () => call('app:style-import'),
 resetStyles: () => call('app:style-reset'),
 updateCheck: () => call('app:update-check'),
 updateInstall: () => call('app:update-install'),
 updateDownload: () => call('app:update-download'),
 updateAuto: on => call('app:update-auto', on),
 onUpdate: callback => subscribe('app:update', callback),
 onRun: callback => subscribe('app:run', callback),
 onReader: callback => subscribe('app:reader', callback)
});
