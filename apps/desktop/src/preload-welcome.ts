import type {
  UouoAccountSnapshot,
  UouoHostConnectionId,
  UouoHostDirectory,
  UouoLoginAttemptId,
} from '@deepseek-ai/dsh-uouowork-account/types'
/** Localized welcome copy and write-only credential actions. */

import { installLinuxCaption } from './linux-caption.ts'
import { contextBridge, ipcRenderer } from 'electron'
import { resolveDesktopLocale } from './locale.ts'
import {
  WELCOME_IPC, type WelcomeApi, type WelcomeLocalAgentTarget, type WelcomeNotice, type WelcomeSaveResult,
} from './welcome-api.ts'

const prefix = '--dsh-welcome-locale='
const locale = process.argv.find(argument => argument.startsWith(prefix))?.slice(prefix.length)
if (locale === undefined) throw new Error('desktop welcome: missing window locale')
if (process.platform === 'linux') installLinuxCaption(locale)
const api: WelcomeApi = {
  ...resolveDesktopLocale(locale),
  analytics: async (eventName, attributes) => {
    if (await api.analyticsEnabled()) await ipcRenderer.invoke(WELCOME_IPC.analytics, eventName, attributes)
  },
  analyticsEnabled: () => ipcRenderer.invoke(WELCOME_IPC.analyticsEnabled) as Promise<boolean>,
  takeNotice: () => ipcRenderer.invoke(WELCOME_IPC.takeNotice) as Promise<WelcomeNotice | undefined>,
  startSignIn: () => ipcRenderer.invoke(WELCOME_IPC.start) as ReturnType<WelcomeApi['startSignIn']>,
  getAccountState: () => ipcRenderer.invoke(WELCOME_IPC.getAccountState) as Promise<UouoAccountSnapshot>,
  getHostDirectory: () => ipcRenderer.invoke(WELCOME_IPC.getHostDirectory) as Promise<UouoHostDirectory>,
  getLocalAgentTarget: () => ipcRenderer.invoke(WELCOME_IPC.getLocalAgentTarget) as Promise<WelcomeLocalAgentTarget>,
  openLocalAgent: () => ipcRenderer.invoke(WELCOME_IPC.openLocalAgent) as Promise<void>,
  openCloudAgent: () => ipcRenderer.invoke(WELCOME_IPC.openCloudAgent) as Promise<void>,
  openAgentHost: (hostId: UouoHostConnectionId) => ipcRenderer.invoke(WELCOME_IPC.openAgentHost, hostId) as Promise<void>,
  cancelSignIn: (id: UouoLoginAttemptId) => ipcRenderer.invoke(WELCOME_IPC.cancel, id) as Promise<UouoAccountSnapshot>,
  copySignInLink: (id: UouoLoginAttemptId) => ipcRenderer.invoke(WELCOME_IPC.copyLink, id) as Promise<void>,
  onAccountState: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, state: UouoAccountSnapshot): void =>{  listener(state) }
    ipcRenderer.on(WELCOME_IPC.state, receive)
    return () => { ipcRenderer.removeListener(WELCOME_IPC.state, receive) }
  },
  saveApiKey: (value: string) => ipcRenderer.invoke(WELCOME_IPC.saveApiKey, value) as Promise<WelcomeSaveResult>,
  skip: () => ipcRenderer.invoke(WELCOME_IPC.skip) as Promise<void>,
}
contextBridge.exposeInMainWorld('dshWelcome', api)
