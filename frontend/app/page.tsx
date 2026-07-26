"use client";

import { useRef, useState } from "react";

type Status = "idle" | "active" | "done";

type StepEvent = {
  agent: string;
  type: "start" | "result" | "final" | "error";
  message: string;
  data?: unknown;
};

type Source = { title: string; url: string; snippet: string };
type ResearchNote = { subtask: string; summary: string; sources: Source[] };
type CriticReview = { approved: boolean; feedback: string };

type Pipeline = {
  planner: { status: Status; subtasks: string[] };
  researcher: { status: Status; notes: ResearchNote[]; total: number; current: string | null };
  writer: { status: Status; draft: string | null; revised: boolean };
  critic: { status: Status; review: CriticReview | null };
};

const initialPipeline: Pipeline = {
  planner: { status: "idle", subtasks: [] },
  researcher: { status: "idle", notes: [], total: 0, current: null },
  writer: { status: "idle", draft: null, revised: false },
  critic: { status: "idle", review: null },
};

function applyEvent(prev: Pipeline, evt: StepEvent): Pipeline {
  const next: Pipeline = {
    planner: { ...prev.planner },
    researcher: { ...prev.researcher, notes: [...prev.researcher.notes] },
    writer: { ...prev.writer },
    critic: { ...prev.critic },
  };

  if (evt.agent === "Planner" && evt.type === "start") {
    next.planner.status = "active";
  } else if (evt.agent === "Planner" && evt.type === "result") {
    const subtasks = (evt.data as string[]) || [];
    next.planner.status = "done";
    next.planner.subtasks = subtasks;
    next.researcher.total = subtasks.length;
  } else if (evt.agent === "Researcher" && evt.type === "start") {
    next.researcher.status = "active";
    next.researcher.current = evt.message.replace(/^\[\d+\/\d+\]\s*/, "");
  } else if (evt.agent === "Researcher" && evt.type === "result") {
    next.researcher.notes.push(evt.data as ResearchNote);
    next.researcher.status =
      next.researcher.notes.length >= next.researcher.total ? "done" : "active";
  } else if (evt.agent === "Writer" && evt.type === "start") {
    next.writer.status = "active";
    next.writer.revised = evt.message.includes("Revising");
  } else if (evt.agent === "Writer" && evt.type === "result") {
    next.writer.status = "done";
    next.writer.draft = evt.data as string;
    next.writer.revised = evt.message.includes("Final revision");
  } else if (evt.agent === "Critic" && evt.type === "start") {
    next.critic.status = "active";
  } else if (evt.agent === "Critic" && evt.type === "result") {
    next.critic.status = "done";
    next.critic.review = evt.data as CriticReview;
  }

  return next;
}

