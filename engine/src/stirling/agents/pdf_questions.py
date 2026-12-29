from __future__ import annotations

import logging

from pydantic_ai import Agent, ModelRetry, RunContext
from pydantic_ai.messages import ToolReturnPart
from pydantic_ai.output import TextOutput
from pydantic_ai.settings import ModelSettings

from stirling.agents.contradiction import ContradictionCapability, ContradictionDetector
from stirling.agents.math_presentation import MathIntentClassifier, extract_math_verdict
from stirling.agents.output_mode import output_retries, structured_output, uses_tool_output
from stirling.agents.shared import ChunkedReasoner, WholeDocReaderCapability
from stirling.contracts import (
    AiFile,
    EditPlanResponse,
    NeedIngestResponse,
    OrchestratorRequest,
    PdfContentType,
    PdfQuestionAnswerResponse,
    PdfQuestionNotFoundResponse,
    PdfQuestionOrchestrateResponse,
    PdfQuestionRequest,
    PdfQuestionResponse,
    PdfQuestionTerminalResponse,
    SupportedCapability,
    ToolOperationStep,
    Verdict,
    format_conversation_history,
    format_file_names,
)
from stirling.documents import RagCapability
from stirling.documents.service import PAGE_NUMBER_METADATA_KEY
from stirling.models import PrincipalId
from stirling.models.agent_tool_models import AgentToolId, MathAuditorAgentParams
from stirling.services import AppRuntime, language_directive, require_current_user_id

logger = logging.getLogger(__name__)


PDF_QUESTION_SYSTEM_PROMPT = (
    "You answer questions about PDF documents using three retrieval tools:\n"
    "\n"
    "1. search_knowledge(query) - returns the passages most semantically similar "
    "to the query. Use it for targeted lookups: a specific fact, a named section, "
    "a particular passage. Typically one or two calls is enough.\n"
    "\n"
    "2. read_full_document(query) - reads every page of the attached documents in "
    "parallel and returns notes relevant to the query. Use it when answering "
    "requires seeing the whole document end-to-end: summaries, aggregations "
    "(largest, shortest, count), comparisons across sections. It is more "
    "expensive than search_knowledge, so prefer search_knowledge when one or two "
    "passages would suffice.\n"
    "\n"
    "3. find_contradictions(query) - audits the attached documents for textual "
    "contradictions across pages (opposing claims, conflicting recommendations, "
    "inconsistent deadlines, etc.) and returns a notes-style report. Use it when "
    "the question is about logical or textual consistency of the content (NOT "
    "numerical math). One call audits the entire document set.\n"
    "\n"
    "Pick the right tool, call it, then answer from what you got back. Do not "
    "guess or use outside knowledge.\n"
    "\n"
    "Guidelines:\n"
    "- If the retrieved content does not support a confident answer, return not_found.\n"
    "- Include a short list of evidence snippets (with page numbers where available) "
    "drawn from what the tools returned.\n"
    "\n"
    "Writing the not_found reason:\n"
    "- The reason is shown directly to the end user, so write it in plain, friendly "
    "language. One or two short sentences.\n"
    "- NEVER mention 'RAG', 'retrieval', 'chunks', 'search results', 'targeted search', "
    "'search_knowledge', 'read_full_document', 'find_contradictions', or other "
    "implementation details.\n"
    "- For questions where the answer just isn't in the document, say so directly: "
    "'I couldn't find that information in the document.'\n"
    "- Do not make it sound like you're choosing not to answer."
)


_MATH_SYNTH_SYSTEM_PROMPT = (
    "You are given the user's question, a math-audit Verdict (structured JSON) and, when available, "
    "passages from the document. The Verdict lists only the mistakes an automatic check found; it does "
    "not list the document's contents.\n"
    "- If the question asks whether figures are correct, answer from the Verdict.\n"
    "- If it asks what the document says, such as an amount or a total, answer from the passages, and "
    "mention a mistake from the Verdict only if it affects that figure.\n"
    "Answer in plain prose; do not invent figures or pages. "
    "Reply in the SAME LANGUAGE as the user's question. Keep the answer "
    "concise — a sentence or short paragraph. "
    "Quote any numeric values from the Verdict or the passages verbatim — "
    "do not paraphrase, abbreviate, or convert units."
)


