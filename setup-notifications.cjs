const vscode = require('vscode')
const { lstat, readFile, writeFile } = require('node:fs/promises')
const path = require('node:path').posix
const { assignments, missingKeys, blankAssignments } = require('./dotenv.cjs')

const templateName = '.env.example'
const localName = '.env'
const createAction = 'Create .env'
const addAction = 'Add Missing Keys'
const ignored = new Set(['.git', 'node_modules', '.venv', 'vendor'])
const decoder = new TextDecoder('utf-8', { fatal: true })

async function fileInfo(uri) {
  try {
    return await lstat(uri.fsPath)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function setupState(directory) {
  const template = vscode.Uri.joinPath(directory, templateName)
  const local = vscode.Uri.joinPath(directory, localName)
  const templateInfo = await fileInfo(template)
  if (!templateInfo?.isFile()) return
  const source = decoder.decode(await readFile(template.fsPath))
  const templateEntries = assignments(source)
  const localInfo = await fileInfo(local)
  if (!localInfo) {
    const newline = source.includes('\r\n') ? '\r\n' : '\n'
    return { local, create: true, contents: blankAssignments([...templateEntries.keys()], newline) }
  }
  if (!localInfo.isFile()) return
  const current = decoder.decode(await readFile(local.fsPath))
  const missing = missingKeys(assignments(current), templateEntries)
  if (missing.length) return { local, create: false, missing }
}

function watchSetup(context, addCommand) {
  const queued = new Map()
  const notified = new Map()
  let disposed = false

  function schedule(directory) {
    const id = directory.toString()
    clearTimeout(queued.get(id))
    const timer = setTimeout(async () => {
      let state
      try { state = await setupState(directory) } catch {}
      if (queued.get(id) !== timer || disposed) return
      queued.delete(id)
      if (!state) {
        notified.delete(id)
        return
      }
      const signature = state.create ? createAction : JSON.stringify([...state.missing].sort())
      if (notified.get(id) === signature) return
      notified.set(id, signature)
      const label = vscode.workspace.asRelativePath(state.local, true)
      const count = state.missing?.length
      const message = state.create ? `Env Manager found .env.example but no ${label}. Create it with blank values?` :
        `Env Manager found ${count} missing ${count === 1 ? 'key' : 'keys'} in ${label} from .env.example.`
      const action = state.create ? createAction : addAction
      try {
        const clicked = await vscode.window.showInformationMessage(message, action)
        if (clicked !== action || disposed) return
        const latest = await setupState(directory)
        if (!latest || latest.create !== state.create) return
        if (latest.create) {
          await writeFile(latest.local.fsPath, latest.contents, { flag: 'wx', mode: 0o600 })
        }
        const document = await vscode.workspace.openTextDocument(latest.local)
        await vscode.window.showTextDocument(document)
        if (!latest.create) await vscode.commands.executeCommand(addCommand, latest.local)
      } catch (error) {
        if (error.code !== 'EEXIST') {
          notified.delete(id)
          void vscode.window.showWarningMessage('Env Manager could not update .env. Check that the folder and file are writable.')
        }
      } finally {
        if (!disposed && state.create) schedule(directory)
      }
    }, 250)
    queued.set(id, timer)
  }

  function check(uri) {
    if (disposed || uri.scheme !== 'file') return
    const parts = vscode.workspace.asRelativePath(uri, false).split(/[\\/]/)
    if (parts.some(part => ignored.has(part))) return
    schedule(uri.with({ path: path.dirname(uri.path) }))
  }

  const discover = async () => {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme === 'file') check(vscode.Uri.joinPath(folder.uri, templateName))
    }
    try {
      const templates = await vscode.workspace.findFiles('**/.env.example', '**/{.git,node_modules,.venv,vendor}/**')
      for (const template of templates) check(template)
    } catch {}
  }
  const checkVisible = editors => {
    for (const { document } of editors) {
      if (/^\.env(?:\..+)?$/i.test(path.basename(document.uri.path))) check(document.uri)
    }
  }
  const watcher = vscode.workspace.createFileSystemWatcher('**/{.env,.env.example}')
  context.subscriptions.push(watcher, watcher.onDidCreate(check), watcher.onDidChange(check), watcher.onDidDelete(check),
    vscode.workspace.onDidChangeWorkspaceFolders(discover),
    vscode.workspace.onDidSaveTextDocument(document => {
      if ([localName, templateName].includes(path.basename(document.uri.path))) check(document.uri)
    }),
    vscode.window.onDidChangeVisibleTextEditors(checkVisible),
    { dispose() {
      disposed = true
      for (const timer of queued.values()) clearTimeout(timer)
      queued.clear()
    } })
  checkVisible(vscode.window.visibleTextEditors)
  void discover()
}

module.exports = { watchSetup }
