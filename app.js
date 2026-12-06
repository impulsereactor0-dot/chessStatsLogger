import { Chess } from './vendor/chess.js';
import { getPieceSvg } from './pieces.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

const FILE_RU = {
  a: 'а',
  b: 'бэ',
  c: 'цэ',
  d: 'дэ',
  e: 'е',
  f: 'эф',
  g: 'жэ',
  h: 'аш',
};

const RANK_RU = {
  1: 'один',
  2: 'два',
  3: 'три',
  4: 'четыре',
  5: 'пять',
  6: 'шесть',
  7: 'семь',
  8: 'восемь',
};

const PIECE_RU = {
  p: 'Пешка',
  n: 'Конь',
  b: 'Слон',
  r: 'Ладья',
  q: 'Ферзь',
  k: 'Король',
};

const PROMO_RU = {
  q: 'в ферзи',
  r: 'в ладью',
  b: 'в слона',
  n: 'в коня',
};

// Состояние приложения
const game = new Chess();
let sessionId = generateSessionId();
let myColor = 'w';
let flipped = false;
let selectedSquare = null;
let pendingPromotion = null;
let panicMode = false;
let lastSpokenText = '';
let audioUnlocked = false;

// Таймер партии
let timerInterval = null;
let elapsedSeconds = 0;
let timerStarted = false;

// Движок Stockfish
let engineWorker = null;
let engineReady = false;
let engineThinking = false;
let waitingReadyForSearch = false;
let pendingSearchFen = null;

// DOM-элементы
const boardEl = document.getElementById('chess-board');
const sessionIdEl = document.getElementById('session-id');
const timerEl = document.getElementById('game-timer');
const statusEl = document.getElementById('game-status');
const movesTbody = document.getElementById('moves-tbody');
const movesScroll = document.getElementById('moves-scroll');
const moveCountEl = document.getElementById('move-count');
const engineDot = document.getElementById('engine-dot');
const promoModal = document.getElementById('promotion-modal');
const promoChoices = document.getElementById('promotion-choices');

const btnWhite = document.getElementById('color-white');
const btnBlack = document.getElementById('color-black');
const btnUndo = document.getElementById('btn-undo');
const btnFlip = document.getElementById('btn-flip');
const btnNew = document.getElementById('btn-new');
const btnExportPgn = document.getElementById('btn-export-pgn');
const btnExportCsv = document.getElementById('btn-export-csv');
const panicHeader = document.getElementById('panic-header');

function generateSessionId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += chars[Math.floor(Math.random() * chars.length)];
    part2 += chars[Math.floor(Math.random() * chars.length)];
  }
  return `CSL-${part1}-${part2}`;
}

function updateEngineDot() {
  engineDot.classList.remove('active', 'thinking', 'panic');
  if (panicMode) {
    engineDot.classList.add('panic');
  } else if (engineThinking) {
    engineDot.classList.add('thinking');
  } else if (engineReady) {
    engineDot.classList.add('active');
  }
}

function initEngine() {
  if (engineWorker) return;
  try {
    engineWorker = new Worker('./vendor/stockfish.js');
    engineWorker.onmessage = (event) => {
      const line = typeof event.data === 'string' ? event.data : '';
      if (!line) return;

      if (line === 'uciok') {
        engineWorker.postMessage('isready');
      } else if (line === 'readyok') {
        engineReady = true;
        if (waitingReadyForSearch) {
          waitingReadyForSearch = false;
          if (pendingSearchFen && pendingSearchFen === game.fen() && !panicMode && game.turn() === myColor && !game.isGameOver()) {
            startSearchForFen(pendingSearchFen);
          } else {
            pendingSearchFen = null;
            updateEngineDot();
          }
        } else {
          updateEngineDot();
          maybeAnalyzePosition();
        }
      } else if (line.startsWith('bestmove ')) {
        const parts = line.split(/\s+/);
        const bestUci = parts[1];
        engineThinking = false;
        updateEngineDot();

        if (waitingReadyForSearch || panicMode || !bestUci || bestUci === '(none)') return;
        // Проверяем, что позиция не изменилась во время расчёта
        if (game.turn() !== myColor || game.isGameOver()) return;

        const phrase = formatUciMoveToRussian(bestUci, game.fen());
        if (phrase) {
          lastSpokenText = phrase;
          speakRussian(phrase);
        }
      }
    };
    engineWorker.postMessage('uci');
  } catch {
    engineReady = false;
    updateEngineDot();
  }
}

function startSearchForFen(fen) {
  pendingSearchFen = null;
  engineThinking = true;
  updateEngineDot();
  engineWorker.postMessage(`position fen ${fen}`);
  engineWorker.postMessage('go depth 14 movetime 1000');
}

