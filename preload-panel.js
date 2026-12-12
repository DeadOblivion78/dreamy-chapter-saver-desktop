'use strict';
// The side panel's only way to reach the app. Every call is checked again in the
// main process.
const {contextBridge, ipcRenderer} = require('electron');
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
 toggleStyle: (id, enabled) => call('app:style-toggle', id, enabled),
 styleOptions: options => call('app:style-options', options),
 importStyles: () => call('app:style-import'),
 resetStyles: () => call('app:style-reset'),
 onRun: callback => subscribe('app:run', callback),
 onReader: callback => subscribe('app:reader', callback)
});
