import { useEffect, useState } from 'react'
import { get, post, postStream, type Files, type Usage } from './api'
import { Busy, Result, useTask } from './common'

interface ProjectProps {
  project: string
  model: string
  files: Files
}

const DOC_KINDS = [
  ['summary', 'File Summary'],
  ['functions', 'Function Docs'],
  ['classes', 'Class Docs'],
  ['issues', 'Find Issues'],
  ['improvements', 'Suggest Improvements'],
]

function Segmented({ options, value, onChange }: { options: string[][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="segmented">
      {options.map(([id, label]) => (
        <button key={id} className={id === value ? 'active' : ''} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}

const Empty = () => <div className="empty">Nothing indexed yet. Connect a repo or upload a file first.</div>

export function DocsView({ project, model, files }: ProjectProps) {
  const overview = useTask()
  const docs = useTask()
  const [overviewText, setOverviewText] = useState('')
  const [picked, setPicked] = useState('')
  const [kind, setKind] = useState('summary')
  const [result, setResult] = useState<{ text: string; filename: string }>()
  const file = files.files.includes(picked) ? picked : files.files[0]

  if (!file) return <Empty />

  const summarize = () =>
    overview.run('Analyzing project...', async (setLabel) => {
      setOverviewText(await postStream<string>('/overview', { project, model },
        (p) => setLabel(`Summarizing ${p.done}/${p.total}: ${p.path}`)))
    })

  const generate = () =>
    docs.run('Generating...', async () => {
      setResult(undefined)
      const data = await post<{ markdown: string }>('/docs', { project, model, file, kind })
      setResult({ text: data.markdown, filename: `${file.split(/[\\/]/).pop()}_${kind}.md` })
    })

  return (
    <>
      <div className="stats">
        <Stat label="Files" value={files.files.length} />
        <Stat label="Functions" value={files.functions} />
        <Stat label="Classes" value={files.classes} />
        <Stat label="Chunks" value={files.chunks} />
      </div>

      <h3>Project overview</h3>
      <button className="primary" disabled={!!overview.busy} onClick={summarize}>Summarize this project</button>
      {overview.busy && <Busy label={overview.busy} />}
      {overview.error && <div className="error">{overview.error}</div>}
      {overviewText && <Result text={overviewText} filename="overview.md" />}

      <h3>File documentation</h3>
      <select value={file} onChange={(e) => setPicked(e.target.value)}>
        {files.files.map((f) => <option key={f}>{f}</option>)}
      </select>
      <Segmented options={DOC_KINDS} value={kind} onChange={setKind} />
      <button className="primary" disabled={!!docs.busy} onClick={generate}>Generate documentation</button>
      {docs.busy && <Busy label={docs.busy} />}
      {docs.error && <div className="error">{docs.error}</div>}
      {result && <Result {...result} />}
    </>
  )
}

export function ReviewView({ model }: { model: string }) {
  const task = useTask()
  const [code, setCode] = useState('')
  const [filename, setFilename] = useState('snippet.py')
  const [kind, setKind] = useState('issues')
  const [result, setResult] = useState('')

  const review = () =>
    task.run('Reviewing code...', async () => {
      setResult('')
      setResult((await post<{ markdown: string }>('/review', { code, filename, model, kind })).markdown)
    })

  return (
    <>
      <textarea className="code" rows={14} value={code} onChange={(e) => setCode(e.target.value)}
        placeholder="Paste any function, class, or code block here..." spellCheck={false} />
      <input value={filename} onChange={(e) => setFilename(e.target.value)} aria-label="Filename" />
      <Segmented options={DOC_KINDS.slice(3)} value={kind} onChange={setKind} />
      <button className="primary" disabled={!!task.busy || !code.trim()} onClick={review}>Run code review</button>
      {task.busy && <Busy label={task.busy} />}
      {task.error && <div className="error">{task.error}</div>}
      {result && <Result text={result} />}
    </>
  )
}

export function ReadmeView({ project, model, files }: ProjectProps) {
  const task = useTask()
  const [result, setResult] = useState('')

  if (!files.files.length) return <Empty />

  const generate = () =>
    task.run('Analysing codebase and writing README...', async () => {
      setResult('')
      setResult((await post<{ markdown: string }>('/readme', { project, model })).markdown)
    })

  return (
    <>
      <div className="card">
        Built from <b>{files.files.length} file(s)</b>:
        <div className="chips">{files.files.map((f) => <code key={f}>{f}</code>)}</div>
      </div>
      <button className="primary" disabled={!!task.busy} onClick={generate}>Generate README.md</button>
      {task.busy && <Busy label={task.busy} />}
      {task.error && <div className="error">{task.error}</div>}
      {result && <Result text={result} filename="README.md" />}
    </>
  )
}

const Stat = ({ label, value }: { label: string; value: number }) => (
  <div className="stat">
    <span>{label}</span>
    <strong>{value.toLocaleString()}</strong>
  </div>
)

export function UsageView({ project, visible }: { project: string; visible: boolean }) {
  const [scope, setScope] = useState('all')
  const [usage, setUsage] = useState<Usage>()
  const [error, setError] = useState('')

  // Reloads each time the tab is opened, so new calls show up.
  useEffect(() => {
    if (!visible) return
    const query = scope === 'active' ? `?project=${encodeURIComponent(project)}` : ''
    get<Usage>(`/usage${query}`).then((u) => { setUsage(u); setError('') }, (e) => setError(e.message))
  }, [visible, scope, project])

  return (
    <>
      <Segmented options={[['all', 'All projects'], ['active', 'Active project only']]} value={scope} onChange={setScope} />
      {error && <div className="error">{error}</div>}
      {usage && !usage.total_queries && (
        <div className="empty">No usage logged yet. Ask something in Chat or generate some docs first.</div>
      )}
      {usage && usage.total_queries > 0 && (
        <>
          <div className="stats">
            <Stat label="Queries" value={usage.total_queries} />
            <Stat label="Input tokens" value={usage.total_input_tokens} />
            <Stat label="Output tokens" value={usage.total_output_tokens} />
            <Stat label="Total tokens" value={usage.total_tokens} />
          </div>
          <h3>By model</h3>
          {Object.entries(usage.by_model).map(([name, d]) => (
            <div className="card" key={name}>
              <code>{name}</code> {d.queries} calls, {d.input.toLocaleString()} in / {d.output.toLocaleString()} out /{' '}
              {d.total.toLocaleString()} total tokens
            </div>
          ))}
          <h3>Recent activity</h3>
          {usage.recent.map((r, i) => (
            <div className="muted" key={i}>
              {r.timestamp} · {r.source} · {r.model} · {r.total_tokens.toLocaleString()} tokens
            </div>
          ))}
        </>
      )}
    </>
  )
}
