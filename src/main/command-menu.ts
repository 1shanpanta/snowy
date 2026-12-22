import { app, dialog, type BrowserWindow } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CommandState } from '../shared/types'
import { installShim, isCurrentShim, isOnPath, loginShellPath, pathCommand } from './install-command'

// In the packaged app the command sits inside app.asar. Electron reads it as Node does.
const cliPath = () => join(app.getAppPath(), 'out', 'main', 'snowy.js')
const binDir = () => join(homedir(), '.local', 'bin')

// Only a yes is kept: the user can fix the PATH while snowy runs, and the login shell is slow to ask.
let onPath = false

/** The command that puts snowy on this user's PATH. */
export const userPathCommand = () => pathCommand(process.env['SHELL'], binDir(), homedir())

export async function commandState(): Promise<CommandState> {
  if (!isCurrentShim(binDir(), process.execPath, cliPath())) return { kind: 'missing' }
  if (!onPath) {
    const shell = process.env['SHELL']
    onPath = isOnPath(binDir(), (shell && (await loginShellPath(shell))) || process.env['PATH'])
  }
  return onPath ? { kind: 'ready' } : { kind: 'path', line: userPathCommand() }
}

export async function installCommand(): Promise<CommandState> {
  try {
    installShim(binDir(), process.execPath, cliPath())
  } catch (error) {
    return { kind: 'failed', message: (error as Error).message }
  }
  return commandState()
}

/** File > Install snowy Command. A menu item has no place to show its result, so a message box is fine here. */
export async function runInstallCommand(parent: BrowserWindow): Promise<void> {
  const result = await installCommand()
  const box: Electron.MessageBoxOptions =
    result.kind === 'failed'
      ? { type: 'error', message: 'Could not install the snowy command.', detail: result.message }
      : result.kind === 'path'
        ? { message: 'The snowy command is installed. One more step.', detail: `Run this, then open a new terminal:\n\n${result.line}` }
        : { message: 'The snowy command is installed.', detail: 'To connect an agent, open Home and go to step 2.' }
  await dialog.showMessageBox(parent, { buttons: ['OK'], ...box })
}
