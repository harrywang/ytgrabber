/**
 * Auto-update: checks GitHub releases, downloads in the background, then offers
 * a restart. Background failures are only logged; anything the user asked for
 * (a manual check, a restart) always gets an answer.
 */

import { app, dialog, Menu, shell } from 'electron'

const RELEASES_URL = 'https://github.com/harrywang/ytgrabber/releases/latest'
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

let autoUpdater = null
let getWindow = () => null
let log = () => {}
let readyVersion = null
let checking = false
let userIsWaiting = false
let promptOpen = false

function showMessage(options) {
  const window = getWindow()
  return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
}

function describeUpdateError(error) {
  const message = error?.message || String(error)
  if (/read-only volume/i.test(message)) {
    return 'YTGrabber can’t update itself from where it is now. Move it to your Applications folder, open it from there, and try again.'
  }
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND|ERR_NETWORK|ETIMEDOUT|ERR_CONNECTION/i.test(message)) {
    return 'YTGrabber couldn’t reach GitHub. Check your internet connection and try again.'
  }
  if (/checksum mismatch/i.test(message)) {
    return 'The download was incomplete or damaged, so it was not installed. Try again, or download the latest version yourself.'
  }
  return `${message.split('\n')[0].slice(0, 300)}\n\nYou can download the latest version yourself instead.`
}

async function showUpdateError(error) {
  const { response } = await showMessage({
    type: 'error',
    message: 'The update didn’t work',
    detail: describeUpdateError(error),
    buttons: ['OK', 'Open Download Page'],
    defaultId: 0,
    cancelId: 0,
  })
  if (response === 1) shell.openExternal(RELEASES_URL)
}

async function promptRestart() {
  if (promptOpen) return
  promptOpen = true
  try {
    const { response } = await showMessage({
      type: 'info',
      message: `YTGrabber ${readyVersion} is ready to install`,
      detail:
        'Restarting stops any video download in progress. If you choose Later, the update installs when you quit.',
      buttons: ['Restart to Update', 'Later'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) {
      userIsWaiting = true
      autoUpdater.quitAndInstall()
    }
  } finally {
    promptOpen = false
  }
}

function handleError(error) {
  log(`Update error: ${error?.stack || error}`)
  checking = false
  if (!userIsWaiting) return
  userIsWaiting = false
  showUpdateError(error)
}

function check() {
  if (checking || readyVersion) return
  checking = true
  // Failures also arrive through the 'error' event, which handles them.
  autoUpdater.checkForUpdates().catch(() => {})
}

async function checkFromMenu() {
  if (!app.isPackaged) {
    await showMessage({ type: 'info', message: 'Updates only work in the installed app' })
    return
  }
  if (!autoUpdater) {
    await showUpdateError(new Error('The updater could not start.'))
    return
  }
  if (readyVersion) {
    await promptRestart()
    return
  }
  userIsWaiting = true
  check()
}

/** The default Electron menu plus "Check for Updates…". */
export function installMenu() {
  const checkItem = { label: 'Check for Updates…', click: checkFromMenu }
  const isMac = process.platform === 'darwin'
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac
        ? [
            {
              role: 'appMenu',
              submenu: [
                { role: 'about' },
                checkItem,
                { type: 'separator' },
                { role: 'services' },
                { type: 'separator' },
                { role: 'hide' },
                { role: 'hideOthers' },
                { role: 'unhide' },
                { type: 'separator' },
                { role: 'quit' },
              ],
            },
          ]
        : []),
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
      ...(isMac ? [] : [{ role: 'help', submenu: [checkItem, { role: 'about' }] }]),
    ])
  )
}

export async function startUpdates(options) {
  getWindow = options.getWindow
  log = options.log
  if (!app.isPackaged) return

  try {
    // Bundled by scripts/prepare-electron.mjs, since node_modules isn't packaged.
    // Loaded here so that a broken updater can't stop the app from opening.
    const bundle = await import('./vendor/electron-updater.cjs')
    autoUpdater = bundle.default.autoUpdater
  } catch (error) {
    log(`Updater failed to load: ${error.stack}`)
    return
  }

  autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} }

  autoUpdater.on('update-not-available', () => {
    checking = false
    if (!userIsWaiting) return
    userIsWaiting = false
    showMessage({ type: 'info', message: `YTGrabber ${app.getVersion()} is the latest version` })
  })
  autoUpdater.on('update-available', ({ version }) => {
    if (!userIsWaiting) return
    // Still waiting: a failed download must be reported too.
    showMessage({
      type: 'info',
      message: `Downloading YTGrabber ${version}`,
      detail: 'You can keep using the app. You’ll be asked to restart when it’s ready.',
    })
  })
  autoUpdater.on('update-downloaded', ({ version }) => {
    checking = false
    userIsWaiting = false
    readyVersion = version
    promptRestart()
  })
  autoUpdater.on('error', handleError)

  check()
  setInterval(check, CHECK_INTERVAL_MS)
}
