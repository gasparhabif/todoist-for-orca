import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const cli = process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca'

export async function showPanel(signal: AbortSignal) {
  try {
    await execute(cli, ['plugin', 'open', 'gasparhabif.todoist-app', '--panel', 'todoist', '--json'], {
      timeout: 8000,
      signal,
    })
  } catch {
    throw new Error('Select Todoist in the right sidebar of an open workspace.')
  }
}

export async function quickAdd(signal: AbortSignal) {
  try {
    await execute('/usr/bin/open', ['-b', 'com.todoist.mac.Todoist', 'todoist://openquickadd'], {
      timeout: 8000,
      signal,
    })
  } catch {
    throw new Error('Check Todoist for Mac or press Q in the Todoist panel.')
  }
}
