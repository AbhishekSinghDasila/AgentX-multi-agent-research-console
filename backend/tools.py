from duckduckgo_search import DDGS


def web_search(query: str, max_results: int = 5) -> list[dict]:
    """Run a web search and return a list of {title, url, snippet} dicts."""
    results = []
    try:
        with DDGS() as ddgs:
            for r in ddgs.text(query, max_results=max_results):
                results.append(
                    {
                        "title": r.get("title", ""),
                        "url": r.get("href", ""),
                        "snippet": r.get("body", ""),
                    }
                )
    except Exception as e:
        # Search can occasionally rate-limit — fail soft so the agent
        # pipeline keeps going instead of crashing the whole request.
        results.append(
            {"title": "search_error", "url": "", "snippet": f"Search failed: {e}"}
        )
    return results
