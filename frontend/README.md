## Frontend

This folder contains the runnable React dashboard UI for the finance compliance monitoring agent.

Current source layout:

- `components/TransactionsTable.jsx`: dashboard table and review experience
- `src/App.jsx`: app shell
- `src/main.jsx`: React entrypoint
- `src/styles.css`: base styles
- `index.html`: Vite HTML entry
- `vite.config.js`: dev server and build configuration
- `.env.example`: API base URL example

Notes:

- The dashboard uses Vite + React.
- Tailwind utility styling is loaded through the CDN in `index.html`.
- The dashboard fetches data from `VITE_API_BASE_URL`, which defaults to `http://localhost:5000`.
- The right-side AI agent panel calls `POST /api/ai-report` to generate reports on screen.
- The AI agent panel supports two modes:
  - `Direct Prompt`: sends the exact frontend prompt to Ollama
  - `Compliance Report`: generates a report-oriented prompt from flagged transactions

## Run

Install dependencies:

```powershell
npm install
```

Start the dev server:

```powershell
npm run dev
```

Build for production:

```powershell
npm run build
```
