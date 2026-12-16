FROM python:3.13-slim AS base
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/*.py backend/

FROM base AS test
COPY backend/requirements-test.txt ./
RUN pip install --no-cache-dir -r requirements-test.txt && pip check
COPY pyproject.toml ./
COPY tests/*.py tests/
COPY scripts/*.py scripts/*.sql scripts/
COPY data/sample.json data/
CMD ["sh", "-ec", "ruff check && python -m pytest"]

FROM base AS runtime
USER 10001
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --no-proxy-headers --no-access-log"]
