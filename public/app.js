(() => {
  'use strict';

  const SPEECH_LOCALE = 'ru-RU';
  const labels = {
    start: 'Начать запись',
    stop: 'Остановить запись',
    transcript: 'Расшифровка',
    diagnostics: 'Диагностика',
    hideDiagnostics: 'Скрыть диагностику',
    light: 'Включить светлую тему',
    dark: 'Включить тёмную тему',
    browser: 'Браузер',
    speech: 'Встроенное распознавание речи',
    mode: 'Распознавание',
    available: 'доступно',
    unavailable: 'недоступно',
    protocol: 'Протокол',
    status: 'Состояние',
    stopped: 'Запись остановлена',
    visualizer: 'Визуализация звука',
    noWave: 'Не удалось показать уровень звука',
    fallback: 'Используем встроенное распознавание речи',
    requestMic: 'Запрашиваем доступ к микрофону…',
    loading: 'Идёт запись. Можно говорить. Текст появится после загрузки русской модели.',
    preparingText: 'Запись остановлена. Готовим распознавание записанной речи…',
    starting: 'Подключаем микрофон…',
    finishing: 'Завершаем расшифровку…',
    cancel: 'Отменить',
    input: 'Звук с микрофона',
    local: 'Русская модель на устройстве',
    memory: 'Модель работает без сохранения в браузере',
    resume: 'Браузер приостановил звук. Нажмите «Включить звук микрофона».',
    repeat: 'Включено распознавание браузера. Повторите фразу.',
    listening: 'Слушаем…',
    noStorage: 'Не удалось сохранить текст в браузере',
    nothingCopy: 'Пока нечего копировать',
    clipboard: 'Буфер обмена недоступен. Выделите текст и скопируйте его вручную.',
    copied: 'Текст скопирован',
    copyFailed: 'Не удалось скопировать текст',
    nothingDownload: 'Пока нечего скачивать',
    downloading: 'Скачивание началось',
    cleared: 'Текст очищен',
    denied: 'Разрешите сайту доступ к микрофону в настройках браузера и попробуйте снова.',
    noMic: 'Микрофон не найден. Подключите микрофон и попробуйте снова.',
    micBusy: 'Не удалось включить микрофон. Проверьте, какой микрофон выбран и не занят ли он другим приложением.',
    blocked: 'Браузер заблокировал службу распознавания речи. Проверьте настройки браузера.',
    unsupported: 'Браузер не поддерживает распознавание русской речи. Попробуйте открыть сайт в другом браузере.',
    network: 'Нет связи со службой распознавания речи. Проверьте подключение к интернету и попробуйте снова.',
    aborted: 'Распознавание прервано. Начните запись ещё раз.',
    failed: 'Не удалось распознать речь. Попробуйте начать запись ещё раз.',
    engineFailed: 'Не удалось загрузить модуль распознавания речи. Проверьте подключение к интернету.',
    timeout: 'Время ожидания загрузки языковой модели истекло. Попробуйте снова.',
    modelFailed: 'Не удалось загрузить языковую модель. Проверьте подключение к интернету и попробуйте снова.',
    https: 'Для доступа к микрофону откройте сайт по HTTPS в браузере с поддержкой записи звука.',
    noAudio: 'Браузер не поддерживает обработку звука. Обновите его или откройте сайт в другом браузере.',
    audioFailed: 'Не удалось получить звук. Проверьте выбранный микрофон и попробуйте снова.',
  };

  // ---- Speech API detection ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- DOM ----
  const $  = id => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
    themeToggle:    $('themeToggle'),
    visualizer:     $('visualizerSection'),
    canvas:         $('waveformCanvas'),
    transcriptBody: $('transcriptBody'),
    placeholder:    $('placeholder'),
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
    statusText:     $('statusText'),
    diagToggle:     $('diagToggle'),
    diagPanel:      $('diagPanel'),
    diagLog:        $('diagLog'),
  };

  let analyser, animFrameId, interimEl;
  let partial = '';
  let transcript = '';
  const transcriptKey = 'vt-transcript-v1';
  let storageWarningShown = false;
  let toastTimer;

  class UserError extends Error {}

  function recognitionError(error) {
    if (error instanceof UserError) return error.message;
    switch (typeof error === 'string' ? error : error?.name) {
      case 'not-allowed':
      case 'NotAllowedError':
      case 'SecurityError': return 'denied';
      case 'NotFoundError': return 'noMic';
      case 'audio-capture':
      case 'NotReadableError':
      case 'OverconstrainedError': return 'micBusy';
      case 'service-not-allowed': return 'blocked';
      case 'language-not-supported': return 'unsupported';
      case 'network':
      case 'NetworkError': return 'network';
      case 'aborted':
      case 'AbortError': return 'aborted';
      default: return 'failed';
    }
  }

  // ---- Init ----
  let savedTheme;
  try {
    savedTheme = localStorage.getItem('vt-theme');
    localStorage.removeItem('vt-language');
  } catch {}
  applyTheme(savedTheme === 'light' ? 'light' : 'dark');
  restoreTranscript();
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('saveShortcut').textContent = '⌘S';
  diag('browser', null, navigator.userAgent);
  diag('speech', SR ? 'available' : 'unavailable');
  diag('protocol', null, location.protocol.slice(0, -1).toUpperCase());

  function diag(label, key, value) {
    const row = document.createElement('div');
    row.className = 'diag__row';
    row.textContent = labels[label] + ': ';
    const detail = document.createElement('bdi');
    detail.textContent = key ? labels[key] : value;
    row.appendChild(detail);
    dom.diagLog.appendChild(row);
    dom.diagPanel.scrollTop = dom.diagPanel.scrollHeight;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const label = theme === 'dark' ? labels.light : labels.dark;
    dom.themeToggle.title = label;
    dom.themeToggle.setAttribute('aria-label', label);
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(t);
    try { localStorage.setItem('vt-theme', t); } catch {}
  }

  function setStatus(key) {
    dom.statusText.textContent = key ? labels[key] : '';
    diag('status', key || 'stopped');
  }

  function showToast(key) {
    dom.toast.textContent = labels[key];
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
  }

  function showError(key) {
    dom.errorText.textContent = labels[key];
    dom.errorOverlay.classList.add('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'false');
  }
  function hideError() {
    dom.errorOverlay.classList.remove('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'true');
  }

  // ---- Waveform ----
  function startVisualizer(s) {
    try {

      analyser = s.ctx.createAnalyser();
      analyser.fftSize = 256;
      s.source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const ctx = dom.canvas.getContext('2d');
      if (!ctx) throw new Error(labels.noWave);
      dom.visualizer.classList.add('is-visible');
      (function draw() {
        animFrameId = requestAnimationFrame(draw);
        const W = dom.canvas.offsetWidth, H = dom.canvas.offsetHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (dom.canvas.width !== Math.round(W * dpr)) dom.canvas.width = Math.round(W * dpr);
        if (dom.canvas.height !== Math.round(H * dpr)) dom.canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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
    } catch (error) {
      console.warn(labels.noWave, error);
      diag('visualizer', 'noWave');
    }
  }
  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);

    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Transcript DOM ----
  function removePlaceholder() {
    dom.placeholder.remove();
  }

  function joinText(base, addition) {
    addition = (addition || '').trim();
    if (!base || !addition) return base || addition;
    // Old saved transcripts can include text written without spaces.
    const connected = /[\u3040-\u30ff\u3400-\u9fff。！？、，]$/u.test(base)
      && /^[\u3040-\u30ff\u3400-\u9fff]/u.test(addition);
    const separator = connected || /^[,.!?;:，。！？；：、؟،؛]/u.test(addition) ? '' : ' ';
    return base + separator + addition;
  }

  function saveTranscript(liveText = '') {
    try { localStorage.setItem(transcriptKey, JSON.stringify({ text: transcript, liveText })); }
    catch (error) {
      console.warn(labels.noStorage, error);
      if (!storageWarningShown) {
        storageWarningShown = true;
        showToast('noStorage');
      }
    }
  }

  function restoreTranscript() {
    try {
      const saved = JSON.parse(localStorage.getItem(transcriptKey) || 'null');
      if (!saved || typeof saved.text !== 'string') return;
      transcript = joinText(saved.text, typeof saved.liveText === 'string' ? saved.liveText : '');
      if (transcript) renderTranscript();
    } catch (error) { console.warn('[vt-transcript-v1]', error); }
  }

  function renderTranscript() {
    removePlaceholder();
    let textEl = dom.transcriptBody.querySelector('.transcript__text--final');
    if (!textEl) {
      textEl = document.createElement('span');
      textEl.className = 'transcript__text--final';
      dom.transcriptBody.insertBefore(textEl, interimEl || null);
    }
    textEl.textContent = transcript;
  }

  function showInterim(text) {
    saveTranscript(text);
    if (!text) { removeInterim(); return; }
    removePlaceholder();
    if (!interimEl) {
      interimEl = document.createElement('span');
      interimEl.className = 'transcript__text--interim';
      dom.transcriptBody.appendChild(interimEl);
    }
    interimEl.textContent = joinText(transcript, text).slice(transcript.length);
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
    transcript = joinText(transcript, text);
    renderTranscript();
    saveTranscript();
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  // Only the current session may own a microphone or change the transcript.
  let session, nextId = 0, worker, ready = false;
  const progress = $('loadProgress');
  const placeholderText = dom.placeholder.textContent;
  const resumeButton = $('resumeAudio');

  function cancelWorker() {
    if (worker) worker.terminate();
    worker = null;
    ready = false;
  }

  function releaseAudio(s) {
    clearTimeout(s.inputTimer);
    clearTimeout(s.flushTimer);
    if (s.processor) {
      if (s.processor.port) s.processor.port.close();
      else s.processor.onaudioprocess = null;
      s.processor.disconnect();
      s.processor = null;
    }
    if (s.source) { s.source.disconnect(); s.source = null; }
    if (s.stream) {
      for (const track of s.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      s.stream = null;
    }
    stopVisualizer();
    if (s.ctx) {
      s.ctx.onstatechange = null;
      s.ctx.close().catch(() => {});
      s.ctx = null;
    }
    resumeButton.hidden = true;
  }

  function finish(s, error) {
    if (s !== session) return;
    session = null;
    clearTimeout(s.timer);
    clearTimeout(s.restart);
    releaseAudio(s);
    if (s.native) {
      s.native.onend = s.native.onresult = s.native.onerror = null;
      try { s.native.abort(); } catch {}
    }
    if (!ready || (s.created && !s.finalized)) cancelWorker();
    if (partial) commitPhrase(partial);
    partial = '';
    s.queue.length = 0;
    progress.hidden = true;
    dom.placeholder.textContent = placeholderText;
    if (!transcript && !dom.placeholder.isConnected) dom.transcriptBody.appendChild(dom.placeholder);
    dom.recordBtn.disabled = false;
    dom.btnLabel.textContent = labels.start;
    dom.recordBtn.classList.remove('is-recording');
    setStatus('');
    if (error) {
      diag('status', error);
      showError(error);
    }
  }

  function markRecording() {
    dom.placeholder.textContent = 'Здесь появится распознанная речь.';
    dom.btnLabel.textContent = labels.stop;
    dom.recordBtn.classList.add('is-recording');
  }

  function startNative(s, reason) {
    if (session !== s || s.native) return;
    diag('mode', reason);
    clearTimeout(s.timer);
    cancelWorker();
    releaseAudio(s);
    progress.hidden = true;
    if (!SR || s.stopping) return finish(s, reason);
    if (partial) commitPhrase(partial);
    partial = '';
    const repeat = s.received;
    s.queue.length = 0;
    diag('mode', 'fallback');
    try {
      const engine = s.native = new SR();
      engine.lang = SPEECH_LOCALE;
      engine.interimResults = true;
      engine.continuous = true;
      let restarts = 0, lastStart;
      const start = () => {
        if (session !== s) return;
        lastStart = Date.now();
        try { engine.start(); }
        catch (e) { finish(s, recognitionError(e)); }
      };
      engine.onstart = () => {
        if (session !== s) return;
        markRecording();
        setStatus(repeat && !s.heard ? 'repeat' : 'listening');
      };
      engine.onresult = event => {
        if (session !== s) return;
        if (!s.heard) { s.heard = true; setStatus('listening'); }
        restarts = 0;
        partial = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result.isFinal) partial = joinText(partial, result[0].transcript);
          else if (i >= (event.resultIndex || 0)) commitPhrase(result[0].transcript);
        }
        showInterim(partial);
      };
      engine.onerror = event => {
        if (event.error !== 'no-speech' && !s.stopping) finish(s, recognitionError(event.error));
      };
      engine.onend = () => {
        if (session !== s) return;
        if (s.stopping) return finish(s);
        if (partial) { commitPhrase(partial); partial = ''; }
        restarts = Date.now() - lastStart < 1000 ? restarts + 1 : 0;
        if (restarts >= 3) return finish(s, 'unsupported');
        s.restart = setTimeout(start, 250);
      };
      setStatus('fallback');
      start();
    } catch (error) { finish(s, recognitionError(error)); }
  }

  function armTimeout(s) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (session === s && !s.native) startNative(s, ready ? 'failed' : 'timeout');
    }, ready ? 20000 : 90000);
  }

  // Bounded messages in flight let slow devices catch up after the first download.
  // vosk-browser 0.0.8 replies once per audioChunk. "remove" returns the last
  // words and frees the recognizer, so it must follow every ordinary reply.
  function pump(s) {
    if (session !== s || !ready || s.native || s.removing) return;
    const recognizerId = s.id;
    if (!s.created && s.queue.length) {
      s.created = true;
      worker.postMessage({ action: 'create', recognizerId, sampleRate: s.rate });
    }
    while (s.queue.length && s.pending < 6) {
      const data = s.queue.shift();
      s.samples -= data.length;
      for (let i = 0; i < data.length; i++) data[i] *= 32768;
      worker.postMessage({ action: 'audioChunk', data, recognizerId, sampleRate: s.rate }, [data.buffer]);
      if (s.pending === 0) armTimeout(s);
      s.pending++;
    }
    if (!s.pending && s.flushed) {
      if (!s.created) return finish(s);
      s.removing = true;
      worker.postMessage({ action: 'remove', recognizerId });
      armTimeout(s);
    }
  }

  function updateStatus(s) {
    if (session !== s || s.native || !resumeButton.hidden) return;
    const key = s.stopping ? (ready ? 'finishing' : 'preparingText')
      : !s.received ? 'starting' : ready ? 'listening' : 'loading';
    if (dom.statusText.textContent !== labels[key]) setStatus(key);
  }

  function receive(s, message) {
    if (!message || session !== s || s.native) return;
    if (message.recognizerId && message.recognizerId !== s.id) return;
    switch (message.event) {
      case 'memory': diag('mode', 'memory'); break;
      case 'progress':
        progress.value = Math.min(100, message.percent);
        progress.hidden = false;
        armTimeout(s);
        break;
      case 'load':
        if (!message.result) return startNative(s, 'modelFailed');
        ready = true;
        clearTimeout(s.timer);
        progress.hidden = true;
        diag('mode', 'local');
        updateStatus(s);
        pump(s);
        break;
      case 'error':
        startNative(s, ready ? 'failed' : 'modelFailed');
        break;
      case 'partialresult':
      case 'result': {
        const result = message.result || {};
        if (message.event === 'result') {
          commitPhrase(result.text || (s.removing ? partial : ''));
          partial = '';
        } else {
          const next = (result.partial || '').trim();
          if (next !== partial) { partial = next; showInterim(partial); }
        }
        if (s.removing) { s.finalized = true; return finish(s); }
        s.pending--;
        if (s.pending) armTimeout(s);
        else clearTimeout(s.timer);
        pump(s);
        break;
      }
    }
  }

  async function prepareModel(s) {
    if (!worker) worker = new Worker('/vosk-worker.js');
    else if (ready) diag('mode', 'local');
    const active = worker;
    active.onerror = () => {
      if (worker !== active) return;
      if (session === s) startNative(s, 'engineFailed');
      else cancelWorker();
    };
    active.onmessage = event => {
      if (worker === active) receive(s, event.data);
    };
    if (ready) return;
    armTimeout(s);
    const response = await fetch('/speech-models.json');
    if (!response.ok) throw new UserError('modelFailed');
    const { ru } = await response.json();
    if (session !== s || worker !== active) return;
    if (!/^small-ru-[0-9.]+$/.test(ru)) throw new UserError('modelFailed');
    const url = new URL('/models/vosk-model-' + ru + '.tar.gz?layout=2', location.origin);
    active.postMessage({ action: 'set', key: 'logLevel', value: -1 });
    active.postMessage({ action: 'load', modelUrl: url.href });
  }

  function capture(s, data) {
    if (session !== s || s.native || s.flushed) return;
    if (!s.received) {
      s.received = true;
      clearTimeout(s.inputTimer);
      resumeButton.hidden = true;
      updateStatus(s);
    }
    if (s.samples + data.length > s.rate * 120) {
      // Cap RAM while loading. Never overwrite the beginning of a recording.
      return startNative(s, 'timeout');
    }
    s.samples += data.length;
    s.queue.push(data);
    pump(s);
  }

  function connectInput(s, worklet) {
    if (s.processor) {
      s.source.disconnect();
      s.processor.disconnect();
      if (s.processor.port) s.processor.port.close();
    }
    const ctx = s.ctx;
    let node;
    if (worklet) {
      node = new AudioWorkletNode(ctx, 'microphone', {
        channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1]
      });
      node.port.onmessage = e => {
        if (node !== s.processor) return;
        if (e.data === null) return flushed(s);
        capture(s, e.data);
      };
      node.onprocessorerror = () => {
        if (node === s.processor && !s.stopping) tryLegacyInput(s);
      };
    } else {
      node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = e => {
        if (node === s.processor && !s.stopping) capture(s, e.inputBuffer.getChannelData(0).slice());
      };
    }
    s.processor = node;
    s.source.connect(node);
    node.connect(ctx.destination);
    diag('input', null, (worklet ? 'AudioWorklet' : 'ScriptProcessor') + ' · ' + s.rate + ' Гц');
    watchInput(s);
  }

  function tryLegacyInput(s) {
    try { connectInput(s, false); }
    catch { startNative(s, 'noAudio'); }
  }

  function watchInput(s) {
    clearTimeout(s.inputTimer);
    s.inputTimer = setTimeout(() => {
      if (session !== s || s.native || s.stopping) return;
      if (s.ctx.state !== 'running') {
        resumeButton.hidden = false;
        setStatus('resume');
      } else if (!s.received) {
        if (s.processor.port) tryLegacyInput(s);
        else startNative(s, 'audioFailed');
      }
    }, 3500);
  }

  resumeButton.addEventListener('click', () => {
    const s = session;
    if (!s?.ctx) return;
    resumeButton.hidden = true;
    if (s.resumeAttempted) return startNative(s, 'audioFailed');
    s.resumeAttempted = true;
    s.ctx.resume().catch(() => startNative(s, 'audioFailed'));
    watchInput(s);
  });

  async function startRecording() {
    hideError();
    const s = session = { id: String(++nextId), queue: [], pending: 0, samples: 0 };
    partial = '';
    progress.hidden = true;
    progress.removeAttribute('value');
    dom.btnLabel.textContent = labels.cancel;
    setStatus('requestMic');
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices?.getUserMedia) return startNative(s, 'https');
    if (!Context || !window.Worker || !window.WebAssembly) return startNative(s, 'noAudio');
    try {
      // Safari needs a direct gesture before the permission dialog and can
      // suspend the graph a second time when the new audio route is selected.
      const ctx = s.ctx = new Context();
      ctx.resume().catch(() => {});
      const moduleReady = ctx.audioWorklet && window.AudioWorkletNode
        ? ctx.audioWorklet.addModule('/microphone.js').then(() => true, () => false)
        : Promise.resolve(false);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (session !== s) { stream.getTracks().forEach(t => t.stop()); return; }
      s.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') return finish(s, 'noMic');
      track.onended = () => { if (!s.stopping) finish(s, 'micBusy'); };
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      s.rate = ctx.sampleRate;
      s.source = ctx.createMediaStreamSource(stream);
      ctx.onstatechange = () => {
        if (session !== s || s.stopping || s.native) return;
        if (ctx.state === 'running') {
          s.resumeAttempted = false;
          resumeButton.hidden = true;
          updateStatus(s);
        } else if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
          resumeButton.hidden = false;
          setStatus('resume');
          ctx.resume().catch(() => {});
        }
      };
      markRecording();
      updateStatus(s);
      startVisualizer(s);
      prepareModel(s).catch(() => startNative(s, 'modelFailed'));
      const worklet = await Promise.race([moduleReady, new Promise(r => setTimeout(() => r(false), 350))]);
      if (session !== s || s.native || s.stopping) return;
      try { connectInput(s, worklet); }
      catch { tryLegacyInput(s); }
    } catch (error) {
      if (session !== s) return;
      const key = recognitionError(error);
      if (s.stream || !s.ctx) startNative(s, 'audioFailed');
      else finish(s, key);
    }
  }

  function flushed(s) {
    if (session !== s || s.flushed || !s.stopping) return;
    s.flushed = true;
    releaseAudio(s);
    if (!s.received) return finish(s);
    pump(s);
  }

  function stopRecording(s) {
    if (s.stopping) return finish(s);
    s.stopping = true;
    dom.btnLabel.textContent = labels.cancel;
    dom.recordBtn.classList.remove('is-recording');
    if (s.native) {
      clearTimeout(s.restart);
      setStatus('finishing');
      s.timer = setTimeout(() => finish(s), 2500);
      try { s.native.stop(); } catch { finish(s); }
      return;
    }
    if (!s.stream) return finish(s);
    resumeButton.hidden = true;
    updateStatus(s);
    if (s.processor?.port) {
      s.flushTimer = setTimeout(() => flushed(s), 250);
      s.processor.port.postMessage('flush');
    } else flushed(s);
  }

  function toggleRecording() {
    if (session) stopRecording(session);
    else startRecording();
  }

  window.addEventListener('pagehide', () => {
    if (session) finish(session);
    cancelWorker();
  });

  // ---- Transcript actions ----
  const getText = () => joinText(transcript, partial);

  function copyTranscript() {
    if (!getText()) { showToast('nothingCopy'); return; }
    if (!navigator.clipboard?.writeText) { showToast('clipboard'); return; }
    navigator.clipboard.writeText(getText()).then(() => showToast('copied')).catch(() => showToast('copyFailed'));
  }
  function downloadTranscript() {
    if (!getText()) { showToast('nothingDownload'); return; }
    const now = new Date();
    const date = now.toLocaleDateString(SPEECH_LOCALE);
    const time = now.toLocaleTimeString(SPEECH_LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false }).replace(/:/g, '-');
    const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain;charset=utf-8' }));
    Object.assign(document.createElement('a'), {
      href: url, download: `${labels.transcript}_${date}_${time}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('downloading');
  }
  function clearTranscript() {
    transcript = ''; interimEl = null; partial = '';
    saveTranscript();
    dom.transcriptBody.replaceChildren(dom.placeholder);
    showToast('cleared');
  }

  // ---- Events ----
  dom.recordBtn.addEventListener('click', toggleRecording);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.errorClose.addEventListener('click', hideError);
  dom.copyBtn.addEventListener('click', copyTranscript);
  dom.downloadBtn.addEventListener('click', downloadTranscript);
  dom.clearBtn.addEventListener('click', clearTranscript);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideError();
    if (e.code === 'Space' && !['INPUT','BUTTON','SELECT','TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault(); toggleRecording();
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyS' || e.key === 's' || e.key === 'ы')) {
      e.preventDefault();
      downloadTranscript();
    }
  });

  dom.diagToggle.addEventListener('click', () => {
    dom.diagPanel.hidden = !dom.diagPanel.hidden;
    dom.diagToggle.setAttribute('aria-expanded', String(!dom.diagPanel.hidden));
    dom.diagToggle.textContent = dom.diagPanel.hidden ? labels.diagnostics : labels.hideDiagnostics;
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
})();

