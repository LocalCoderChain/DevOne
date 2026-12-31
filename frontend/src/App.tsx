import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  del, get, post, postStream, upload,
  type ChatMessage, type ChatReply, type Check, type Files, type Models, type Project, type SyncResult,
} from './api'
import { Chat } from './Chat'
import { Busy, useTask } from './common'
import { Sidebar, VIEWS, type View } from './Sidebar'
import { DocsView, ReadmeView, ReviewView, UsageView } from './views'

const NO_FILES: Files = { files: [], functions: 0, classes: 0, chunks: 0 }

export default function App() {
  const [view, setView] = useState<View>('chat')
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState('')
  const [files, setFiles] = useState<Files>(NO_FILES)
  const [filesVersion, setFilesVersion] = useState(0)
  const [models, setModels] = useState<Models>({ models: [], available: true, default: '' })
  const [model, setModel] = useState('')
  const [checks, setChecks] = useState<Check[]>([])
  const [topK, setTopK] = useState(6)
  const [showTools, setShowTools] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [tokens, setTokens] = useState(0)
  const [thinking, setThinking] = useState(false)
  const [notice, setNotice] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [repoUrl, setRepoUrl] = useState('')
  const sync = useTask()
  const fileInput = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async (select?: string) => {
    const list = await get<Project[]>('/projects')
    setProjects(list)
    setProject((current) => {
      const wanted = select ?? current
      return list.some((p) => p.name === wanted) ? wanted : list[0]?.name ?? ''
    })
    setFilesVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    const fail = (e: Error) => setNotice(e.message)
    refresh().catch(fail)
    get<Models>('/models').then((m) => {
      setModels(m)
      setModel(m.models.includes(m.default) ? m.default : m.models[0])
    }, fail)
    get<{ checks: Check[] }>('/status').then((s) => setChecks(s.checks), fail)
  }, [refresh])

  useEffect(() => {
    let stale = false
    setFiles(NO_FILES)
    if (project) {
      get<Files>(`/files?project=${encodeURIComponent(project)}`).then(
        (f) => !stale && setFiles(f),
        (e) => setNotice(e.message),
      )
    }
    return () => { stale = true }
  }, [project, filesVersion])

  async function send(question: string) {
    // Failed turns and their questions are left out of the history.
    const history = messages
      .filter((m, i) => !m.failed && !messages[i + 1]?.failed)
      .map(({ role, content }) => ({ role, content }))
    setMessages((all) => [...all, { role: 'user', content: question }])
    setThinking(true)
    try {
      const reply = await post<ChatReply>('/chat', { question, project, model, top_k: topK, history })
      setMessages((all) => [...all, { role: 'assistant', content: reply.answer, tools: reply.tools }])
      setTokens((t) => t + reply.tokens)
    } catch (e) {
      setMessages((all) => [...all, { role: 'assistant', content: (e as Error).message, failed: true }])
    } finally {
      setThinking(false)
    }
  }

  function connect() {
    sync.run('Cloning and indexing repository...', async (setLabel) => {
      const r = await postStream<SyncResult>('/repos/sync', { url: repoUrl },
        (p) => setLabel(`Ingesting ${p.done}/${p.total}: ${p.path}`))
      const commit = r.commit_sha.slice(0, 7)
      setNotice(r.status === 'up_to_date'
        ? `${r.collection} is already up to date (commit ${commit}).`
        : `${r.collection} ${r.status === 'first_ingest' ? 'connected' : 'synced'}: ${r.files_ingested} files updated, `
          + `${r.files_deleted} removed, ${r.total_chunks} chunks (commit ${commit}, ${r.elapsed_seconds}s).`)
      setConnecting(false)
      setRepoUrl('')
      await refresh(r.collection)
    })
  }

  async function uploadFiles(list: FileList | null) {
    if (!list?.length) return
    const picked = Array.from(list)
    setNotice(`Parsing and embedding ${picked.length} file(s)...`)
    try {
      const result = await upload(picked)
      setNotice(result.files
        .map((f) => `${f.name}: ${f.functions} functions, ${f.classes} classes, ${f.total_chunks} chunks`)
        .join(' | '))
      await refresh(result.collection)
    } catch (e) {
      setNotice((e as Error).message)
    }
  }

  async function remove(name: string) {
    if (!window.confirm(`Delete "${name}" and its indexed data?`)) return
    try {
      await del(`/projects?name=${encodeURIComponent(name)}`)
      setNotice(`Deleted ${name}.`)
      await refresh()
    } catch (e) {
      setNotice((e as Error).message)
    }
  }

  async function checkUpdates(name: string) {
    setNotice(`Checking ${name} for updates...`)
    try {
      const { status } = await get<{ status: string }>(`/projects/updates?name=${encodeURIComponent(name)}`)
      setNotice(status === 'up_to_date' ? `${name} is up to date.`
        : status === 'behind' ? `${name} has new commits. Connect it again to sync.`
          : `Could not check ${name}: it is not cloned locally.`)
    } catch (e) {
      setNotice((e as Error).message)
    }
  }

  const clearChat = () => { setMessages([]); setTokens(0) }
  const openUpload = () => fileInput.current?.click()
  const props = { project, model, files }

  return (
    <div className="app">
      <Sidebar
        view={view} projects={projects} active={project} checks={checks}
        onView={setView}
        // Home returns to the empty prompt screen.
        onHome={() => { setView('chat'); if (!thinking) clearChat() }}
        onSelect={setProject} onDelete={remove} onCheckUpdates={checkUpdates}
        onConnect={() => setConnecting(true)} onUpload={openUpload}
      />

      <div className="content">
        <header>
          <div className="tabs">
            {VIEWS.map(({ id, label, icon: Icon }) => (
              <button key={id} className={view === id ? 'active' : ''} onClick={() => setView(id)}>
                <Icon size={15} /> <span>{label}</span>
              </button>
            ))}
          </div>
        </header>

        <main>
          {notice && (
            <div className="toast">
              {notice}
              <button onClick={() => setNotice('')} title="Dismiss"><X size={14} /></button>
            </div>
          )}
          {/* All views stay mounted so switching tabs keeps their results. */}
          <section hidden={view !== 'chat'} className="fill">
            <Chat
              messages={messages} tokens={tokens} thinking={thinking} projects={projects} project={project}
              models={models} model={model} topK={topK} showTools={showTools}
              onProject={setProject} onModel={setModel} onTopK={setTopK} onShowTools={setShowTools}
              onUpload={openUpload} onClear={clearChat} onSend={send}
            />
          </section>
          <section hidden={view !== 'docs'} className="page">
            <h2>Generate documentation <small>{project}</small></h2>
            <DocsView key={project} {...props} />
          </section>
          <section hidden={view !== 'review'} className="page">
            <h2>Code review</h2>
            <ReviewView model={model} />
          </section>
          <section hidden={view !== 'readme'} className="page">
            <h2>README generator <small>{project}</small></h2>
            <ReadmeView key={project} {...props} />
          </section>
          <section hidden={view !== 'usage'} className="page">
            <h2>Token usage</h2>
            <UsageView project={project} visible={view === 'usage'} />
          </section>
        </main>
      </div>

      <input ref={fileInput} type="file" hidden multiple accept=".py,.java,.js,.cpp,.c"
        onChange={(e) => { uploadFiles(e.target.files); e.target.value = '' }} />

      {connecting && (
        <div className="backdrop" onClick={() => setConnecting(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); if (repoUrl.trim() && !sync.busy) connect() }}>
            <h3>Connect a GitHub repo</h3>
            <p className="muted">Connecting a repo that is already listed syncs its latest changes.</p>
            <input autoFocus value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo" />
            {sync.busy && <Busy label={sync.busy} />}
            {sync.error && <div className="error">{sync.error}</div>}
            <div className="row">
              <button type="button" className="pill" onClick={() => setConnecting(false)}>Close</button>
              <button className="primary" disabled={!!sync.busy || !repoUrl.trim()}>Connect / Sync</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
