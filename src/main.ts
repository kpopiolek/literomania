import './style.css'
import {
  createModeAwareDictionary,
  parseDictionary,
  type DictionaryMode,
  type ModeAwareDictionary,
} from './engine/dictionary.ts'
import { findBotMove } from './engine/bot.ts'
import { analyzeMove, commitMove, passTurn } from './engine/move.ts'
import { shuffleRack, swapRackSlots } from './engine/rack.ts'
import { createInitialGameState } from './engine/setup.ts'
import type { GameState, MoveAnalysisResult, TilePlacement } from './engine/types.ts'

interface DraftPlacement {
  row: number
  col: number
  tileId: string
}

interface BoardCursor {
  row: number
  col: number
  direction: 'right' | 'down'
}

type ThemePreference = 'light' | 'dark'
type GameMode = 'two-player' | 'solo'

type DragSource =
  | { kind: 'rack'; tileId: string }
  | { kind: 'draft'; tileId: string }

interface PointerInteraction {
  pointerId: number
  startX: number
  startY: number
  source: DragSource | null
  origin: HTMLElement
  dragging: boolean
  scrollLeft: number
  scrollTop: number
}

interface BoardPointer {
  x: number
  y: number
}

interface PinchInteraction {
  pointerIds: [number, number]
  startDistance: number
  startScale: number
  anchorX: number
  anchorY: number
}

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) throw new Error('Missing app root')
const appRoot = app

let gameMode: GameMode = 'two-player'
function createGameState(mode: GameMode): GameState {
  return createInitialGameState(mode === 'solo' ? ['Gracz', 'Bot'] : ['Gracz 1', 'Gracz 2'])
}

let gameState = createGameState(gameMode)
let draftPlacements: DraftPlacement[] = []
let selectedTileId: string | null = null
let boardCursor: BoardCursor | null = null
let botThinking = false
let botStatus = ''
let botTurnRequestId = 0
let boardScale = 1
let pointerInteraction: PointerInteraction | null = null
let pinchInteraction: PinchInteraction | null = null
const boardPointers = new Map<number, BoardPointer>()
let suppressNextClick = false
let commonDictionary: Set<string> | null = null
let extendedDictionary: Set<string> | null = null
let dictionary: ModeAwareDictionary | null = null
const storedDictionaryMode = localStorage.getItem('literomania-dictionary-mode')
let dictionaryMode: DictionaryMode =
  storedDictionaryMode === 'full' ? 'full' : 'casual'
let dictionaryStatus = 'Słownik ładuje się'

const storedTheme = localStorage.getItem('literomania-theme')
let themePreference: ThemePreference =
  storedTheme === 'light' ? 'light' : 'dark'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }
    return entities[character]
  })
}

function getCurrentPlayer(): GameState['players'][number] {
  const player = gameState.players[gameState.currentPlayerIndex]
  if (!player) throw new Error('Nie znaleziono aktualnego gracza.')
  return player
}

function isBotTurn(): boolean {
  return gameMode === 'solo' && gameState.currentPlayerIndex === 1
}

function resetGame(mode: GameMode = gameMode): void {
  gameMode = mode
  botTurnRequestId += 1
  botThinking = false
  botStatus = ''
  gameState = createGameState(gameMode)
  draftPlacements = []
  selectedTileId = null
  boardCursor = null
  boardScale = 1
  render()
  runBotTurn()
}

function getDraftAnalysis(): MoveAnalysisResult | null {
  if (draftPlacements.length === 0) return null

  const rack = getCurrentPlayer().rack
  const placements: TilePlacement[] = draftPlacements.map(({ row, col, tileId }) => {
    const rackIndex = rack.findIndex((tile) => tile?.id === tileId)
    if (rackIndex < 0) throw new Error(`Brak płytki ${tileId} na stojaku.`)
    return { row, col, rackIndex }
  })

  return analyzeMove(
    gameState,
    placements,
    dictionary ? { dictionary, mode: dictionaryMode } : undefined,
  )
}

function getPointClass(points: number, letter: string): string {
  if (letter === 'Ć' || letter === 'Ń' || letter === 'Ź') return 'points-highest'
  if (points >= 6) return 'points-6-9'
  if (points === 5) return 'points-5'
  return `points-${points}`
}

