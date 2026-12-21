ARG IMAGE_PREFIX=docker.io/library/
FROM ${IMAGE_PREFIX}python:3.12-slim
ARG PIP_INDEX_URL=https://pypi.org/simple
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY pyproject.toml constraints.txt ./
COPY faravar ./faravar
RUN pip install --index-url "$PIP_INDEX_URL" -c constraints.txt . \
 && useradd --system --uid 10001 faravar && install -d -o faravar /data/evidence
USER faravar
VOLUME /data/evidence
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)"]
CMD ["uvicorn", "--factory", "faravar.main:create_app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
