(() => {
  const els = {
    text: /** @type {HTMLTextAreaElement} */ (document.getElementById('inputText')),
    output: /** @type {HTMLElement} */ (document.getElementById('output')),
    displayBox: /** @type {HTMLElement} */ (document.getElementById('displayBox')),
    fontSize: /** @type {HTMLInputElement} */ (document.getElementById('fontSize')),
    fontSizeVal: document.getElementById('fontSizeVal'),
    speed: /** @type {HTMLInputElement} */ (document.getElementById('speed')),
    speedVal: document.getElementById('speedVal'),
    volume: /** @type {HTMLInputElement} */ (document.getElementById('volume')),
    volumeVal: document.getElementById('volumeVal'),
    loopBtn: /** @type {HTMLButtonElement} */ (document.getElementById('loopBtn')),
    randomBtn: /** @type {HTMLButtonElement} */ (document.getElementById('randomBtn')),
    play: document.getElementById('playBtn'),
    pause: document.getElementById('pauseBtn'),
    reset: document.getElementById('resetBtn'),
  };

  const STORAGE_KEY = 'tanka_typewriter_v1';

  /** @type {{ fontSize: number; speed: number; volume: number; lastText: string; loop: boolean }} */
  const state = (() => {
    const savedVolRaw = readSaved('volume', null);
    let savedVol = savedVolRaw == null ? null : Number(savedVolRaw);
    if (Number.isNaN(savedVol)) savedVol = null;
    // 旧既定値(0.6)を使っていた場合は0%へ移行
    if (savedVol === 0.6) savedVol = 0;
    return {
      fontSize: clamp(readSaved('fontSize', 24), 12, 48),
      speed: clamp(readSaved('speed', 60), 10, 200),
      volume: clamp(savedVol == null ? 0 : Number(savedVol), 0, 1),
      lastText: readSaved('lastText', els.text.value || ''),
      loop: !!readSaved('loop', false),
    };
  })();

  let fullText = state.lastText;
  let index = 0;
  let playing = false;
  let timerId = /** @type {number|undefined} */ (undefined);
  const cursorEl = document.createElement('span');
  cursorEl.className = 'cursor';
  cursorEl.textContent = '_';
  let typingFlashTimer = /** @type {number|undefined} */ (undefined);

  // タイプ音のプール
  const typeEl = /** @type {HTMLAudioElement} */ (document.getElementById('typeSound'));
  const audioPool = Array.from({ length: 6 }, () => new Audio(typeEl?.src || 'sounds/type.mp3'));
  let audioPtr = 0;
  audioPool.forEach(a => (a.volume = state.volume));

  // Init UI from state
  els.text.value = fullText;
  els.fontSize.value = String(state.fontSize);
  els.fontSizeVal.textContent = `${state.fontSize}px`;
  els.speed.value = String(state.speed);
  els.speedVal.textContent = `${state.speed}ms/字`;
  if (els.volume) els.volume.value = String(state.volume);
  if (els.volumeVal) els.volumeVal.textContent = `${Math.round(state.volume * 100)}%`;
  // マイグレーション後の値を保存しておく
  save('volume', state.volume);
  if (els.loopBtn) setLoopVisual(state.loop);
  applyFontSize(state.fontSize);

  // Handlers
  els.play.addEventListener('click', () => {
    if (playing) return;
    fullText = els.text.value;
    save('lastText', fullText);
    index = 0;
    // モバイル向けにオーディオを事前に解放
    primeAudio();
    startTyping();
  });

  els.pause.addEventListener('click', () => {
    if (!playing) return;
    stopTyping();
  });

  els.reset.addEventListener('click', () => {
    stopTyping();
    index = 0;
    fullText = els.text.value;
    render();
  });

  els.fontSize.addEventListener('input', () => {
    const size = clamp(Number(els.fontSize.value) || 24, 12, 48);
    els.fontSizeVal.textContent = `${size}px`;
    applyFontSize(size);
    save('fontSize', size);
  });

  els.speed.addEventListener('input', () => {
    const spd = clamp(Number(els.speed.value) || 60, 10, 200);
    els.speedVal.textContent = `${spd}ms/字`;
    state.speed = spd;
    save('speed', spd);
    // If currently playing, reschedule to apply new speed immediately
    if (playing) {
      clearTimer();
      scheduleNext();
    }
  });

  // 音量調整
  if (els.volume) {
    els.volume.addEventListener('input', () => {
      const parsed = Number(els.volume.value);
      const v = clamp(Number.isNaN(parsed) ? 0 : parsed, 0, 1);
      state.volume = v;
      if (els.volumeVal) els.volumeVal.textContent = `${Math.round(v * 100)}%`;
      audioPool.forEach(a => (a.volume = v));
      save('volume', v);
    });
  }

  // ループトグルボタン
  if (els.loopBtn) {
    els.loopBtn.addEventListener('click', () => {
      state.loop = !state.loop;
      save('loop', state.loop);
      setLoopVisual(state.loop);
    });
  }

  // おまかせ短歌
  const RANDOM_TANKA = [
    '東海の小島の磯の白砂にわれ泣きぬれて蟹とたはむる（石川啄木）',
    'たはむれに母を背負いてそのあまり軽きに泣きて三歩あゆまず（石川啄木）',
    'やは肌のあつき血汐にふれも見でさびしからずや道を説く君（与謝野晶子）',
    'その子二十櫛にながるる黒髪のおごりの春のうつくしきかな（与謝野晶子）',
    '白鳥は哀しからずや空の青海のあをにも染まずただよふ（若山牧水）',
    'ゆく秋の大和の国の薬師寺の塔の上なる一ひらの雲（佐佐木信綱）',
    '山は暮れて野は黄昏の薄霧に霞みて遠く鐘の音聞こゆ（与謝野鉄幹)'
  ];
  if (els.randomBtn) {
    els.randomBtn.addEventListener('click', () => {
      const pick = RANDOM_TANKA[Math.floor(Math.random() * RANDOM_TANKA.length)];
      els.text.value = pick;
      save('lastText', pick);
      stopTyping();
      index = 0;
      fullText = pick;
      primeAudio();
      startTyping();
    });
  }

  // Core typewriter
  function startTyping() {
    if (index >= fullText.length) index = 0;
    playing = true;
    render(); // 再生開始時からカーソルを表示
    scheduleNext();
  }

  function stopTyping() {
    playing = false;
    clearTimer();
  }

  function scheduleNext() {
    clearTimer();
    timerId = window.setTimeout(tick, state.speed);
  }

  function tick() {
    if (!playing) return;
    if (index < fullText.length) {
      index += 1;
      playType();
      render();
      scheduleNext();
    } else {
      stopTyping();
      handleLoop();
    }
  }

  function render() {
    const text = fullText.slice(0, index);
    const oneLine = text.replace(/\n+/g, ' ');
    // Set text and add blinking cursor while not finished
    els.output.textContent = oneLine;
    // 常に点滅カーソルを表示
    cursorEl.style.visibility = 'visible';
    els.output.appendChild(cursorEl);
    // 文字が出る瞬間は必ず表示（点滅を一時停止）
    flashCursorSolid();
    // Keep newest text visible inside fixed frame
    if (els.displayBox) {
      els.displayBox.scrollTop = els.displayBox.scrollHeight;
      els.displayBox.scrollLeft = els.displayBox.scrollWidth;
    }
  }

  function flashCursorSolid() {
    // タイピング瞬間に確実に見えるようアニメーションを一時停止
    cursorEl.classList.add('typing');
    if (typingFlashTimer !== undefined) {
      clearTimeout(typingFlashTimer);
    }
    const dur = Math.max(80, Math.min(180, Math.floor(state.speed * 0.4)));
    typingFlashTimer = window.setTimeout(() => {
      cursorEl.classList.remove('typing');
      typingFlashTimer = undefined;
    }, dur);
  }

  function handleLoop() {
    if (!state.loop) return;
    // 少し間を置いて最初から
    setTimeout(() => {
      index = 0;
      fullText = els.text.value;
      playing = true;
      render();
      scheduleNext();
    }, 600);
  }

  function setLoopVisual(active) {
    if (!els.loopBtn) return;
    els.loopBtn.classList.toggle('active', active);
    els.loopBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  function primeAudio() {
    // 初回ジェスチャー内で再生→停止して以降の再生制限を緩和
    audioPool.forEach(a => {
      const target = state.volume;
      a.volume = 0;
      a.play().catch(() => {}).finally(() => {
        a.pause();
        a.currentTime = 0;
        a.volume = target;
      });
    });
  }

  function playType() {
    const a = audioPool[audioPtr];
    audioPtr = (audioPtr + 1) % audioPool.length;
    try {
      a.currentTime = 0;
      a.volume = state.volume;
      a.play().catch(() => {});
    } catch (_) {}
  }


  function applyFontSize(px) {
    state.fontSize = px;
    els.output.style.fontSize = `${px}px`;
  }

  function clearTimer() {
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
  }

  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  function readSaved(key, fallback) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const obj = JSON.parse(raw);
      return key in obj ? obj[key] : fallback;
    } catch {
      return fallback;
    }
  }

  function save(key, value) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      obj[key] = value;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore
    }
  }

  // Initial render
  index = 0;
  render();
})();