function renderBoard(analysis: MoveAnalysisResult | null): string {
  const rack = getCurrentPlayer().rack
  const lastDraft = analysis?.ok ? draftPlacements[draftPlacements.length - 1] : null

  return Array.from({ length: 15 }, (_, row) =>
    Array.from({ length: 15 }, (_, col) => {
      const square = gameState.board[row][col]
      const draft = draftPlacements.find(
        (placement) => placement.row === row && placement.col === col,
      )
      const tile = draft
        ? rack.find((rackTile) => rackTile?.id === draft.tileId) ?? null
        : square.tile
      const isStart = row === 7 && col === 7
      const bonusClass = isStart
        ? 'premium-start'
        : square.bonus
          ? `premium-${square.bonus}`
          : ''
      const tileClass = tile
        ? `tile ${getPointClass(tile.points, tile.letter)} ${draft ? 'tile-draft' : 'tile-committed'}`
        : ''
      const cursorClass = boardCursor?.row === row && boardCursor.col === col
        ? 'board-cell-cursor'
        : ''
      const content = tile
        ? `<span class="tile-letter">${escapeHtml(tile.letter)}</span><span class="tile-points">${tile.points}</span>`
        : `<span class="square-label">${isStart ? '★' : square.bonus ?? ''}</span>`
      const cursor = cursorClass
        ? `<span class="cursor-marker" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="${boardCursor?.direction === 'right' ? 'M4 12h15m-6-6 6 6-6 6' : 'M12 4v15m-6-6 6 6 6-6'}" /></svg></span>`
        : ''
      const scoreBadge = lastDraft?.row === row && lastDraft.col === col && analysis?.ok
        ? `<span class="draft-score-badge" aria-label="Suma ruchu +${analysis.proposal.totalScore}">+${analysis.proposal.totalScore}</span>`
        : ''
      const tileDescription = tile
        ? `, ${draft ? 'tymczasowa płytka' : 'zatwierdzona płytka'} ${tile.letter}, ${tile.points} pkt`
        : square.bonus
          ? `, premia ${square.bonus}`
          : isStart
            ? ', pole startowe'
            : ', puste'

      return `<button type="button" class="board-cell ${bonusClass} ${tileClass} ${cursorClass}" data-cell-row="${row}" data-cell-col="${col}" aria-label="Wiersz ${row + 1}, kolumna ${col + 1}${tileDescription}${cursorClass ? ', kursor aktywny' : ''}" ${isBotTurn() ? 'disabled' : ''}>${content}${cursor}${scoreBadge}</button>`
    }).join(''),
  ).join('')
}

function renderRack(): string {
  const player = getCurrentPlayer()
  const draftedTileIds = new Set(draftPlacements.map(({ tileId }) => tileId))

  return Array.from({ length: 16 }, (_, index) => {
    if (index >= player.rack.length) {
      return '<span class="rack-slot rack-slot-empty rack-slot-spacer" aria-hidden="true"></span>'
    }
    const tile = player.rack[index] ?? null
    const visibleTile = tile && !draftedTileIds.has(tile.id) ? tile : null
    const selected = visibleTile?.id === selectedTileId
    const disabled = gameState.status === 'finished' || isBotTurn() || botThinking ||
      (!visibleTile && !selectedTileId && draftPlacements.length === 0)
    const tileContent = visibleTile
      ? `<span class="tile-letter">${escapeHtml(visibleTile.letter)}</span><span class="tile-points">${visibleTile.points}</span>`
      : ''

    return `<button type="button" class="rack-slot ${visibleTile ? `tile ${getPointClass(visibleTile.points, visibleTile.letter)}` : 'rack-slot-empty'}${selected ? ' rack-slot-selected' : ''}" data-rack-index="${index}" aria-label="Slot ${index + 1}${visibleTile ? `, ${visibleTile.letter}, ${visibleTile.points} pkt` : ', pusty'}${selected ? ', zaznaczony' : ''}" ${disabled ? 'disabled' : ''}>${tileContent}</button>`
  }).join('')
}

function renderPreview(analysis: MoveAnalysisResult | null): string {
  if (botThinking) {
    return '<p class="preview-hint" role="status">Bot myśli…</p>'
  }
  if (botStatus) {
    return `<p class="preview-hint" role="status">${escapeHtml(botStatus)}</p>`
  }
  if (!analysis) {
    return '<p class="preview-hint">Wybierz płytkę ze stojaka albo wskaż pole kursorem.</p>'
  }
  if (!analysis.ok) {
    return `<p class="preview-error" role="status">${escapeHtml(analysis.message)}</p>`
  }

  const words = analysis.proposal.words
    .map(({ word, score }) => `<span class="word-score">${escapeHtml(word)} <strong>+${score}</strong></span>`)
    .join('')

  return `<div class="preview-valid" role="status"><div class="word-list">${words}</div><p>Suma ruchu <strong>+${analysis.proposal.totalScore}</strong></p></div>`
}

