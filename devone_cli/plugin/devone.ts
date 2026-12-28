// DevOne plugin: exposes DevOne's semantic code search as a native tool.
// It runs devone_cli/search.py directly as a child process.
import { execFile } from "node:child_process"

export default {
  id: "devone",
  async setup(ctx: any) {
    // Send the model only the tools DevOne uses: fewer tokens, and nothing unexpected.
    const keep = new Set(["read", "grep", "glob", "edit", "write", "patch", "shell", "devone_search"])
    await ctx.session.hook("context", (event: any) => {
      for (const name of Object.keys(event.tools)) if (!keep.has(name)) delete event.tools[name]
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
