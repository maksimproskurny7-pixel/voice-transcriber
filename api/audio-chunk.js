export default function handler(req, res) {
  res.status(410).json({ error: 'Refresh Voice Transcriber to use live speech recognition.' });
}