function renderGameOver(): string {
  if (gameState.status !== 'finished') return ''

  const winners = gameState.players
    .filter((player) => gameState.winnerIds.includes(player.id))
    .map((player) => player.name)
  const message = winners.length === 1
    ? `Wygrywa ${winners[0]}!`
    : winners.length > 1
      ? `Remis: ${winners.join(' i ')}`
      : 'Partia zakończona.'

  return `<section class="game-over" role="status"><span class="game-over-kicker">Koniec partii</span><strong>${escapeHtml(message)}</strong></section>`
}

function isDarkTheme(): boolean {
  return themePreference === 'dark'
}

function applyTheme(): void {
  document.documentElement.dataset.theme = themePreference
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeColor) themeColor.content = isDarkTheme() ? '#0d1520' : '#f4f6f8'
}

function render(autoPanTarget?: Pick<BoardCursor, 'row' | 'col'>): void {
  const previousViewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
  const previousScroll = previousViewport
    ? { left: previousViewport.scrollLeft, top: previousViewport.scrollTop }
    : null
  const player = getCurrentPlayer()
  const analysis = gameState.status === 'playing' ? getDraftAnalysis() : null
  const canPlay = analysis?.ok === true
  const isPlaying = gameState.status === 'playing'
  const canAct = isPlaying && !isBotTurn() && !botThinking
  const darkTheme = isDarkTheme()

  applyTheme()
  appRoot.innerHTML = `
    <header class="topbar">
      <div class="toolbar-row">
        <button type="button" class="button button-menu" data-action="dictionary-toggle" aria-label="Tryb słownika: ${dictionaryMode === 'casual' ? 'Towarzyski' : 'Pełny'}" title="Przełącz tryb słownika">${dictionaryMode === 'casual' ? 'Towarzyski' : 'Pełny'}</button>
        <div class="topbar-actions">
          <button type="button" class="button button-zoom" data-action="zoom" aria-label="${boardScale > 1 ? 'Oddal planszę' : 'Przybliż planszę'}" aria-pressed="${boardScale > 1}">${boardScale > 1 ? '1×' : 'Zoom'}</button>
          <button type="button" class="button button-theme" data-action="theme-toggle" aria-label="Przełącz na tryb ${darkTheme ? 'jasny' : 'ciemny'}" aria-pressed="${darkTheme}">${darkTheme ? '☀' : '☾'}</button>
          <button type="button" class="button button-new" data-action="new-game">Nowa gra</button>
          <select class="button button-mode" data-action="game-mode" aria-label="Tryb gry">
            <option value="two-player"${gameMode === 'two-player' ? ' selected' : ''}>2 graczy</option>
            <option value="solo"${gameMode === 'solo' ? ' selected' : ''}>Solo vs Bot</option>
          </select>
        </div>
      </div>
      <div class="score-row">
        <div class="player-score player-one${isPlaying && gameState.currentPlayerIndex === 0 ? ' player-active' : ''}">
          <span class="player-name">${escapeHtml(gameState.players[0].name)}</span>
          <strong>${gameState.players[0].score}</strong>
        </div>
        <div class="player-score player-two${isPlaying && gameState.currentPlayerIndex === 1 ? ' player-active' : ''}">
          <span class="player-name">${escapeHtml(gameState.players[1].name)}</span>
          <strong>${gameState.players[1].score}</strong>
        </div>
      </div>
    </header>

    ${renderGameOver()}

    <main>
      <section class="board-section" aria-label="Plansza">
        <div class="board-viewport${boardScale > 1 ? ' is-zoomed' : ''} active-player-${gameState.currentPlayerIndex + 1}" data-board-viewport style="--board-scale: ${boardScale}">
          <div class="board-grid" role="grid" aria-label="Plansza 15 na 15">${renderBoard(analysis)}</div>
        </div>
      </section>

      <div class="move-info">
        <div class="move-preview" aria-live="polite">${renderPreview(analysis)}</div>
        <span class="dictionary-status" role="status" title="${escapeHtml(dictionaryStatus)}">${escapeHtml(dictionaryStatus)}</span>
        <span class="bag-info" aria-label="Płytek w woreczku">Woreczek: ${gameState.bag.length}</span>
      </div>

      <section class="play-panel" aria-label="Stojak i ruch">
        <div class="rack-grid" aria-label="Stojak gracza ${escapeHtml(player.name)}">${renderRack()}</div>
      </section>
      <footer class="action-grid">
        <button type="button" class="button button-pass" data-action="pass" ${canAct ? '' : 'disabled'}>Pas</button>
        <button type="button" class="button" data-action="shuffle" ${canAct ? '' : 'disabled'}>Tasuj</button>
        <button type="button" class="button" data-action="undo" ${canAct && draftPlacements.length > 0 ? '' : 'disabled'}>Cofnij</button>
        <button type="button" class="button button-primary" data-action="play" ${canPlay && canAct ? '' : 'disabled'}>Zagraj</button>
      </footer>
    </main>
  `
  if (previousScroll) {
    const viewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
    if (viewport) {
      viewport.scrollLeft = previousScroll.left
      viewport.scrollTop = previousScroll.top
    }
  }
  if (autoPanTarget && boardScale > 1) {
    panBoardToCellIfNeeded(autoPanTarget.row, autoPanTarget.col)
  }
}

