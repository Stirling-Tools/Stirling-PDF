# Model engine: ONNX models on CPU, multi-arch (amd64, arm64). Build context is the poc root.
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MODELS_DIR=/models SPEC_PATH=/app/spec/stirling-document.schema.json
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY engine/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && pip freeze > /pip-freeze.txt
# Models in their own layers, before the code, so code edits never re-download them.
COPY engine/models.json engine/fetch_models.py /build/
RUN python -I /build/fetch_models.py /build/models.json heron ppdlplusl
RUN python -I /build/fetch_models.py /build/models.json ppdlv2 slanet ffdetr rapidocr
RUN useradd -m engine
COPY spec/stirling-document.schema.json /app/spec/stirling-document.schema.json
COPY engine/models.json /app/models.json
COPY engine/app /app/app
USER engine
WORKDIR /app
EXPOSE 8601
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -fs http://localhost:8601/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8601", "--workers", "1"]
