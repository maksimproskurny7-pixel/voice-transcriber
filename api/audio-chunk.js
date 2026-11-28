/**
 * Vercel Serverless Function: POST /api/audio-chunk
 *
 * Receives audio chunk as multipart/form-data,
 * returns mock transcription.
 *
 * Replace the mock logic with a real STT service
 * (Whisper, Google Speech-to-Text, etc.) for production.
 */

const MOCK_PHRASES = [
  "This is a test of the real-time transcription system.",
  "The audio chunk was received and processed successfully.",
  "Voice recognition continues to analyze incoming data.",
  "Each segment of speech is converted into text.",
  "The system processes audio in five-second intervals.",
  "Background noise is filtered for better accuracy.",
  "Transcription quality improves with clear pronunciation.",
  "All chunks are queued and uploaded sequentially.",
  "The microphone captures high-quality audio input.",
  "Data is transmitted securely to the server.",
];

let phraseIndex = 0;

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Consume the body (we don't parse multipart here for the mock,
  // but in production you'd use formidable/busboy to extract the audio)
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const totalBytes = Buffer.concat(chunks).length;

  // Simulate processing delay
  await new Promise((r) => setTimeout(r, 300 + Math.random() * 500));

  const phrase = MOCK_PHRASES[phraseIndex % MOCK_PHRASES.length];
  phraseIndex++;

  const result = {
    id: phraseIndex,
    transcription: phrase,
  };

  console.log(`[chunk] received ${totalBytes} bytes -> "${phrase}"`);

  return res.status(200).json(result);
}