function rebuildDictionary(): void {
  dictionary = commonDictionary
    ? createModeAwareDictionary(commonDictionary, extendedDictionary)
    : null
}

async function loadCommonDictionary(): Promise<void> {
  try {
    const response = await fetch('/dictionary-common.txt')
    if (!response.ok) {
      throw new Error(`Odpowiedź HTTP ${response.status}`)
    }
    const parsed = parseDictionary(await response.text())
    if (parsed.size === 0) {
      throw new Error('Plik słownika nie zawiera żadnych haseł.')
    }
    commonDictionary = parsed
    rebuildDictionary()
    if (dictionaryMode === 'full') {
      dictionaryStatus = 'Ładowanie pełnego słownika'
      render()
      runBotTurn()
      void loadExtendedDictionary()
      return
    }
    dictionaryStatus = 'Słownik Towarzyski aktywny'
  } catch (error) {
    commonDictionary = null
    rebuildDictionary()
    dictionaryStatus = 'Walidacja wyłączona'
    console.error('Nie udało się załadować /dictionary-common.txt.', error)
  }
  render()
  runBotTurn()
}

async function loadExtendedDictionary(): Promise<void> {
  if (extendedDictionary) return

  dictionaryStatus = 'Ładowanie pełnego słownika'
  render()
  try {
    const response = await fetch('/dictionary-extended.txt')
    if (!response.ok) {
      throw new Error(`Odpowiedź HTTP ${response.status}`)
    }
    const parsed = parseDictionary(await response.text())
    if (parsed.size === 0) {
      throw new Error('Plik słownika rozszerzonego nie zawiera żadnych haseł.')
    }
    extendedDictionary = parsed
    rebuildDictionary()
    dictionaryStatus = 'Tryb Pełny aktywny'
  } catch (error) {
    rebuildDictionary()
    dictionaryStatus = commonDictionary
      ? 'Tryb Pełny: używany wspólny słownik'
      : 'Walidacja wyłączona'
    console.error('Nie udało się załadować /dictionary-extended.txt.', error)
  }
  render()
}

function runBotTurn(): void {
  if (!isBotTurn() || gameState.status !== 'playing' || botThinking) return
  if (!commonDictionary && dictionaryStatus === 'Słownik ładuje się') return

  const requestId = ++botTurnRequestId
  const turnState = gameState
  botThinking = true
  botStatus = ''
  render()

  window.setTimeout(() => {
    void findBotMove(turnState, {
      dictionary: commonDictionary ?? { has: () => false },
      strategy: 'casual',
    }).then((result) => {
      if (requestId !== botTurnRequestId || gameState !== turnState) return
      if (result.kind === 'pass' && import.meta.env.DEV) {
        const botRack = turnState.players[turnState.currentPlayerIndex]?.rack ?? []
        console.warn('Bot spasował po wyszukiwaniu bez legalnego ruchu.', {
          reason: result.reason,
          candidatesEvaluated: result.candidatesEvaluated,
          rackTileCount: botRack.filter((tile) => tile !== null).length,
          rackLetters: botRack.flatMap((tile) => tile ? [tile.letter] : []),
          dictionaryWordCount: commonDictionary?.size ?? 0,
        })
      }
      gameState = result.kind === 'move'
        ? commitMove(gameState, result.proposal)
        : passTurn(gameState)
      botStatus = result.kind === 'pass'
        ? 'Bot nie znalazł legalnego ruchu i spasował.'
        : ''
      botThinking = false
      draftPlacements = []
      selectedTileId = null
      boardCursor = null
      botTurnRequestId += 1
      render()
    }).catch((error: unknown) => {
      console.error('Bot nie mógł wykonać ruchu; zamiast tego wykona pas.', error)
      if (requestId !== botTurnRequestId || gameState !== turnState) return
      gameState = passTurn(gameState)
      botStatus = 'Wystąpił błąd bota — wykonano pas.'
      botThinking = false
      draftPlacements = []
      selectedTileId = null
      boardCursor = null
      botTurnRequestId += 1
      render()
    })
  }, 0)
}