function stopEngineSearch() {
  pendingSearchFen = null;
  if (engineWorker && (engineThinking || waitingReadyForSearch)) {
    waitingReadyForSearch = true;
    engineThinking = false;
    engineWorker.postMessage('stop');
    engineWorker.postMessage('isready');
  } else {
    engineThinking = false;
  }
  updateEngineDot();
}

function maybeAnalyzePosition() {
  if (panicMode || !engineReady || !engineWorker) return;
  if (game.isGameOver() || game.turn() !== myColor) {
    stopEngineSearch();
    return;
  }

  const fen = game.fen();
  if (engineThinking || waitingReadyForSearch) {
    pendingSearchFen = fen;
    waitingReadyForSearch = true;
    engineThinking = false;
    engineWorker.postMessage('stop');
    engineWorker.postMessage('isready');
    updateEngineDot();
    return;
  }

  startSearchForFen(fen);
}

function formatSquareRu(sq) {
  return `${FILE_RU[sq[0]]} ${RANK_RU[sq[1]]}`;
}

function formatUciMoveToRussian(uci, fen) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;

  const temp = new Chess(fen);
  const legalMoves = temp.moves({ verbose: true });

  let moveObj;
  try {
    moveObj = temp.move({ from, to, promotion });
  } catch {
    return '';
  }
  if (!moveObj) return '';

  let text = '';
  if (moveObj.flags.includes('k')) {
    text = 'Короткая рокировка';
  } else if (moveObj.flags.includes('q')) {
    text = 'Длинная рокировка';
  } else if (moveObj.piece === 'p') {
    if (moveObj.captured) {
      text = `Пешка ${FILE_RU[from[0]]} бьёт ${formatSquareRu(to)}`;
    } else {
      text = `Пешка ${formatSquareRu(to)}`;
    }
  } else {
    const ambiguities = legalMoves.filter(
      (m) => m.piece === moveObj.piece && m.to === moveObj.to && m.from !== moveObj.from
    );

    let disambig = '';
    if (ambiguities.length > 0) {
      const sameFile = ambiguities.some((m) => m.from[0] === from[0]);
      const sameRank = ambiguities.some((m) => m.from[1] === from[1]);
      if (!sameFile) {
        disambig = ` ${FILE_RU[from[0]]}`;
      } else if (!sameRank) {
        disambig = ` ${RANK_RU[from[1]]}`;
      } else {
        disambig = ` ${formatSquareRu(from)}`;
      }
    }

    const pieceLabel = `${PIECE_RU[moveObj.piece]}${disambig}`;
    if (moveObj.captured) {
      text = `${pieceLabel} бьёт ${formatSquareRu(to)}`;
    } else {
      text = `${pieceLabel} ${formatSquareRu(to)}`;
    }
  }

  if (moveObj.promotion && PROMO_RU[moveObj.promotion]) {
    text += `, ${PROMO_RU[moveObj.promotion]}`;
  }

  if (temp.isCheckmate()) {
    text += ', мат';
  } else if (temp.isCheck()) {
    text += ', шах';
  }

  return text;
}

function speakRussian(text) {
  if (panicMode || !text || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ru-RU';
    utterance.rate = 1.05;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const ruVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ru'));
    if (ruVoice) {
      utterance.voice = ruVoice;
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    // Игнорируем ограничения автовоспроизведения до первого клика
  }
}

function primeSpeechSynthesis() {
  if (audioUnlocked || !('speechSynthesis' in window)) return;
  audioUnlocked = true;
  try {
    window.speechSynthesis.getVoices();
    const u = new SpeechSynthesisUtterance('');
    u.volume = 0;
    window.speechSynthesis.speak(u);
  } catch {
    // Игнорируем ограничения окружения
  }
}

function unlockAudio() {
  primeSpeechSynthesis();
  speakRussian('Аудио готово');
}

function startTimerIfNeeded() {
  if (timerStarted) return;
  timerStarted = true;
  timerInterval = setInterval(() => {
    elapsedSeconds += 1;
    renderTimer();
  }, 1000);
}

function resetTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  timerStarted = false;
  elapsedSeconds = 0;
  renderTimer();
}

function renderTimer() {
  const mins = String(Math.floor(elapsedSeconds / 60)).padStart(2, '0');
  const secs = String(elapsedSeconds % 60).padStart(2, '0');
  timerEl.textContent = `${mins}:${secs}`;
}

function findCheckedKingSquare() {
  if (!game.inCheck()) return null;
  const turn = game.turn();
  const board = game.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (piece && piece.type === 'k' && piece.color === turn) {
        return `${FILES[c]}${RANKS[r]}`;
      }
    }
  }
  return null;
}

