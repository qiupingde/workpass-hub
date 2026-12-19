FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN python download_models.py && useradd --uid 10001 --no-create-home verifier

FROM base AS identity
USER 10001
EXPOSE 8092
CMD ["python", "-m", "uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8092", "--no-access-log", "--workers", "1", "--limit-concurrency", "8", "--timeout-keep-alive", "5"]

FROM base AS pad
RUN pip install --no-cache-dir torch==2.14.1 --index-url https://download.pytorch.org/whl/cpu \
    && python download_models.py --pad
ENV FACE_PAD_ENABLED=1
USER 10001
EXPOSE 8092
CMD ["python", "-m", "uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8092", "--no-access-log", "--workers", "1", "--limit-concurrency", "8", "--timeout-keep-alive", "5"]
