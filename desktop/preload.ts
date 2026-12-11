import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("dock", {
  act: (a: Action, v: unknown) => ipcRenderer.send("action", a, v),
  preview: (name: string, small: boolean) =>
    ipcRenderer.invoke("preview", name, small),
  on: (fn: (s: State) => void) => ipcRenderer.on("state", (_, s) => fn(s)),
  flick: (fn: Function) => ipcRenderer.on("flick", (_, ...args) => fn(...args)),
});
