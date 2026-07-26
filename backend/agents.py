import json
import os
from typing import Iterator

from openai import OpenAI

from tools import web_search

GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")


def get_client() -> OpenAI:
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("GROQ_API_KEY is not set on the server")
    # Groq is served on an OpenAI-compatible endpoint, so the official
    # openai-python SDK works unmodified — just point base_url at Groq.
    return OpenAI(api_key=api_key, base_url="https://api.groq.com/openai/v1")


def call_llm(
    client: OpenAI,
    system: str,
    user: str,
    json_mode: bool = False,
    max_tokens: int = 900,
) -> str:
    kwargs = {}
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    resp = client.chat.completions.create(
        model=GROQ_MODEL,
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        temperature=0.5,
        max_tokens=max_tokens,
        **kwargs,
    )
    return resp.choices[0].message.content


# ---------------------------------------------------------------------------
# Agents
# ---------------------------------------------------------------------------


def planner_agent(client: OpenAI, goal: str) -> list[str]:
    system = (
        "You are the Planner agent in a multi-agent system. Break the "
        "user's goal into 3 to 5 subtasks that, together, let a researcher "
        "gather everything needed to fully deliver on the goal.\n\n"
        "Rules for good subtasks:\n"
        "- Each subtask must be something a web search can return concrete, "
        "factual, or example-based results for (real topic lists, real tools, "
        "real techniques, real timeframes, named resources, comparisons).\n"
        "- NEVER write a subtask that just restates a generic project-management "
        "step like 'allocate time slots' or 'develop a plan' with no concrete "
        "subject in it — every subtask must name the actual subject matter.\n"
        "- If the goal is a study/learning plan, subtasks should be things "
        "like 'standard topic order and difficulty ranking for <subject>', "
        "'commonly recommended practice resources/platforms for <subject>', "
        "'typical time allocation per topic for <subject> based on learner "
        "guides', not vague process steps.\n"
        'Respond ONLY with JSON: {"subtasks": ["...", "..."]}'
    )
    raw = call_llm(client, system, f"Goal: {goal}", json_mode=True, max_tokens=400)
    try:
        data = json.loads(raw)
        subtasks = list(data.get("subtasks", []))[:5]
        return subtasks if subtasks else [goal]
    except Exception:
        # Fall back to a single subtask if the model didn't return clean JSON
        return [goal]


def researcher_agent(client: OpenAI, subtask: str) -> dict:
    results = web_search(subtask, max_results=6)
    sources_text = "\n".join(
        f"- {r['title']}: {r['snippet']} ({r['url']})" for r in results
    )
    system = (
        "You are the Researcher agent. You are given raw web search results "
        "for one subtask. Extract and write out the concrete, useful "
        "content: specific names, numbers, tools, techniques, timeframes, "
        "or examples mentioned in the sources — not a vague description of "
        "what the sources 'discuss'. Aim for 6-10 sentences or a short "
        "bullet list, whichever fits the content better. If the sources are "
        "genuinely thin on a specific point, briefly say so for that point "
        "only, but still report everything concrete that IS there — don't "
        "let one gap make the whole summary vague. Do not invent facts."
    )
    user = f"Subtask: {subtask}\n\nSearch results:\n{sources_text}"
    summary = call_llm(client, system, user, max_tokens=700)
    return {"subtask": subtask, "sources": results, "summary": summary}


