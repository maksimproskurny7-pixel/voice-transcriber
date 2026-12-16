export default function handler(req, res) {
  res.status(410).json({ error: 'Обновите страницу, чтобы распознавать речь в реальном времени.' });
}
