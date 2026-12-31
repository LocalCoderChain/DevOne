import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Box, Folder, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { ChatMessage, Models, Project } from './api'
import { Busy, Markdown } from './common'

const LONG_SESSION_TOKENS = 50_000
const EXAMPLES = ['Explain the main function', 'What does the parser do?', 'How is data stored?']

interface Props {
  messages: ChatMessage[]
  tokens: number
  thinking: boolean
  projects: Project[]
  project: string
  models: Models
  model: string
  topK: number
  showTools: boolean
  onProject: (v: string) => void
  onModel: (v: string) => void
  onTopK: (v: number) => void
  onShowTools: (v: boolean) => void
  onUpload: () => void
  onClear: () => void
  onSend: (question: string) => void
}

export function Chat(props: Props) {
  const [text, setText] = useState('')
  const [options, setOptions] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const empty = !props.messages.length
  const canSend = !!text.trim() && !!props.project && !props.thinking

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' })
  }, [props.messages.length, props.thinking])

  function send() {
    if (!canSend) return
    props.onSend(text.trim())
    setText('')
  }

  const composer = (
    <div className="composer">
      <textarea
        rows={3}
        value={text}
        placeholder={props.project ? 'Ask DevOne to explain, find, or review your code...' : 'Connect a repo or upload a file to start'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send()
          }
        }}
      />
      <div className="toolbar">
        <label className="pill">
          <Folder size={14} />
          <select value={props.project} onChange={(e) => props.onProject(e.target.value)} aria-label="Project">
            {!props.projects.length && <option value="">No project</option>}
            {props.projects.map((p) => <option key={p.name}>{p.name}</option>)}
          </select>
        </label>
        <label className="pill">
          <Box size={14} />
          <select value={props.model} onChange={(e) => props.onModel(e.target.value)} aria-label="Model">
            {props.models.models.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <button className="pill" title="Upload source files" onClick={props.onUpload}><Plus size={14} /></button>
        <span className="spacer" />
        <div className="popover-anchor">
          <button className="pill" onClick={() => setOptions(!options)}>
            <SlidersHorizontal size={14} /> Options
          </button>
          {options && (
            <div className="popover">
              <label>
                Top-K retrieved chunks: <b>{props.topK}</b>
                <input type="range" min={2} max={12} value={props.topK} onChange={(e) => props.onTopK(+e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={props.showTools} onChange={(e) => props.onShowTools(e.target.checked)} />
                Show tool activity
              </label>
              <div className="muted">Embeddings: mxbai-embed-large</div>
            </div>
          )}
        </div>
        <button className="send" disabled={!canSend} onClick={send} title="Send"><ArrowUp size={18} /></button>
      </div>
    </div>
  )

  if (empty) {
    return (
      <div className="hero">
        <h1>What would you like<br />to understand today?</h1>
        {composer}
        <div className="examples">
          {EXAMPLES.map((e) => <button key={e} className="pill" onClick={() => setText(e)}>{e}</button>)}
        </div>
        {!props.models.available && <div className="error">No Groq models found. Check GROQ_API_KEY in your .env file.</div>}
      </div>
    )
  }

  return (
    <div className="chat">
      <div className="messages">
        {props.messages.map((m, i) => (
          <div key={i} className={`message ${m.role} ${m.failed ? 'failed' : ''}`}>
            {m.role === 'user' ? m.content : <Markdown text={m.content} />}
            {props.showTools && !!m.tools?.length && (
              <details className="tools">
                <summary>Tool activity ({m.tools.length})</summary>
                {m.tools.map((t, j) => (
                  <div key={j}>
                    <code>{t.name}</code>
                    <pre>{t.output}</pre>
                  </div>
                ))}
              </details>
            )}
          </div>
        ))}
        {props.thinking && <Busy label="Thinking..." />}
        <div ref={end} />
      </div>
      <div className="dock">
        {props.tokens > LONG_SESSION_TOKENS && (
          <div className="notice">
            This conversation has used about {props.tokens.toLocaleString()} tokens. Each question resends the full
            history, so clearing the chat keeps answers faster and cheaper.
          </div>
        )}
        <button className="pill clear" disabled={props.thinking} onClick={props.onClear}><Trash2 size={13} /> Clear chat</button>
        {composer}
      </div>
    </div>
  )
}