function panBoardToCellIfNeeded(row: number, col: number): void {
  const viewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
  const cell = appRoot.querySelector<HTMLElement>(
    `.board-cell[data-cell-row="${row}"][data-cell-col="${col}"]`,
  )
  if (!viewport || !cell) return

  const viewportRect = viewport.getBoundingClientRect()
  const cellRect = cell.getBoundingClientRect()
  const leftEdge = viewportRect.left + viewport.clientLeft
  const topEdge = viewportRect.top + viewport.clientTop
  const marginX = Math.min(cellRect.width * 1.5, viewport.clientWidth * 0.2)
  const marginY = Math.min(cellRect.height * 1.5, viewport.clientHeight * 0.2)
  const needsHorizontalPan =
    cellRect.left < leftEdge + marginX ||
    cellRect.right > leftEdge + viewport.clientWidth - marginX
  const needsVerticalPan =
    cellRect.top < topEdge + marginY ||
    cellRect.bottom > topEdge + viewport.clientHeight - marginY
  if (!needsHorizontalPan && !needsVerticalPan) return

  const left = needsHorizontalPan
    ? viewport.scrollLeft + cellRect.left - leftEdge + cellRect.width / 2 - viewport.clientWidth / 2
    : viewport.scrollLeft
  const top = needsVerticalPan
    ? viewport.scrollTop + cellRect.top - topEdge + cellRect.height / 2 - viewport.clientHeight / 2
    : viewport.scrollTop
  viewport.scrollTo({
    left: Math.max(0, Math.min(left, viewport.scrollWidth - viewport.clientWidth)),
    top: Math.max(0, Math.min(top, viewport.scrollHeight - viewport.clientHeight)),
    behavior: 'smooth',
  })
}

function zoomToCell(row: number, col: number): void {
  boardScale = 2.5
  render()
  const viewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
  const cell = appRoot.querySelector<HTMLElement>(
    `.board-cell[data-cell-row="${row}"][data-cell-col="${col}"]`,
  )
  if (!viewport || !cell) return

  const viewportRect = viewport.getBoundingClientRect()
  const cellRect = cell.getBoundingClientRect()
  viewport.scrollLeft = Math.max(
    0,
    viewport.scrollLeft + cellRect.left - viewportRect.left + cellRect.width / 2 -
      viewport.clientWidth / 2,
  )
  viewport.scrollTop = Math.max(
    0,
    viewport.scrollTop + cellRect.top - viewportRect.top + cellRect.height / 2 -
      viewport.clientHeight / 2,
  )
}

function updateCurrentRack(rack: GameState['players'][number]['rack']): void {
  gameState = {
    ...gameState,
    players: gameState.players.map((player, index) =>
      index === gameState.currentPlayerIndex ? { ...player, rack } : player,
    ),
  }
}

function findNextOpenCell(from: BoardCursor, includeCurrent = false): BoardCursor | null {
  const rowStep = from.direction === 'down' ? 1 : 0
  const colStep = from.direction === 'right' ? 1 : 0
  let row = from.row + (includeCurrent ? 0 : rowStep)
  let col = from.col + (includeCurrent ? 0 : colStep)

  while (row < 15 && col < 15) {
    const occupiedByDraft = draftPlacements.some(
      (placement) => placement.row === row && placement.col === col,
    )
    if (gameState.board[row][col].tile === null && !occupiedByDraft) {
      return { row, col, direction: from.direction }
    }
    row += rowStep
    col += colStep
  }
  return null
}

function placeDraftTile(tileId: string, row: number, col: number): void {
  if (gameState.board[row][col].tile !== null) return
  const otherDraft = draftPlacements.find(
    (placement) => placement.row === row && placement.col === col && placement.tileId !== tileId,
  )
  if (otherDraft) return

  const existingIndex = draftPlacements.findIndex((placement) => placement.tileId === tileId)
  const placement = { row, col, tileId }
  draftPlacements = existingIndex < 0
    ? [...draftPlacements, placement]
    : draftPlacements.map((existing, index) => index === existingIndex ? placement : existing)
  selectedTileId = null
}

