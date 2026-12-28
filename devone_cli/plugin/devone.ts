// DevOne plugin: exposes DevOne's semantic code search as a native tool.
// It runs devone_cli/search.py directly as a child process.
import { execFile } from "node:child_process"

// Same rules as src/secrets_guard.py.
const BLOCKED = /(\.env(\..*)?|\.pem|\.key)$|^(id_rsa|id_ed25519)|^credentials.*\.json$/i
const SECRET = /(gsk_|ghp_|github_pat_|sk-)[A-Za-z0-9_-]{16,}/g
const isSensitive = (path: string) => {
  const name = path.split(/[\\/]/).pop()!.replace(/[. ]+$/, "")
  return name.toLowerCase() !== ".env.example" && BLOCKED.test(name)
}

export default {
  id: "devone",
  async setup(ctx: any) {
    // Send the model only the tools DevOne uses: fewer tokens, and nothing unexpected.
    const keep = new Set(["read", "grep", "glob", "edit", "write", "patch", "shell", "devone_search"])
    await ctx.session.hook("context", (event: any) => {
      for (const name of Object.keys(event.tools)) if (!keep.has(name)) delete event.tools[name]
    })

    // grep has no file-level permission, so guard it here: refuse a search aimed
    // at a secrets file, and drop such files and key-shaped strings from results.
    await ctx.tool.hook("execute.before", (event: any) => {
      if (event.tool !== "grep") return
      const { path, include } = event.input ?? {}
      if ([path, include].some((p) => p && isSensitive(p))) throw new Error("Blocked: secrets file.")
    })
    await ctx.tool.hook("execute.after", (event: any) => {
      if (event.tool !== "grep" || event.status !== "completed") return
      const matches = (event.result.output ?? [])
        .filter((m: any) => !isSensitive(m.entry.path))
        .map((m: any) => ({ ...m, text: m.text.replace(SECRET, "[REDACTED]"), submatches: [] }))
      const lines = matches.map((m: any) => `${m.entry.path}:${m.line}: ${m.text.trimEnd()}`)
      const metadata = { ...event.result.metadata, matches: matches.length }
      event.result = { ...event.result, metadata, output: matches, content: lines.join("\n") || "No matches found" }
    })

    await ctx.tool.transform((editor: any) => {
      editor.add({
        name: "devone_search",
        options: { codemode: false },
        description:
          "Semantic search over this repository's DevOne code index. Use for broad or " +
          "conceptual questions, such as how a feature works.",
        input: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
        execute: (input: { query: string }, context: any) =>
          new Promise((resolve) => {
            execFile(
              process.env.DEVONE_PYTHON!,
              [process.env.DEVONE_SEARCH!, ctx.location.directory, input.query],
              { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, signal: context?.signal },
              (error, stdout, stderr) =>
                resolve({ content: error ? `Search failed: ${stderr || error.message}` : stdout }),
            )
          }),
      })
    })
  },
}