function renderBoard() {
  boardEl.innerHTML = '';
  const history = game.history({ verbose: true });
  const lastMove = history.length ? history[history.length - 1] : null;
  const checkSquare = findCheckedKingSquare();
  const legalTargets = selectedSquare
    ? new Set(game.moves({ square: selectedSquare, verbose: true }).map((m) => m.to))
    : null;

  const rankOrder = flipped ? [...RANKS].reverse() : RANKS;
  const fileOrder = flipped ? [...FILES].reverse() : FILES;

  rankOrder.forEach((rank, rIdx) => {
    fileOrder.forEach((file, fIdx) => {
      const sq = `${file}${rank}`;
      const fileIndex = FILES.indexOf(file);
      const rankIndex = RANKS.indexOf(rank);
      const isLight = (fileIndex + rankIndex) % 2 === 0;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `square ${isLight ? 'light' : 'dark'}`;
      btn.dataset.square = sq;
      btn.setAttribute('aria-label', sq);

      if (lastMove && (lastMove.from === sq || lastMove.to === sq)) {
        btn.classList.add('last-move');
      }
      if (selectedSquare === sq) {
        btn.classList.add('selected');
      }
      if (checkSquare === sq) {
        btn.classList.add('in-check');
      }

      const piece = game.get(sq);
      if (legalTargets && legalTargets.has(sq)) {
        btn.classList.add(piece ? 'legal-capture' : 'legal-move');
      }

      if (fIdx === 0) {
        const rLabel = document.createElement('span');
        rLabel.className = 'coord-rank';
        rLabel.textContent = rank;
        btn.appendChild(rLabel);
      }
      if (rIdx === 7) {
        const fLabel = document.createElement('span');
        fLabel.className = 'coord-file';
        fLabel.textContent = file;
        btn.appendChild(fLabel);
      }

      if (piece) {
        btn.insertAdjacentHTML('beforeend', getPieceSvg(piece.color, piece.type));
      }

      btn.addEventListener('click', () => onSquareTap(sq));
      boardEl.appendChild(btn);
    });
  });
}

function renderMovesTable() {
  const history = game.history();
  movesTbody.innerHTML = '';

  for (let i = 0; i < history.length; i += 2) {
    const tr = document.createElement('tr');
    const numTd = document.createElement('td');
    numTd.textContent = `${i / 2 + 1}.`;

    const whiteTd = document.createElement('td');
    whiteTd.textContent = history[i] || '';

    const blackTd = document.createElement('td');
    blackTd.textContent = history[i + 1] || '';

    tr.appendChild(numTd);
    tr.appendChild(whiteTd);
    tr.appendChild(blackTd);
    movesTbody.appendChild(tr);
  }

  moveCountEl.textContent = `${history.length} полуходов`;
  movesScroll.scrollTop = movesScroll.scrollHeight;
}

function renderStatus() {
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'Чёрные' : 'Белые';
    statusEl.textContent = `Мат. Победили ${winner}`;
  } else if (game.isStalemate()) {
    statusEl.textContent = 'Ничья (пат)';
  } else if (game.isThreefoldRepetition()) {
    statusEl.textContent = 'Ничья (троекратное повторение)';
  } else if (game.isInsufficientMaterial()) {
    statusEl.textContent = 'Ничья (недостаточно материала)';
  } else if (game.isDraw()) {
    statusEl.textContent = 'Ничья';
  } else {
    const turnText = game.turn() === 'w' ? 'Ход белых' : 'Ход чёрных';
    statusEl.textContent = game.inCheck() ? `${turnText} (шах)` : turnText;
  }
}

function renderAll() {
  renderBoard();
  renderMovesTable();
  renderStatus();
}

function onSquareTap(sq) {
  if (game.isGameOver()) return;

  const pieceOnSq = game.get(sq);

  // Если уже выбрана своя фигура, пробуем сделать ход
  if (selectedSquare) {
    if (selectedSquare === sq) {
      selectedSquare = null;
      renderBoard();
      return;
    }

    const legalFromSelected = game.moves({ square: selectedSquare, verbose: true });
    const matchingMoves = legalFromSelected.filter((m) => m.to === sq);

    if (matchingMoves.length > 0) {
      const needsPromotion = matchingMoves.some((m) => m.promotion);
      if (needsPromotion) {
        openPromotionModal(selectedSquare, sq, game.turn());
        return;
      }
      executeMove(selectedSquare, sq);
      return;
    }

    // Если тапнули по другой своей фигуре — переключаем выделение
    if (pieceOnSq && pieceOnSq.color === game.turn()) {
      selectedSquare = sq;
      renderBoard();
      return;
    }

    selectedSquare = null;
    renderBoard();
    return;
  }

  // Выделяем фигуру текущей стороны
  if (pieceOnSq && pieceOnSq.color === game.turn()) {
    selectedSquare = sq;
    renderBoard();
  }
}

