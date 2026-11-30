const vscode = require('vscode')
const path = require('node:path').posix
const { assignments, missingKeys, blankAssignments } = require('./dotenv.cjs')
const { watchSetup } = require('./setup-notifications.cjs')

const templateName = '.env.example'
const pattern = '{.env,.env.*}'
const selector = [{ scheme: 'file', pattern: '**/.env' }, { scheme: 'file', pattern: '**/.env.*' }]
const addCommand = 'envManager.addMissingKeys'
const diagnosticCode = 'missing-template-keys'
const isEnvName = name => name === '.env' || /^\.env\..+$/i.test(name)
const isEnv = uri => uri.scheme === 'file' && isEnvName(path.basename(uri.path))
const directoryOf = uri => uri.with({ path: path.dirname(uri.path) })

async function readAssignments(uri, openDocs) {
  const open = openDocs.get(uri.toString())
  if (open) return assignments(open.getText())
  try {
    const bytes = await vscode.workspace.fs.readFile(uri)
    return assignments(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return undefined
  }
}

function openEnvDocuments() {
  return new Map(vscode.workspace.textDocuments.filter(doc => isEnv(doc.uri))
    .map(doc => [doc.uri.toString(), doc]))
}

async function directoryFiles(directory, openDocs) {
  let listed
  try {
    listed = await vscode.workspace.fs.readDirectory(directory)
  } catch {
    listed = []
  }
  const files = new Map(listed.filter(([name, type]) => type === vscode.FileType.File && isEnvName(name))
    .map(([name]) => [name, vscode.Uri.joinPath(directory, name)]))
  for (const doc of openDocs.values()) {
    if (doc.isDirty && directoryOf(doc.uri).toString() === directory.toString()) {
      files.set(path.basename(doc.uri.path), doc.uri)
    }
  }
  const pairs = await Promise.all([...files].map(async ([name, uri]) => [name, await readAssignments(uri, openDocs)]))
  return new Map(pairs.filter(([, result]) => result))
}

function activate(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('Env Sibling')
  const lensChanges = new vscode.EventEmitter()
  const sameStyle = vscode.window.createTextEditorDecorationType({ color: new vscode.ThemeColor('charts.green') })
  const differentStyle = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor('charts.yellow'),
    after: { color: new vscode.ThemeColor('charts.yellow'), margin: '0 0 0 1.5em' }
  })
  const missingStyle = vscode.window.createTextEditorDecorationType({
    overviewRulerColor: new vscode.ThemeColor('charts.red'),
    overviewRulerLane: vscode.OverviewRulerLane.Right
  })
  const watchers = new Map()
  const missingByDocument = new Map()
  let timer
  let generation = 0

  function schedule() {
    generation++
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(generation), 100)
  }

  function syncWatchers() {
    const directories = new Map(vscode.window.visibleTextEditors
      .filter(editor => isEnv(editor.document.uri))
      .map(editor => directoryOf(editor.document.uri))
      .map(uri => [uri.toString(), uri]))
    for (const [id, watcher] of watchers) {
      if (!directories.has(id)) {
        watcher.dispose()
        watchers.delete(id)
      }
    }
    for (const [id, uri] of directories) {
      if (watchers.has(id)) continue
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(uri, pattern))
      watcher.onDidCreate(schedule)
      watcher.onDidChange(schedule)
      watcher.onDidDelete(schedule)
      watchers.set(id, watcher)
    }
    schedule()
  }

  async function refresh(request) {
    const editors = vscode.window.visibleTextEditors.filter(editor => isEnv(editor.document.uri))
    const openDocs = openEnvDocuments()
    const groups = new Map()
    for (const { document } of editors) {
      const directory = directoryOf(document.uri)
      const id = directory.toString()
      if (!groups.has(id)) groups.set(id, directoryFiles(directory, openDocs))
    }
    await Promise.all(groups.values())
    if (request !== generation) return
    missingByDocument.clear()
    diagnostics.clear()
    for (const editor of editors) {
      const { document } = editor
      const files = await groups.get(directoryOf(document.uri).toString())
      if (request !== generation) return
      const name = path.basename(document.uri.path)
      const current = assignments(document.getText())
      const same = []
      const different = []
      const missingMarkers = []
      if (name !== templateName) {
        const peers = [...files].filter(([peer]) => peer !== name && peer !== templateName)
        for (const entry of current.values()) {
          const compared = peers.filter(([, keys]) => keys.has(entry.key))
          if (!compared.length) continue
          const mismatched = compared.filter(([, keys]) => keys.get(entry.key).value !== entry.value)
            .map(([peer]) => peer)
          const range = document.lineAt(document.positionAt(entry.offset).line).range
          const label = mismatched.length ? 'Differs from ' + mismatched.join(', ') :
            'Matches ' + compared.map(([peer]) => peer).join(', ')
          const hoverMessage = new vscode.MarkdownString().appendText(label)
          if (mismatched.length) {
            const short = 'Differs from ' + mismatched.slice(0, 2).join(', ') +
              (mismatched.length > 2 ? ` +${mismatched.length - 2}` : '')
            different.push({ range, hoverMessage, renderOptions: { after: { contentText: short } } })
          } else {
            same.push({ range, hoverMessage })
          }
        }
        const missing = missingKeys(current, files.get(templateName))
        if (missing.length) {
          const range = document.lineAt(0).range
          const diagnostic = new vscode.Diagnostic(range, `Missing from this file (${templateName})\n${missing.join(', ')}`, vscode.DiagnosticSeverity.Warning)
          diagnostic.source = 'Env Sibling'
          diagnostic.code = diagnosticCode
          diagnostics.set(document.uri, [diagnostic])
          missingByDocument.set(document.uri.toString(), missing)
          missingMarkers.push(range)
        }
      }
      editor.setDecorations(sameStyle, same)
      editor.setDecorations(differentStyle, different)
      editor.setDecorations(missingStyle, missingMarkers)
    }
    lensChanges.fire()
  }

  context.subscriptions.push(diagnostics, lensChanges, sameStyle, differentStyle, missingStyle,
    vscode.window.onDidChangeVisibleTextEditors(syncWatchers),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.contentChanges.length && isEnv(event.document.uri)) schedule()
    }),
    vscode.workspace.onDidCloseTextDocument(doc => { if (isEnv(doc.uri)) schedule() }),
    vscode.languages.registerCodeLensProvider(selector, {
      onDidChangeCodeLenses: lensChanges.event,
      provideCodeLenses(document) {
        const missing = missingByDocument.get(document.uri.toString())
        if (!missing?.length) return []
        const preview = missing.length === 1 ? missing[0] : `${missing.length} missing keys`
        return [new vscode.CodeLens(document.lineAt(0).range, {
          title: `Add ${preview} from .env.example`,
          tooltip: missing.join(', '),
          command: addCommand,
          arguments: [document.uri]
        })]
      }
    }),
    vscode.languages.registerCodeActionsProvider(selector, {
      provideCodeActions(document, _range, { diagnostics: relevant }) {
        const diagnostic = relevant.find(item => item.source === 'Env Sibling' && item.code === diagnosticCode)
        if (!diagnostic) return []
        const action = new vscode.CodeAction('Add missing keys with empty values', vscode.CodeActionKind.QuickFix)
        action.diagnostics = [diagnostic]
        action.command = { title: action.title, command: addCommand, arguments: [document.uri] }
        return [action]
      }
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand(addCommand, async uri => {
      if (!(uri instanceof vscode.Uri) || !isEnv(uri) || path.basename(uri.path) === templateName) return
      const editor = vscode.window.visibleTextEditors.find(item => item.document.uri.toString() === uri.toString())
      if (!editor) return
      const { document } = editor
      const files = await directoryFiles(directoryOf(uri), openEnvDocuments())
      if (document.isClosed) return
      const source = document.getText()
      const missing = missingKeys(assignments(source), files.get(templateName))
      if (!missing.length) return
      const newline = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n'
      const prefix = source && !source.endsWith('\n') ? newline : ''
      const block = blankAssignments(missing, newline)
      const applied = await editor.edit(edit => edit.insert(document.positionAt(source.length), prefix + block))
      if (!applied) await vscode.window.showWarningMessage('Env Sibling could not add the keys. Try again.')
    }),
    { dispose() {
      generation++
      clearTimeout(timer)
      for (const watcher of watchers.values()) watcher.dispose()
    } }
  )
  watchSetup(context, addCommand)
  syncWatchers()
}

module.exports = { activate }
