import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Images are dropped: an answer built from an untrusted repo could use an image
// URL to send data to another server.
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null,
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

export function Busy({ label }: { label: string }) {
  return (
    <div className="busy">
      <Loader2 size={16} className="spin" /> {label}
    </div>
  )
}

/** Tracks one long-running action: its progress label and any error. */
export function useTask() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function run(label: string, work: (setLabel: (s: string) => void) => Promise<void>) {
    setBusy(label)
    setError('')
    try {
      await work(setBusy)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return { busy, error, run }
}

export function Result({ text, filename }: { text: string; filename?: string }) {
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: filename })
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="card">
      {filename && (
        <button className="pill float-right" onClick={download}>
          <Download size={14} /> Download
        </button>
      )}
      <Markdown text={text} />
    </div>
  )
}
