#!/usr/bin/env python3
"""
Mock backend server for Voice Transcriber.
Run:  python3 server.py
Open: http://localhost:3000
"""

import http.server
import json
import os
import random
import time

PORT = 3000
DIR  = os.path.dirname(os.path.abspath(__file__))

MOCK_PHRASES = [
    "This is a test of the real-time transcription system.",
    "The audio chunk was received and processed successfully.",
    "Voice recognition continues to analyze incoming data.",
    "Each segment of speech is converted into text.",
    "The system processes audio in five-second intervals.",
    "Background noise is filtered for better accuracy.",
    "Transcription quality improves with clear pronunciation.",
    "All chunks are queued and uploaded sequentially.",
]

phrase_index = 0


class Handler(http.server.SimpleHTTPRequestHandler):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def do_POST(self):
        global phrase_index

        if self.path != "/audio-chunk":
            self.send_error(404)
            return

        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length)

        # Simulate processing delay
        time.sleep(0.3 + random.random() * 0.5)

        phrase = MOCK_PHRASES[phrase_index % len(MOCK_PHRASES)]
        phrase_index += 1

        result = {"id": phrase_index, "transcription": phrase}
        payload = json.dumps(result).encode()

        print(f"[chunk] received {len(body)} bytes -> \"{phrase}\"")

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format, *args):
        # Quieter logs: only POST
        if "POST" in str(args):
            super().log_message(format, *args)


if __name__ == "__main__":
    with http.server.HTTPServer(("", PORT), Handler) as httpd:
        print(f"Voice Transcriber server running at http://localhost:{PORT}")
        httpd.serve_forever()
