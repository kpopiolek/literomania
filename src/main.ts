import './style.css'
import { analyzeMove, commitMove, passTurn } from './engine/move.ts'
import { shuffleRack, swapRackSlots } from './engine/rack.ts'
import { createInitialGameState } from './engine/setup.ts'
import type { GameState, MoveAnalysisResult, TilePlacement } from './engine/types.ts'

interface DraftPlacement {
  row: number
  col: number
  tileId: string
}

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) throw new Error('Missing app root')
const appRoot = app

let gameState = createInitialGameState(['Gracz 1', 'Gracz 2'])
let draftPlacements: DraftPlacement[] = []
let selectedTileId: string | null = null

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

function getDraftAnalysis(): MoveAnalysisResult | null {
  if (draftPlacements.length === 0) return null

  const rack = getCurrentPlayer().rack
  const placements: TilePlacement[] = draftPlacements.map(({ row, col, tileId }) => {
    const rackIndex = rack.findIndex((tile) => tile?.id === tileId)
    if (rackIndex < 0) throw new Error(`Brak płytki ${tileId} na stojaku.`)
    return { row, col, rackIndex }
  })

  return analyzeMove(gameState, placements)
}

function getPointClass(points: number): string {
  if (points >= 5) return 'points-5'
  return `points-${points}`
}

function renderBoard(): string {
  const rack = getCurrentPlayer().rack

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
        ? `tile ${getPointClass(tile.points)} ${draft ? 'tile-draft' : 'tile-committed'}`
        : ''
      const content = tile
        ? `<span class="tile-letter">${escapeHtml(tile.letter)}</span><span class="tile-points">${tile.points}</span>`
        : `<span class="square-label">${isStart ? '★' : square.bonus ?? ''}</span>`
      const tileDescription = tile
        ? `, ${draft ? 'tymczasowa płytka' : 'zatwierdzona płytka'} ${tile.letter}, ${tile.points} pkt`
        : square.bonus
          ? `, premia ${square.bonus}`
          : isStart
            ? ', pole startowe'
            : ', puste'

      return `<button type="button" class="board-cell ${bonusClass} ${tileClass}" data-cell-row="${row}" data-cell-col="${col}" aria-label="Wiersz ${row + 1}, kolumna ${col + 1}${tileDescription}">${content}</button>`
    }).join(''),
  ).join('')
}

function renderRack(): string {
  const player = getCurrentPlayer()
  const draftedTileIds = new Set(draftPlacements.map(({ tileId }) => tileId))

  return player.rack.map((tile, index) => {
    const visibleTile = tile && !draftedTileIds.has(tile.id) ? tile : null
    const selected = visibleTile?.id === selectedTileId
    const disabled = gameState.status === 'finished' || (!visibleTile && !selectedTileId)
    const tileContent = visibleTile
      ? `<span class="tile-letter">${escapeHtml(visibleTile.letter)}</span><span class="tile-points">${visibleTile.points}</span>`
      : ''

    return `<button type="button" class="rack-slot ${visibleTile ? `tile ${getPointClass(visibleTile.points)}` : 'rack-slot-empty'}${selected ? ' rack-slot-selected' : ''}" data-rack-index="${index}" aria-label="Slot ${index + 1}${visibleTile ? `, ${visibleTile.letter}, ${visibleTile.points} pkt` : ', pusty'}${selected ? ', zaznaczony' : ''}" ${disabled ? 'disabled' : ''}>${tileContent}</button>`
  }).join('')
}

