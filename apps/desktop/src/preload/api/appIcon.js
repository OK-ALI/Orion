module.exports = ({ ipcRenderer }) => ({
  listAppIcons: () => ipcRenderer.invoke("app-icon:list"),
  getAppIcon: () => ipcRenderer.invoke("app-icon:get"),
  setAppIcon: (iconId) => ipcRenderer.invoke("app-icon:set", iconId),
});
