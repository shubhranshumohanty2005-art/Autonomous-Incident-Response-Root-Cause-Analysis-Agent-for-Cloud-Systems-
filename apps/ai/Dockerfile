# OpsPilot AI Service (CPU-only Python 3.11 + real sentence-transformers embeddings)
# SECURITY INVARIANT: Never COPY or mount ./eval into this image.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/home/opspilot/.cache/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/home/opspilot/.cache/huggingface \
    OFFLINE_TEST_EMBEDDINGS=0

WORKDIR /app

# Create unprivileged runtime user
RUN groupadd --system opspilot && useradd --system --gid opspilot --create-home opspilot

# Install pinned Python dependencies (CPU-only PyTorch)
COPY apps/ai/requirements.txt /app/requirements.txt
RUN pip install --upgrade pip && pip install -r /app/requirements.txt

# Copy AI application code and knowledge corpus (NO eval/ scenarios or ground truth)
COPY apps/ai/app /app/app
COPY knowledge /app/knowledge

RUN mkdir -p /home/opspilot/.cache/huggingface && chown -R opspilot:opspilot /app /home/opspilot
USER opspilot

EXPOSE 8000

HEALTHCHECK --interval=20s --timeout=5s --start-period=60s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=3)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
