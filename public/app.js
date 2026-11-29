/* ============================================
   Voice Transcriber v4 — Robust Cross-Browser
   Simple, reliable speech recognition
   ============================================ */

(() => {
  'use strict';

  // ---- Browser capabilities ----
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const HAS_SPEECH_API    = !!SpeechRecognition;

  // ---- DOM ----
  const dom = {
    recordBtn:      document.getElementById('recordBtn'),
    btnLabel:       document.getElementById('btnLabel'),
    timer:          document.getElementById('timer'),
    langSelect:     document.getElementById('langSelect'),
    themeToggle:    document.getElementById('themeToggle'),
    visualizer:     document.getElementById('visualizerSection'),
    canvas:         document.getElementById('waveformCanvas'),
    statusSection:  document.getElementById('statusSection'),
    queueCount:     document.getElementById('queueCount'),
    sentCount:      document.getElementById('sentCount'),
    progressBar:    document.getElementById('progressBar'),
    transcriptBody: document.getElementById('transcriptBody'),
    errorOverlay:   document.getElementById('errorOverlay'),
    errorText:      document.getElementById('errorText'),
    errorClose:     document.getElementById('errorClose'),
    copyBtn:        document.getElementById('copyBtn'),
    downloadBtn:    document.getElementById('downloadBtn'),
    clearBtn:       document.getElementById('clearBtn'),
    toast:          document.getElementById('toast'),
    browserBadge:   document.getElementById('browserBadge'),
    statusText:     document.getElementById('statusText'),
  };

  // ---- State ----
  let mediaStream    = null;
  let mediaRecorder  = null;
  let recognition    = null;
  let isRecording    = false;
  let chunkIdSeq     = 0;
  let sentTotal      = 0;
  let startTime      = 0;
  let timerInterval  = null;
  let analyser       = null;
  let animFrameId    = null;
  let audioCtx       = null;
  let interimEl      = null;    // live interim segment
  const transcript   = [];
  const chunkQueue   = [];

  // ---- Init ----
  initTheme();
  setBrowserBadge();

  // ---- Theme ----
  function initTheme() {
    document.documentElement.setAttribute(
      'data-theme',
      localStorage.getItem('vt-theme') || 'dark'
    );
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('vt-theme', t);
  }

  // ---- Browser badge ----
  function setBrowserBadge() {
    if (!dom.browserBadge) return;
    if (HAS_SPEECH_API) {
      dom.browserBadge.textContent = 'Speech recognition: supported in this browser';
      dom.browserBadge.className   = 'browser-badge browser-badge--ok';
    } else {
      dom.browserBadge.textContent = 'Speech recognition: not supported — text via server every 1.5s';
      dom.browserBadge.className   = 'browser-badge browser-badge--warn';
    }
    dom.browserBadge.style.display = 'block';
  }

  // ---- Status text (live feedback) ----
  function setStatus(msg) {
    if (dom.statusText) dom.statusText.textContent = msg;
  }

  // ---- Toast ----
  let toastTimer = null;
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
        String(Math.floor(s / 60)).padStart(2, '0') + ':' +
        String(s % 60).padStart(2, '0');
    }, 500);
  }
  function stopTimer() {
    clearInterval(timerInterval);
    dom.timer.classList.remove('is-visible');
    dom.timer.textContent = '00:00';
  }
  function timestamp() {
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
        dom.canvas.width  = W * dpr;
        dom.canvas.height = H * dpr;
        const ctx = dom.canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        const data  = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const dark  = document.documentElement.getAttribute('data-theme') !== 'light';
        ctx.fillStyle = dark ? '#16161d' : '#fff';
        ctx.fillRect(0, 0, W, H);
        const bw = (W / data.length) * 2.5;
        data.forEach((v, i) => {
          const h = (v / 255) * H * 0.9;
          ctx.fillStyle = `hsl(258,${60 + (v/255)*40}%,${40 + (v/255)*30}%)`;
          ctx.fillRect(i * bw, (H - h) / 2, Math.max(bw - 1, 1), h);
        });
      })();
    } catch (e) { console.warn('[VT] visualizer error', e); }
  }
  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Transcript DOM helpers ----
  function removePlaceholder() {
    const p = dom.transcriptBody.querySelector('.transcript__placeholder');
    if (p) p.remove();
  }

  /* Live interim line — appears while user is speaking */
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
    document.getElementById('iTime').textContent = timestamp();
    document.getElementById('iText').textContent  = text;
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  function removeInterim() {
    if (interimEl) { interimEl.remove(); interimEl = null; }
  }

  /* Commit a final phrase */
  function commitPhrase(text) {
    removeInterim();
    text = (text || '').trim();
    if (!text) return;
    removePlaceholder();
    transcript.push({ time: timestamp(), text });

    const seg  = document.createElement('div');
    seg.className = 'transcript__segment';

    const tEl  = document.createElement('span');
    tEl.className   = 'transcript__time';
    tEl.textContent = timestamp();

    const pEl  = document.createElement('span');
    pEl.className   = 'transcript__text is-new';
    pEl.textContent = text;

    seg.appendChild(tEl);
    seg.appendChild(pEl);
    dom.transcriptBody.appendChild(seg);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
    setTimeout(() => { pEl.classList.remove('is-new'); }, 2500);
  }

  // ---- Web Speech API ----
  function startSpeechRecognition() {
    if (!HAS_SPEECH_API) {
      setStatus('No Speech API — using server transcription');
      return;
    }

    // Always recreate to avoid stale state
    if (recognition) {
      try { recognition.abort(); } catch(e) {}
    }

    recognition = new SpeechRecognition();
    recognition.lang            = dom.langSelect.value;
    recognition.continuous      = true;
    recognition.interimResults  = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setStatus('Listening...');
    };

    recognition.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res  = e.results[i];
        const text = res[0].transcript;
        if (res.isFinal) {
          commitPhrase(text);
          setStatus('Got: ' + text.slice(0, 40));
        } else {
          interim += text;
        }
      }
      showInterim(interim || null);
    };

    recognition.onspeechstart = () => setStatus('Speech detected...');
    recognition.onspeechend   = () => setStatus('Processing...');

    recognition.onerror = (e) => {
      setStatus('Error: ' + e.error);
      if (e.error === 'no-speech')  return;   // silence — normal
      if (e.error === 'aborted')    return;   // we stopped it
      if (e.error === 'not-allowed') {
        showError('Microphone permission denied for speech recognition.');
        stopRecording();
        return;
      }
      // For other errors, try restart after a moment
      if (isRecording) {
        setTimeout(() => { if (isRecording) startSpeechRecognition(); }, 500);
      }
    };

    recognition.onend = () => {
      // Browser stopped recognition — restart if still recording
      if (isRecording) {
        setStatus('Restarting recognition...');
        setTimeout(() => { if (isRecording) startSpeechRecognition(); }, 100);
      }
    };

    try {
      recognition.start();
    } catch (e) {
      setStatus('Recognition start error: ' + e.message);
      setTimeout(() => { if (isRecording) startSpeechRecognition(); }, 1000);
    }
  }

  function stopSpeechRecognition() {
    if (!recognition) return;
    recognition.onend    = null;
    recognition.onresult = null;
    recognition.onerror  = null;
    try { recognition.abort(); } catch(e) {}
    recognition = null;
    removeInterim();
    setStatus('');
  }

  // ---- MediaRecorder chunks (backend) ----
  async function uploadChunk(entry) {
    const fd = new FormData();
    fd.append('audio', entry.blob, `chunk-${entry.id}.webm`);
    fd.append('id', String(entry.id));
    const r = await fetch('/api/audio-chunk', { method: 'POST', body: fd });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  let isProcessing = false;
  async function drainQueue() {
    while (chunkQueue.length > 0) {
      const e = chunkQueue[0];
      try {
        const res = await uploadChunk(e);
        chunkQueue.shift();
        sentTotal++;
        updateStatusBar();
        // Show server transcription only when Speech API is unavailable
        if (!HAS_SPEECH_API && res && res.transcription) {
          commitPhrase(res.transcription);
        }
      } catch (err) {
        e.retries = (e.retries || 0) + 1;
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
    setStatus('Requesting microphone...');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }
      });
    } catch (e) {
      showError(e.name === 'NotAllowedError'
        ? 'Microphone access denied. Allow microphone in your browser settings and reload.'
        : 'Microphone error: ' + e.message);
      setStatus('');
      return;
    }

    // Pick best supported MIME
    const mime = ['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus','audio/ogg','audio/mp4','']
      .find(m => !m || MediaRecorder.isTypeSupported(m));

    try {
      mediaRecorder = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : {});
    } catch(e) {
      mediaRecorder = new MediaRecorder(mediaStream);
    }

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) enqueueChunk(e.data);
    };
    mediaRecorder.onerror = () => { stopRecording(); showError('Recording error. Try again.'); };

    // 1.5s chunks for Firefox (no speech API), 5s for others
    mediaRecorder.start(HAS_SPEECH_API ? 5000 : 1500);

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
  }

  function toggleRecording() {
    isRecording ? stopRecording() : startRecording();
  }

  // ---- Transcript actions ----
  const getFullText = () => transcript.map(t => `[${t.time}] ${t.text}`).join('\n');

  function copyTranscript() {
    if (!transcript.length) { showToast('Nothing to copy'); return; }
    (navigator.clipboard || { writeText: () => Promise.reject() })
      .writeText(getFullText())
      .then(() => showToast('Copied'))
      .catch(() => { document.execCommand('copy'); showToast('Copied'); });
  }

  function downloadTranscript() {
    if (!transcript.length) { showToast('Nothing to download'); return; }
    const url = URL.createObjectURL(new Blob([getFullText()], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), {
      href: url,
      download: `transcript-${new Date().toISOString().slice(0,16)}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('Downloaded');
  }

  function clearTranscript() {
    transcript.length = 0;
    interimEl = null;
    dom.transcriptBody.innerHTML =
      '<p class="transcript__placeholder">Press "Start" and begin speaking</p>';
    showToast('Cleared');
  }

  // ---- Events ----
  dom.recordBtn.addEventListener('click', toggleRecording);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.errorClose.addEventListener('click', hideError);
  dom.copyBtn.addEventListener('click', copyTranscript);
  dom.downloadBtn.addEventListener('click', downloadTranscript);
  dom.clearBtn.addEventListener('click', clearTranscript);
  dom.langSelect.addEventListener('change', () => {
    if (isRecording) { stopSpeechRecognition(); startSpeechRecognition(); }
  });

  dom.recordBtn.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleRecording(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideError();
    if (e.code === 'Space' && !['INPUT','BUTTON','SELECT','TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault(); toggleRecording();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); downloadTranscript(); }
  });

  // Service Worker (PWA)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

})();
