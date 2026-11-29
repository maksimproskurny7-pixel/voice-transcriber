/* ============================================
   Voice Transcriber v5
   Diagnostic panel + reliable fallback
   Works even when Speech API is blocked
   ============================================ */

(() => {
  'use strict';

  // ---- Speech API detection ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- DOM ----
  const $  = id => document.getElementById(id);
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
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
    statusText:     $('statusText'),
    diagPanel:      $('diagPanel'),
    diagLog:        $('diagLog'),
  };

  // ---- State ----
  let mediaStream   = null;
  let mediaRecorder = null;
  let recognition   = null;
  let isRecording   = false;
  let chunkIdSeq    = 0;
  let sentTotal     = 0;
  let startTime     = 0;
  let timerInterval = null;
  let analyser      = null;
  let animFrameId   = null;
  let audioCtx      = null;
  let interimEl     = null;
  let srFailed      = false;   // true if Speech API failed/blocked

  const transcript  = [];
  const chunkQueue  = [];

  // ---- Init ----
  initTheme();
  diag('Browser', navigator.userAgent.slice(0, 80));
  diag('Speech API', SR ? 'Available' : 'NOT available (Firefox?)');
  diag('Protocol', location.protocol);

  // ---- Diagnostic log (visible on page) ----
  function diag(label, value) {
    console.log(`[VT] ${label}: ${value}`);
    if (!dom.diagLog) return;
    const row = document.createElement('div');
    row.className = 'diag__row';
    row.innerHTML = `<span class="diag__label">${label}:</span> <span class="diag__val">${value}</span>`;
    dom.diagLog.appendChild(row);
    dom.diagLog.scrollTop = dom.diagLog.scrollHeight;
  }

  // ---- Theme ----
  function initTheme() {
    document.documentElement.setAttribute('data-theme', localStorage.getItem('vt-theme') || 'dark');
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('vt-theme', t);
  }

  // ---- Status line ----
  function setStatus(msg) {
    if (dom.statusText) dom.statusText.textContent = msg;
    diag('Status', msg);
  }

  // ---- Toast ----
  let toastTimer;
  function showToast(msg) {
    dom.toast.textContent = msg;
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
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
    timerInterval = setInterval(() => {
      const s = Math.floor((Date.now() - startTime) / 1000);
      dom.timer.textContent =
        String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  }
  function stopTimer() {
    clearInterval(timerInterval);
    dom.timer.classList.remove('is-visible');
    dom.timer.textContent = '00:00';
  }
  function ts() {
    if (!startTime) return '0:00';
    const s = Math.floor((Date.now() - startTime) / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  // ---- Waveform ----
  function startVisualizer(stream) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      dom.visualizer.classList.add('is-visible');
      (function draw() {
        animFrameId = requestAnimationFrame(draw);
        const W = dom.canvas.offsetWidth, H = dom.canvas.offsetHeight;
        const dpr = window.devicePixelRatio || 1;
        dom.canvas.width = W * dpr; dom.canvas.height = H * dpr;
        const ctx = dom.canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        ctx.fillStyle = document.documentElement.getAttribute('data-theme') !== 'light' ? '#16161d' : '#fff';
        ctx.fillRect(0, 0, W, H);
        const bw = (W / data.length) * 2.5;
        data.forEach((v, i) => {
          const h = (v / 255) * H * 0.9;
          ctx.fillStyle = `hsl(258,${60 + (v/255)*40}%,${40 + (v/255)*30}%)`;
          ctx.fillRect(i * bw, (H - h) / 2, Math.max(bw - 1, 1), h);
        });
      })();
    } catch(e) { diag('Visualizer error', e.message); }
  }
  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Transcript DOM ----
  function removePlaceholder() {
    const p = dom.transcriptBody.querySelector('.transcript__placeholder');
    if (p) p.remove();
  }

  function showInterim(text) {
    if (!text) { removeInterim(); return; }
    removePlaceholder();
    if (!interimEl) {
      interimEl = document.createElement('div');
      interimEl.className = 'transcript__segment transcript__interim';
      interimEl.innerHTML =
        '<span class="transcript__time" id="iTime"></span>' +
        '<span class="transcript__text transcript__text--interim" id="iText"></span>';
      dom.transcriptBody.appendChild(interimEl);
    }
    const iTime = document.getElementById('iTime');
    const iText = document.getElementById('iText');
    if (iTime) iTime.textContent = ts();
    if (iText) iText.textContent = text;
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  function removeInterim() {
    if (interimEl) { interimEl.remove(); interimEl = null; }
  }

  function commitPhrase(text) {
    removeInterim();
    text = (text || '').trim();
    if (!text) return;
    removePlaceholder();
    transcript.push({ time: ts(), text });

    const seg = document.createElement('div');
    seg.className = 'transcript__segment';
    seg.innerHTML =
      `<span class="transcript__time">${ts()}</span>` +
      `<span class="transcript__text is-new">${text}</span>`;
    dom.transcriptBody.appendChild(seg);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
    setTimeout(() => {
      const el = seg.querySelector('.is-new');
      if (el) el.classList.remove('is-new');
    }, 2500);
  }

  // ---- Web Speech API ----
  function startSpeechRecognition() {
    if (!SR || srFailed) {
      diag('SR', 'Skipped — using backend chunks');
      return;
    }

    if (recognition) {
      try { recognition.abort(); } catch(e) {}
    }

    recognition = new SR();
    recognition.lang           = dom.langSelect.value;
    recognition.continuous     = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart  = () => { setStatus('Listening...'); diag('SR', 'Started, lang=' + recognition.lang); };
    recognition.onspeechstart = () => setStatus('Speech detected...');
    recognition.onspeechend   = () => setStatus('Processing...');

    recognition.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          commitPhrase(r[0].transcript);
          setStatus('Got text');
          diag('SR result', r[0].transcript.slice(0, 60));
        } else {
          interim += r[0].transcript;
        }
      }
      showInterim(interim || null);
    };

    recognition.onerror = (e) => {
      diag('SR error', e.error);
      if (e.error === 'no-speech')  return;
      if (e.error === 'aborted')    return;
      if (e.error === 'not-allowed') {
        showError('Microphone denied for speech recognition. Check browser permissions.');
        srFailed = true;
        stopRecording();
        return;
      }
      if (e.error === 'network' || e.error === 'service-not-allowed') {
        // Google Speech API blocked in this region — switch to backend-only mode
        setStatus('Speech API blocked — using server mode');
        diag('SR', 'Network/service blocked — fallback to backend');
        srFailed = true;
        // Restart MediaRecorder with smaller chunks for near-real-time
        restartMediaRecorderFast();
        return;
      }
      // Other errors — try restart
      if (isRecording) setTimeout(() => { if (isRecording) startSpeechRecognition(); }, 500);
    };

    recognition.onend = () => {
      diag('SR', 'onend fired, isRecording=' + isRecording);
      if (isRecording && !srFailed) {
        setTimeout(() => { if (isRecording && !srFailed) startSpeechRecognition(); }, 150);
      }
    };

    try {
      recognition.start();
    } catch(e) {
      diag('SR start error', e.message);
      setTimeout(() => { if (isRecording && !srFailed) startSpeechRecognition(); }, 1000);
    }
  }

  function stopSpeechRecognition() {
    if (!recognition) return;
    recognition.onend = null; recognition.onresult = null; recognition.onerror = null;
    try { recognition.abort(); } catch(e) {}
    recognition = null;
    removeInterim();
  }

  // Switch to 500ms chunks when SR fails
  function restartMediaRecorderFast() {
    if (!mediaRecorder || !mediaStream) return;
    if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    setTimeout(() => {
      if (!isRecording || !mediaStream) return;
      const mime = mediaRecorder.mimeType || '';
      try {
        mediaRecorder = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : {});
      } catch(e) {
        mediaRecorder = new MediaRecorder(mediaStream);
      }
      mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) enqueueChunk(e.data); };
      mediaRecorder.start(1000); // 1s chunks for near-real-time backend
      diag('Recorder', 'Restarted at 1000ms chunks');
    }, 200);
  }

  // ---- Backend upload ----
  let isProcessing = false;
  async function drainQueue() {
    while (chunkQueue.length > 0) {
      const e = chunkQueue[0];
      try {
        const fd = new FormData();
        fd.append('audio', e.blob, `chunk-${e.id}.webm`);
        fd.append('id', String(e.id));
        const r = await fetch('/api/audio-chunk', { method: 'POST', body: fd });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const res = await r.json();
        chunkQueue.shift();
        sentTotal++;
        updateStatusBar();
        // Show server text only when SR is unavailable or failed
        if ((!SR || srFailed) && res && res.transcription) {
          commitPhrase(res.transcription);
          diag('Backend', res.transcription.slice(0, 50));
        }
      } catch(err) {
        e.retries = (e.retries || 0) + 1;
        diag('Upload error', err.message);
        if (e.retries >= 3) { chunkQueue.shift(); updateStatusBar(); }
        else await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  function enqueueChunk(blob) {
    chunkQueue.push({ id: ++chunkIdSeq, blob });
    updateStatusBar();
    if (!isProcessing) {
      isProcessing = true;
      drainQueue().finally(() => { isProcessing = false; });
    }
  }

  function updateStatusBar() {
    dom.queueCount.textContent = chunkQueue.length;
    dom.sentCount.textContent  = sentTotal;
    const total = sentTotal + chunkQueue.length;
    dom.progressBar.style.width = (total ? Math.round(sentTotal / total * 100) : 0) + '%';
  }

  // ---- Recording ----
  async function startRecording() {
    srFailed = false;
    setStatus('Requesting microphone...');

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch(e) {
      showError(e.name === 'NotAllowedError'
        ? 'Microphone access denied. Allow it in browser settings and reload.'
        : 'Microphone error: ' + e.message);
      setStatus('');
      return;
    }
    diag('Mic', 'Granted');

    const mimes = ['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus','audio/ogg','audio/mp4',''];
    const mime  = mimes.find(m => !m || MediaRecorder.isTypeSupported(m));
    diag('MIME', mime || 'default');

    try {
      mediaRecorder = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : {});
    } catch(e) {
      mediaRecorder = new MediaRecorder(mediaStream);
    }

    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) enqueueChunk(e.data); };
    mediaRecorder.onerror = () => { stopRecording(); showError('Recording error. Try again.'); };

    // SR = 5s chunks, no SR = 1s chunks (near-realtime via backend)
    const interval = SR ? 5000 : 1000;
    mediaRecorder.start(interval);
    diag('Recorder', `Started, interval=${interval}ms`);

    isRecording = true;
    dom.recordBtn.classList.add('is-recording');
    dom.btnLabel.textContent = 'Stop';
    dom.statusSection.classList.add('is-visible');

    startTimer();
    startVisualizer(mediaStream);
    startSpeechRecognition();
  }

  function stopRecording() {
    stopSpeechRecognition();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
    mediaRecorder = null;
    isRecording   = false;
    dom.recordBtn.classList.remove('is-recording');
    dom.btnLabel.textContent = 'Start';
    stopTimer();
    stopVisualizer();
    setStatus('');
    diag('Recording', 'Stopped');
  }

  function toggleRecording() { isRecording ? stopRecording() : startRecording(); }

  // ---- Transcript actions ----
  const getText = () => transcript.map(t => `[${t.time}] ${t.text}`).join('\n');

  function copyTranscript() {
    if (!transcript.length) { showToast('Nothing to copy'); return; }
    navigator.clipboard.writeText(getText()).then(() => showToast('Copied')).catch(() => showToast('Copy failed'));
  }
  function downloadTranscript() {
    if (!transcript.length) { showToast('Nothing to download'); return; }
    const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), {
      href: url, download: `transcript-${new Date().toISOString().slice(0,16)}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('Downloaded');
  }
  function clearTranscript() {
    transcript.length = 0; interimEl = null;
    dom.transcriptBody.innerHTML = '<p class="transcript__placeholder">Press "Start" and begin speaking</p>';
    showToast('Cleared');
  }

  // ---- Events ----
  dom.recordBtn.addEventListener('click', toggleRecording);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.errorClose.addEventListener('click', hideError);
  dom.copyBtn.addEventListener('click', copyTranscript);
  dom.downloadBtn.addEventListener('click', downloadTranscript);
  dom.clearBtn.addEventListener('click', clearTranscript);
  dom.langSelect.addEventListener('change', () => { if (isRecording) { stopSpeechRecognition(); startSpeechRecognition(); }});

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideError();
    if (e.code === 'Space' && !['INPUT','BUTTON','SELECT','TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault(); toggleRecording();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); downloadTranscript(); }
  });

  // Toggle diag panel
  const diagToggle = $('diagToggle');
  if (diagToggle && dom.diagPanel) {
    diagToggle.addEventListener('click', () => {
      const hidden = dom.diagPanel.style.display === 'none';
      dom.diagPanel.style.display = hidden ? 'block' : 'none';
      diagToggle.textContent = hidden ? 'Hide debug' : 'Debug';
    });
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
