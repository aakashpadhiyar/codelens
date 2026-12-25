<img src="logo.png" width="96" alt="CodeLens logo">

# CodeLens

AI-assisted architecture visualizer and repo auditor. Paste source code or point it at a public GitHub repo and get an interactive dependency graph, a health score, audit findings and plain-language explanations.

## Run

No npm, no build step, no dependencies. Open `index.html` in a browser — or serve the folder:

```bash
python3 -m http.server 8000     # http://localhost:8000
```

## Features

- **Paste code** — JS/TS, Python, Go, Java/Kotlin, C/C++. For several files, start each with a line like `// FILE: src/app.js` (or `# FILE: app.py`). A single pasted file is shown as functions/classes and their call edges.
- **Audit a GitHub repo** — enter `owner/repo` or a github.com URL; up to 80 source files are fetched from public repos (shallowest paths first).
- **Interactive diagram** — layered layout, drag nodes, pan/zoom, click a file to highlight what it uses and everything that depends on it, filter by kind, search by name. Lines are colour-coded: imports, data, events, packages, circular.
- **Audit** — 0–100 health score and findings: circular dependencies, hard-coded secrets, risky APIs (`eval`, `exec`, `innerHTML`), UI reaching directly into the data layer, very large files, high fan-out, dependency hotspots, isolated modules.
- **Source view** — each finding shows the line that caused it (secrets are masked), and each file opens with its problem lines highlighted. You also see how many files a change could affect.
- **Shareable link** — a mapped repo gets its own address: `?repo=owner/name`.
- **AI review (optional)** — one button, any OpenAI-compatible endpoint (see below).
- **Export** — SVG diagram and JSON report.

## AI providers

| Provider | Key | Notes |
|---|---|---|
| Pollinations | none | free, default |
| Ollama | none | local, nothing leaves your machine; start it with `OLLAMA_ORIGINS=*` when opening `index.html` as a file |
| Groq | free-tier key | `llama-3.3-70b-versatile` |
| OpenRouter | key | default model is a `:free` one |
| Custom | optional | any OpenAI-compatible base URL + model |

Overview review sends file names, structure and findings only. With a file node selected, the first 4000 characters of that file are also sent to the chosen provider. The key is stored in your browser's local storage.

## Limits

- Analysis is regex-based, not a real AST: results are approximate, and dynamic imports or unusual syntax can be missed.
- Only the 15 most-used external packages are drawn.
- In single-file mode a package is linked to functions by name matching.
- GitHub's unauthenticated API allows 60 requests/hour; private repos are not supported.
- Free AI endpoints can rate-limit or change without notice.

## Project layout

```
index.html   markup
favicon.svg  logo (logo.png / favicon.png are renders of it)
style.css    styles
fonts/       Onest (SIL Open Font License)
app.js       parsing, analysis, layout, rendering, GitHub + AI calls
```

## Author

Created and developed by **[Aakash Padhiyar](https://aakashpadhiyar.github.io/)**.

## License

[MIT](LICENSE). Free to use, modify and distribute.
