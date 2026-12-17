"""Any OpenAI-compatible vision endpoint (Ollama, vLLM, LM Studio...): page image in, Markdown out."""
import base64
import io

import httpx

from .config import VLM_API_KEY, VLM_BASE_URL, VLM_MODEL, VLM_TIMEOUT

PROMPT = ("Convert this document page to Markdown. Use # for headings, blank lines between paragraphs, "
          "- for list items and Markdown pipe tables for tables. Keep the reading order. "
          "Output only the Markdown, no commentary.")


def configured():
    return bool(VLM_BASE_URL and VLM_MODEL)


def page_markdown(img, long_side=1400):
    """Returns (markdown, usage dict or None)."""
    s = long_side / max(img.size)
    if s < 1:
        img = img.resize((int(img.width * s), int(img.height * s)))
    buf = io.BytesIO(); img.save(buf, "PNG")
    url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
    body = {"model": VLM_MODEL, "temperature": 0, "messages": [{"role": "user", "content": [
        {"type": "text", "text": PROMPT}, {"type": "image_url", "image_url": {"url": url}}]}]}
    headers = {"Authorization": f"Bearer {VLM_API_KEY}"} if VLM_API_KEY else {}
    try:
        r = httpx.post(f"{VLM_BASE_URL}/chat/completions", json=body, headers=headers, timeout=VLM_TIMEOUT)
        r.raise_for_status()
        j = r.json()
        md = j["choices"][0]["message"]["content"] or ""
    except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
        raise RuntimeError(f"vision endpoint {VLM_BASE_URL} failed: {type(e).__name__}: {str(e)[:200]}") from e
    if md.strip().startswith("```"):
        md = md.strip().strip("`").removeprefix("markdown").strip()
    return md, j.get("usage")