def answer_model_settings(runtime: AppRuntime) -> ModelSettings:
    """Smart-tier settings with thinking on, whatever ``STIRLING_MODEL_THINKING`` says.

    Without thinking, Claude Haiku 5.5 describes the tool calls it would make instead of making them.
    """
    return {**runtime.smart_model_settings, "thinking": True}


def _answer_from_text(ctx: RunContext[object], text: str) -> PdfQuestionAnswerResponse:
    """Accept a plain-text answer, but only once a retrieval tool has returned something to ground it.

    Every function tool on the answer agent is a retrieval tool, so any successful return means the
    document was consulted. The outcome matters: a rejected output-tool call is also a tool return.
    """
    parts = (part for message in ctx.messages for part in message.parts)
    if not any(isinstance(part, ToolReturnPart) and part.outcome == "success" for part in parts):
        raise ModelRetry("Call one of the retrieval tools first, then answer from what it returns.")
    return PdfQuestionAnswerResponse(answer=text)


class PdfQuestionAgent:
    def __init__(self, runtime: AppRuntime) -> None:
        self.runtime = runtime
        self._math_synth_agent: Agent[object, str] = Agent(
            model=runtime.fast_model,
            output_type=str,
            system_prompt=_MATH_SYNTH_SYSTEM_PROMPT,
            model_settings=runtime.fast_model_settings,
        )
        self._math_intent_classifier = MathIntentClassifier(runtime)
        # Shared across whole-doc-reader instances so the worker agent and
        # semaphore are constructed once and reused per request.
        self._chunked_reasoner = ChunkedReasoner(runtime)
        # Per consuming-agent instance (which is per-request in the
        # orchestrator) — reused across the request's capability instances
        # (mirrors the chunked-reasoner pattern).
        self._contradiction_detector = ContradictionDetector(runtime)

    async def handle(self, request: PdfQuestionRequest) -> PdfQuestionResponse:
        logger.info(
            "[pdf-question] handle: files=%s question=%r",
            [file.name for file in request.files],
            request.question,
        )
        missing = await self._find_missing_files(request.files)
        if missing:
            return self._need_ingest(missing)
        return await self._run_answer_agent(request)

    @staticmethod
    def _need_ingest(missing: list[AiFile]) -> NeedIngestResponse:
        logger.info("[pdf-question] missing ingestions: %s", [file.name for file in missing])
        return NeedIngestResponse(
            resume_with=SupportedCapability.PDF_QUESTION,
            reason="Some files have not been ingested yet.",
            files_to_ingest=missing,
            content_types=[PdfContentType.PAGE_TEXT],
        )

    async def orchestrate(self, request: OrchestratorRequest) -> PdfQuestionOrchestrateResponse:
        """Entry point for the orchestrator delegate.

        Decides math intent locally via a small classifier LLM (language-agnostic).
        On a math first turn, returns an :class:`EditPlanResponse` (``outcome=PLAN``)
        with ``resume_with=PDF_QUESTION`` so the caller runs the math specialist
        and re-invokes the orchestrator. On the resume turn, the captured
        :class:`Verdict` is digested into a localised prose answer together with passages
        from the document: a Verdict only lists mistakes, so on its own it cannot answer
        "what is the total?". Non-math first turns fall through to the text-grounded
        :meth:`handle` pipeline.
        """
        missing = await self._find_missing_files(request.files)
        verdict = extract_math_verdict(request)
        if verdict is not None:
            # The caller refuses to ingest once a turn carries artifacts, so a missing file is left out
            # rather than requested.
            passages = await self._find_passages(
                request.user_message, [file for file in request.files if file not in missing]
            )
            answer = await self._synthesise_math_answer(request.user_message, verdict, passages)
            return PdfQuestionAnswerResponse(answer=answer, evidence=[])

        # Has to come before the audit: see above. Without an embedding model ingestion fails, and
        # an audit can still run from the file itself.
        if missing and self.runtime.documents.embedder.configured:
            return self._need_ingest(missing)

        if await self._math_intent_classifier.classify(request.user_message):
            # First turn — emit a one-step plan calling the math specialist,
            # with resume_with set so the caller comes back with the verdict
            # in artifacts (handled by the resume branch above).
            return EditPlanResponse(
                summary="",
                steps=[
                    ToolOperationStep(
                        tool=AgentToolId.MATH_AUDITOR_AGENT,
                        parameters=MathAuditorAgentParams(),
                    )
                ],
                resume_with=SupportedCapability.PDF_QUESTION,
            )

        return await self.handle(
            PdfQuestionRequest(
                question=request.user_message,
                files=request.files,
                conversation_history=request.conversation_history,
            )
        )

    async def _find_missing_files(self, files: list[AiFile]) -> list[AiFile]:
        principals = [PrincipalId(require_current_user_id())]
        missing: list[AiFile] = []
        for file in files:
            if not await self.runtime.documents.has_collection(file.id, principals=principals):
                missing.append(file)
        return missing

    async def _run_answer_agent(self, request: PdfQuestionRequest) -> PdfQuestionTerminalResponse:
        """Drive a single smart-model agent with both retrieval tools.

        The agent picks ``search_knowledge`` for targeted lookups and
        ``read_full_document`` for whole-document questions. Removing the
        upstream classifier keeps that judgement in the same call that writes
        the answer, and lets the agent mix tools when the question warrants it.
        """
        principals = [PrincipalId(require_current_user_id())]
        rag = RagCapability(
            documents=self.runtime.documents,
            principals=principals,
            collections=[file.id for file in request.files],
            top_k=self.runtime.settings.rag_default_top_k,
            max_searches=self.runtime.settings.rag_max_searches,
        )
        whole_doc = WholeDocReaderCapability(
            runtime=self.runtime,
            files=request.files,
            principals=principals,
            reasoner=self._chunked_reasoner,
        )
        contradiction = ContradictionCapability(
            detector=self._contradiction_detector,
            files=request.files,
            principals=principals,
        )
        # Ollama/custom block tool-calling under native json-schema output, so deliver the
        # structured result via a tool call or the model answers ungrounded. See agents.output_mode.
        provider = self.runtime.settings.chat_provider
        output_type = structured_output(
            [PdfQuestionAnswerResponse, PdfQuestionNotFoundResponse], chat_provider=provider
        )
        if uses_tool_output(provider):
            # Ollama ignores tool_choice="required", so local models often answer in plain text.
            output_type = [*output_type, TextOutput(_answer_from_text)]
        agent = Agent(
            model=self.runtime.smart_model,
            output_type=output_type,
            retries=output_retries(provider),
            system_prompt=PDF_QUESTION_SYSTEM_PROMPT,
            # pydantic-ai accepts a list of (string-or-callable) instruction sources;
            # it resolves each at run time and concatenates them for the model.
            instructions=[rag.instructions, whole_doc.instructions, contradiction.instructions],
            toolsets=[rag.toolset, whole_doc.toolset, contradiction.toolset],
            model_settings=answer_model_settings(self.runtime),
        )
        prompt = self._build_prompt(request)
        logger.debug("[pdf-question] prompt:\n%s", prompt)
        result = await agent.run(prompt)
        return result.output

    async def _find_passages(self, question: str, files: list[AiFile]) -> list[str]:
        """The passages closest to ``question`` in each file, labelled with file and page.

        A file whose search fails is left out.
        """
        principals = [PrincipalId(require_current_user_id())]
        passages: list[str] = []
        for file in files:
            try:
                results = await self.runtime.documents.search(question, principals=principals, collection=file.id)
            except Exception:  # noqa: BLE001 - an embedding outage must not discard a finished audit
                logger.warning("[pdf-question] no passages from %s: search failed", file.name, exc_info=True)
                continue
            for result in results:
                page = result.document.metadata.get(PAGE_NUMBER_METADATA_KEY, "unknown")
                passages.append(f"[{file.name}, page {page}]\n{result.document.text}")
        return passages

    async def _synthesise_math_answer(self, user_message: str, verdict: Verdict, passages: list[str]) -> str:
        """Use a small LLM to answer from the structured Verdict and the document passages, in the
        same language as the user's question. The system prompt forbids invented figures.
        """
        prompt = f"User question:\n{user_message}\n\nMath audit Verdict (JSON):\n{verdict.model_dump_json()}"
        if passages:
            prompt += "\n\nDocument passages:\n" + "\n\n".join(passages)
        prompt += f"\n\n{language_directive()}"
        result = await self._math_synth_agent.run(prompt)
        return result.output

    def _build_prompt(self, request: PdfQuestionRequest) -> str:
        history = format_conversation_history(request.conversation_history)
        return (
            f"Conversation history:\n{history}\n"
            f"Files: {format_file_names(request.files)}\n"
            f"Question: {request.question}\n"
            "Pick the right retrieval tool for this question, then answer from what it returns."
            f"\n{language_directive()}"
        )
