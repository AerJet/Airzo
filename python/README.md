# Airzo Python AI worker

`ai_worker.py` provides the marking logic and a stdin/stdout JSON entrypoint. It uses only the Python standard library and reads `GROQ_API_KEY` from the environment.

`worker_server.py` exposes `POST /mark` with bearer authentication. It binds to `127.0.0.1` by default. Set `AIRZO_WORKER_TOKEN` before starting it; `AIRZO_WORKER_HOST` and `PORT` can override the loopback address and port.

The request body contains `questionPaper`, `markScheme`, and `answers`. The response contains validated `results` with `question`, `awarded`, `max`, `feedback`, and `modelAnswer`. The browser still requires human review before saving marks.

To use the Python worker through the existing Supabase function, configure `AIRZO_PYTHON_WORKER_URL` and the same `AIRZO_WORKER_TOKEN` in the function environment. If the URL is not configured, the function continues to use its direct AI path. This repository change does not start, deploy, or expose the worker.