function renderPreview(analysis: MoveAnalysisResult | null): string {
  if (!analysis) {
    return '<p class="preview-hint">Wybierz płytkę ze stojaka, a potem dotknij pola planszy.</p>'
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

function render(): void {
  const player = getCurrentPlayer()
  const analysis = gameState.status === 'playing' ? getDraftAnalysis() : null
  const canPlay = analysis?.ok === true
  const isPlaying = gameState.status === 'playing'

  appRoot.innerHTML = `
    <header class="topbar">
      <div>
        <p class="eyebrow">Gra słowna · 14 liter</p>
        <h1>Literomania</h1>
      </div>
      <button type="button" class="button button-new" data-action="new-game">Nowa gra</button>
    </header>

    <section class="status-panel" aria-label="Stan partii">
      <div class="player-score ${isPlaying && gameState.currentPlayerIndex === 0 ? 'player-active' : ''}">
        <span class="player-name">${escapeHtml(gameState.players[0].name)}</span>
        <strong>${gameState.players[0].score}</strong>
      </div>
      <div class="game-facts">
        <span>Woreczek <strong>${gameState.bag.length}</strong></span>
        <span>Tura <strong>${gameState.turn}</strong></span>
      </div>
      <div class="player-score ${isPlaying && gameState.currentPlayerIndex === 1 ? 'player-active' : ''}">
        <span class="player-name">${escapeHtml(gameState.players[1].name)}</span>
        <strong>${gameState.players[1].score}</strong>
      </div>
    </section>

    ${renderGameOver()}

    <main>
      <section class="board-section" aria-label="Plansza">
        <div class="section-heading">
          <div>
            <p class="eyebrow">Tura ${gameState.turn}</p>
            <h2>Plansza</h2>
          </div>
          <span class="turn-badge">${escapeHtml(player.name)} gra</span>
        </div>
        <div class="board-grid" role="grid" aria-label="Plansza 15 na 15">${renderBoard()}</div>
        <div class="legend" aria-label="Pola premiowe">
          <span><i class="legend-chip premium-2L"></i>2L</span>
          <span><i class="legend-chip premium-3L"></i>3L</span>
          <span><i class="legend-chip premium-2W"></i>2W</span>
          <span><i class="legend-chip premium-3W"></i>3W</span>
          <span><i class="legend-chip premium-start">★</i>Start</span>
        </div>
      </section>

      <section class="play-panel" aria-label="Stojak i ruch">
        <div class="section-heading rack-heading">
          <div>
            <p class="eyebrow">Aktualny gracz</p>
            <h2>Stojak</h2>
          </div>
          <span class="rack-count">${player.rack.filter(Boolean).length} / 14</span>
        </div>
        <div class="rack-grid" aria-label="Stojak gracza ${escapeHtml(player.name)}">${renderRack()}</div>
        <div class="move-preview" aria-live="polite">${renderPreview(analysis)}</div>
        <div class="action-grid">
          <button type="button" class="button button-primary" data-action="play" ${canPlay ? '' : 'disabled'}>Zagraj</button>
          <button type="button" class="button" data-action="undo" ${isPlaying && draftPlacements.length > 0 ? '' : 'disabled'}>Cofnij</button>
          <button type="button" class="button" data-action="shuffle" ${isPlaying ? '' : 'disabled'}>Tasuj</button>
          <button type="button" class="button button-pass" data-action="pass" ${isPlaying ? '' : 'disabled'}>Pas</button>
        </div>
      </section>
    </main>
  `
}

function updateCurrentRack(rack: GameState['players'][number]['rack']): void {
  gameState = {
    ...gameState,
    players: gameState.players.map((player, index) =>
      index === gameState.currentPlayerIndex ? { ...player, rack } : player,
    ),
  }
}

appRoot.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest('button')
  if (!button || !appRoot.contains(button)) return

  const action = button.dataset.action
  if (action === 'new-game') {
    gameState = createInitialGameState(['Gracz 1', 'Gracz 2'])
    draftPlacements = []
    selectedTileId = null
    render()
    return
  }
  if (gameState.status === 'finished') return

  if (action === 'play') {
    const analysis = getDraftAnalysis()
    if (analysis?.ok) {
      gameState = commitMove(gameState, analysis.proposal)
      draftPlacements = []
      selectedTileId = null
      render()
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
    render()
    return
  }

  if (button.dataset.rackIndex !== undefined) {
    const rackIndex = Number(button.dataset.rackIndex)
    const rack = getCurrentPlayer().rack
    const tile = rack[rackIndex]
    if (selectedTileId === null) {
      if (tile && !draftPlacements.some(({ tileId }) => tileId === tile.id)) {
        selectedTileId = tile.id
      }
    } else {
      const selectedIndex = rack.findIndex((rackTile) => rackTile?.id === selectedTileId)
      if (selectedIndex < 0) {
        selectedTileId = null
      } else if (selectedIndex === rackIndex) {
        selectedTileId = null
      } else {
        updateCurrentRack(swapRackSlots(rack, selectedIndex, rackIndex))
      }
    }
    render()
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
      draftPlacements = [...draftPlacements, { row, col, tileId: selectedTileId }]
      selectedTileId = null
      render()
    }
  }
})

render()