function moveDraftToRack(tileId: string, rackIndex: number): void {
  const rack = getCurrentPlayer().rack
  const sourceIndex = rack.findIndex((tile) => tile?.id === tileId)
  if (sourceIndex < 0) throw new Error(`Brak płytki ${tileId} na stojaku.`)
  if (sourceIndex !== rackIndex) {
    updateCurrentRack(swapRackSlots(rack, sourceIndex, rackIndex))
  }
  draftPlacements = draftPlacements.filter((placement) => placement.tileId !== tileId)
  selectedTileId = null
}

function updateDropHighlight(target: HTMLElement | null): void {
  appRoot.querySelector('.drop-target')?.classList.remove('drop-target')
  if (!target) return
  const cell = target.closest<HTMLElement>('.board-cell')
  const slot = target.closest<HTMLElement>('.rack-slot')
  if (cell?.dataset.cellRow !== undefined && cell.dataset.cellCol !== undefined) {
    const row = Number(cell.dataset.cellRow)
    const col = Number(cell.dataset.cellCol)
    const occupiedByDraft = draftPlacements.some(
      (placement) => placement.row === row && placement.col === col,
    )
    if (gameState.board[row][col].tile === null && !occupiedByDraft) cell.classList.add('drop-target')
  } else if (slot?.dataset.rackIndex !== undefined) {
    slot.classList.add('drop-target')
  }
}

function completeDrop(event: PointerEvent, source: DragSource): void {
  const target = document.elementFromPoint(event.clientX, event.clientY)
  const cell = target?.closest<HTMLElement>('.board-cell')
  const slot = target?.closest<HTMLElement>('.rack-slot')

  if (cell?.dataset.cellRow !== undefined && cell.dataset.cellCol !== undefined) {
    const row = Number(cell.dataset.cellRow)
    const col = Number(cell.dataset.cellCol)
    if (
      gameState.board[row][col].tile === null &&
      !draftPlacements.some((placement) => placement.row === row && placement.col === col)
    ) {
      placeDraftTile(source.tileId, row, col)
    }
  } else if (source.kind === 'draft' && slot?.dataset.rackIndex !== undefined) {
    moveDraftToRack(source.tileId, Number(slot.dataset.rackIndex))
  } else if (source.kind === 'rack' && slot?.dataset.rackIndex !== undefined) {
    const fromIndex = getCurrentPlayer().rack.findIndex((tile) => tile?.id === source.tileId)
    const toIndex = Number(slot.dataset.rackIndex)
    if (fromIndex >= 0 && fromIndex !== toIndex) {
      updateCurrentRack(swapRackSlots(getCurrentPlayer().rack, fromIndex, toIndex))
      selectedTileId = null
    }
  }
}

function clearPointerInteraction(): void {
  appRoot.querySelector('.drag-preview')?.remove()
  appRoot.querySelector('.drop-target')?.classList.remove('drop-target')
  appRoot.querySelector('.board-viewport')?.classList.remove('is-panning')
}

appRoot.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || gameState.status === 'finished' || isBotTurn() || botThinking) return
  const target = event.target instanceof Element ? event.target : null
  if (!target) return
  const viewport = target.closest<HTMLElement>('[data-board-viewport]')
  if (viewport) {
    boardPointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (boardPointers.size >= 2) {
      const pointerIds = Array.from(boardPointers.keys()).slice(-2) as [number, number]
      const first = boardPointers.get(pointerIds[0])
      const second = boardPointers.get(pointerIds[1])
      if (first && second) {
        const rect = viewport.getBoundingClientRect()
        const midpointX = (first.x + second.x) / 2 - rect.left
        const midpointY = (first.y + second.y) / 2 - rect.top
        pinchInteraction = {
          pointerIds,
          startDistance: Math.hypot(second.x - first.x, second.y - first.y),
          startScale: boardScale,
          anchorX: (viewport.scrollLeft + midpointX) / boardScale,
          anchorY: (viewport.scrollTop + midpointY) / boardScale,
        }
        pointerInteraction = null
        appRoot.setPointerCapture(event.pointerId)
        event.preventDefault()
        return
      }
    }
  }

  const rackSlot = target.closest<HTMLElement>('.rack-slot')
  const boardCell = target.closest<HTMLElement>('.board-cell')
  let source: DragSource | null = null
  let origin: HTMLElement = target as HTMLElement

  if (rackSlot?.dataset.rackIndex !== undefined) {
    const index = Number(rackSlot.dataset.rackIndex)
    const tile = getCurrentPlayer().rack[index]
    if (tile && !draftPlacements.some((placement) => placement.tileId === tile.id)) {
      source = { kind: 'rack', tileId: tile.id }
      origin = rackSlot
    }
  } else if (boardCell?.dataset.cellRow !== undefined && boardCell.dataset.cellCol !== undefined) {
    const draft = draftPlacements.find(
      (placement) =>
        placement.row === Number(boardCell.dataset.cellRow) &&
        placement.col === Number(boardCell.dataset.cellCol),
    )
    if (draft) {
      source = { kind: 'draft', tileId: draft.tileId }
      origin = boardCell
    }
  }

  if (!source && !viewport) return

  pointerInteraction = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    source,
    origin,
    dragging: false,
    scrollLeft: viewport?.scrollLeft ?? 0,
    scrollTop: viewport?.scrollTop ?? 0,
  }
})

