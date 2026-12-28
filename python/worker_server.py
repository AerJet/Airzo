import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from .ai_worker import MarkingError, mark_with_groq
except ImportError:
    from ai_worker import MarkingError, mark_with_groq

MAX_REQUEST_BYTES = 100000


class MarkingHandler(BaseHTTPRequestHandler):
    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        if self.path != '/mark':
            self.send_json(404, {'error': 'Not found.'})
            return
        expected_token = os.environ.get('AIRZO_WORKER_TOKEN', '')
        if not expected_token or self.headers.get('Authorization') != f'Bearer {expected_token}':
            self.send_json(401, {'error': 'Unauthorized.'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length <= 0 or length > MAX_REQUEST_BYTES:
                self.send_json(413, {'error': 'Request body is too large.'})
                return
            payload = json.loads(self.rfile.read(length).decode('utf-8'))
            if not isinstance(payload, dict):
                raise MarkingError('Request body must be a JSON object.')
            result = mark_with_groq(payload.get('questionPaper'), payload.get('markScheme'), payload.get('answers'))
            self.send_json(200, result)
        except (MarkingError, json.JSONDecodeError, UnicodeDecodeError, ValueError) as error:
            self.send_json(400, {'error': str(error)})

    def log_message(self, format: str, *args: object) -> None:
        return


def main() -> None:
    if not os.environ.get('AIRZO_WORKER_TOKEN'):
        raise SystemExit('AIRZO_WORKER_TOKEN must be set for HTTP mode.')
    host = os.environ.get('AIRZO_WORKER_HOST', '127.0.0.1')
    port = int(os.environ.get('PORT', '8000'))
    server = ThreadingHTTPServer((host, port), MarkingHandler)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
