# backend/Dockerfile
FROM python:3.11-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# system deps (if needed)
RUN apt-get update && apt-get install -y build-essential libsqlite3-dev && rm -rf /var/lib/apt/lists/*

COPY app/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
# forward logs and run uvicorn
EXPOSE 8000
CMD ["uvicorn", "app.main:APP", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
