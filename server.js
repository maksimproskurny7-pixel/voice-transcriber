/**
 * Mock backend server for local testing.
 * Run: node server.js
 * Serves static files + handles POST /audio-chunk
 * Returns fake transcriptions so the UI can be tested end-to-end.
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
};

const MOCK_PHRASES = [
  'This is a test of the real-time transcription system.',
  'The audio chunk was received and processed successfully.',
  'Voice recognition continues to analyze incoming data.',
  'Each segment of speech is converted into text.',
  'The system processes audio in five-second intervals.',
  'Background noise is filtered for better accuracy.',
  'Transcription quality improves with clear pronunciation.',
  'All chunks are queued and uploaded sequentially.',
];

let phraseIndex = 0;

function serveStatic(req, res) {
  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(__dirname, filePath);
  const ext = path.extname(filePath);
  const mime = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': mime });
    res.end(data);
  });
}

function handleAudioChunk(req, res) {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const totalBytes = Buffer.concat(chunks).length;

    // Simulate small processing delay
    setTimeout(() => {
      const phrase = MOCK_PHRASES[phraseIndex % MOCK_PHRASES.length];
      phraseIndex++;

      const result = {
        id: phraseIndex,
        transcription: phrase,
      };

      console.log(`[chunk] received ${totalBytes} bytes -> "${phrase}"`);

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify(result));
    }, 400 + Math.random() * 600);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/audio-chunk') {
    handleAudioChunk(req, res);
  } else if (req.method === 'GET') {
    serveStatic(req, res);
  } else {
    res.writeHead(405);
    res.end('Method not allowed');
  }
});

server.listen(PORT, () => {
  console.log(`Voice Transcriber server running at http://localhost:${PORT}`);
});