appRoot.addEventListener('pointermove', (event) => {
  if (boardPointers.has(event.pointerId)) {
    boardPointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  if (pinchInteraction?.pointerIds.includes(event.pointerId)) {
    const first = boardPointers.get(pinchInteraction.pointerIds[0])
    const second = boardPointers.get(pinchInteraction.pointerIds[1])
    const viewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
    if (first && second && viewport && pinchInteraction.startDistance > 0) {
      const rect = viewport.getBoundingClientRect()
      const midpointX = (first.x + second.x) / 2 - rect.left
      const midpointY = (first.y + second.y) / 2 - rect.top
      const distance = Math.hypot(second.x - first.x, second.y - first.y)
      boardScale = Math.min(2.5, Math.max(1, pinchInteraction.startScale * distance / pinchInteraction.startDistance))
      viewport.classList.toggle('is-zoomed', boardScale > 1)
      viewport.style.setProperty('--board-scale', String(boardScale))
      viewport.scrollLeft = Math.max(0, pinchInteraction.anchorX * boardScale - midpointX)
      viewport.scrollTop = Math.max(0, pinchInteraction.anchorY * boardScale - midpointY)
      event.preventDefault()
    }
    return
  }
  const interaction = pointerInteraction
  if (!interaction || interaction.pointerId !== event.pointerId) return
  const deltaX = event.clientX - interaction.startX
  const deltaY = event.clientY - interaction.startY
  if (!interaction.dragging && Math.hypot(deltaX, deltaY) < 8) return

  if (!interaction.dragging) appRoot.setPointerCapture(event.pointerId)
  interaction.dragging = true
  event.preventDefault()

  if (interaction.source) {
    let preview = appRoot.querySelector<HTMLDivElement>('.drag-preview')
    if (!preview) {
      const rack = getCurrentPlayer().rack
      const tile = rack.find((rackTile) => rackTile?.id === interaction.source?.tileId)
      if (!tile) return
      preview = document.createElement('div')
      preview.className = `drag-preview tile ${getPointClass(tile.points, tile.letter)}`
      preview.innerHTML = `<span class="tile-letter">${escapeHtml(tile.letter)}</span><span class="tile-points">${tile.points}</span>`
      appRoot.append(preview)
    }
    preview.style.left = `${event.clientX}px`
    preview.style.top = `${event.clientY}px`
    const target = document.elementFromPoint(event.clientX, event.clientY)
    updateDropHighlight(target instanceof HTMLElement ? target : null)
  } else {
    const viewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
    if (viewport) {
      viewport.classList.add('is-panning')
      viewport.scrollLeft = interaction.scrollLeft - deltaX
      viewport.scrollTop = interaction.scrollTop - deltaY
    }
  }
})

appRoot.addEventListener('pointerup', (event) => {
  boardPointers.delete(event.pointerId)
  if (pinchInteraction?.pointerIds.includes(event.pointerId)) {
    pinchInteraction = null
    pointerInteraction = null
    suppressNextClick = true
    window.setTimeout(() => { suppressNextClick = false }, 0)
    render()
    return
  }
  const interaction = pointerInteraction
  if (!interaction || interaction.pointerId !== event.pointerId) return

  if (interaction.dragging) {
    suppressNextClick = true
    window.setTimeout(() => { suppressNextClick = false }, 0)
    if (interaction.source) completeDrop(event, interaction.source)
    clearPointerInteraction()
    render()
  }
  pointerInteraction = null
})

appRoot.addEventListener('pointercancel', (event) => {
  boardPointers.delete(event.pointerId)
  if (pinchInteraction?.pointerIds.includes(event.pointerId)) pinchInteraction = null
  pointerInteraction = null
  clearPointerInteraction()
})

appRoot.addEventListener('change', (event) => {
  if (!(event.target instanceof HTMLSelectElement)) return
  if (event.target.dataset.action !== 'game-mode') return
  const selectedMode = event.target.value
  if (selectedMode === 'two-player' || selectedMode === 'solo') {
    if (selectedMode !== gameMode) resetGame(selectedMode)
  }
})

appRoot.addEventListener('click', (event) => {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (!(event.target instanceof Element)) return
  const button = event.target.closest('button')
  if (!button || !appRoot.contains(button)) return

  const action = button.dataset.action
  if (action === 'dictionary-toggle') {
    dictionaryMode = dictionaryMode === 'casual' ? 'full' : 'casual'
    localStorage.setItem('literomania-dictionary-mode', dictionaryMode)
    if (dictionaryMode === 'full') {
      void loadExtendedDictionary()
    } else {
      rebuildDictionary()
      dictionaryStatus = commonDictionary
        ? 'Słownik Towarzyski aktywny'
        : 'Walidacja wyłączona'
      render()
    }
    return
  }
  if (action === 'theme-toggle') {
    themePreference = isDarkTheme() ? 'light' : 'dark'
    localStorage.setItem('literomania-theme', themePreference)
    render()
    return
  }
  if (action === 'zoom') {
    boardScale = boardScale > 1 ? 1 : 2.5
    render()
    return
  }
  if (action === 'new-game') {
    resetGame()
    return
  }
  if (isBotTurn() || botThinking) return
  if (gameState.status === 'finished') return

  if (action === 'play') {
    const analysis = getDraftAnalysis()
    if (analysis?.ok) {
      gameState = commitMove(gameState, analysis.proposal)
      draftPlacements = []
      selectedTileId = null
      boardCursor = null
      botStatus = ''
      render()
      runBotTurn()
    }
    return
  }
  if (action === 'undo') {
    draftPlacements = []
    selectedTileId = null
    render()
    return
  }
  if (action === 'shuffle') {
    updateCurrentRack(shuffleRack(getCurrentPlayer().rack))
    selectedTileId = null
    render()
    return
  }
  if (action === 'pass') {
    gameState = passTurn(gameState)
    draftPlacements = []
    selectedTileId = null
    boardCursor = null
    botStatus = ''
    render()
    runBotTurn()
    return
  }

  if (button.dataset.rackIndex !== undefined) {
    const rackIndex = Number(button.dataset.rackIndex)
    const rack = getCurrentPlayer().rack
    const tile = rack[rackIndex]
    let autoPanTarget: Pick<BoardCursor, 'row' | 'col'> | undefined
    if (selectedTileId === null && boardCursor) {
      if (tile && !draftPlacements.some(({ tileId }) => tileId === tile.id)) {
        const target = findNextOpenCell(boardCursor, true)
        if (target) {
          placeDraftTile(tile.id, target.row, target.col)
          boardCursor = findNextOpenCell(target)
          autoPanTarget = boardCursor ?? target
        }
      }
    } else if (selectedTileId === null) {
      if (tile && !draftPlacements.some(({ tileId }) => tileId === tile.id)) {
        selectedTileId = tile.id
      }
    } else {
      const selectedIndex = rack.findIndex((rackTile) => rackTile?.id === selectedTileId)
      if (selectedIndex < 0 || selectedIndex === rackIndex) {
        selectedTileId = null
      } else {
        updateCurrentRack(swapRackSlots(rack, selectedIndex, rackIndex))
        selectedTileId = null
      }
    }
    render(autoPanTarget)
    return
  }

  if (button.dataset.cellRow !== undefined && button.dataset.cellCol !== undefined) {
    const row = Number(button.dataset.cellRow)
    const col = Number(button.dataset.cellCol)
    const existingDraft = draftPlacements.findIndex(
      (placement) => placement.row === row && placement.col === col,
    )
    if (existingDraft >= 0) {
      draftPlacements = draftPlacements.filter((_, index) => index !== existingDraft)
      selectedTileId = null
      render()
      return
    }
    if (gameState.board[row][col].tile === null && selectedTileId !== null) {
      placeDraftTile(selectedTileId, row, col)
      if (boardScale === 1) {
        zoomToCell(row, col)
      } else {
        render({ row, col })
      }
      return
    }
    if (gameState.board[row][col].tile === null && selectedTileId === null) {
      if (boardCursor?.row === row && boardCursor.col === col) {
        if (boardCursor.direction === 'right') {
          boardCursor = { row, col, direction: 'down' }
        } else {
          boardCursor = null
        }
      } else {
        boardCursor = { row, col, direction: 'right' }
      }
      if (boardScale === 1) {
        zoomToCell(row, col)
      } else {
        render(boardCursor ?? undefined)
      }
      return
    }
    if (boardScale === 1) zoomToCell(row, col)
  }
})

render()
void loadCommonDictionary()