def writer_agent(
    client: OpenAI,
    goal: str,
    research_notes: list[dict],
    revision_feedback: str | None = None,
) -> str:
    notes_text = "\n\n".join(
        f"### {n['subtask']}\n{n['summary']}" for n in research_notes
    )
    system = (
        "You are the Writer agent. Using the research notes as your factual "
        "grounding, write a detailed, genuinely useful markdown report that "
        "delivers on the user's goal — not a report ABOUT the goal.\n\n"
        "Concrete requirements:\n"
        "- If the goal asks for a plan, schedule, or roadmap: include an "
        "actual structured breakdown (e.g. a day-by-day or week-by-week "
        "markdown table or list with specific topics/tasks assigned to "
        "specific days/weeks) — do not just describe how one WOULD build "
        "such a plan.\n"
        "- Use specific numbers, named tools/resources, and concrete "
        "examples pulled from the research notes wherever possible.\n"
        "- Avoid hedge sentences like 'this may vary depending on the "
        "individual' as filler — if something genuinely varies, give a "
        "sensible default and move on.\n"
        "- Structure with headings, and end with a 'Key Takeaways' bullet list.\n"
        "- Synthesize reasonably beyond the notes where it's general, safe, "
        "widely-known best practice (e.g. standard ordering of programming "
        "topics) — you don't need a citation for common knowledge, only "
        "avoid inventing specific facts, statistics, or sources."
    )
    user = f"Goal: {goal}\n\nResearch notes:\n{notes_text}"
    if revision_feedback:
        user += (
            f"\n\nA Critic agent reviewed your previous draft and left this "
            f"feedback — revise the report to address it:\n{revision_feedback}"
        )
    return call_llm(client, system, user, max_tokens=2200)


def critic_agent(client: OpenAI, goal: str, draft: str) -> dict:
    system = (
        "You are the Critic agent. Review the draft report against the "
        "original goal. Check specifically for: (1) does it actually "
        "deliver the concrete artifact the goal asked for (a real schedule/"
        "plan/comparison/etc, not a description of one), (2) missing "
        "aspects of the goal, (3) vague filler sentences that say nothing "
        "concrete, (4) unsupported claims. "
        'Respond ONLY with JSON: {"approved": true/false, "feedback": "..."}. '
        "Set approved=true only if the report is genuinely detailed and "
        "concrete; otherwise give specific, actionable feedback in two or "
        "three sentences naming exactly what to fix."
    )
    user = f"Goal: {goal}\n\nDraft report:\n{draft}"
    raw = call_llm(client, system, user, json_mode=True, max_tokens=350)
    try:
        return json.loads(raw)
    except Exception:
        return {"approved": True, "feedback": ""}


# ---------------------------------------------------------------------------
# Orchestrator
# ---------------------------------------------------------------------------


def run_pipeline(goal: str) -> Iterator[dict]:
    """Yields step events describing what each agent is doing/producing."""
    client = get_client()

    yield {"agent": "Planner", "type": "start", "message": f"Planning research for: {goal}"}
    subtasks = planner_agent(client, goal)
    yield {"agent": "Planner", "type": "result", "message": "Created subtasks", "data": subtasks}

    research_notes = []
    for i, subtask in enumerate(subtasks, start=1):
        yield {
            "agent": "Researcher",
            "type": "start",
            "message": f"[{i}/{len(subtasks)}] Researching: {subtask}",
        }
        note = researcher_agent(client, subtask)
        research_notes.append(note)
        yield {
            "agent": "Researcher",
            "type": "result",
            "message": f"Summarized findings for: {subtask}",
            "data": note,
        }

    yield {"agent": "Writer", "type": "start", "message": "Drafting the report"}
    draft = writer_agent(client, goal, research_notes)
    yield {"agent": "Writer", "type": "result", "message": "Draft ready", "data": draft}

    yield {"agent": "Critic", "type": "start", "message": "Reviewing the draft"}
    review = critic_agent(client, goal, draft)
    yield {"agent": "Critic", "type": "result", "message": "Review complete", "data": review}

    final_report = draft
    if not review.get("approved", True):
        yield {
            "agent": "Writer",
            "type": "start",
            "message": "Revising based on critic feedback",
        }
        final_report = writer_agent(client, goal, research_notes, review.get("feedback"))
        yield {"agent": "Writer", "type": "result", "message": "Final revision ready", "data": final_report}

    yield {"agent": "System", "type": "final", "message": "Pipeline complete", "data": final_report}
