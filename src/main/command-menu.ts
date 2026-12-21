import { app, dialog, type BrowserWindow } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { installShim, isOnPath, loginShellPath, pathAdvice } from './install-command'

const BIN_DIR = join(homedir(), '.local', 'bin')

/** File > Install snowy Command. The user asked for it, so a message box is fine here. */
export async function runInstallCommand(parent: BrowserWindow): Promise<void> {
  const show = (options: Electron.MessageBoxOptions) => dialog.showMessageBox(parent, { buttons: ['OK'], ...options })
  try {
    // In the packaged app the command sits inside app.asar. Electron reads it as Node does.
    const { path } = installShim(BIN_DIR, process.execPath, join(app.getAppPath(), 'out', 'main', 'snowy.js'))
    const shell = process.env['SHELL']
    const terminalPath = shell ? await loginShellPath(shell) : undefined
    if (isOnPath(BIN_DIR, terminalPath ?? process.env['PATH'])) {
      await show({ message: 'The snowy command is installed.', detail: `Run snowy help in a new terminal.\n\n${path}` })
      return
    }
    const { file, line } = pathAdvice(shell, BIN_DIR, homedir())
    await show({
      message: 'The snowy command is installed. One more step.',
      detail: `${BIN_DIR} is not on your PATH. Add this line to ${file}, then open a new terminal:\n\n${line}`
    })
  } catch (error) {
    await show({ type: 'error', message: 'Could not install the snowy command.', detail: (error as Error).message })
  }
}
