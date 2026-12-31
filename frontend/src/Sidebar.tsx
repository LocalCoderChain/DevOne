import { useEffect, useRef, useState } from 'react'
import { BarChart3, BookOpen, Code2, FileText, Folder, Home, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import type { Check, Project } from './api'

export type View = 'chat' | 'docs' | 'review' | 'readme' | 'usage'

export const VIEWS = [
  { id: 'chat', label: 'Chat', title: 'Home', icon: Home },
  { id: 'docs', label: 'Docs', title: 'Documentation', icon: BookOpen },
  { id: 'review', label: 'Review', title: 'Code review', icon: Code2 },
  { id: 'readme', label: 'README', title: 'README generator', icon: FileText },
  { id: 'usage', label: 'Usage', title: 'Usage stats', icon: BarChart3 },
] as const

interface Props {
  view: View
  projects: Project[]
  active: string
  checks: Check[]
  onView: (v: View) => void
  onHome: () => void
  onSelect: (name: string) => void
  onDelete: (name: string) => void
  onCheckUpdates: (name: string) => void
  onConnect: () => void
  onUpload: () => void
}

export function Sidebar(props: Props) {
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const shown = props.projects.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
  const done = props.checks.filter((c) => c.ok).length

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="logo">D</span> DevOne
      </div>

      <label className="search">
        <Search size={16} />
        <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects" />
        <kbd>Ctrl K</kbd>
      </label>

      <nav>
        {VIEWS.map(({ id, title, icon: Icon }) => (
          <button key={id} className={`nav ${props.view === id ? 'active' : ''}`}
            onClick={() => (id === 'chat' ? props.onHome() : props.onView(id))}>
            <Icon size={16} /> {title}
          </button>
        ))}
      </nav>

      <div className="section">
        PROJECTS
        <button title="Connect a GitHub repo" onClick={props.onConnect}><Plus size={15} /></button>
      </div>

      <div className="projects">
        {shown.map((p) => (
          <div key={p.name} className={`project ${props.active === p.name ? 'active' : ''}`}>
            <button className="name" title={p.commit ? `${p.name} @ ${p.commit.slice(0, 7)}` : p.name}
              onClick={() => props.onSelect(p.name)}>
              <Folder size={15} /> <span>{p.name}</span>
            </button>
            {p.repo && (
              <button className="action" title="Check for updates" onClick={() => props.onCheckUpdates(p.name)}>
                <RefreshCw size={14} />
              </button>
            )}
            <button className="action" title="Delete project" onClick={() => props.onDelete(p.name)}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {!props.projects.length && <p className="muted">No projects yet.</p>}
      </div>

      <button className="nav" onClick={props.onConnect}><Plus size={16} /> Connect repo</button>
      <button className="nav" onClick={props.onUpload}><Upload size={16} /> Upload files</button>

      {props.checks.length > 0 && (
        <details className="setup" open={done < props.checks.length}>
          <summary>Setup {done}/{props.checks.length}</summary>
          <div className="meter">
            {props.checks.map((c, i) => <span key={c.label} className={i < done ? 'on' : ''} />)}
          </div>
          {props.checks.map((c) => (
            <div key={c.label} className={c.ok ? 'muted' : 'missing'}>{c.ok ? '✓' : '✗'} {c.label}</div>
          ))}
        </details>
      )}
    </aside>
  )
}