// Tiny markdown-lite renderer so we don't need an extra dependency.
function renderMarkdown(md: string) {
  const lines = md.split("\n");
  const html: string[] = [];
  let inList = false;

  for (const raw of lines) {
    const line = raw.trim();
    const inline = (s: string) =>
      s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");

    if (line.startsWith("- ") || line.startsWith("* ")) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${inline(line.slice(2))}</li>`);
      continue;
    }
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
    if (line.startsWith("### ")) html.push(`<h3>${inline(line.slice(4))}</h3>`);
    else if (line.startsWith("## "))
      html.push(`<h2 style="color:inherit;text-transform:none;letter-spacing:0;font-size:20px">${inline(line.slice(3))}</h2>`);
    else if (line.startsWith("# ")) html.push(`<h1 style="font-size:24px">${inline(line.slice(2))}</h1>`);
    else if (line.startsWith("|")) html.push(`<div class="md-table-row">${inline(line)}</div>`);
    else if (line.length === 0) html.push("<br/>");
    else html.push(`<p>${inline(line)}</p>`);
  }
  if (inList) html.push("</ul>");
  return html.join("\n");
}

function StatusBadge({ status, activeLabel, doneLabel }: { status: Status; activeLabel: string; doneLabel: string }) {
  if (status === "idle") return <span className="node-status">Waiting</span>;
  if (status === "active") return <span className="node-status active">{activeLabel}</span>;
  return <span className="node-status done">{doneLabel}</span>;
}

export default function Home() {
  const [goal, setGoal] = useState("");
  const [pipeline, setPipeline] = useState<Pipeline>(initialPipeline);
  const [report, setReport] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollTarget = useRef<HTMLDivElement>(null);

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  async function runAgents(e: React.FormEvent) {
    e.preventDefault();
    if (!goal.trim() || running) return;

    setPipeline(initialPipeline);
    setReport(null);
    setError(null);
    setRunning(true);

    try {
      const res = await fetch(`${apiUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal }),
      });

      if (!res.body) throw new Error("No response stream from server");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          const evt: StepEvent = JSON.parse(jsonStr);

          if (evt.type === "error") {
            setError(evt.message);
          } else if (evt.type === "final") {
            setReport(evt.data as string);
          } else {
            setPipeline((prev) => applyEvent(prev, evt));
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setRunning(false);
      queueMicrotask(() => {
        scrollTarget.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }

  const started = pipeline.planner.status !== "idle";

  return (
    <main className="wrap">
      <div className="eyebrow">AgentX &middot; powered by Groq</div>
      <h1>Multi-agent research console</h1>
      <p className="subtitle">
        Give it a goal. A Planner, Researcher, Writer, and Critic agent will
        collaborate — you can watch how each one hands off to the next below
        — to search the web and produce a detailed, sourced report.
      </p>

      <form className="goal-form" onSubmit={runAgents}>
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="e.g. Create a 60-day DSA study planner"
        />
        <div className="form-row">
          <span className="hint">Runs 4 agents in sequence, live</span>
          <button className="run" type="submit" disabled={running}>
            {running ? "Agents running…" : "Run agents →"}
          </button>
        </div>
      </form>

      {error && <div className="error-banner">⚠ {error}</div>}

      {started && (
        <div className="console">
          <div className="console-head">
            <span className={`dot ${running ? "live" : ""}`} />
            agent pipeline
          </div>

          <div className="pipeline">
            {/* Planner */}
            <div className="pipeline-node">
              <div className="node-rail">
                <div className="node-dot" style={{ borderColor: "var(--c-planner)", color: "var(--c-planner)" }}>
                  1
                </div>
                <div className={`node-line ${pipeline.planner.status === "done" ? "filled" : ""}`} />
              </div>
              <div className="node-card">
                <div className="node-head">
                  <span className="node-title" style={{ color: "var(--c-planner)" }}>PLANNER</span>
                  <StatusBadge status={pipeline.planner.status} activeLabel="Planning…" doneLabel="Done" />
                </div>
                <div className="node-body">
                  {pipeline.planner.subtasks.length === 0 ? (
                    <span className="placeholder">Will break the goal into research subtasks</span>
                  ) : (
                    <ul className="subtask-list">
                      {pipeline.planner.subtasks.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>

            {/* Researcher */}
            <div className="pipeline-node">
              <div className="node-rail">
                <div
                  className={`node-dot ${pipeline.researcher.status === "active" ? "active" : ""}`}
                  style={{ borderColor: "var(--c-researcher)", color: "var(--c-researcher)" }}
                >
                  2
                </div>
                <div className={`node-line ${pipeline.researcher.status === "done" ? "filled" : ""}`} />
              </div>
              <div className="node-card">
                <div className="node-head">
                  <span className="node-title" style={{ color: "var(--c-researcher)" }}>RESEARCHER</span>
                  <StatusBadge
                    status={pipeline.researcher.status}
                    activeLabel={`${pipeline.researcher.notes.length}/${pipeline.researcher.total} searched`}
                    doneLabel={`${pipeline.researcher.notes.length} sources researched`}
                  />
                </div>
                <div className="node-body">
                  {pipeline.researcher.notes.length === 0 ? (
                    <span className="placeholder">
                      {pipeline.researcher.current
                        ? `Searching: ${pipeline.researcher.current}`
                        : "Will search the web for each subtask"}
                    </span>
                  ) : (
                    <>
                      {pipeline.researcher.status === "active" && pipeline.researcher.current && (
                        <div className="research-progress">
                          Now researching: {pipeline.researcher.current}
                        </div>
                      )}
                      {pipeline.researcher.notes.map((n, i) => (
                        <details className="research-item" key={i}>
                          <summary>{n.subtask}</summary>
                          <div className="summary-text">{n.summary}</div>
                        </details>
                      ))}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Writer */}
            <div className="pipeline-node">
              <div className="node-rail">
                <div
                  className={`node-dot ${pipeline.writer.status === "active" ? "active" : ""}`}
                  style={{ borderColor: "var(--c-writer)", color: "var(--c-writer)" }}
                >
                  3
                </div>
                <div className={`node-line ${pipeline.writer.status === "done" && pipeline.critic.status !== "idle" ? "filled" : ""}`} />
              </div>
              <div className="node-card">
                <div className="node-head">
                  <span className="node-title" style={{ color: "var(--c-writer)" }}>WRITER</span>
                  <StatusBadge
                    status={pipeline.writer.status}
                    activeLabel={pipeline.writer.revised ? "Revising…" : "Drafting…"}
                    doneLabel={pipeline.writer.revised ? "Revised" : "Draft ready"}
                  />
                </div>
                <div className="node-body">
                  {!pipeline.writer.draft ? (
                    <span className="placeholder">Will draft a report from the research notes</span>
                  ) : (
                    <span>
                      {pipeline.writer.revised
                        ? "Produced a revised report addressing the Critic's feedback."
                        : "Produced a first draft of the report from all research notes."}{" "}
                      ~{pipeline.writer.draft.split(/\s+/).length} words.
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Critic */}
            <div className="pipeline-node">
              <div className="node-rail">
                <div
                  className={`node-dot ${pipeline.critic.status === "active" ? "active" : ""}`}
                  style={{ borderColor: "var(--c-critic)", color: "var(--c-critic)" }}
                >
                  4
                </div>
              </div>
              <div className="node-card">
                <div className="node-head">
                  <span className="node-title" style={{ color: "var(--c-critic)" }}>CRITIC</span>
                  <StatusBadge status={pipeline.critic.status} activeLabel="Reviewing…" doneLabel="Reviewed" />
                </div>
                <div className="node-body">
                  {!pipeline.critic.review ? (
                    <span className="placeholder">Will review the draft against the original goal</span>
                  ) : (
                    <>
                      <div className={`critic-verdict ${pipeline.critic.review.approved ? "approved" : "revise"}`}>
                        {pipeline.critic.review.approved ? "✓ Approved as-is" : "↺ Requested a revision"}
                      </div>
                      {pipeline.critic.review.feedback && <div>{pipeline.critic.review.feedback}</div>}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div ref={scrollTarget} />

      {report && (
        <div className="report">
          <h2>Final report</h2>
          <div className="report-content" dangerouslySetInnerHTML={{ __html: renderMarkdown(report) }} />
        </div>
      )}

      <footer className="credit">
        FastAPI + Groq backend on Render · Next.js frontend on Vercel
      </footer>
    </main>
  );
}
