# KAG_FCM

Finance Compliance Monitoring Agent

A Python-backed compliance monitoring system with a React dashboard and AI reporting integration.

## Project Overview

- `backend/`: API, compliance rules, database access, service layer, and CLI.
- `ai/`: Ollama-based compliance report generation.
- `frontend/`: Vite + React dashboard for reviewing flagged transactions.
- Root scripts: compatibility entrypoints and orchestration utilities.

## Repository Structure

```text
KAG_FCM/
├── backend/
│   ├── api.py
│   ├── cli.py
│   ├── compliance.py
│   ├── config.py
│   ├── db.py
│   └── service.py
├── ai/
│   └── ollama_report.py
├── frontend/
│   ├── components/
│   │   └── TransactionsTable.jsx
│   ├── package.json
│   ├── README.md
│   └── src/
│       ├── App.jsx
│       ├── main.jsx
│       └── styles.css
├── app.py
├── ollama.py
├── dshboard_ui.jsx
├── requirements.txt
├── README.md
└── .gitignore
```

## Quick Start

### Backend

1. Create and activate a Python virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

2. Install dependencies:

```powershell
pip install -r requirements.txt
```

3. Run the backend:

```powershell
.\.venv\Scripts\python.exe .\app.py
```

### Frontend

1. Open the frontend folder:

```powershell
cd frontend
```

2. Install frontend packages:

```powershell
npm install
```

3. Start the Vite development server:

```powershell
npm run dev
```

## Backend API Endpoints

- `GET /api/health`
- `GET /api/transactions`
- `GET /api/flagged-transactions`
- `POST /api/ai-report`

## Environment Variables

Set these values to configure the backend and database connection:

```powershell
$env:KAG_DB_NAME = "KAG_proj"
$env:KAG_DB_USER = "postgres"
$env:KAG_DB_PASSWORD = "Hello@@HPE2025"
$env:KAG_DB_HOST = "localhost"
$env:KAG_DB_PORT = "5432"
$env:KAG_API_HOST = "0.0.0.0"
$env:KAG_API_PORT = "5000"
```

If Ollama is hosted elsewhere:

```powershell
$env:OLLAMA_API_URL = "http://your-host:11434/api/generate"
$env:OLLAMA_MODEL = "gemma:2b"
```

## AI Reporting

Generate an AI report using the root script:

```powershell
.\.venv\Scripts\python.exe .\ollama.py --report
```

Generate a summary:

```powershell
.\.venv\Scripts\python.exe .\ollama.py --report --summary
```

Save output to a file:

```powershell
.\.venv\Scripts\python.exe .\ollama.py --report --output compliance-report.txt
```

## What’s Included

- `backend/compliance.py`: transaction rule evaluation
- `backend/db.py`: PostgreSQL data access
- `backend/api.py`: REST API endpoints
- `frontend/components/TransactionsTable.jsx`: analysis dashboard UI
- `ai/ollama_report.py`: AI-driven compliance report generation

## Next Step: Push to GitHub

The repository is now ready for Git. I can finish the push once you provide either:

1. your GitHub remote URL, or
2. the GitHub repository name and owner.
