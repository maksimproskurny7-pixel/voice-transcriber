/* ============================================
   Voice Transcriber v2 — Full Application
   Web Speech API + MediaRecorder + Waveform
   ============================================ */

(() => {
  'use strict';

  // ---- Configuration ----
  const CONFIG = {
    chunkDurationMs: 5000,
    backendUrl:      '/api/audio-chunk',
    maxRetries:      3,
    retryDelayMs:    1500,
  };

  // ---- DOM ----
  const $ = (id) => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
    timer:          $('timer'),
    langSelect:     $('langSelect'),
    themeToggle:    $('themeToggle'),
    visualizer:     $('visualizerSection'),
    canvas:         $('waveformCanvas'),
    statusSection:  $('statusSection'),
    queueCount:     $('queueCount'),
    sentCount:      $('sentCount'),
    progressBar:    $('progressBar'),
    transcriptBody: $('transcriptBody'),
    placeholder:    $('placeholder'),
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
  };

  // ---- State ----
  let mediaRecorder = null;
  let stream        = null;
  let recognition   = null;
  let isRecording   = false;
  let chunkIdSeq    = 0;
  let sentTotal     = 0;
  let timerInterval = null;
  let startTime     = 0;
  let analyser      = null;
  let animFrameId   = null;
  let audioCtx      = null;

  const chunkQueue  = [];
  const transcript  = []; // { time, text }

  // ---- Theme ----
  function initTheme() {
    const saved = localStorage.getItem('vt-theme') || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('vt-theme', next);
  }

  initTheme();

  // ---- Toast ----
  let toastTimer = null;
  function showToast(msg) {
    dom.toast.textContent = msg;
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2000);
  }

  // ---- Error Overlay ----
  function showError(msg) {
    dom.errorText.textContent = msg;
    dom.errorOverlay.classList.add('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'false');
  }
  function hideError() {
    dom.errorOverlay.classList.remove('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'true');
  }

  // ---- Timer ----
  function startTimer() {
    startTime = Date.now();
    dom.timer.classList.add('is-visible');
    timerInterval = setInterval(updateTimer, 500);
  }
  function stopTimer() {
    clearInterval(timerInterval);
    dom.timer.classList.remove('is-visible');
    dom.timer.textContent = '00:00';
  }
  function updateTimer() {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    dom.timer.textContent = `${m}:${s}`;
  }

  // ---- Waveform Visualizer ----
  function initVisualizer(mediaStream) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(mediaStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    dom.visualizer.classList.add('is-visible');
    drawWaveform();
  }

  function drawWaveform() {
    if (!analyser) return;
    const canvas = dom.canvas;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;

    canvas.width = canvas.offsetWidth * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.scale(dpr, dpr);

    const W = canvas.offsetWidth;
    const H = canvas.offsetHeight;
    const bufLen = analyser.frequencyBinCount;
    const data = new Uint8Array(bufLen);

    function draw() {
      animFrameId = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(data);

      const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
      ctx.fillStyle = isDark ? '#16161d' : '#ffffff';
      ctx.fillRect(0, 0, W, H);

      const barW = (W / bufLen) * 2.5;
      let x = 0;

      for (let i = 0; i < bufLen; i++) {
        const v = data[i] / 255;
        const barH = v * H * 0.9;

        const hue = 258;
        const sat = 60 + v * 40;
        const light = 40 + v * 30;
        ctx.fillStyle = `hsl(${hue}, ${sat}%, ${light}%)`;

        const y = (H - barH) / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, barW - 1, barH, 2);
        ctx.fill();

        x += barW;
      }
    }
    draw();
  }

  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Status ----
  function updateStatus() {
    dom.queueCount.textContent = chunkQueue.length;
    dom.sentCount.textContent  = sentTotal;
    const total = sentTotal + chunkQueue.length;
    const pct = total === 0 ? 0 : Math.round((sentTotal / total) * 100);
    dom.progressBar.style.width = pct + '%';
  }

  // ---- Transcript Rendering ----
  function getTimestamp() {
    if (!startTime) return '00:00';
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function appendTranscript(text, source) {
    if (!text || !text.trim()) return;

    if (dom.placeholder) dom.placeholder.remove();

    const time = getTimestamp();
    transcript.push({ time, text: text.trim(), source });

    const seg = document.createElement('div');
    seg.className = 'transcript__segment';

    const timeEl = document.createElement('span');
    timeEl.className = 'transcript__time';
    timeEl.textContent = time;

    const textEl = document.createElement('span');
    textEl.className = 'transcript__text is-new';
    textEl.textContent = text.trim();

    seg.appendChild(timeEl);
    seg.appendChild(textEl);
    dom.transcriptBody.appendChild(seg);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;

    setTimeout(() => {
      textEl.classList.remove('is-new');
      textEl.style.color = '';
    }, 2500);
  }

  // ---- Web Speech API (real-time recognition) ----
  function startSpeechRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return; // fallback: rely on backend only

    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = dom.langSelect.value;

    recognition.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          const text = e.results[i][0].transcript;
          appendTranscript(text, 'speech-api');
        }
      }
    };

    recognition.onerror = (e) => {
      if (e.error !== 'aborted' && e.error !== 'no-speech') {
        console.warn('Speech recognition error:', e.error);
      }
    };

    recognition.onend = () => {
      // Auto-restart if still recording
      if (isRecording && recognition) {
        try { recognition.start(); } catch(e) { /* already started */ }
      }
    };

    try { recognition.start(); } catch(e) { /* ok */ }
  }

  function stopSpeechRecognition() {
    if (recognition) {
      recognition.onend = null;
      try { recognition.abort(); } catch(e) { /* ok */ }
      recognition = null;
    }
  }

  // ---- Chunk Upload Manager ----
  async function uploadChunk(entry) {
    const formData = new FormData();
    formData.append('audio', entry.blob, `chunk-${entry.id}.webm`);
    formData.append('id', String(entry.id));
    const response = await fetch(CONFIG.backendUrl, { method: 'POST', body: formData });
    if (!response.ok) throw new Error(`Server: ${response.status}`);
    return response.json();
  }

  async function processQueue() {
    while (chunkQueue.length > 0) {
      const entry = chunkQueue[0];
      try {
        const result = await uploadChunk(entry);
        chunkQueue.shift();
        sentTotal++;
        updateStatus();
        // Backend transcription is secondary (shown only if Speech API unavailable)
        if (result && result.transcription && !window.SpeechRecognition && !window.webkitSpeechRecognition) {
          appendTranscript(result.transcription, 'backend');
        }
      } catch (err) {
        entry.retries++;
        if (entry.retries >= CONFIG.maxRetries) {
          console.warn(`Chunk ${entry.id} failed`, err);
          chunkQueue.shift();
          updateStatus();
        } else {
          await new Promise(r => setTimeout(r, CONFIG.retryDelayMs));
        }
      }
    }
  }

  let isProcessing = false;

  function enqueueChunk(blob) {
    chunkQueue.push({ id: ++chunkIdSeq, blob, retries: 0 });
    updateStatus();
    if (!isProcessing) {
      isProcessing = true;
      processQueue().finally(() => { isProcessing = false; });
    }
  }

  // ---- Recording ----
  async function startRecording() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, sampleRate: 48000 },
      });
    } catch (err) {
      showError(err.name === 'NotAllowedError'
        ? 'Microphone access denied. Allow microphone in browser settings.'
        : 'Could not access microphone: ' + err.message);
      return;
    }

    // Determine MIME type
    let mimeType = 'audio/webm;codecs=opus';
    if (!MediaRecorder.isTypeSupported(mimeType)) {
      mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    }

    mediaRecorder = new MediaRecorder(stream, { mimeType: mimeType || undefined });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) enqueueChunk(e.data);
    };

    mediaRecorder.onerror = () => {
      stopRecording();
      showError('Recording error. Please try again.');
    };

    mediaRecorder.start(CONFIG.chunkDurationMs);

    // Start all systems
    isRecording = true;
    dom.recordBtn.classList.add('is-recording');
    dom.btnLabel.textContent = 'Stop';
    dom.statusSection.classList.add('is-visible');

    startTimer();
    initVisualizer(stream);
    startSpeechRecognition();
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    mediaRecorder = null;
    isRecording = false;

    dom.recordBtn.classList.remove('is-recording');
    dom.btnLabel.textContent = 'Start';

    stopTimer();
    stopVisualizer();
    stopSpeechRecognition();
  }

  function toggleRecording() {
    isRecording ? stopRecording() : startRecording();
  }

  // ---- Transcript Actions ----
  function getTranscriptText() {
    return transcript.map(t => `[${t.time}] ${t.text}`).join('\n');
  }

  function copyTranscript() {
    const text = getTranscriptText();
    if (!text) { showToast('Nothing to copy'); return; }
    navigator.clipboard.writeText(text).then(() => showToast('Copied'));
  }

  function downloadTranscript() {
    const text = getTranscriptText();
    if (!text) { showToast('Nothing to download'); return; }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transcript-${new Date().toISOString().slice(0,16)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded');
  }

  function clearTranscript() {
    transcript.length = 0;
    dom.transcriptBody.innerHTML = '<p class="transcript__placeholder" id="placeholder">Press "Start" and begin speaking</p>';
    showToast('Cleared');
  }

  // ---- Event Bindings ----
  dom.recordBtn.addEventListener('click', toggleRecording);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.errorClose.addEventListener('click', hideError);
  dom.copyBtn.addEventListener('click', copyTranscript);
  dom.downloadBtn.addEventListener('click', downloadTranscript);
  dom.clearBtn.addEventListener('click', clearTranscript);

  // Language change while recording
  dom.langSelect.addEventListener('change', () => {
    if (isRecording && recognition) {
      stopSpeechRecognition();
      startSpeechRecognition();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideError();
    // Space (not in input) = toggle recording
    if (e.code === 'Space' && e.target === document.body) {
      e.preventDefault();
      toggleRecording();
    }
    // Ctrl+C when not selecting = copy transcript
    if (e.ctrlKey && e.key === 'c' && window.getSelection().toString() === '') {
      copyTranscript();
    }
    // Ctrl+S = download
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      downloadTranscript();
    }
  });

  // Service Worker registration (PWA)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

})();