function openPromotionModal(from, to, color) {
  pendingPromotion = { from, to };
  promoChoices.innerHTML = '';
  ['q', 'r', 'b', 'n'].forEach((type) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'promo-btn';
    btn.innerHTML = getPieceSvg(color, type);
    btn.addEventListener('click', () => {
      promoModal.classList.add('hidden');
      const move = pendingPromotion;
      pendingPromotion = null;
      if (move) {
        executeMove(move.from, move.to, type);
      }
    });
    promoChoices.appendChild(btn);
  });
  promoModal.classList.remove('hidden');
}

function executeMove(from, to, promotion) {
  try {
    const move = game.move({ from, to, promotion });
    if (!move) return;
  } catch {
    return;
  }

  selectedSquare = null;
  startTimerIfNeeded();
  renderAll();
  maybeAnalyzePosition();
}

function setMyColor(color) {
  myColor = color;
  btnWhite.classList.toggle('active', color === 'w');
  btnBlack.classList.toggle('active', color === 'b');
  flipped = color === 'b';
  renderBoard();
  maybeAnalyzePosition();
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Обработчики кнопок
btnWhite.addEventListener('click', () => setMyColor('w'));
btnBlack.addEventListener('click', () => setMyColor('b'));

btnUndo.addEventListener('click', () => {
  stopEngineSearch();
  selectedSquare = null;
  game.undo();
  renderAll();
  maybeAnalyzePosition();
});

btnFlip.addEventListener('click', () => {
  flipped = !flipped;
  renderBoard();
});

btnNew.addEventListener('click', () => {
  stopEngineSearch();
  game.reset();
  selectedSquare = null;
  lastSpokenText = '';
  sessionId = generateSessionId();
  sessionIdEl.textContent = `ID: ${sessionId}`;
  resetTimer();
  renderAll();
  maybeAnalyzePosition();
});

btnExportPgn.addEventListener('click', () => {
  game.setHeader('Event', `ChessStats Session ${sessionId}`);
  game.setHeader('Date', new Date().toISOString().slice(0, 10));
  downloadFile(`${sessionId}.pgn`, game.pgn(), 'application/x-chess-pgn;charset=utf-8');
});

btnExportCsv.addEventListener('click', () => {
  const replay = new Chess();
  const history = game.history({ verbose: true });
  const rows = ['MoveNumber,Color,SAN,From,To,FEN'];
  history.forEach((m, idx) => {
    replay.move(m);
    const moveNum = Math.floor(idx / 2) + 1;
    const color = m.color === 'w' ? 'White' : 'Black';
    rows.push(`${moveNum},${color},"${m.san}",${m.from},${m.to},"${replay.fen()}"`);
  });
  downloadFile(`${sessionId}.csv`, `\uFEFF${rows.join('\n')}`, 'text/csv;charset=utf-8');
});

// Управление по заголовку: зажатие — аудио-тест, 2 тапа — повтор, 3 тапа — аварийный режим
let headerTapCount = 0;
let headerTapTimer = null;
let longPressTimer = null;
let longPressTriggered = false;

function cancelLongPress() {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

panicHeader.addEventListener('pointerdown', () => {
  primeSpeechSynthesis();
  longPressTriggered = false;
  cancelLongPress();
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    longPressTriggered = true;
    headerTapCount = 0;
    if (headerTapTimer) {
      clearTimeout(headerTapTimer);
      headerTapTimer = null;
    }
    unlockAudio();
  }, 550);
});

panicHeader.addEventListener('pointerup', cancelLongPress);
panicHeader.addEventListener('pointercancel', cancelLongPress);
panicHeader.addEventListener('pointerleave', cancelLongPress);

panicHeader.addEventListener('click', () => {
  if (longPressTriggered) {
    longPressTriggered = false;
    return;
  }

  primeSpeechSynthesis();
  headerTapCount += 1;

  if (headerTapTimer) {
    clearTimeout(headerTapTimer);
    headerTapTimer = null;
  }

  if (headerTapCount >= 3) {
    headerTapCount = 0;
    panicMode = !panicMode;
    if (panicMode) {
      stopEngineSearch();
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } else {
      updateEngineDot();
      maybeAnalyzePosition();
    }
    return;
  }

  const currentCount = headerTapCount;
  headerTapTimer = setTimeout(() => {
    headerTapCount = 0;
    headerTapTimer = null;
    if (currentCount === 2 && lastSpokenText) {
      speakRussian(lastSpokenText);
    }
  }, 320);
});

// Регистрация Service Worker для офлайн-работы
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Инициализация
sessionIdEl.textContent = `ID: ${sessionId}`;
renderTimer();
renderAll();
initEngine();
updateEngineDot();
