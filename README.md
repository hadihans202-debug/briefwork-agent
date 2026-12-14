# Briefwork Agent

Give Briefwork a task, a list of questions, and a folder’s worth of notes. It plans a brief or checklist, searches and reads the source files, chooses citations, drafts sections, and checks the handoff for missing evidence. The outputs are a readable Markdown document and a JSON tool trace.

[Open the live demo](https://hadihans202-debug.github.io/briefwork-agent/) · [Download offline HTML](https://github.com/hadihans202-debug/briefwork-agent/releases/latest/download/Briefwork-Agent.html) · [Download source ZIP](https://github.com/hadihans202-debug/briefwork-agent/releases/latest/download/Briefwork-Agent.zip)

![A verified warehouse handoff and its tool timeline](preview.png)

## Try a task

1. Load the warehouse example, or enter a task and up to six questions from your own work.
2. Add up to 12 UTF-8 text or Markdown files. You can also paste material such as handoff notes, policies, or an incident log.
3. Run the task and follow its plan, source searches, reads, citations, draft, and check in **Tool activity**.
4. Download the brief or checklist. The example finds the revised pickup window and open cold-storage inspection. Dispatch authorization stays open because the sources fail to establish it.

Use **Save task** to bundle your brief and source text as JSON. Open the saved file in either browser version, or pass it to the CLI. Keep that JSON with the same access controls as the original notes.

The live demo executes the same search, citation, drafting, and checking tools in the browser with a deterministic planner. **Open verified model run** replays a real local Ollama run. The recorded warehouse run made 12 model selections and handed off two cited answers plus one open question. Model choices are marked in the trace. Browser inputs remain in that tab.

## Run fresh tasks with a model

Use Node.js 22 or newer and a tool-capable model already available through Ollama on `127.0.0.1:11434`. Point Briefwork at the model name shown by `ollama list`.

```sh
npm run build
node cli.mjs serve --model YOUR_LOCAL_MODEL
```

Open the loopback URL printed by the program. The local interface streams tool results as a model works. The source excerpts used to select actions go to the local model server.

```sh
node cli.mjs run examples/warehouse-handoff.json --model YOUR_LOCAL_MODEL --out warehouse-review
npm test
```

The CLI writes `brief.md` and `run.json` to a new directory. Exit status 1 means the handoff has open questions. Exit status 2 means the run stopped or the input was invalid. An existing output directory is refused.

## Tool boundary

The planner selects a tool and its scoped input from the options offered by the current state. Long documents are split into numbered source fragments. The controller executes the selected tool, feeds its result back into the next choice, and rejects invalid indexes. A citation can only be selected after its source line was read. The verifier checks the quote, source, line, and a minimum of shared search terms. It marks requirements without evidence as gaps. That check does not decide whether a source claim is true or sufficient for a business decision.

The local server binds to loopback. Tools operate on the supplied text and return draft artifacts. There are no messaging, shell, publishing, or system-editing tools. [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling)
