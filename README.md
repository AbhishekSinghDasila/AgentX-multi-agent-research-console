# AgentX — Multi-Agent Research Console (Grok-powered)

A small but *real* agentic AI system: four agents (Planner, Researcher, Writer,
Critic) collaborate to turn a one-line goal into a sourced, structured report.
Built to be a genuinely explainable placement/portfolio project, not a wrapper
around one prompt.

```
User goal
   │
   ▼
[Planner]  → breaks the goal into 3–5 concrete subtasks
   │
   ▼
[Researcher] → for each subtask: calls a web_search TOOL, then summarizes
   │             (this is the "agentic" part — the LLM decides nothing here,
   │              the tool call is deterministic; the LLM only reasons over
   │              the results)
   ▼
[Writer]   → drafts a structured markdown report from all research notes
   │
   ▼
[Critic]   → reviews the draft, approves or sends it back with feedback
   │
   ▼
[Writer]   → revises once if the critic asked for changes
   │
   ▼
Final report (streamed to the UI live, step by step)
```

**Stack**
- Backend: FastAPI (Python), Server-Sent Events for live agent trace, `openai`
  SDK pointed at xAI's OpenAI-compatible Grok endpoint
- Search tool: `duckduckgo-search` — free, no API key, keeps the whole project
  free to run
- Frontend: Next.js (App Router), plain CSS, streams the SSE response and
  renders each agent's step live like a console log
- Deploy: backend → Render (free tier), frontend → Vercel (free tier)

---

## 1. Get a free Grok API key

1. Go to https://console.x.ai and sign up.
2. xAI gives new accounts free trial credits (check the console for the
   current amount — this changes over time, so verify it yourself rather
   than trusting any fixed number).
3. Create an API key in the console. Keep it secret — you'll paste it as an
   environment variable, never into code.

---

## 2. Run it locally

**Backend**
```bash
cd backend
python -m venv venv && source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# edit .env and paste your GROK_API_KEY
uvicorn main:app --reload
```
Backend now runs at `http://localhost:8000`. Check `http://localhost:8000/`
for a health check, and `http://localhost:8000/docs` for interactive API docs.

**Frontend** (new terminal)
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```
Open `http://localhost:3000`, type a goal, hit "Run agents", and watch the
trace console fill up in real time.

---

## 3. Deploy the backend on Render

1. Push this repo to GitHub.
2. In Render: **New → Web Service** → connect your repo → set root directory
   to `backend`.
3. Render should auto-detect the `render.yaml` blueprint. If not, set manually:
   - Build command: `pip install -r requirements.txt`
   - Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
4. Add environment variables in the Render dashboard:
   - `GROK_API_KEY` = your key
   - `GROK_MODEL` = `grok-4-fast` (or another Grok model)
   - `ALLOWED_ORIGINS` = your Vercel URL, e.g. `https://agentx.vercel.app`
     (you can update this after step 4 once you have the Vercel URL)
5. Deploy. Note the public URL Render gives you, e.g.
   `https://agentx-backend.onrender.com`.

> Free-tier Render services sleep after inactivity — the first request after
> a while will take ~30-50s to "wake up". Mention this if you demo it live.

---

## 4. Deploy the frontend on Vercel

1. In Vercel: **Add New → Project** → import the same repo → set root
   directory to `frontend`.
2. Add an environment variable:
   - `NEXT_PUBLIC_API_URL` = your Render backend URL (no trailing slash)
3. Deploy. Vercel gives you a URL like `https://agentx.vercel.app`.
4. Go back to Render and update `ALLOWED_ORIGINS` to that exact URL, then
   redeploy the backend so CORS allows it.

That's it — a fully deployed, end-to-end agentic AI app, free to host and
free to run.

---

## 5. How to talk about this in an interview

- **Why "agentic" and not just "a prompt"**: each agent has a narrow role and
  its own system prompt; the Researcher agent's output is grounded by an
  actual tool call (`web_search`), not the model's memory; the Critic agent
  creates a real feedback loop (self-correction) instead of one-shot output.
- **Design decisions worth defending**: SSE streaming so the user sees
  reasoning progress instead of staring at a spinner; JSON-mode calls for the
  Planner/Critic so their output is machine-parseable; fail-soft search
  (`tools.py`) so one flaky search doesn't crash the whole pipeline.
- **Natural extensions to mention if asked "what would you add"**: persistent
  memory/history per user, parallel research (subtasks run concurrently),
  swapping the search tool for a paid API (Tavily/SerpAPI) for higher-quality
  results, adding a second Critic pass or a human-in-the-loop approval step,
  or rewriting the orchestrator with LangGraph/CrewAI to show framework
  familiarity on top of understanding the fundamentals.

---

## Project structure

```
agentx-project/
├── backend/
│   ├── main.py          FastAPI app + SSE endpoint
│   ├── agents.py        Planner/Researcher/Writer/Critic + orchestrator
│   ├── tools.py          web_search tool (duckduckgo-search, free)
│   ├── requirements.txt
│   ├── render.yaml       Render deploy blueprint
│   └── .env.example
└── frontend/
    ├── app/
    │   ├── layout.tsx
    │   ├── page.tsx      goal input + live trace console + report view
    │   └── globals.css
    ├── package.json
    ├── next.config.js
    └── .env.example
```
