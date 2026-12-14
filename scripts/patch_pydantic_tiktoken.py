"""Defer pydantic-ai's tiktoken import so the tiktoken/regex packages can be pruned.

count_tokens() is the only tiktoken user and Stirling never calls it; the OpenAI/Voyage
embedding construction paths don't touch it. Fails loudly if the upstream layout moves.
"""

import glob
import sys
from pathlib import Path

OLD_IMPORT = "try:\n    import tiktoken\n"
OLD_COUNT = """        try:
            encoding = await _utils.run_in_executor(tiktoken.encoding_for_model, self.model_name)"""
NEW_COUNT = """        try:
            import tiktoken
        except ImportError as e:
            raise ImportError(
                'Please install `tiktoken` to count tokens with the OpenAI embeddings model, '
                'you can use the `openai` optional group — `pip install "pydantic-ai-slim[openai]"`'
            ) from e
        try:
            encoding = await _utils.run_in_executor(tiktoken.encoding_for_model, self.model_name)"""


def main() -> None:
    matches = glob.glob(
        "/opt/stirling-engine/.venv/lib/python*/site-packages/pydantic_ai/embeddings/openai.py"
    ) + glob.glob(
        "/app/engine/.venv/lib/python*/site-packages/pydantic_ai/embeddings/openai.py"
    )
    assert len(matches) == 1, f"expected one pydantic_ai openai.py, found {matches}"
    target = Path(matches[0])
    source = target.read_text(encoding="utf-8")
    assert OLD_IMPORT in source, "tiktoken import not found - layout changed, re-audit prune"
    assert OLD_COUNT in source, "count_tokens body not found - layout changed, re-audit prune"
    source = source.replace(OLD_IMPORT, "try:\n", 1)
    source = source.replace(OLD_COUNT, NEW_COUNT, 1)
    target.write_text(source, encoding="utf-8")
    print(f"patched tiktoken lazy import in {target}")


if __name__ == "__main__":
    main()
