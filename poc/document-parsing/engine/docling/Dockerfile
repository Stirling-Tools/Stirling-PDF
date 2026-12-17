# Optional docling sidecar: standard pipeline + granite-docling-258M VLM. Large (torch).
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.16.0 torchvision==0.29.2 --index-url ${TORCH_INDEX}
# onnxruntime is pinned on purpose: without it RapidOCR falls back to torch and fails to load.
COPY constraints.txt /tmp/constraints.txt
RUN pip install --no-cache-dir docling==2.159.1 onnxruntime==1.32.0 fastapi==0.168.1 uvicorn==0.58.0 \
    python-multipart==0.0.34 -c /tmp/constraints.txt --extra-index-url ${TORCH_INDEX}
ENV DOCLING_ARTIFACTS_PATH=/models HF_HOME=/hf
# Only Apache-2.0/MIT weights: TableFormerV2 instead of docling-models (CDLA), no CodeFormulaV2 (CDLA).
RUN docling-tools models download layout tableformerv2 form_field_classifier rapidocr granitedocling -o /models \
    && du -sh /models/* > /models-du.txt && pip freeze > /pip-freeze.txt
# Hub kernels would be fetched at run time; the sidecar runs offline.
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 USE_HUB_KERNELS=NO OMP_NUM_THREADS=4
RUN useradd -m docling && mkdir -p /hf && chown -R docling /hf
COPY server.py /srv/server.py
USER docling
WORKDIR /srv
EXPOSE 8602
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD curl -fs http://localhost:8602/health || exit 1
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8602"]
