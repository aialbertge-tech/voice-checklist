(() => {
  'use strict';

  const STORAGE_KEY = 'voice_checklist_v1';
  const DEFAULT_TITLE = 'Список на сегодня';
  const EXAMPLE_DICTATION = 'купить молоко, хлеб и яблоки, а также сыр еще масло плюс кофе.';
  const SWIPE_DELETE_THRESHOLD = 82;

  const {
    parseChecklistText,
    formatChecklistMarkdown,
    formatItemsCount,
    pluralizeRu,
  } = window.ChecklistParser;

  // ---------------------------------------------------------------------------
  // DOM References
  // ---------------------------------------------------------------------------
  const el = {
    listTitle: document.getElementById('listTitle'),
    progressMeta: document.getElementById('progressMeta'),
    progressFill: document.getElementById('progressFill'),
    copyBtn: document.getElementById('copyBtn'),
    copyIcon: document.getElementById('copyIcon'),
    copyBtnLabel: document.getElementById('copyBtnLabel'),
    clearDoneBtn: document.getElementById('clearDoneBtn'),
    doneCountBadge: document.getElementById('doneCountBadge'),

    quickAddForm: document.getElementById('quickAddForm'),
    quickAddInput: document.getElementById('quickAddInput'),
    quickAddBtn: document.getElementById('quickAddBtn'),

    activeList: document.getElementById('activeList'),
    completedSection: document.getElementById('completedSection'),
    completedLabel: document.getElementById('completedLabel'),
    completedList: document.getElementById('completedList'),
    emptyState: document.getElementById('emptyState'),
    tryExampleBtn: document.getElementById('tryExampleBtn'),

    recordingPanel: document.getElementById('recordingPanel'),
    recTimer: document.getElementById('recTimer'),
    liveTranscript: document.getElementById('liveTranscript'),
    cancelRecBtn: document.getElementById('cancelRecBtn'),
    parseRecBtn: document.getElementById('parseRecBtn'),

    speechNotice: document.getElementById('speechNotice'),
    speechNoticeText: document.getElementById('speechNoticeText'),
    speechNoticeBtn: document.getElementById('speechNoticeBtn'),
    openTextBtn: document.getElementById('openTextBtn'),
    micWrap: document.querySelector('.mic-wrap'),
    micBtn: document.getElementById('micBtn'),
    dockHint: document.getElementById('dockHint'),

    toast: document.getElementById('toast'),
    toastMessage: document.getElementById('toastMessage'),
    toastUndoBtn: document.getElementById('toastUndoBtn'),

    textSheetOverlay: document.getElementById('textSheetOverlay'),
    closeSheetBtn: document.getElementById('closeSheetBtn'),
    sheetFallbackNote: document.getElementById('sheetFallbackNote'),
    fallbackTextarea: document.getElementById('fallbackTextarea'),
    parsePreview: document.getElementById('parsePreview'),
    parsePreviewCount: document.getElementById('parsePreviewCount'),
    parsePreviewChips: document.getElementById('parsePreviewChips'),
    clearTextBtn: document.getElementById('clearTextBtn'),
    parseTextBtn: document.getElementById('parseTextBtn'),
  };

  // ---------------------------------------------------------------------------
  // State & Storage
  // ---------------------------------------------------------------------------
  let state = loadState();
  let editingId = null;
  let toastTimer = null;
  let undoHandler = null;
  let copyFeedbackTimer = null;

  // Voice recognition state
  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;
  let speechSupported = Boolean(SpeechRecognitionCtor);
  let recognition = null;
  let isRecording = false;
  let manualStopMode = null; // 'parse' | 'cancel' | null
  let committedTranscript = '';
  let sessionFinalTranscript = '';
  let sessionInterimTranscript = '';
  let recTimerInterval = null;
  let recStartedAt = 0;

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function createSeedState() {
    const now = Date.now();
    return {
      title: DEFAULT_TITLE,
      items: [
        { id: generateId(), text: 'Купить молоко', done: false, createdAt: now - 3000 },
        { id: generateId(), text: 'Позвонить стоматологу', done: false, createdAt: now - 2000 },
        { id: generateId(), text: 'Забрать посылку', done: false, createdAt: now - 1000 },
        { id: generateId(), text: 'Сделать зарядку', done: true, createdAt: now - 4000 },
      ],
      updatedAt: now,
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seed = createSeedState();
        saveState(seed);
        return seed;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        return createSeedState();
      }
      return {
        title: typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim()
          : DEFAULT_TITLE,
        items: parsed.items
          .filter((item) => item && typeof item.text === 'string' && item.text.trim())
          .map((item) => ({
            id: typeof item.id === 'string' ? item.id : generateId(),
            text: item.text.trim(),
            done: Boolean(item.done),
            createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          })),
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    } catch {
      return createSeedState();
    }
  }

  function saveState(nextState = state) {
    try {
      nextState.updatedAt = Date.now();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore storage quota or private-mode errors gracefully
    }
  }

  function vibrate(ms = 12) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(ms);
      } catch {
        // Ignore
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  const CHECK_ICON_SVG = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>`;

  const TRASH_ICON_SVG = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>`;

  const SWIPE_TRASH_SVG = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
    </svg>`;

  const COPY_DEFAULT_ICON = `
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>`;

  const COPY_CHECK_ICON = `<polyline points="20 6 9 17 4 12"></polyline>`;

  function createItemElement(item) {
    const li = document.createElement('li');
    li.className = `item-swipe${item.done ? ' item-swipe--done' : ''}`;
    li.dataset.id = item.id;

    // Delete background revealed on swipe left
    const bg = document.createElement('div');
    bg.className = 'item-delete-bg';
    bg.innerHTML = `${SWIPE_TRASH_SVG}<span>Удалить</span>`;
    li.appendChild(bg);

    // Foreground row card
    const card = document.createElement('div');
    card.className = 'item-card';

    // Checkbox button
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'item-check-btn';
    checkBtn.setAttribute('role', 'checkbox');
    checkBtn.setAttribute('aria-checked', String(item.done));
    checkBtn.setAttribute('aria-label', item.done ? `Снять отметку: ${item.text}` : `Выполнить: ${item.text}`);
    checkBtn.innerHTML = `<span class="checkbox-visual">${CHECK_ICON_SVG}</span>`;
    checkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleItem(item.id);
    });
    card.appendChild(checkBtn);

    // Content (tap to edit inline)
    const content = document.createElement('div');
    content.className = 'item-content';

    if (editingId === item.id) {
      const textarea = document.createElement('textarea');
      textarea.className = 'item-edit-input';
      textarea.rows = 1;
      textarea.value = item.text;
      textarea.setAttribute('aria-label', 'Редактировать пункт');

      const autoSize = () => {
        textarea.style.height = 'auto';
        textarea.style.height = `${textarea.scrollHeight}px`;
      };

      const commitEdit = () => {
        if (editingId !== item.id) return;
        const cleaned = textarea.value.replace(/\s+/g, ' ').trim();
        editingId = null;
        if (cleaned) {
          item.text = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
          saveState();
        }
        render();
      };

      textarea.addEventListener('input', autoSize);
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          commitEdit();
        } else if (e.key === 'Escape') {
          editingId = null;
          render();
        }
      });
      textarea.addEventListener('blur', commitEdit);

      content.appendChild(textarea);
      requestAnimationFrame(() => {
        autoSize();
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      });
    } else {
      const p = document.createElement('p');
      p.className = 'item-text';
      p.textContent = item.text;
      content.addEventListener('click', () => {
        if (card.dataset.justSwiped === 'true') return;
        editingId = item.id;
        render();
      });
      content.appendChild(p);
    }

    card.appendChild(content);

    // Explicit delete button
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'item-delete-btn';
    delBtn.setAttribute('aria-label', `Удалить пункт: ${item.text}`);
    delBtn.innerHTML = TRASH_ICON_SVG;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeItemWithAnimation(item.id, li);
    });
    card.appendChild(delBtn);

    attachSwipeToDelete(li, card, item.id);
    li.appendChild(card);

    return li;
  }

  function render() {
    if (document.activeElement !== el.listTitle) {
      el.listTitle.textContent = state.title;
    }

    const activeItems = state.items.filter((i) => !i.done);
    const doneItems = state.items.filter((i) => i.done);
    const total = state.items.length;

    // Progress meta & bar
    if (total === 0) {
      el.progressMeta.textContent = 'Нет задач — надиктуйте список';
      el.progressFill.style.width = '0%';
    } else if (doneItems.length === total) {
      el.progressMeta.textContent = `Все ${formatItemsCount(total)} выполнено`;
      el.progressFill.style.width = '100%';
    } else {
      el.progressMeta.textContent = `${doneItems.length} из ${total} выполнено`;
      el.progressFill.style.width = `${Math.round((doneItems.length / total) * 100)}%`;
    }

    // Clear completed button state
    el.clearDoneBtn.disabled = doneItems.length === 0;
    if (doneItems.length > 0) {
      el.doneCountBadge.textContent = String(doneItems.length);
      el.doneCountBadge.hidden = false;
    } else {
      el.doneCountBadge.hidden = true;
    }

    // Render active list
    el.activeList.innerHTML = '';
    for (const item of activeItems) {
      el.activeList.appendChild(createItemElement(item));
    }

    // Render completed list
    el.completedList.innerHTML = '';
    if (doneItems.length > 0) {
      el.completedSection.hidden = false;
      el.completedLabel.textContent = `Выполнено · ${doneItems.length}`;
      for (const item of doneItems) {
        el.completedList.appendChild(createItemElement(item));
      }
    } else {
      el.completedSection.hidden = true;
    }

    // Empty state
    el.emptyState.hidden = total > 0;
  }

  // ---------------------------------------------------------------------------
  // Swipe-to-Delete Gesture (Touch & Pointer)
  // ---------------------------------------------------------------------------
  function attachSwipeToDelete(wrapper, card, itemId) {
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let isPointerDown = false;
    let isHorizontalSwipe = false;

    const resetCard = () => {
      card.classList.remove('item-card--dragging');
      wrapper.classList.remove('item-swipe--swiping');
      card.style.transform = '';
      currentX = 0;
    };

    card.addEventListener('pointerdown', (e) => {
      if (editingId === itemId) return;
      if (e.target.closest('button, textarea, input')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      isPointerDown = true;
      isHorizontalSwipe = false;
      startX = e.clientX;
      startY = e.clientY;
      currentX = 0;
      card.dataset.justSwiped = 'false';
    });

    card.addEventListener('pointermove', (e) => {
      if (!isPointerDown) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!isHorizontalSwipe) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          // Vertical scroll intent
          isPointerDown = false;
          return;
        }
        isHorizontalSwipe = true;
        card.classList.add('item-card--dragging');
        wrapper.classList.add('item-swipe--swiping');
        if (card.setPointerCapture) {
          try {
            card.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
        }
      }

      currentX = Math.min(0, Math.max(-150, dx));
      card.style.transform = `translateX(${currentX}px)`;
    });

    const endDrag = () => {
      if (!isPointerDown) return;
      isPointerDown = false;

      if (isHorizontalSwipe) {
        card.dataset.justSwiped = 'true';
        setTimeout(() => {
          card.dataset.justSwiped = 'false';
        }, 120);

        if (currentX <= -SWIPE_DELETE_THRESHOLD) {
          card.classList.remove('item-card--dragging');
          card.style.transform = 'translateX(-110%)';
          removeItemWithAnimation(itemId, wrapper);
        } else {
          resetCard();
        }
      }
      isHorizontalSwipe = false;
    };

    card.addEventListener('pointerup', endDrag);
    card.addEventListener('pointercancel', endDrag);
  }

  // ---------------------------------------------------------------------------
  // Checklist Actions
  // ---------------------------------------------------------------------------
  function addParsedItems(parsedTexts, sourceLabel) {
    if (!parsedTexts.length) return 0;

    const now = Date.now();
    const newItems = parsedTexts.map((text, index) => ({
      id: generateId(),
      text,
      done: false,
      createdAt: now + index,
    }));

    // Prepend new items so freshly dictated tasks are immediately visible at top
    state.items.unshift(...newItems);
    saveState();
    render();
    vibrate(18);

    const addedWord = pluralizeRu(newItems.length, 'Добавлен', 'Добавлено', 'Добавлено');
    showToast(`${addedWord} ${formatItemsCount(newItems.length)}${sourceLabel ? ` · ${sourceLabel}` : ''}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return newItems.length;
  }

  function toggleItem(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;

    item.done = !item.done;
    saveState();
    vibrate(10);
    render();
  }

  function removeItemWithAnimation(id, wrapperEl) {
    const index = state.items.findIndex((i) => i.id === id);
    if (index === -1) return;

    const removed = state.items[index];
    vibrate(14);

    if (wrapperEl) {
      wrapperEl.classList.add('item-swipe--removing');
    }

    setTimeout(() => {
      const currentIdx = state.items.findIndex((i) => i.id === id);
      if (currentIdx === -1) return;
      state.items.splice(currentIdx, 1);
      if (editingId === id) editingId = null;
      saveState();
      render();

      showToast('Пункт удалён', () => {
        const restoreIdx = Math.min(index, state.items.length);
        state.items.splice(restoreIdx, 0, removed);
        saveState();
        render();
      });
    }, 180);
  }

  function clearCompleted() {
    const removedItems = state.items
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.done);

    if (!removedItems.length) return;

    state.items = state.items.filter((i) => !i.done);
    saveState();
    vibrate(14);
    render();

    showToast(`Удалено: ${formatItemsCount(removedItems.length)}`, () => {
      const restored = [...state.items];
      for (const entry of removedItems) {
        const idx = Math.min(entry.index, restored.length);
        restored.splice(idx, 0, entry.item);
      }
      state.items = restored;
      saveState();
      render();
    });
  }

  async function copyChecklistToClipboard() {
    if (!state.items.length) {
      showToast('Список пуст — нечего копировать');
      return;
    }

    const markdown = formatChecklistMarkdown(state.items, state.title);
    let copied = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(markdown);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = markdown;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      vibrate(12);
      el.copyBtn.classList.add('action-btn--copied');
      el.copyIcon.innerHTML = COPY_CHECK_ICON;
      el.copyBtnLabel.textContent = 'Скопировано!';
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = setTimeout(() => {
        el.copyBtn.classList.remove('action-btn--copied');
        el.copyIcon.innerHTML = COPY_DEFAULT_ICON;
        el.copyBtnLabel.textContent = 'Скопировать текст';
      }, 1800);
      showToast('Список скопирован в формате - [ ]');
    } else {
      showToast('Не удалось скопировать текст');
    }
  }

  // ---------------------------------------------------------------------------
  // Toast Notifications
  // ---------------------------------------------------------------------------
  function showToast(message, onUndo = null) {
    clearTimeout(toastTimer);
    undoHandler = onUndo;
    el.toastMessage.textContent = message;
    el.toastUndoBtn.hidden = typeof onUndo !== 'function';
    el.toast.hidden = false;

    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
      undoHandler = null;
    }, onUndo ? 4800 : 2800);
  }

  el.toastUndoBtn.addEventListener('click', () => {
    if (typeof undoHandler === 'function') {
      const fn = undoHandler;
      undoHandler = null;
      clearTimeout(toastTimer);
      el.toast.hidden = true;
      fn();
    }
  });

  // ---------------------------------------------------------------------------
  // Editable Title
  // ---------------------------------------------------------------------------
  function commitTitle() {
    const cleaned = el.listTitle.textContent.replace(/\s+/g, ' ').trim();
    state.title = cleaned || DEFAULT_TITLE;
    el.listTitle.textContent = state.title;
    saveState();
  }

  el.listTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.listTitle.blur();
    }
  });

  el.listTitle.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    const clean = text.replace(/\r?\n/g, ' ');
    document.execCommand('insertText', false, clean);
  });

  el.listTitle.addEventListener('blur', commitTitle);

  // ---------------------------------------------------------------------------
  // Quick Single-Item Add
  // ---------------------------------------------------------------------------
  el.quickAddBtn.addEventListener('click', () => {
    const willShow = el.quickAddForm.hidden;
    el.quickAddForm.hidden = !willShow;
    if (willShow) {
      el.quickAddInput.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      el.quickAddInput.value = '';
    }
  });

  el.quickAddForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = el.quickAddInput.value.replace(/\s+/g, ' ').trim();
    if (!raw) {
      el.quickAddForm.hidden = true;
      return;
    }
    const text = raw.charAt(0).toUpperCase() + raw.slice(1);
    el.quickAddInput.value = '';
    el.quickAddForm.hidden = true;
    addParsedItems([text]);
  });

  el.quickAddInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      el.quickAddInput.value = '';
      el.quickAddForm.hidden = true;
    }
  });

  // ---------------------------------------------------------------------------
  // Fallback Text Sheet
  // ---------------------------------------------------------------------------
  function updateTextPreview() {
    const items = parseChecklistText(el.fallbackTextarea.value);
    el.parseTextBtn.disabled = items.length === 0;

    if (items.length === 0) {
      el.parsePreview.hidden = true;
      el.parsePreviewChips.innerHTML = '';
      return;
    }

    el.parsePreview.hidden = false;
    el.parsePreviewCount.textContent = `Будет добавлено: ${formatItemsCount(items.length)}`;
    el.parsePreviewChips.innerHTML = '';

    const visible = items.slice(0, 10);
    for (const item of visible) {
      const chip = document.createElement('span');
      chip.className = 'preview-chip';
      chip.textContent = item;
      el.parsePreviewChips.appendChild(chip);
    }
    if (items.length > visible.length) {
      const more = document.createElement('span');
      more.className = 'preview-chip';
      more.textContent = `+${items.length - visible.length}`;
      el.parsePreviewChips.appendChild(more);
    }
  }

  function openTextSheet(showFallbackReason = false) {
    if (isRecording) {
      stopRecording('cancel');
    }
    el.sheetFallbackNote.hidden = !(showFallbackReason || !speechSupported);
    el.textSheetOverlay.hidden = false;
    updateTextPreview();
    requestAnimationFrame(() => el.fallbackTextarea.focus());
  }

  function closeTextSheet() {
    el.textSheetOverlay.hidden = true;
  }

  function submitTextSheet() {
    const items = parseChecklistText(el.fallbackTextarea.value);
    if (!items.length) return;
    addParsedItems(items);
    el.fallbackTextarea.value = '';
    updateTextPreview();
    closeTextSheet();
  }

  el.openTextBtn.addEventListener('click', () => openTextSheet(false));
  el.speechNoticeBtn.addEventListener('click', () => openTextSheet(true));
  el.closeSheetBtn.addEventListener('click', closeTextSheet);
  el.textSheetOverlay.addEventListener('click', (e) => {
    if (e.target === el.textSheetOverlay) closeTextSheet();
  });
  el.fallbackTextarea.addEventListener('input', updateTextPreview);
  el.fallbackTextarea.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submitTextSheet();
    } else if (e.key === 'Escape') {
      closeTextSheet();
    }
  });
  el.clearTextBtn.addEventListener('click', () => {
    el.fallbackTextarea.value = '';
    updateTextPreview();
    el.fallbackTextarea.focus();
  });
  el.parseTextBtn.addEventListener('click', submitTextSheet);

  // ---------------------------------------------------------------------------
  // Web Speech API (Russian Real-Time Recognition)
  // ---------------------------------------------------------------------------
  function showSpeechFallbackBanner(message) {
    el.speechNoticeText.textContent = message;
    el.speechNotice.hidden = false;
  }

  function formatTimer(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function getCombinedTranscript() {
    return [committedTranscript, sessionFinalTranscript, sessionInterimTranscript]
      .filter((s) => s && s.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function renderLiveTranscript() {
    const finalText = [committedTranscript, sessionFinalTranscript]
      .filter((s) => s && s.trim())
      .join(' ')
      .trim();
    const interimText = sessionInterimTranscript.trim();

    if (!finalText && !interimText) {
      el.liveTranscript.innerHTML =
        '<span class="transcript-placeholder">Говорите: «купить молоко, хлеб и яблоки, а также сыр»</span>';
      return;
    }

    el.liveTranscript.textContent = '';
    if (finalText) {
      const spanFinal = document.createElement('span');
      spanFinal.textContent = finalText + (interimText ? ' ' : '');
      el.liveTranscript.appendChild(spanFinal);
    }
    if (interimText) {
      const spanInterim = document.createElement('span');
      spanInterim.className = 'transcript-interim';
      spanInterim.textContent = interimText;
      el.liveTranscript.appendChild(spanInterim);
    }
    el.liveTranscript.scrollTop = el.liveTranscript.scrollHeight;
  }

  function setRecordingUI(active) {
    el.micWrap.classList.toggle('mic-wrap--recording', active);
    el.micBtn.setAttribute('aria-pressed', String(active));
    el.micBtn.setAttribute('aria-label', active ? 'Остановить запись и разобрать' : 'Начать голосовую запись');
    el.dockHint.textContent = active ? 'Слушаю… нажмите, чтобы разобрать' : 'Нажмите и говорите';
    el.dockHint.classList.toggle('dock-hint--recording', active);
    el.recordingPanel.hidden = !active;

    if (active) {
      recStartedAt = Date.now();
      el.recTimer.textContent = '00:00';
      clearInterval(recTimerInterval);
      recTimerInterval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recStartedAt) / 1000);
        el.recTimer.textContent = formatTimer(elapsed);
      }, 1000);
    } else {
      clearInterval(recTimerInterval);
      recTimerInterval = null;
    }
  }

  function finalizeRecording() {
    const mode = manualStopMode;
    const transcript = getCombinedTranscript();

    isRecording = false;
    manualStopMode = null;
    setRecordingUI(false);

    committedTranscript = '';
    sessionFinalTranscript = '';
    sessionInterimTranscript = '';

    if (mode === 'parse') {
      const items = parseChecklistText(transcript);
      if (items.length > 0) {
        addParsedItems(items);
      } else {
        showToast('Речь не распознана — попробуйте ещё раз');
      }
    }
  }

  function startRecording() {
    if (!speechSupported) {
      openTextSheet(true);
      return;
    }

    el.speechNotice.hidden = true;
    committedTranscript = '';
    sessionFinalTranscript = '';
    sessionInterimTranscript = '';
    manualStopMode = null;
    isRecording = true;

    renderLiveTranscript();
    setRecordingUI(true);
    vibrate(20);

    try {
      recognition = new SpeechRecognitionCtor();
      recognition.lang = 'ru-RU';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0] ? result[0].transcript : '';
          if (result.isFinal) {
            finalChunk += `${text} `;
          } else {
            interimChunk += `${text} `;
          }
        }

        sessionFinalTranscript = finalChunk.trim();
        sessionInterimTranscript = interimChunk.trim();
        renderLiveTranscript();
      };

      recognition.onerror = (event) => {
        const err = event.error;
        if (err === 'aborted' || err === 'no-speech') {
          return;
        }
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          manualStopMode = 'cancel';
          speechSupported = false;
          showSpeechFallbackBanner('Нет доступа к микрофону — используйте текстовый ввод');
          showToast('Доступ к микрофону запрещён');
          openTextSheet(true);
          return;
        }
        if (err === 'audio-capture') {
          manualStopMode = 'cancel';
          showSpeechFallbackBanner('Микрофон не найден — введите текст вручную');
          showToast('Микрофон не обнаружен');
          return;
        }
        if (err === 'network') {
          showToast('Ошибка сети при распознавании речи');
        }
      };

      recognition.onend = () => {
        // If user did not explicitly stop yet (e.g. Android Chrome auto-stopped on pause), restart seamlessly
        if (isRecording && manualStopMode === null) {
          if (sessionFinalTranscript) {
            committedTranscript = [committedTranscript, sessionFinalTranscript]
              .filter(Boolean)
              .join(' ')
              .trim();
            sessionFinalTranscript = '';
          }
          if (sessionInterimTranscript) {
            committedTranscript = [committedTranscript, sessionInterimTranscript]
              .filter(Boolean)
              .join(' ')
              .trim();
            sessionInterimTranscript = '';
          }
          try {
            recognition.start();
            return;
          } catch {
            manualStopMode = 'parse';
          }
        }
        finalizeRecording();
      };

      recognition.start();
    } catch {
      isRecording = false;
      setRecordingUI(false);
      showSpeechFallbackBanner('Не удалось запустить микрофон — введите текст вручную');
      openTextSheet(true);
    }
  }

  function stopRecording(mode = 'parse') {
    if (!isRecording) return;
    manualStopMode = mode;

    if (recognition) {
      try {
        if (mode === 'parse') {
          recognition.stop();
        } else {
          recognition.abort();
        }
        return;
      } catch {
        // Fallback cleanup below
      }
    }
    finalizeRecording();
  }

  el.micBtn.addEventListener('click', () => {
    if (isRecording) {
      stopRecording('parse');
    } else {
      startRecording();
    }
  });

  el.parseRecBtn.addEventListener('click', () => stopRecording('parse'));
  el.cancelRecBtn.addEventListener('click', () => stopRecording('cancel'));

  // ---------------------------------------------------------------------------
  // Top & Empty-State Actions
  // ---------------------------------------------------------------------------
  el.copyBtn.addEventListener('click', copyChecklistToClipboard);
  el.clearDoneBtn.addEventListener('click', clearCompleted);
  el.tryExampleBtn.addEventListener('click', () => {
    const parsed = parseChecklistText(EXAMPLE_DICTATION);
    addParsedItems(parsed, 'пример');
  });

  // Global keyboard shortcut: Escape closes sheet
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.textSheetOverlay.hidden) {
      closeTextSheet();
    }
  });

  // ---------------------------------------------------------------------------
  // Initialization & Service Worker
  // ---------------------------------------------------------------------------
  if (!speechSupported) {
    showSpeechFallbackBanner('Голос недоступен в этом браузере — введите текст');
  }

  render();

  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Silent registration failure in restricted environments
      });
    });
  }
})();
