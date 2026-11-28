/* ============================================
   Voice Transcriber — Application Logic
   MediaRecorder + chunk queue + fetch upload
   ============================================ */

(() => {
  'use strict';

  // ---- Configuration ----
  const CONFIG = {
    chunkDurationMs: 5000,          // 5-second slices
    backendUrl:      '/api/audio-chunk', // Vercel serverless function
    maxRetries:      3,
    retryDelayMs:    1500,
    mimeType:        'audio/webm;codecs=opus',
  };

  // ---- DOM refs ----
  const dom = {
    recordBtn:        document.getElementById('recordBtn'),
    indicator:        document.getElementById('indicator'),
    btnLabel:         document.getElementById('btnLabel'),
    statusSection:    document.getElementById('statusSection'),
    queueCount:       document.getElementById('queueCount'),
    sentCount:        document.getElementById('sentCount'),
    progressBar:      document.getElementById('progressBar'),
    transcriptBody:   document.getElementById('transcriptBody'),
    placeholder:      document.getElementById('placeholder'),
    errorOverlay:     document.getElementById('errorOverlay'),
    errorText:        document.getElementById('errorText'),
    errorClose:       document.getElementById('errorClose'),
  };

  // ---- State ----
  let mediaRecorder = null;
  let stream        = null;
  let isRecording   = false;
  let chunkIdSeq    = 0;
  let sentTotal     = 0;

  /**
   * Queue of pending audio chunks.
   * Each entry: { id: number, blob: Blob, retries: number }
   */
  const chunkQueue = [];

  // ---- Helpers ----

  function showError(msg) {
    dom.errorText.textContent = msg;
    dom.errorOverlay.classList.add('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'false');
  }

  function hideError() {
    dom.errorOverlay.classList.remove('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'true');
  }

  function updateStatus() {
    dom.queueCount.textContent = chunkQueue.length;
    dom.sentCount.textContent  = sentTotal;

    // Progress bar: shows drain ratio
    const total = sentTotal + chunkQueue.length;
    const pct   = total === 0 ? 0 : Math.round((sentTotal / total) * 100);
    dom.progressBar.style.width = pct + '%';
  }

  function appendPhrase(text) {
    if (!text || !text.trim()) return;

    // Remove placeholder on first real text
    if (dom.placeholder) {
      dom.placeholder.remove();
    }

    const span = document.createElement('span');
    span.className = 'transcript__phrase is-new';
    span.textContent = text + ' ';
    dom.transcriptBody.appendChild(span);

    // Auto-scroll
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;

    // Remove highlight after animation
    setTimeout(() => {
      span.classList.remove('is-new');
      span.style.color = '';
    }, 1800);
  }

  // ---- Chunk Upload Manager ----

  async function uploadChunk(entry) {
    const formData = new FormData();
    formData.append('audio', entry.blob, `chunk-${entry.id}.webm`);
    formData.append('id', String(entry.id));

    const response = await fetch(CONFIG.backendUrl, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Server responded ${response.status}`);
    }

    return response.json(); // expects { id, transcription }
  }

  async function processQueue() {
    // Process chunks one by one (FIFO)
    while (chunkQueue.length > 0) {
      const entry = chunkQueue[0];

      try {
        const result = await uploadChunk(entry);

        // Success: remove from queue
        chunkQueue.shift();
        sentTotal++;
        updateStatus();

        // Display transcription
        if (result && result.transcription) {
          appendPhrase(result.transcription);
        }
      } catch (err) {
        entry.retries++;

        if (entry.retries >= CONFIG.maxRetries) {
          // Give up on this chunk
          console.warn(`Chunk ${entry.id} failed after ${CONFIG.maxRetries} retries`, err);
          chunkQueue.shift();
          updateStatus();
        } else {
          // Wait and retry
          await new Promise(r => setTimeout(r, CONFIG.retryDelayMs));
        }
      }
    }
  }

  let isProcessing = false;

  function enqueueChunk(blob) {
    chunkQueue.push({
      id:      ++chunkIdSeq,
      blob:    blob,
      retries: 0,
    });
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
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 48000,
        },
      });
    } catch (err) {
      if (err.name === 'NotAllowedError') {
        showError('Microphone access denied. Please allow microphone permissions in your browser settings and try again.');
      } else {
        showError('Could not access microphone: ' + err.message);
      }
      return;
    }

    // Determine supported MIME
    let mimeType = CONFIG.mimeType;
    if (!MediaRecorder.isTypeSupported(mimeType)) {
      mimeType = 'audio/webm';
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = ''; // browser default
      }
    }

    mediaRecorder = new MediaRecorder(stream, {
      mimeType: mimeType || undefined,
    });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        enqueueChunk(e.data);
      }
    };

    mediaRecorder.onerror = (e) => {
      console.error('MediaRecorder error', e);
      stopRecording();
      showError('Recording error. Please try again.');
    };

    mediaRecorder.start(CONFIG.chunkDurationMs);

    isRecording = true;
    dom.recordBtn.classList.add('is-recording');
    dom.btnLabel.textContent = 'Stop';
    dom.statusSection.classList.add('is-visible');
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }

    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }

    mediaRecorder = null;
    isRecording   = false;
    dom.recordBtn.classList.remove('is-recording');
    dom.btnLabel.textContent = 'Start';
  }

  function toggleRecording() {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }

  // ---- Event Bindings ----

  dom.recordBtn.addEventListener('click', toggleRecording);

  // Keyboard: Enter / Space on the button
  dom.recordBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleRecording();
    }
  });

  dom.errorClose.addEventListener('click', hideError);

  // Escape closes error overlay
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideError();
  });

})();
