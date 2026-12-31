import './style.css'
import {
  createValidationDictionary,
  parseDictionary,
  type WordDictionary,
} from './engine/dictionary.ts'
import { createUtf8ByteDictionary } from './dictionary/byte-dictionary.ts'
import { BOT_DIFFICULTIES, type BotDifficulty } from './engine/bot.ts'
import { findBotMoveWithoutBlanks } from './bot-safety.ts'
import { getRackTileLimit, POLISH_ALPHABET } from './engine/config.ts'
import { analyzeMove, commitMove, exchangeTiles, passTurn } from './engine/move.ts'
import { shuffleRack, swapRackSlots } from './engine/rack.ts'
import { createInitialGameState, drawStartingPlayerIndex } from './engine/setup.ts'
import {
  createBoardCursorState,
  resetBoardCursorState,
  selectBoardCell,
  setBoardCursor,
  type BoardCursor,
} from './board-cursor.ts'
import { removeDraftPlacement, type DraftPlacement } from './draft-placement.ts'
import {
  createOnlineInitialGameState,
  formatRoomCode,
  getRoomExpirationDelay,
  isMyTurn,
  isRoomCommitConflict,
  isValidRoomCode,
  mapRoomRpcError,
  preserveRackOrder,
} from './online/online-logic.ts'
import {
  commitRoomState,
  closeRoom,
  createRoom,
  expireRoomIfInactive,
  fetchRoomSnapshot,
  joinRoom,
  leaveRoom,
  subscribeToRoom,
  updateRoomSettings,
} from './online/room-service.ts'
import { ensureAnonymousSession, isOnlineConfigured } from './online/supabase.ts'
import type { RoomSnapshot } from './online/types.ts'
import {
  findUnknownMoveWords,
  getHintRackIndexes,
  getMoveFeedbackMessage,
  getNoHintMoveMessage,
  getNextMoveApprovalStep,
} from './game-feedback.ts'
import {
  readStoredGameSave,
  writeStoredGameSave,
  type GameMode,
  type GameSave,
  type LastMove,
} from './game-persistence.ts'
import type {
  GameState,
  MoveAnalysisResult,
  MoveProposal,
  LastAction,
  Tile,
  TilePlacement,
} from './engine/types.ts'

type ThemePreference = 'light' | 'dark'
type ApprovalStep = 'main' | 'cross' | 'opponent'
type NewGameSelection = GameMode | 'private-room'

interface StoredOnlineRoom {
  roomId: string
  code: string
}

interface ActiveOnlineRoom extends StoredOnlineRoom {
  seatIndex: number
  userId: string
  version: number
  snapshot: RoomSnapshot
  unsubscribe: () => void
}

interface PendingMoveApproval {
  proposal: MoveProposal
  mainWord: string | null
  crossWords: string[]
  step: ApprovalStep
}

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

const GAME_SAVE_KEY = 'literomania_state_v1'
const DICTIONARY_ID = 'standard'
const ONLINE_ROOM_KEY = 'literomania_online_room_v1'
const PLAYER_NAME_KEY = 'literomania_player_name_v1'

function readGameSave(): GameSave | null {
  try {
    const result = readStoredGameSave(localStorage, GAME_SAVE_KEY)
    if (result.ok) return result.save
    console.warn(`Zignorowano zapis gry (${result.reason}).`)
    return null
  } catch (error) {
    console.error('Nie udało się odczytać zapisu gry.', error)
    return null
  }
}

function readThemePreference(): ThemePreference {
  try {
    return localStorage.getItem('literomania-theme') === 'light' ? 'light' : 'dark'
  } catch (error) {
    console.error('Nie udało się odczytać ustawienia motywu.', error)
    return 'dark'
  }
}

const restoredSave = readGameSave()
let gameMode: GameMode = restoredSave?.gameMode ?? 'solo'
let botDifficulty: BotDifficulty = restoredSave?.botDifficulty ?? 'Regularny'
let newGameMode: NewGameSelection = gameMode
let newGameDifficulty: BotDifficulty = botDifficulty
let newGamePlayerCount = restoredSave?.gameState.players.length ?? 2
let privateRoomAction: 'create' | 'join' = 'create'
let privatePlayerName = readStoredPlayerName()
let privateRoomCode = ''
let privateMaxPlayers = 4
let privateHintsEnabled = false
let privateRoomError = ''
let privateRoomBusy = false
let activeOnlineRoomInfo = readStoredOnlineRoom()
let onlineRoom: ActiveOnlineRoom | null = null
let onlineError = ''
let onlineStatus = ''
let onlineBusy = false
let handoffPending = false
let handoffMessage = ''
let currentView: 'lobby' | 'game' | 'room-lobby' | 'room-ended' = 'lobby'
let roomExpiryTimer: ReturnType<typeof setTimeout> | null = null
let roomExpiryInFlightId: string | null = null
let roomExpiryRetryAt = 0
function createGameState(mode: GameMode, playerCount = 2): GameState {
  const names = mode === 'solo'
    ? ['Gracz', 'Bot']
    : Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`)
  const startingPlayerIndex = mode === 'two-player'
    ? drawStartingPlayerIndex(playerCount, Math.random)
    : 0
  return createInitialGameState(names, Math.random, {
    includeBlanks: mode === 'two-player',
    startingPlayerIndex,
  })
}

let gameState = restoredSave?.gameState ?? createGameState(gameMode)
let lastMove: LastMove | null = restoredSave?.lastMove ?? null
let draftPlacements: DraftPlacement[] = []
let draftStartCursor: BoardCursor | null = null
let selectedTileId: string | null = null
let exchangeMode = false
let exchangeIndexes: number[] = []
let boardCursorState = createBoardCursorState()
let blankPickerTileId: string | null = null
let botThinking = false
let botStatus = ''
let botTurnRequestId = 0
let hintProposal: MoveProposal | null = null
let hintStatus = ''
let hintError = false
let hintBusy = false
let hintRequestId = 0
let pendingMoveApproval: PendingMoveApproval | null = null
let validationStatus = ''
let boardScale = 1
let pointerInteraction: PointerInteraction | null = null
let draggingDraftTileId: string | null = null
let rackReorderTileId: string | null = null
let pinchInteraction: PinchInteraction | null = null
const boardPointers = new Map<number, BoardPointer>()
let suppressNextClick = false
let commonDictionary: Set<string> | null = null
let extendedDictionary: WordDictionary | null = null
let profanityDictionary: Set<string> | null = null
let dictionary: WordDictionary | null = null
let dictionaryStatus = 'Słownik ładuje się'

let themePreference = readThemePreference()

function readStoredPlayerName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) ?? ''
  } catch (error) {
    console.error('Nie udało się odczytać zapisanego nicku.', error)
    return ''
  }
}

function readStoredOnlineRoom(): StoredOnlineRoom | null {
  try {
    const stored = localStorage.getItem(ONLINE_ROOM_KEY)
    if (!stored) return null
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    return typeof record.roomId === 'string' && typeof record.code === 'string'
      ? { roomId: record.roomId, code: record.code }
      : null
  } catch (error) {
    console.error('Nie udało się odczytać zapisanego pokoju online.', error)
    return null
  }
}

function saveOnlineRoomInfo(room: StoredOnlineRoom | null): void {
  activeOnlineRoomInfo = room
  try {
    if (room) localStorage.setItem(ONLINE_ROOM_KEY, JSON.stringify(room))
    else localStorage.removeItem(ONLINE_ROOM_KEY)
  } catch (error) {
    console.error('Nie udało się zapisać informacji o pokoju online.', error)
  }
}

function savePlayerName(name: string): void {
  privatePlayerName = name
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name)
  } catch (error) {
    console.error('Nie udało się zapisać nicku gracza.', error)
  }
}

async function copyCurrentRoomCode(): Promise<void> {
  if (!onlineRoom) return
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error('Schowek nie jest dostępny w tej przeglądarce.')
    }
    await navigator.clipboard.writeText(onlineRoom.code)
    onlineError = ''
    onlineStatus = 'Kod pokoju skopiowano.'
  } catch (error) {
    onlineStatus = ''
    onlineError = mapRoomRpcError(error)
  }
  render()
}

function isOnlineGame(): boolean {
  return onlineRoom !== null &&
    (onlineRoom.snapshot.room.status === 'playing' ||
      onlineRoom.snapshot.room.status === 'finished')
}

function isOnlinePlayerTurn(): boolean {
  return Boolean(
    onlineRoom?.snapshot.room.status === 'playing' &&
    isMyTurn(gameState, onlineRoom.seatIndex),
  )
}

function clearRoomExpiryTimer(): void {
  if (roomExpiryTimer !== null) clearTimeout(roomExpiryTimer)
  roomExpiryTimer = null
}

async function triggerRoomExpiry(roomId: string): Promise<void> {
  if (
    !onlineRoom ||
    onlineRoom.roomId !== roomId ||
    (onlineRoom.snapshot.room.status !== 'lobby' &&
      onlineRoom.snapshot.room.status !== 'playing') ||
    roomExpiryInFlightId === roomId
  ) {
    return
  }

  roomExpiryInFlightId = roomId
  try {
    const result = await expireRoomIfInactive(roomId)
    if (onlineRoom?.roomId !== roomId) return
    roomExpiryRetryAt = result.expired ? 0 : Date.now() + 60_000
    await refreshOnlineSnapshot()
  } catch (error) {
    if (onlineRoom?.roomId === roomId) {
      onlineError = mapRoomRpcError(error)
      roomExpiryRetryAt = Date.now() + 60_000
      scheduleRoomExpiry(roomId, onlineRoom.snapshot)
      render()
    }
  } finally {
    if (roomExpiryInFlightId === roomId) roomExpiryInFlightId = null
  }
}

function scheduleRoomExpiry(roomId: string, snapshot: RoomSnapshot): void {
  clearRoomExpiryTimer()
  const delay = getRoomExpirationDelay(
    snapshot.room.status,
    snapshot.room.updated_at,
  )
  if (delay === null) return

  const wait = Math.max(delay, roomExpiryRetryAt - Date.now(), 0)
  if (wait === 0) {
    void triggerRoomExpiry(roomId)
    return
  }
  roomExpiryTimer = setTimeout(() => {
    roomExpiryTimer = null
    void triggerRoomExpiry(roomId)
  }, wait)
}

function applyOnlineSnapshot(snapshot: RoomSnapshot): void {
  clearRoomExpiryTimer()
  if (!onlineRoom) return
  if (snapshot.room.version < onlineRoom.version) {
    scheduleRoomExpiry(onlineRoom.roomId, onlineRoom.snapshot)
    return
  }
  const myPlayerIndex = snapshot.players.findIndex((player) => player.user_id === onlineRoom?.userId)
  const myPlayer = snapshot.players[myPlayerIndex]
  const gamePlayerIndex = snapshot.room.state?.players.findIndex(
    (player) => player.id === onlineRoom?.userId,
  ) ?? -1
  const stateChanged = snapshot.room.version !== onlineRoom.version
  const previousActivePlayerId = gameState.players[gameState.currentPlayerIndex]?.id
  const previousTurn = gameState.turn
  onlineRoom = {
    ...onlineRoom,
    code: snapshot.room.code,
    seatIndex: gamePlayerIndex >= 0 ? gamePlayerIndex : myPlayerIndex,
    version: snapshot.room.version,
    snapshot,
  }
  privateMaxPlayers = snapshot.room.max_players
  privateHintsEnabled = snapshot.room.hints_enabled

  if (snapshot.room.status === 'closed' || snapshot.room.status === 'expired') {
    saveOnlineRoomInfo(null)
    onlineRoom.unsubscribe()
    roomExpiryRetryAt = 0
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    exchangeMode = false
    exchangeIndexes = []
    pendingMoveApproval = null
    blankPickerTileId = null
    rackReorderTileId = null
    handoffPending = false
    pointerInteraction = null
    pinchInteraction = null
    boardPointers.clear()
    clearPointerInteraction()
    clearHint()
    currentView = 'room-ended'
    onlineError = ''
    onlineStatus = ''
    render()
    return
  }

  if (!myPlayer || myPlayerIndex < 0) {
    onlineError = 'Twoje konto nie jest już członkiem tego pokoju.'
    render()
    return
  }
  onlineError = ''
  const snapshotState = snapshot.room.state
  if (snapshotState) {
    const localRack = gameState.players.find((player) => player.id === onlineRoom?.userId)?.rack
    gameState = localRack
      ? {
          ...snapshotState,
          players: snapshotState.players.map((player) =>
            player.id === onlineRoom?.userId
              ? {
                  ...player,
                  rack: preserveRackOrder(localRack, player.rack),
                }
              : player,
          ),
        }
      : snapshotState
    const lastAction = gameState.lastAction
    lastMove = lastAction?.kind === 'move'
      ? {
          playerId: lastAction.playerId,
          cells: lastAction.cells,
          words: lastAction.words,
          score: lastAction.score,
        }
      : null
    const activePlayerId = gameState.players[gameState.currentPlayerIndex]?.id
    const turnChanged = previousActivePlayerId !== activePlayerId || previousTurn !== gameState.turn
    if (turnChanged) {
      boardCursorState = resetBoardCursorState()
    } else if (stateChanged) {
      updateBoardCursor(null)
    }
    if (stateChanged) {
      draftPlacements = []
      draftStartCursor = null
      selectedTileId = null
      rackReorderTileId = null
      boardScale = 1
      exchangeMode = false
      exchangeIndexes = []
      pendingMoveApproval = null
      validationStatus = ''
      blankPickerTileId = null
      clearHint()
      pendingMoveApproval = null
    }
    if (snapshot.room.status === 'playing' && gameState.turn === 1) {
      const startingName = gameState.startingPlayerName ??
        gameState.players[gameState.currentPlayerIndex]?.name
      if (startingName) onlineStatus = `Wylosowano pierwszego gracza: ${startingName}`
    }
  }
  handoffPending = false
  currentView = snapshot.room.status === 'lobby' ? 'room-lobby' : 'game'
  scheduleRoomExpiry(onlineRoom.roomId, snapshot)
  render()
}

async function refreshOnlineSnapshot(): Promise<void> {
  if (!onlineRoom) return
  const roomId = onlineRoom.roomId
  try {
    const snapshot = await fetchRoomSnapshot(roomId)
    if (onlineRoom?.roomId === roomId) applyOnlineSnapshot(snapshot)
  } catch (error) {
    if (onlineRoom?.roomId === roomId) {
      onlineError = mapRoomRpcError(error)
      render()
    }
  }
}

async function connectToOnlineRoom(info: StoredOnlineRoom): Promise<void> {
  onlineBusy = true
  onlineError = ''
  onlineStatus = ''
  render()
  try {
    const userId = await ensureAnonymousSession()
    const snapshot = await fetchRoomSnapshot(info.roomId)
    const playerIndex = snapshot.players.findIndex(({ user_id }) => user_id === userId)
    const isTerminalRoom = snapshot.room.status === 'closed' || snapshot.room.status === 'expired'
    if (playerIndex < 0 && !isTerminalRoom) {
      throw new Error('Twoje konto nie jest członkiem tego pokoju.')
    }
    const gamePlayerIndex = snapshot.room.state?.players.findIndex(({ id }) => id === userId) ?? -1
    botTurnRequestId += 1
    botThinking = false
    botStatus = ''
    onlineRoom?.unsubscribe()
    clearRoomExpiryTimer()
    roomExpiryRetryAt = 0
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    boardCursorState = resetBoardCursorState()
    blankPickerTileId = null
    exchangeMode = false
    exchangeIndexes = []
    clearHint()
    onlineRoom = {
      ...info,
      seatIndex: gamePlayerIndex >= 0 ? gamePlayerIndex : playerIndex,
      userId,
      version: snapshot.room.version,
      snapshot,
      unsubscribe: () => undefined,
    }
    saveOnlineRoomInfo({ roomId: info.roomId, code: snapshot.room.code })
    currentView = snapshot.room.status === 'lobby' ? 'room-lobby' : 'game'
    applyOnlineSnapshot(snapshot)
    if (!isTerminalRoom) {
      onlineRoom.unsubscribe = subscribeToRoom(
        info.roomId,
        applyOnlineSnapshot,
        (error) => {
          onlineError = mapRoomRpcError(error)
          render()
        },
      )
    }
  } catch (error) {
    onlineError = mapRoomRpcError(error)
    render()
  } finally {
    onlineBusy = false
    render()
  }
}

async function createPrivateRoom(): Promise<void> {
  const playerName = privatePlayerName.trim()
  if (!playerName) {
    privateRoomError = 'Wpisz swój nick.'
    renderLobby(true)
    return
  }
  if (!isOnlineConfigured()) {
    privateRoomError = 'Pokoje online nie są skonfigurowane.'
    renderLobby(true)
    return
  }
  privateRoomBusy = true
  privateRoomError = ''
  renderLobby(true)
  savePlayerName(playerName)
  try {
    const created = await createRoom(playerName, privateMaxPlayers, privateHintsEnabled)
    saveOnlineRoomInfo({ roomId: created.roomId, code: created.code })
    await connectToOnlineRoom({ roomId: created.roomId, code: created.code })
  } catch (error) {
    privateRoomError = mapRoomRpcError(error)
    renderLobby(true)
  } finally {
    privateRoomBusy = false
    if (currentView === 'lobby') renderLobby(true)
  }
}

async function joinPrivateRoom(): Promise<void> {
  const playerName = privatePlayerName.trim()
  if (!playerName) {
    privateRoomError = 'Wpisz swój nick.'
    renderLobby(true)
    return
  }
  if (!isValidRoomCode(privateRoomCode)) {
    privateRoomError = 'Wpisz poprawny 6-cyfrowy kod pokoju.'
    renderLobby(true)
    return
  }
  if (!isOnlineConfigured()) {
    privateRoomError = 'Pokoje online nie są skonfigurowane.'
    renderLobby(true)
    return
  }
  privateRoomBusy = true
  privateRoomError = ''
  renderLobby(true)
  savePlayerName(playerName)
  try {
    const joined = await joinRoom(privateRoomCode, playerName)
    saveOnlineRoomInfo({ roomId: joined.roomId, code: joined.code })
    await connectToOnlineRoom({ roomId: joined.roomId, code: joined.code })
  } catch (error) {
    privateRoomError = mapRoomRpcError(error)
    renderLobby(true)
  } finally {
    privateRoomBusy = false
    if (currentView === 'lobby') renderLobby(true)
  }
}

async function commitOnlineState(nextState: GameState): Promise<void> {
  if (
    !onlineRoom ||
    onlineRoom.snapshot.room.status !== 'playing' ||
    !isOnlinePlayerTurn() ||
    onlineBusy
  ) return
  const roomId = onlineRoom.roomId
  const expectedVersion = onlineRoom.version
  const nextStatus = nextState.status === 'finished' ? 'finished' : 'playing'
  const previousState = gameState
  onlineBusy = true
  onlineError = ''
  gameState = nextState
  handoffPending = false
  render()
  try {
    const result = await commitRoomState(roomId, expectedVersion, nextState, nextStatus)
    if (isRoomCommitConflict(result)) {
      gameState = previousState
      await refreshOnlineSnapshot()
      onlineError = 'Stan pokoju zmienił się na innym urządzeniu. Pobrano najnowszą wersję.'
      return
    }
    if (onlineRoom?.roomId === roomId) {
      if (onlineRoom.version > result.current_version) {
        await refreshOnlineSnapshot()
      } else {
        await refreshOnlineSnapshot()
      }
    }
  } catch (error) {
    const message = mapRoomRpcError(error)
    gameState = previousState
    await refreshOnlineSnapshot()
    onlineError = message
  } finally {
    onlineBusy = false
    render()
  }
}

async function startOnlineGame(): Promise<void> {
  if (
    !onlineRoom ||
    onlineRoom.snapshot.room.status !== 'lobby' ||
    onlineBusy ||
    onlineRoom.snapshot.room.host_id !== onlineRoom.userId
  ) return
  if (onlineRoom.snapshot.players.length < 2) {
    onlineError = 'Do rozpoczęcia gry potrzeba co najmniej 2 graczy.'
    render()
    return
  }
  onlineBusy = true
  onlineError = ''
  try {
    const initialState = createOnlineInitialGameState(onlineRoom.snapshot.players)
    boardCursorState = resetBoardCursorState()
    const result = await commitRoomState(
      onlineRoom.roomId,
      onlineRoom.version,
      initialState,
      'playing',
    )
    if (isRoomCommitConflict(result)) {
      await refreshOnlineSnapshot()
      onlineError = 'Ustawienia pokoju zmieniły się. Odświeżono poczekalnię.'
      return
    }
    await refreshOnlineSnapshot()
    onlineError = ''
  } catch (error) {
    const message = mapRoomRpcError(error)
    await refreshOnlineSnapshot()
    onlineError = message
  } finally {
    onlineBusy = false
    render()
  }
}

async function saveOnlineSettings(): Promise<void> {
  if (
    !onlineRoom ||
    onlineRoom.snapshot.room.status !== 'lobby' ||
    onlineBusy ||
    onlineRoom.snapshot.room.host_id !== onlineRoom.userId
  ) return
  onlineBusy = true
  onlineError = ''
  try {
    await updateRoomSettings(onlineRoom.roomId, privateMaxPlayers, privateHintsEnabled)
    await refreshOnlineSnapshot()
  } catch (error) {
    const message = mapRoomRpcError(error)
    await refreshOnlineSnapshot()
    onlineError = message
    render()
  } finally {
    onlineBusy = false
    render()
  }
}

async function closeOnlineRoom(): Promise<void> {
  if (
    !onlineRoom ||
    (onlineRoom.snapshot.room.status !== 'lobby' &&
      onlineRoom.snapshot.room.status !== 'playing') ||
    onlineRoom.snapshot.room.host_id !== onlineRoom.userId ||
    onlineBusy
  ) return

  if (
    onlineRoom.snapshot.room.status === 'playing' &&
    !window.confirm('Zamknąć pokój i zakończyć trwającą partię?')
  ) return

  onlineBusy = true
  onlineError = ''
  render()
  try {
    await closeRoom(onlineRoom.roomId)
    await refreshOnlineSnapshot()
  } catch (error) {
    onlineError = mapRoomRpcError(error)
  } finally {
    onlineBusy = false
    render()
  }
}

async function exitOnlineRoom(): Promise<void> {
  if (!onlineRoom || onlineBusy) return
  onlineBusy = true
  onlineError = ''
  render()
  try {
    await leaveRoom(onlineRoom.roomId)
    onlineRoom.unsubscribe()
    clearRoomExpiryTimer()
    roomExpiryRetryAt = 0
    onlineRoom = null
    saveOnlineRoomInfo(null)
    currentView = 'lobby'
    render()
  } catch (error) {
    onlineError = mapRoomRpcError(error)
  } finally {
    onlineBusy = false
    render()
  }
}

function persistGameState(): void {
  const save: GameSave = {
    version: 3,
    gameState,
    gameMode,
    botDifficulty,
    dictionaryId: DICTIONARY_ID,
    lastMove,
  }
  try {
    writeStoredGameSave(localStorage, GAME_SAVE_KEY, save)
  } catch (error) {
    console.error('Nie udało się zapisać stanu gry.', error)
  }
}

function makeLastMove(proposal: MoveProposal, playerId: string): LastMove {
  return {
    playerId,
    cells: proposal.placements.map(({ row, col }) => ({ row, col })),
    words: proposal.words.map(({ word }) => word),
    score: proposal.totalScore,
  }
}

function renderOnlineLastAction(lastAction: LastAction | null | undefined): string {
  if (!isOnlineGame() || !lastAction) return ''
  const playerName = gameState.players.find((player) => player.id === lastAction.playerId)?.name
  if (!playerName) return ''

  const message = lastAction.kind === 'move'
    ? `${playerName}: ${lastAction.words.map((word) => word.toLocaleUpperCase('pl-PL')).join(', ')} (+${lastAction.score} pkt)`
    : lastAction.kind === 'pass'
      ? `${playerName}: pas`
      : `${playerName}: wymiana płytek`
  return `<p class="online-last-action" role="status">${escapeHtml(message)}</p>`
}

function startLocalHandoff(message: string): void {
  handoffPending = !isOnlineGame() && gameMode === 'two-player' && gameState.status === 'playing'
  handoffMessage = message
}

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

function updateBoardCursor(cursor: BoardCursor | null): void {
  boardCursorState = setBoardCursor(boardCursorState, cursor)
}

function getRackPlayer(): GameState['players'][number] {
  if (isOnlineGame() && onlineRoom) {
    const player = gameState.players[onlineRoom.seatIndex]
    if (!player) throw new Error('Nie znaleziono gracza przy stojaku.')
    return player
  }
  if (gameMode === 'solo') {
    const player = gameState.players[0]
    if (!player) throw new Error('Nie znaleziono gracza przy stojaku.')
    return player
  }
  return getCurrentPlayer()
}

function isBotTurn(): boolean {
  return !isOnlineGame() && gameMode === 'solo' && gameState.currentPlayerIndex === 1
}

function hasGameProgress(): boolean {
  return gameState.history.length > 0 ||
    gameState.board.some((row) => row.some((square) => square.tile !== null))
}

function clearHint(): void {
  hintRequestId += 1
  hintProposal = null
  hintStatus = ''
  hintError = false
  hintBusy = false
}

function resetGame(mode: GameMode = gameMode, playerCount = newGamePlayerCount): void {
  gameMode = mode
  botTurnRequestId += 1
  botThinking = false
  botStatus = ''
  pendingMoveApproval = null
  validationStatus = ''
  clearHint()
  gameState = createGameState(gameMode, playerCount)
  handoffPending = gameMode === 'two-player' && gameState.status === 'playing'
  handoffMessage = handoffPending
    ? `Wylosowano pierwszego gracza: ${gameState.startingPlayerName ?? gameState.players[gameState.currentPlayerIndex]?.name ?? 'Gracz'}`
    : ''
  lastMove = null
  draftPlacements = []
  draftStartCursor = null
  selectedTileId = null
  rackReorderTileId = null
  blankPickerTileId = null
  exchangeMode = false
  exchangeIndexes = []
  boardCursorState = resetBoardCursorState()
  boardScale = 1
  persistGameState()
  render()
  runBotTurn()
}

function resumeGame(save: GameSave): void {
  gameMode = save.gameMode
  botDifficulty = save.botDifficulty
  gameState = save.gameState
  lastMove = save.lastMove
  handoffPending = save.gameMode === 'two-player' && save.gameState.status === 'playing'
  handoffMessage = handoffPending
    ? `Ruch gracza: ${save.gameState.players[save.gameState.currentPlayerIndex]?.name ?? 'Gracz'}`
    : ''
  currentView = 'game'
  botTurnRequestId += 1
  botThinking = false
  botStatus = ''
  pendingMoveApproval = null
  validationStatus = ''
  clearHint()
  draftPlacements = []
  draftStartCursor = null
  selectedTileId = null
  rackReorderTileId = null
  blankPickerTileId = null
  exchangeMode = false
  exchangeIndexes = []
  boardCursorState = resetBoardCursorState()
  boardScale = 1
  render()
  runBotTurn()
}

function getDraftAnalysis(checkDictionary = true): MoveAnalysisResult | null {
  if (draftPlacements.length === 0) return null

  const rack = getCurrentPlayer().rack
  const rackWithAssignments = [...rack] as typeof rack
  const placements: TilePlacement[] = draftPlacements.map(({ row, col, tileId, assignedLetter }) => {
    const rackIndex = rack.findIndex((tile) => tile?.id === tileId)
    if (rackIndex < 0) throw new Error(`Brak płytki ${tileId} na stojaku.`)
    const tile = rackWithAssignments[rackIndex]
    if (tile?.isBlank && assignedLetter) {
      rackWithAssignments[rackIndex] = { ...tile, letter: assignedLetter, points: 0 }
    }
    return { row, col, rackIndex }
  })

  const analysisState: GameState = {
    ...gameState,
    players: gameState.players.map((player, index) =>
      index === gameState.currentPlayerIndex
        ? { ...player, rack: rackWithAssignments }
        : player,
    ),
  }
  return analyzeMove(
    analysisState,
    placements,
    checkDictionary && dictionary ? { dictionary } : undefined,
  )
}

function getPointClass(points: number, letter: string): string {
  if (letter === 'Ć' || letter === 'Ń' || letter === 'Ź') return 'points-highest'
  if (points >= 6) return 'points-6-9'
  if (points === 5) return 'points-5'
  return `points-${points}`
}

function getTileLabel(tile: Tile): string {
  return tile.isBlank && !tile.letter ? '◇' : tile.letter
}

function renderBoard(analysis: MoveAnalysisResult | null): string {
  const rack = getCurrentPlayer().rack
  const lastDraft = analysis?.ok ? draftPlacements[draftPlacements.length - 1] : null
  const lastMovePlayerIndex = lastMove
    ? gameState.players.findIndex((player) => player.id === lastMove?.playerId)
    : -1
  const lastMoveCells = new Set(
    lastMove?.cells.map(({ row, col }) => `${row}:${col}`) ?? [],
  )

  return Array.from({ length: 15 }, (_, row) =>
    Array.from({ length: 15 }, (_, col) => {
      const square = gameState.board[row][col]
      const draft = draftPlacements.find(
        (placement) => placement.row === row && placement.col === col,
      )
      const hintedPlacement = hintProposal?.placements.find(
        (placement) => placement.row === row && placement.col === col,
      )
      const rackTile = draft
        ? draft.tileId === draggingDraftTileId
          ? null
          : rack.find((rackTile) => rackTile?.id === draft.tileId) ?? null
        : hintedPlacement?.tile ?? square.tile
      const tile = draft?.assignedLetter && rackTile?.isBlank
        ? { ...rackTile, letter: draft.assignedLetter, points: 0 }
        : rackTile
      const isHint = !draft && hintedPlacement !== undefined && square.tile === null
      const isStart = row === 7 && col === 7
      const bonusClass = isStart
        ? 'premium-start'
        : square.bonus
          ? `premium-${square.bonus}`
          : ''
      const lastMoveClass = !draft && !isHint && lastMoveCells.has(`${row}:${col}`)
        ? ` tile-last-move player-${lastMovePlayerIndex + 1}`
        : ''
      const tileClass = tile
        ? `tile ${getPointClass(tile.points, tile.letter)}${tile.isBlank ? ' tile-blank' : ''} ${draft ? 'tile-draft' : isHint ? 'tile-hint' : 'tile-committed'}${lastMoveClass}`
        : ''
      const cursorClass = boardCursorState.cursor?.row === row && boardCursorState.cursor.col === col
        ? 'board-cell-cursor'
        : ''
      const content = tile
        ? `<span class="tile-letter">${escapeHtml(getTileLabel(tile))}</span><span class="tile-points">${tile.points}</span>`
        : `<span class="square-label">${isStart ? '★' : square.bonus ?? ''}</span>`
      const cursor = cursorClass
        ? `<span class="cursor-marker" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="${boardCursorState.cursor?.direction === 'right' ? 'M4 12h15m-6-6 6 6-6 6' : 'M12 4v15m-6-6 6 6 6-6'}" /></svg></span>`
        : ''
      const scoreBadge = lastDraft?.row === row && lastDraft.col === col && analysis?.ok
        ? `<span class="draft-score-badge" aria-label="Suma ruchu +${analysis.proposal.totalScore}">+${analysis.proposal.totalScore}</span>`
        : ''
      const tileDescription = tile
        ? `, ${tile.isBlank ? 'blank ' : ''}${draft ? 'tymczasowa płytka' : isHint ? 'proponowana płytka' : 'zatwierdzona płytka'} ${getTileLabel(tile)}, ${tile.points} pkt`
        : square.bonus
          ? `, premia ${square.bonus}`
          : isStart
            ? ', pole startowe'
            : ', puste'

      return `<button type="button" class="board-cell ${bonusClass} ${tileClass} ${cursorClass}" data-cell-row="${row}" data-cell-col="${col}" aria-label="Wiersz ${row + 1}, kolumna ${col + 1}${tileDescription}${cursorClass ? ', kursor aktywny' : ''}" ${isBotTurn() || handoffPending || (isOnlineGame() && !isOnlinePlayerTurn()) || onlineBusy ? 'disabled' : ''}>${content}${cursor}${scoreBadge}</button>`
    }).join(''),
  ).join('')
}

function renderRack(): string {
  const player = getRackPlayer()
  const draftedTileIds = new Set(draftPlacements.map(({ tileId }) => tileId))
  const hintedRackIndexes = new Set(getHintRackIndexes(hintProposal))
  const exchangeLimit = Math.min(
    gameState.bag.length,
    player.rack.filter((tile) => tile !== null).length,
  )

  const rackTileLimit = getRackTileLimit(gameState.players.length)
  const rackSlotCount = gameState.players.length <= 2 ? 16 : rackTileLimit
  return Array.from({ length: rackSlotCount }, (_, index) => {
    const tile = player.rack[index] ?? null
    const visibleTile = tile && !draftedTileIds.has(tile.id) ? tile : null
    const hinted = visibleTile !== null && hintedRackIndexes.has(index)
    const selected = exchangeMode
      ? exchangeIndexes.includes(index)
      : visibleTile?.id === selectedTileId || visibleTile?.id === rackReorderTileId
    const emptySlotDisabled = !visibleTile &&
      !selectedTileId &&
      draftPlacements.length === 0 &&
      !(isOnlineGame() && !isOnlinePlayerTurn())
    const disabled = gameState.status === 'finished' ||
      (isOnlineGame() ? onlineBusy : isBotTurn() || botThinking) ||
      (exchangeMode
        ? !visibleTile || (!selected && exchangeIndexes.length >= exchangeLimit)
        : emptySlotDisabled)
    const selectedLabel = exchangeMode
      ? selected ? ', zaznaczona do wymiany' : ''
      : selected ? ', zaznaczony' : ''
    const tileContent = visibleTile
      ? `<span class="tile-letter">${escapeHtml(getTileLabel(visibleTile))}</span><span class="tile-points">${visibleTile.points}</span>`
      : ''

    return `<button type="button" class="rack-slot ${visibleTile ? `tile ${getPointClass(visibleTile.points, visibleTile.letter)}${visibleTile.isBlank ? ' tile-blank' : ''}` : 'rack-slot-empty'}${selected ? ' rack-slot-selected' : ''}${hinted ? ' rack-slot-hinted' : ''}" data-rack-index="${index}" aria-label="Slot ${index + 1}${visibleTile ? `, ${getTileLabel(visibleTile)}, ${visibleTile.points} pkt` : ', pusty'}${hinted ? ', użyta w podpowiedzi' : ''}${selectedLabel}" ${disabled ? 'disabled' : ''}>${tileContent}</button>`
  }).join('')
}

function renderPreview(analysis: MoveAnalysisResult | null): string {
  if (hintError) {
    return `<p class="preview-error" role="status">${escapeHtml(hintStatus)}</p>`
  }
  const feedback = getMoveFeedbackMessage(analysis, validationStatus, botStatus)
  if (feedback) {
    const isError = Boolean(analysis && !analysis.ok) || Boolean(validationStatus)
    return `<p class="${isError ? 'preview-error' : 'preview-hint'}" role="status">${escapeHtml(feedback)}</p>`
  }
  if (botThinking) {
    return '<p class="preview-hint" role="status">Bot myśli…</p>'
  }
  if (hintStatus) {
    return `<p class="preview-hint" role="status">${escapeHtml(hintStatus)}</p>`
  }
  if (!analysis) {
    return '<p class="preview-hint">Wybierz płytkę ze stojaka i wskaż pole na planszy.</p>'
  }
  if (!analysis.ok) return ''

  const words = analysis.proposal.words
    .map(({ word, score }) => `<span class="word-score">${escapeHtml(word)} <strong>+${score}</strong></span>`)
    .join('')

  return `<div class="preview-valid" role="status"><div class="word-list">${words}</div><p>Suma ruchu <strong>+${analysis.proposal.totalScore}</strong></p></div>`
}

function renderGameOver(): string {
  if (gameState.status !== 'finished') return ''

  const lastEntry = gameState.history.at(-1)
  const finishingPlayer = lastEntry?.kind === 'move'
    ? gameState.players.find((player) => player.id === lastEntry.playerId)
    : null
  const endedByGoingOut = gameState.bag.length === 0 &&
    finishingPlayer?.rack.every((tile) => tile === null) === true
  const winners = gameState.players
    .filter((player) => gameState.winnerIds.includes(player.id))
    .map((player) => player.name)
  const message = winners.length === 1
    ? `Wygrywa ${winners[0]}`
    : winners.length > 1
      ? `Remis: ${winners.join(', ')}`
      : 'Partia zakończona.'

  const settlement = endedByGoingOut
    ? 'Pozostałe punkty płytek odjęto graczom, a gracz kończący otrzymał zaokrągloną średnią punktów rywali.'
    : 'Pozostałe punkty płytek odjęto od wyników; bonusu za zakończenie nie przyznano.'
  return `<section class="game-over" role="status"><span class="game-over-kicker">Koniec partii</span><strong>${escapeHtml(message)}</strong><span>${escapeHtml(settlement)}</span></section>`
}

function isDarkTheme(): boolean {
  return themePreference === 'dark'
}

function applyTheme(): void {
  document.documentElement.dataset.theme = themePreference
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeColor) themeColor.content = isDarkTheme() ? '#0d1520' : '#f4f6f8'
}

function renderInstructionsDialog(): string {
  return `
    <dialog class="instructions-dialog" data-instructions-dialog aria-labelledby="instructions-title">
      <div class="instructions-content">
        <header class="instructions-header">
          <h2 id="instructions-title">Jak grać?</h2>
          <button type="button" class="button button-close" data-action="close-instructions" aria-label="Zamknij instrukcję">×</button>
        </header>
        <div class="instructions-body">
          <section class="instructions-section">
            <h3>Zasady gry</h3>
            <p><strong>Cel gry</strong> – układanie na planszy 15×15 powiązanych ze sobą polskich słów z płytek na stojaku i zdobycie większej liczby punktów niż przeciwnik (bot lub drugi gracz).</p>
            <p><strong>Stojak i blanki</strong> – gracze mają 14 płytek przy 2 graczach i 7 płytek przy 3–4 graczach. W woreczku są 2 blanki; po położeniu na planszy wybiera się jedną z 32 polskich liter, a blank wciąż ma 0 punktów. Solo vs Bot nie zawiera blanków.</p>
            <p><strong>Początek gry</strong> – w lokalnej grze PvP 2–4 graczy oraz w pokoju online host losuje gracza rozpoczynającego. W trybie Solo vs Bot rozpoczyna Gracz.</p>
            <p><strong>Pierwszy ruch</strong> – pierwsze słowo musi składać się z co najmniej dwóch liter, leżeć poziomo lub pionowo i przechodzić przez środkowe pole planszy.</p>
          </section>

          <section class="instructions-section">
            <h3>Kolejne ruchy</h3>
            <p>Każde następne słowo musi łączyć się z literami już leżącymi na planszy. Można przedłużać istniejące wyrazy, krzyżować je pod kątem prostym lub dokładać równolegle. Obowiązują trzy reguły:</p>
            <ul>
              <li>wszystkie płytki wyłożone w jednej turze muszą leżeć w jednej ciągłej linii (poziomej albo pionowej) – nie wolno układać słów po skosie ani w dwóch osobnych miejscach planszy naraz;</li>
              <li>każda płytka stykająca się z inną płytką na sąsiednim polu musi tworzyć z nią poprawne słowo, tak jak w krzyżówce;</li>
              <li>po zatwierdzeniu ruchu gra automatycznie dobiera nowe litery z woreczka, dopóki nie będzie pusty.</li>
            </ul>
          </section>

          <section class="instructions-section">
            <h3>Punktacja i pola premiowe</h3>
            <p>Wartość słowa to suma punktów widocznych na płytkach powiększona o premie z planszy:</p>
            <ul>
              <li><strong>2L / 3L</strong> – podwaja lub potraja wartość pojedynczej litery położonej na tym polu;</li>
              <li><strong>2W / 3W</strong> – mnożniki słowne nie łączą się: dla jednego słowa działa tylko najwyższa przykryta premia (2W + 3W = ×3); premie literowe nadal sumują się i mnożą przez premię słowną;</li>
              <li><strong>blank (pusta płytka)</strong> – zastępuje dowolną wybraną literę, ale zawsze ma wartość 0 punktów (także na polach 2L i 3L).</li>
            </ul>
            <p>Każde pole premiowe działa tylko w turze, w której kładziesz na nim płytkę. Jeżeli jednym ruchem utworzysz kilka słów naraz, punkty naliczają się za każde z nich.</p>
          </section>

          <section class="instructions-section">
            <h3>Słownik i pasowanie</h3>
            <p>Po kliknięciu <strong>Zagraj</strong> gra sprawdza ułożone słowa w aktualnym słowniku. Słowa spoza słownika wymagają ręcznego potwierdzenia, a w trybie lokalnym także akceptacji kolejnego gracza. W trybie online ruch jest sprawdzany po stronie gry; nie ma anonimowego głosowania nad słowami. Odrzucony ruch można poprawić lub cofnąć bez utraty kolejki. Możesz też kliknąć <strong>Wymień</strong>, zaznaczyć do wymiany maksymalnie tyle płytek, ile wynosi mniejsza z liczby płytek w woreczku i na stojaku, a następnie potwierdzić. Wymiana kończy turę; nie można jej wykonać, gdy woreczek jest pusty lub płytki są już wyłożone na planszy.</p>
          </section>

          <section class="instructions-section">
            <h3>Koniec gry</h3>
            <p>Partia natychmiast kończy się, gdy woreczek jest pusty i jeden z graczy wyłożył wszystkie swoje płytki, albo po limicie kolejnych tur bez punktów: każdy gracz wykonuje dwie takie tury z rzędu. Na koniec każdy traci punkty za wartość pozostałych mu płytek; blank bez przypisanej wartości nie odejmuje punktów. Jeśli gracz zakończył przez wyłożenie wszystkich płytek, otrzymuje dodatkowo średnią z pozostałych punktów rywali, zaokrągloną matematycznie do najbliższej liczby całkowitej. Przy zakończeniu turami bez punktów bonus za wyjście nie jest przyznawany.</p>
          </section>

          <section class="instructions-section">
            <h3>Sterowanie</h3>
            <ul>
              <li><strong>Układanie liter</strong> – kliknij pole na planszy, żeby ustawić kursor (ponowne kliknięcie zmienia kierunek: poziomo/pionowo), a potem wybieraj litery ze stojaka lub wpisuj je z klawiatury. Płytki możesz też przeciągać bezpośrednio na planszę.</li>
              <li><strong>Blanki</strong> – po położeniu wybierz jedną z 32 polskich liter. Blank ma 0 pkt także na premii literowej, ale aktywuje premię słowną; anulowanie wyboru oddaje go na stojak.</li>
              <li><strong>Cofnij</strong> – zwraca płytki z bieżącej tury na stojak i przywraca kursor na pole startowe.</li>
              <li><strong>Mieszaj</strong> – miesza kolejność płytek na stojaku.</li>
              <li><strong>Wymień</strong> – wybierz płytki do wymiany z woreczkiem i potwierdź; wymiana kończy turę.</li>
              <li><strong>Podpowiedź w PvP</strong> – w pokojach online jest opcją domyślnie wyłączoną i może ją włączyć host. Podpowiedzi działają bez uwzględniania blanków: pierwsze kliknięcie pokazuje proponowane słowo na planszy i zmienia przycisk w <strong>Zatwierdź</strong>, a drugie układa i zatwierdza ruch.</li>
            </ul>
          </section>
        </div>
      </div>
    </dialog>
  `
}

function renderLobby(openNewGame = false): void {
  const activeSave = readGameSave()
  const dialogWasOpen = appRoot.querySelector<HTMLDialogElement>('[data-new-game-dialog]')?.open
  const darkTheme = isDarkTheme()
  appRoot.classList.add('lobby-app')
  applyTheme()
  appRoot.innerHTML = `
    <header class="lobby-header">
      <div>
        <p class="lobby-eyebrow">Polska gra słowna</p>
        <h1>Literomania</h1>
      </div>
      <div class="lobby-header-actions">
        <button type="button" class="button button-help" data-action="help" aria-label="Zasady gry" title="Zasady gry">Zasady</button>
        <button type="button" class="button button-theme" data-action="theme-toggle" aria-label="Przełącz na tryb ${darkTheme ? 'jasny' : 'ciemny'}" aria-pressed="${darkTheme}">${darkTheme ? '☀' : '☾'}</button>
      </div>
    </header>

    <main class="lobby-content">
      <button type="button" class="button button-primary lobby-new-game" data-action="open-new-game">Nowa gra</button>
      <section class="lobby-section" aria-labelledby="active-games-title">
        <div class="lobby-section-heading">
          <h2 id="active-games-title">Aktywne partie</h2>
        </div>
        <ul class="active-game-list">
          ${activeSave ? `
            <li class="active-game-card">
              <div class="active-game-details">
                <span class="active-game-mode">${activeSave.gameMode === 'solo' ? 'Solo vs Bot' : `Gra lokalna · ${activeSave.gameState.players.length} graczy`}</span>
                <span class="active-game-summary">${activeSave.gameState.status === 'finished'
                  ? 'Partia zakończona'
                  : `Tura ${activeSave.gameState.turn} · ruch: ${escapeHtml(activeSave.gameState.players[activeSave.gameState.currentPlayerIndex]?.name ?? 'gracza')}`}</span>
                <span class="active-game-scores">${activeSave.gameState.players.map((player) =>
                  `${escapeHtml(player.name)} ${player.score}`,
                ).join(' · ')}</span>
              </div>
              <div class="active-game-actions">
                <button type="button" class="button button-primary" data-action="resume-game">${activeSave.gameState.status === 'finished' ? 'Zobacz' : 'Wznów'}</button>
                <button type="button" class="button" data-action="discard-game">${activeSave.gameState.status === 'finished' ? 'Usuń' : 'Porzuć'}</button>
              </div>
            </li>
          ` : ''}
          ${activeOnlineRoomInfo ? `
            <li class="active-game-card">
              <div class="active-game-details">
                <span class="active-game-mode">Pokój prywatny · ${formatRoomCode(activeOnlineRoomInfo.code)}</span>
                <span class="active-game-summary">Wróć do aktywnego pokoju online</span>
              </div>
              <div class="active-game-actions">
                <button type="button" class="button button-primary" data-action="resume-online" ${onlineBusy ? 'disabled' : ''}>Wznów</button>
              </div>
            </li>
          ` : ''}
          ${!activeSave && !activeOnlineRoomInfo ? '<li class="lobby-empty">Nie masz teraz aktywnej gry.</li>' : ''}
        </ul>
      </section>
      ${onlineError ? `<p class="online-error" role="alert">${escapeHtml(onlineError)}</p>` : ''}
      ${onlineStatus ? `<p class="online-status" role="status">${escapeHtml(onlineStatus)}</p>` : ''}

      <section class="lobby-section history-section" aria-labelledby="game-history-title">
        <div class="lobby-section-heading">
          <h2 id="game-history-title">Historia partii</h2>
        </div>
        <div class="history-placeholder">
          <span class="history-placeholder-badge">Wkrótce</span>
          <p>Rozegrane partie pojawią się tutaj.</p>
        </div>
      </section>
    </main>

    <dialog class="new-game-dialog" data-new-game-dialog role="dialog" aria-modal="true" aria-labelledby="new-game-title">
      <div class="new-game-content">
        <header class="new-game-header">
          <h2 id="new-game-title">Nowa gra</h2>
          <button type="button" class="button button-close" data-action="close-new-game" aria-label="Zamknij">×</button>
        </header>
        <div class="new-game-setting" role="group" aria-labelledby="new-game-mode-label">
          <span id="new-game-mode-label" class="new-game-setting-label">Wybierz tryb gry</span>
          <div class="new-game-options">
            <button type="button" class="new-game-option${newGameMode === 'solo' ? ' is-selected' : ''}" data-action="select-new-game-mode" data-mode="solo" aria-pressed="${newGameMode === 'solo'}">
              <strong>Solo vs Bot</strong>
              <span>z komputerem</span>
            </button>
            <button type="button" class="new-game-option${newGameMode === 'two-player' ? ' is-selected' : ''}" data-action="select-new-game-mode" data-mode="two-player" aria-pressed="${newGameMode === 'two-player'}">
              <strong>Gra lokalna</strong>
              <span>2–4 graczy</span>
            </button>
            <button type="button" class="new-game-option${newGameMode === 'private-room' ? ' is-selected' : ''}" data-action="select-new-game-mode" data-mode="private-room" aria-pressed="${newGameMode === 'private-room'}">
              <strong>Pokój prywatny</strong>
              <span>graj online</span>
            </button>
          </div>
        </div>
        <div class="new-game-panels">
          <label class="new-game-setting new-game-panel" for="new-game-difficulty" aria-hidden="${newGameMode !== 'solo'}">
            <span class="new-game-setting-label">Poziom trudności bota</span>
            <select id="new-game-difficulty" class="button new-game-select" data-action="new-game-difficulty" ${newGameMode !== 'solo' ? 'disabled' : ''}>
              ${BOT_DIFFICULTIES.map((difficulty) =>
                `<option value="${difficulty}"${newGameDifficulty === difficulty ? ' selected' : ''}>${difficulty}</option>`,
              ).join('')}
            </select>
          </label>
          <div class="new-game-setting new-game-panel" role="group" aria-labelledby="new-game-player-count-label" aria-hidden="${newGameMode !== 'two-player'}">
            <span id="new-game-player-count-label" class="new-game-setting-label">Liczba graczy</span>
            <div class="player-count-options">
              ${[2, 3, 4].map((count) => `<button type="button" class="player-count-option${newGamePlayerCount === count ? ' is-selected' : ''}" data-action="select-player-count" data-count="${count}" aria-pressed="${newGamePlayerCount === count}" ${newGameMode !== 'two-player' ? 'disabled' : ''}>${count}</button>`).join('')}
            </div>
          </div>
          <div class="private-room-panel new-game-panel" aria-hidden="${newGameMode !== 'private-room'}">
            <div class="private-room-tabs" role="group" aria-label="Akcja dla pokoju prywatnego">
              <button type="button" class="button${privateRoomAction === 'create' ? ' is-selected' : ''}" data-action="private-room-action" data-value="create" aria-pressed="${privateRoomAction === 'create'}">Stwórz pokój</button>
              <button type="button" class="button${privateRoomAction === 'join' ? ' is-selected' : ''}" data-action="private-room-action" data-value="join" aria-pressed="${privateRoomAction === 'join'}">Dołącz</button>
            </div>
            <label class="online-field">
              <span>Twój nick</span>
              <input class="button online-input" type="text" maxlength="20" autocomplete="nickname" data-online-input="name" value="${escapeHtml(privatePlayerName)}" placeholder="Wpisz nick">
            </label>
            ${privateRoomAction === 'create' ? `
              <div class="online-field">
                <span>Maksymalna liczba graczy</span>
                <div class="player-count-options">
                  ${[2, 3, 4].map((count) => `<button type="button" class="player-count-option${privateMaxPlayers === count ? ' is-selected' : ''}" data-action="private-max-players" data-count="${count}" aria-pressed="${privateMaxPlayers === count}">${count}</button>`).join('')}
                </div>
              </div>
              <label class="online-toggle">
                <input type="checkbox" data-online-input="hints" ${privateHintsEnabled ? 'checked' : ''}>
                <span>Podpowiedzi</span>
                <strong>${privateHintsEnabled ? 'Wł.' : 'Wył.'}</strong>
              </label>
            ` : `
              <label class="online-field">
                <span>Kod pokoju</span>
                <input class="button online-input online-code-input" type="text" maxlength="8" inputmode="numeric" autocomplete="one-time-code" data-online-input="code" value="${escapeHtml(privateRoomCode)}" placeholder="123 456">
              </label>
            `}
            ${privateRoomError ? `<p class="online-error" role="alert">${escapeHtml(privateRoomError)}</p>` : ''}
            ${!isOnlineConfigured() ? '<p class="online-error" role="status">Pokoje online nie są skonfigurowane.</p>' : ''}
            <button type="button" class="button button-primary new-game-start" data-action="${privateRoomAction === 'create' ? 'create-private-room' : 'join-private-room'}" ${privateRoomBusy || !isOnlineConfigured() ? 'disabled' : ''}>${privateRoomBusy ? 'Łączenie…' : privateRoomAction === 'create' ? 'Stwórz pokój' : 'Dołącz do pokoju'}</button>
          </div>
        </div>
        ${newGameMode !== 'private-room' ? '<button type="button" class="button button-primary new-game-start" data-action="start-configured-game">Rozpocznij grę</button>' : ''}
      </div>
    </dialog>
    ${renderInstructionsDialog()}
  `
  if (openNewGame || dialogWasOpen) {
    appRoot.querySelector<HTMLDialogElement>('[data-new-game-dialog]')?.showModal()
  }
}

function renderRoomLobby(): void {
  if (!onlineRoom) {
    currentView = 'lobby'
    renderLobby()
    return
  }
  const { room, players } = onlineRoom.snapshot
  const isHost = room.host_id === onlineRoom.userId
  const colorNames = ['Niebieski', 'Czerwony', 'Zielony', 'Żółty']
  appRoot.classList.add('lobby-app')
  applyTheme()
  appRoot.innerHTML = `
    <header class="lobby-header">
      <div>
        <p class="lobby-eyebrow">Poczekalnia</p>
        <h1>Pokój prywatny</h1>
      </div>
      <button type="button" class="button" data-action="show-lobby">Ekran startowy</button>
    </header>
    <main class="lobby-content room-lobby-content">
      <section class="lobby-section room-code-card">
        <span class="lobby-eyebrow">Kod dołączania</span>
        <strong class="room-code">${formatRoomCode(room.code)}</strong>
        <button type="button" class="button" data-action="copy-room-code">Kopiuj kod</button>
      </section>
      <section class="lobby-section">
        <div class="lobby-section-heading"><h2>Gracze (${players.length}/${room.max_players})</h2></div>
        <ul class="room-player-list">
          ${players.map((player) => `
            <li class="room-player player-${player.seat_index + 1}">
              <span class="room-player-color" aria-label="${colorNames[player.seat_index] ?? 'Gracz'}"></span>
              <strong>${escapeHtml(player.name)}</strong>
              ${player.user_id === room.host_id ? '<span class="room-host-badge">Host</span>' : ''}
              <span class="room-player-seat">Gracz ${player.seat_index + 1}</span>
            </li>
          `).join('')}
        </ul>
      </section>
      ${isHost ? `
        <section class="lobby-section room-settings">
          <div class="lobby-section-heading"><h2>Ustawienia pokoju</h2></div>
          <label class="online-field">
            <span>Maksymalna liczba graczy</span>
            <select class="button online-input" data-action="room-max-players">
              ${[2, 3, 4].map((count) => `<option value="${count}"${room.max_players === count ? ' selected' : ''}>${count}</option>`).join('')}
            </select>
          </label>
          <label class="online-toggle">
            <input type="checkbox" data-action="room-hints" ${room.hints_enabled ? 'checked' : ''}>
            <span>Podpowiedzi</span>
            <strong>${room.hints_enabled ? 'Wł.' : 'Wył.'}</strong>
          </label>
        </section>
      ` : ''}
      ${onlineError ? `<p class="online-error" role="alert">${escapeHtml(onlineError)}</p>` : ''}
      ${onlineStatus ? `<p class="online-status" role="status">${escapeHtml(onlineStatus)}</p>` : ''}
      <div class="room-lobby-actions">
        ${isHost ? `<button type="button" class="button button-primary" data-action="start-online-game" ${players.length < 2 || onlineBusy ? 'disabled' : ''}>Rozpocznij grę</button>` : '<p class="preview-hint">Oczekiwanie na rozpoczęcie gry przez hosta…</p>'}
        ${isHost ? `<button type="button" class="button" data-action="close-online-room" ${onlineBusy ? 'disabled' : ''}>Zamknij pokój</button>` : ''}
        <button type="button" class="button" data-action="leave-online-room" ${onlineBusy ? 'disabled' : ''}>Wyjdź z pokoju</button>
      </div>
    </main>
  `
}

function renderEndedOnlineRoom(): void {
  if (!onlineRoom) {
    currentView = 'lobby'
    renderLobby()
    return
  }
  const message = onlineRoom.snapshot.room.status === 'closed'
    ? 'Host zamknął pokój.'
    : 'Pokój został zamknięty z powodu braku aktywności.'
  appRoot.classList.add('lobby-app')
  applyTheme()
  appRoot.innerHTML = `
    <header class="lobby-header">
      <div>
        <p class="lobby-eyebrow">Pokój prywatny</p>
        <h1>Pokój zamknięty</h1>
      </div>
    </header>
    <main class="lobby-content">
      <section class="lobby-section" role="status">
        <p>${message}</p>
        <button type="button" class="button button-primary" data-action="show-lobby">Wróć do ekranu startowego</button>
      </section>
    </main>
  `
}

function render(autoPanTarget?: Pick<BoardCursor, 'row' | 'col'>): void {
  if (currentView === 'room-lobby') {
    renderRoomLobby()
    return
  }
  if (currentView === 'room-ended') {
    renderEndedOnlineRoom()
    return
  }
  if (currentView === 'lobby') {
    renderLobby()
    return
  }
  appRoot.classList.remove('lobby-app')
  const previousViewport = appRoot.querySelector<HTMLElement>('[data-board-viewport]')
  const previousScroll = previousViewport
    ? { left: previousViewport.scrollLeft, top: previousViewport.scrollTop }
    : null
  const player = getRackPlayer()
  const analysis = gameState.status === 'playing' ? getDraftAnalysis() : null
  const geometryAnalysis = gameState.status === 'playing' ? getDraftAnalysis(false) : null
  const canPlay = geometryAnalysis?.ok === true
  const isPlaying = gameState.status === 'playing'
  const isOnline = isOnlineGame()
  const onlineTurn = !isOnline || isOnlinePlayerTurn()
  const canReorderRack = isPlaying && !onlineBusy &&
    (isOnline || (!isBotTurn() && !botThinking && !handoffPending))
  const localHandoff = handoffPending && !isOnline
  const canAct = isPlaying && !isBotTurn() && !botThinking && !handoffPending &&
    onlineTurn && !onlineBusy
  const exchangeLimit = Math.min(
    gameState.bag.length,
    player.rack.filter((tile) => tile !== null).length,
  )
  const darkTheme = isDarkTheme()

  applyTheme()
  appRoot.innerHTML = `
    <header class="topbar">
      <div class="toolbar-row">
        <button type="button" class="button button-back" data-action="show-lobby" aria-label="Powrót do ekranu startowego" title="Ekran startowy">←</button>
        <div class="topbar-actions">
          <button type="button" class="button button-help" data-action="help" aria-label="Instrukcja" title="Instrukcja">?</button>
          <button type="button" class="button button-theme" data-action="theme-toggle" aria-label="Przełącz na tryb ${darkTheme ? 'jasny' : 'ciemny'}" aria-pressed="${darkTheme}">${darkTheme ? '☀' : '☾'}</button>
          <button type="button" class="button button-new" data-action="new-game">Nowa gra</button>
          ${isOnline && onlineRoom?.snapshot.room.status === 'playing' && onlineRoom.snapshot.room.host_id === onlineRoom.userId
            ? `<button type="button" class="button" data-action="close-online-room" ${onlineBusy ? 'disabled' : ''}>Zamknij pokój</button>`
            : ''}
        </div>
      </div>
      <div class="score-row" aria-label="Wyniki graczy">
        ${gameState.players.map((scorePlayer, index) => `<div class="player-score player-${index + 1}${isPlaying && gameState.currentPlayerIndex === index ? ' player-active' : ''}">
          <span class="player-name">${escapeHtml(scorePlayer.name)}</span><strong>${scorePlayer.score}</strong>
        </div>`).join('')}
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
        <div class="move-preview" aria-live="polite">${isOnline && onlineError
          ? `<p class="preview-error" role="status">${escapeHtml(onlineError)}</p>`
          : isOnline && !onlineTurn
            ? `<p class="preview-hint online-turn-status" role="status">Tura gracza ${escapeHtml(getCurrentPlayer().name)}…</p>`
            : localHandoff
          ? '<p class="preview-hint">Przekazanie telefonu — ruch jest zablokowany.</p>'
          : renderPreview(analysis)}</div>
        ${renderOnlineLastAction(gameState.lastAction)}
        <div class="move-meta">
          <span class="dictionary-status" role="status">${escapeHtml(dictionaryStatus)}</span>
          <span class="bag-info" aria-label="Płytek w woreczku">Woreczek: ${gameState.bag.length}</span>
        </div>
      </div>

      <section class="play-panel" aria-label="Stojak i ruch">
        ${isOnline && gameState.turn === 1
          ? `<p class="online-status" role="status">${escapeHtml(`Wylosowano pierwszego gracza: ${gameState.startingPlayerName ?? gameState.players[gameState.currentPlayerIndex]?.name ?? 'Gracz'}`)}</p>`
          : ''}
        ${localHandoff
          ? `<div class="handoff-panel handoff-player-${gameState.currentPlayerIndex + 1}"><p class="handoff-last-move">${escapeHtml(handoffMessage)}</p><strong>Podaj telefon: ${escapeHtml(player.name)}</strong><button type="button" class="button button-primary" data-action="show-rack">Pokaż litery</button></div>`
          : `<div class="rack-grid${gameState.players.length <= 2 ? ' rack-grid-double' : ''}" aria-label="Stojak gracza ${escapeHtml(player.name)}">${renderRack()}</div>`}
      </section>
      <footer class="action-grid" ${localHandoff ? 'aria-hidden="true"' : ''}>
        ${localHandoff ? '' : `
        ${exchangeMode ? `
          <div class="exchange-panel">
            <p>Możesz wymienić maksymalnie ${exchangeLimit} płytek. Zaznaczono: ${exchangeIndexes.length}.</p>
            <div class="action-row exchange-actions">
              <button type="button" class="button button-primary" data-action="exchange-confirm" ${exchangeIndexes.length > 0 ? '' : 'disabled'}>Potwierdź wymianę</button>
              <button type="button" class="button" data-action="exchange-cancel">Anuluj</button>
            </div>
          </div>
        ` : `
          <div class="action-row action-row-primary">
            <button type="button" class="button" data-action="undo" ${canAct && (draftPlacements.length > 0 || hintProposal !== null) ? '' : 'disabled'}>Cofnij</button>
            <button type="button" class="button button-primary" data-action="play" ${canPlay && canAct ? '' : 'disabled'}>Zagraj</button>
          </div>
          <div class="action-row action-row-secondary">
            <button type="button" class="button button-pass" data-action="pass" ${canAct ? '' : 'disabled'}>Pomiń turę</button>
            ${isOnline && !onlineRoom?.snapshot.room.hints_enabled ? '' : `<button type="button" class="button" data-action="hint" ${canAct && !hintBusy ? '' : 'disabled'}>${hintProposal ? 'Zatwierdź' : 'Podpowiedź'}</button>`}
            <button type="button" class="button" data-action="shuffle" ${canReorderRack ? '' : 'disabled'}>Mieszaj</button>
            <button type="button" class="button" data-action="exchange" ${canAct && gameState.bag.length > 0 && draftPlacements.length === 0 ? '' : 'disabled'}>Wymień</button>
          </div>
        `}
        `}
      </footer>
    </main>
    ${renderMoveApproval()}
    ${renderBlankPicker()}
    ${renderInstructionsDialog()}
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
  if (pendingMoveApproval) {
    const dialog = appRoot.querySelector<HTMLDialogElement>('[data-approval-dialog]')
    if (dialog && !dialog.open) dialog.showModal()
  }
  if (blankPickerTileId) {
    const dialog = appRoot.querySelector<HTMLDialogElement>('[data-blank-picker]')
    if (dialog && !dialog.open) dialog.showModal()
  }
}

function renderMoveApproval(): string {
  if (!pendingMoveApproval) return ''

  const { mainWord, crossWords, step, proposal } = pendingMoveApproval
  const opponentIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length
  const activePlayer = getCurrentPlayer()
  const opponent = gameState.players[opponentIndex]
  const words = [mainWord, ...crossWords].filter((word): word is string => word !== null)
  const prompt = step === 'main'
    ? `${activePlayer.name}: czy na pewno chcesz uznać słowo ${mainWord}?`
    : step === 'cross'
      ? `${activePlayer.name}: czy na pewno chcesz uznać słowa ${crossWords.join(', ')}?`
      : `${opponent?.name ?? 'Drugi gracz'}: czy akceptujesz słowo/słowa ${words.join(', ')}?`
  const confirmLabel = step === 'opponent' ? 'Akceptuj' : 'Tak, uznaj'
  const previewWords = proposal.words
    .map(({ word, score }) => `<span class="approval-word">${escapeHtml(word)} <strong>+${score}</strong></span>`)
    .join('')

  return `
    <dialog class="approval-dialog" data-approval-dialog aria-labelledby="approval-title">
      <div class="approval-content">
        <h2 id="approval-title">Potwierdzenie słów</h2>
        <p>${escapeHtml(prompt)}</p>
        <div class="approval-preview" aria-label="Podgląd słów i punktacji">${previewWords}</div>
        <p class="approval-board-hint">Podgląd ułożenia płytek znajduje się na planszy za tym oknem.</p>
        <div class="approval-actions">
          <button type="button" class="button button-primary" data-action="approve-move">${confirmLabel}</button>
          <button type="button" class="button" data-action="reject-move">Odrzuć</button>
        </div>
      </div>
    </dialog>
  `
}

function renderBlankPicker(): string {
  if (!blankPickerTileId) return ''
  const assignedLetter = draftPlacements.find(
    (placement) => placement.tileId === blankPickerTileId,
  )?.assignedLetter
  return `
    <dialog class="blank-picker-dialog" data-blank-picker aria-labelledby="blank-picker-title">
      <div class="blank-picker-content">
        <h2 id="blank-picker-title">Wybierz literę dla blanka</h2>
        <p>Blank ma 0 punktów i zastąpi wybraną literę.</p>
        <div class="letter-choice-grid" role="group" aria-label="Wybór litery">
          ${POLISH_ALPHABET.map((letter) => `
            <button type="button" class="letter-choice${assignedLetter === letter ? ' is-selected' : ''}" data-blank-letter="${letter}" aria-pressed="${assignedLetter === letter}">${letter}</button>
          `).join('')}
        </div>
        <button type="button" class="button blank-picker-cancel" data-blank-cancel>Anuluj i oddaj blank</button>
      </div>
    </dialog>
  `
}

function commitProposedMove(proposal: MoveProposal): void {
  if (!dictionary) {
    validationStatus = 'Nie można zweryfikować słownika — ruch nie został zatwierdzony.'
    render()
    return
  }

  const activePlayerName = getCurrentPlayer().name
  lastMove = makeLastMove(proposal, getCurrentPlayer().id)
  const nextState = commitMove(gameState, proposal)
  if (isOnlineGame()) {
    clearHint()
    pendingMoveApproval = null
    validationStatus = ''
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    boardCursorState = resetBoardCursorState()
    blankPickerTileId = null
    botStatus = ''
    void commitOnlineState(nextState)
    return
  }
  gameState = nextState
  startLocalHandoff(`${activePlayerName} ułożył(a): ${proposal.words.map(({ word }) => word).join(', ')} (+${proposal.totalScore} pkt).`)
  clearHint()
  pendingMoveApproval = null
  validationStatus = ''
  draftPlacements = []
  draftStartCursor = null
  selectedTileId = null
  boardCursorState = resetBoardCursorState()
  blankPickerTileId = null
  botStatus = ''
  persistGameState()
  render()
  runBotTurn()
}

function beginMoveApproval(proposal: MoveProposal): void {
  if (!dictionary) {
    validationStatus = 'Nie można zweryfikować słownika — ruch nie został zatwierdzony.'
    render()
    return
  }

  const { mainWord, crossWords } = findUnknownMoveWords(proposal, dictionary)
  if (isOnlineGame() && (mainWord || crossWords.length > 0)) {
    const unknownWords = [mainWord, ...crossWords]
      .filter((word): word is string => word !== null)
      .join(', ')
    validationStatus = `Słowa spoza słownika: ${unknownWords}. Zagranie nie zostało zapisane.`
    render()
    return
  }
  if (!mainWord && crossWords.length === 0) {
    commitProposedMove(proposal)
    return
  }

  pendingMoveApproval = {
    proposal,
    mainWord,
    crossWords,
    step: mainWord ? 'main' : 'cross',
  }
  validationStatus = ''
  render()
}

function approvePendingMove(): void {
  const pending = pendingMoveApproval
  if (!pending) return

  const nextStep = getNextMoveApprovalStep(
    pending.step,
    pending.crossWords.length > 0,
    gameMode === 'two-player',
  )
  if (nextStep) {
    pendingMoveApproval = { ...pending, step: nextStep }
    render()
    return
  }
  commitProposedMove(pending.proposal)
}

function rejectPendingMove(): void {
  const pending = pendingMoveApproval
  if (!pending) return

  if (pending.step === 'opponent') {
    const opponentIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length
    const opponent = gameState.players[opponentIndex]
    const words = [pending.mainWord, ...pending.crossWords]
      .filter((word): word is string => word !== null)
      .join(', ')
    validationStatus = `${opponent?.name ?? 'Drugi gracz'} odrzucił słowo/słowa: ${words}.`
  } else {
    validationStatus = 'Ruch anulowany. Możesz poprawić lub cofnąć ułożone płytki.'
  }
  pendingMoveApproval = null
  render()
}

function rebuildDictionary(): void {
  dictionary = extendedDictionary
    ? createValidationDictionary(
        extendedDictionary,
        profanityDictionary ?? new Set<string>(),
      )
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
    dictionaryStatus = extendedDictionary
      ? profanityDictionary
        ? 'Słownik aktywny'
        : 'Ładowanie słownika wulgaryzmów'
      : 'Ładowanie słownika rozszerzonego'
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
  try {
    const response = await fetch('/dictionary-extended.txt')
    if (!response.ok) {
      throw new Error(`Odpowiedź HTTP ${response.status}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === 0) {
      throw new Error('Plik słownika rozszerzonego jest pusty.')
    }
    extendedDictionary = createUtf8ByteDictionary(bytes)
    rebuildDictionary()
    dictionaryStatus = profanityDictionary
      ? 'Słownik aktywny'
      : 'Ładowanie słownika wulgaryzmów'
  } catch (error) {
    extendedDictionary = null
    rebuildDictionary()
    dictionaryStatus = 'Walidacja wyłączona'
    console.error('Nie udało się załadować /dictionary-extended.txt.', error)
  }
  render()
}

async function loadProfanityDictionary(): Promise<void> {
  if (profanityDictionary) return

  dictionaryStatus = 'Ładowanie słownika wulgaryzmów'
  render()
  try {
    const response = await fetch('/dictionary-profanity.txt')
    if (!response.ok) {
      throw new Error(`Odpowiedź HTTP ${response.status}`)
    }
    const parsed = parseDictionary(await response.text())
    profanityDictionary = parsed
    rebuildDictionary()
    dictionaryStatus = extendedDictionary
      ? 'Słownik aktywny'
      : commonDictionary
        ? 'Ładowanie słownika rozszerzonego'
        : 'Walidacja wyłączona'
  } catch (error) {
    rebuildDictionary()
    dictionaryStatus = extendedDictionary
      ? 'Używany słownik rozszerzony'
      : 'Walidacja wyłączona'
    console.error('Nie udało się załadować /dictionary-profanity.txt.', error)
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
    void findBotMoveWithoutBlanks(turnState, {
      dictionary: commonDictionary ?? new Set<string>(),
      strategy: 'casual',
      difficulty: botDifficulty,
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
      if (result.kind === 'move') {
        lastMove = makeLastMove(result.proposal, getCurrentPlayer().id)
      }
      gameState = result.kind === 'move'
        ? commitMove(gameState, result.proposal)
        : passTurn(gameState)
      clearHint()
      botStatus = result.kind === 'pass'
        ? 'Bot nie znalazł legalnego ruchu i spasował.'
        : `Bot zagrał: ${result.proposal.words.map(({ word }) => word).join(', ')} (+${result.proposal.totalScore} pkt)`
      botThinking = false
      draftPlacements = []
      draftStartCursor = null
      selectedTileId = null
      boardCursorState = resetBoardCursorState()
      blankPickerTileId = null
      botTurnRequestId += 1
      persistGameState()
      render()
    }).catch((error: unknown) => {
      console.error('Bot nie mógł wykonać ruchu; zamiast tego wykona pas.', error)
      if (requestId !== botTurnRequestId || gameState !== turnState) return
      gameState = passTurn(gameState)
      clearHint()
      botStatus = 'Wystąpił błąd bota — wykonano pas.'
      botThinking = false
      draftPlacements = []
      draftStartCursor = null
      selectedTileId = null
      boardCursorState = resetBoardCursorState()
      blankPickerTileId = null
      botTurnRequestId += 1
      persistGameState()
      render()
    })
  }, 0)
}

async function showHint(): Promise<void> {
  if (
    hintBusy ||
    isBotTurn() ||
    botThinking ||
    gameState.status !== 'playing' ||
    (isOnlineGame() && (!isOnlinePlayerTurn() || !onlineRoom?.snapshot.room.hints_enabled))
  ) return
  clearHint()
  const requestId = hintRequestId
  if (draftPlacements.length > 0) {
    hintStatus = 'Cofnij najpierw ułożone płytki, aby zobaczyć podpowiedź.'
    render()
    return
  }
  if (!commonDictionary) {
    hintStatus = 'Słownik jest niedostępny — nie można obliczyć podpowiedzi.'
    render()
    return
  }

  const turnState = gameState
  const activeDictionary = commonDictionary
  hintBusy = true
  hintStatus = 'Szukam podpowiedzi…'
  render()

  try {
    const result = await findBotMoveWithoutBlanks(turnState, {
      dictionary: activeDictionary,
      difficulty: 'Mistrz',
      bestScoreOnly: true,
    })
    if (requestId !== hintRequestId || gameState !== turnState) return
    hintBusy = false
    if (result.kind === 'move') {
      hintProposal = result.proposal
      const words = result.proposal.words.map(({ word }) => word).join(', ')
      hintStatus = `Podpowiedź: ${words} (+${result.proposal.totalScore} pkt). Kliknij „Zatwierdź”, aby zagrać.`
    } else {
      hintStatus = getNoHintMoveMessage(gameState.bag.length)
      hintError = true
    }
    render()
  } catch (error) {
    if (requestId !== hintRequestId || gameState !== turnState) return
    console.error('Nie udało się obliczyć podpowiedzi.', error)
    hintBusy = false
    hintStatus = 'Nie udało się obliczyć podpowiedzi.'
    render()
  }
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
  clearHint()
  validationStatus = ''
  const rackPlayerIndex = isOnlineGame() && onlineRoom
    ? onlineRoom.seatIndex
    : gameState.currentPlayerIndex
  gameState = {
    ...gameState,
    players: gameState.players.map((player, index) =>
      index === rackPlayerIndex ? { ...player, rack } : player,
    ),
  }
  if (!isOnlineGame()) persistGameState()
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
  if (existingIndex < 0 && draftPlacements.length === 0) {
    draftStartCursor = boardCursorState.cursor
      ? { ...boardCursorState.cursor }
      : { row, col, direction: boardCursorState.preferredDirection }
  }
  clearHint()
  validationStatus = ''
  const rackTile = getCurrentPlayer().rack.find((tile) => tile?.id === tileId)
  if (!rackTile) throw new Error(`Brak płytki ${tileId} na stojaku.`)
  const placement = {
    row,
    col,
    tileId,
    assignedLetter: rackTile.isBlank
      ? draftPlacements[existingIndex]?.assignedLetter ?? null
      : null,
  }
  draftPlacements = existingIndex < 0
    ? [...draftPlacements, placement]
    : draftPlacements.map((existing, index) => index === existingIndex ? placement : existing)
  selectedTileId = null
  if (rackTile.isBlank) blankPickerTileId = tileId
}

function moveDraftToRack(tileId: string, rackIndex: number): void {
  const rack = getCurrentPlayer().rack
  const sourceIndex = rack.findIndex((tile) => tile?.id === tileId)
  if (sourceIndex < 0) throw new Error(`Brak płytki ${tileId} na stojaku.`)
  if (sourceIndex !== rackIndex) {
    updateCurrentRack(swapRackSlots(rack, sourceIndex, rackIndex))
  }
  draftPlacements = removeDraftPlacement(draftPlacements, tileId)
  if (blankPickerTileId === tileId) blankPickerTileId = null
  if (draftPlacements.length === 0) draftStartCursor = null
  clearHint()
  selectedTileId = null
}

function cancelBlankSelection(): void {
  const tileId = blankPickerTileId
  if (!tileId) return
  draftPlacements = removeDraftPlacement(draftPlacements, tileId)
  blankPickerTileId = null
  if (draftPlacements.length === 0) draftStartCursor = null
  selectedTileId = null
  clearHint()
  validationStatus = ''
  render()
}

function undoAutoPlacement(): boolean {
  const cursor = boardCursorState.cursor
  if (
    !cursor ||
    draftPlacements.length === 0 ||
    isBotTurn() ||
    botThinking ||
    onlineBusy ||
    (isOnlineGame() && !isOnlinePlayerTurn())
  ) {
    return false
  }

  const rowStep = cursor.direction === 'down' ? 1 : 0
  const colStep = cursor.direction === 'right' ? 1 : 0
  let row = cursor.row
  let col = cursor.col
  const cursorHasDraft = draftPlacements.some(
    (placement) => placement.row === row && placement.col === col,
  )
  if (!cursorHasDraft) {
    row -= rowStep
    col -= colStep
  }

  while (row >= 0 && col >= 0) {
    const draftIndex = draftPlacements.findIndex(
      (placement) => placement.row === row && placement.col === col,
    )
    if (draftIndex >= 0) {
      const removedPlacement = draftPlacements[draftIndex]
      if (!removedPlacement) return false
      draftPlacements = removeDraftPlacement(draftPlacements, removedPlacement.tileId)
      if (removedPlacement.tileId === blankPickerTileId) blankPickerTileId = null
      updateBoardCursor({ row, col, direction: cursor.direction })
      if (draftPlacements.length === 0) draftStartCursor = null
      selectedTileId = null
      clearHint()
      render({ row, col })
      return true
    }

    row -= rowStep
    col -= colStep
  }

  return false
}

function updateDropHighlight(target: HTMLElement | null): void {
  appRoot.querySelector('.drop-target')?.classList.remove('drop-target')
  if (!target) return
  const cell = target.closest<HTMLElement>('.board-cell')
  const slot = target.closest<HTMLElement>('.rack-slot')
  if (cell?.dataset.cellRow !== undefined && cell.dataset.cellCol !== undefined) {
    const row = Number(cell.dataset.cellRow)
    const col = Number(cell.dataset.cellCol)
    if (gameState.board[row][col].tile === null) {
      cell.classList.add('drop-target')
    }
  } else if (slot?.dataset.rackIndex !== undefined) {
    slot.classList.add('drop-target')
  }
}

function reorderRackTile(tileId: string, targetIndex: number): void {
  const rack = getRackPlayer().rack
  const sourceIndex = rack.findIndex((tile) => tile?.id === tileId)
  if (sourceIndex < 0 || sourceIndex === targetIndex) return
  updateCurrentRack(swapRackSlots(rack, sourceIndex, targetIndex))
}

function completeDrop(event: PointerEvent, source: DragSource): void {
  const target = document.elementFromPoint(event.clientX, event.clientY)
  const cell = target?.closest<HTMLElement>('.board-cell')
  const slot = target?.closest<HTMLElement>('.rack-slot')

  if (cell?.dataset.cellRow !== undefined && cell.dataset.cellCol !== undefined) {
    const row = Number(cell.dataset.cellRow)
    const col = Number(cell.dataset.cellCol)
    if (gameState.board[row][col].tile !== null) return
    const targetDraftIndex = draftPlacements.findIndex(
      (placement) => placement.row === row && placement.col === col,
    )
    if (targetDraftIndex < 0) {
      placeDraftTile(source.tileId, row, col)
    } else if (source.kind === 'draft') {
      const sourceDraftIndex = draftPlacements.findIndex(
        (placement) => placement.tileId === source.tileId,
      )
      if (sourceDraftIndex < 0 || sourceDraftIndex === targetDraftIndex) return
      const sourceDraft = draftPlacements[sourceDraftIndex]
      const targetDraft = draftPlacements[targetDraftIndex]
      if (!sourceDraft || !targetDraft) return
      draftPlacements = draftPlacements.map((placement, index) =>
        index === sourceDraftIndex
          ? { ...placement, row: targetDraft.row, col: targetDraft.col }
          : index === targetDraftIndex
            ? { ...placement, row: sourceDraft.row, col: sourceDraft.col }
            : placement,
      )
      clearHint()
      selectedTileId = null
    } else {
      const sourceTile = getCurrentPlayer().rack.find((tile) => tile?.id === source.tileId)
      if (!sourceTile) return
      draftPlacements = draftPlacements.map((placement, index) =>
        index === targetDraftIndex
          ? { ...placement, tileId: source.tileId, assignedLetter: null }
          : placement,
      )
      if (sourceTile.isBlank) blankPickerTileId = sourceTile.id
      clearHint()
      selectedTileId = null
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
  if (
    event.button !== 0 ||
    gameState.status === 'finished' ||
    handoffPending ||
    isBotTurn() ||
    botThinking ||
    onlineBusy ||
    exchangeMode
  ) return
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

  const canManipulateRack = !isOnlineGame() || isOnlinePlayerTurn()
  if (canManipulateRack && rackSlot?.dataset.rackIndex !== undefined) {
    const index = Number(rackSlot.dataset.rackIndex)
    const tile = getCurrentPlayer().rack[index]
    if (
      tile &&
      !draftPlacements.some((placement) => placement.tileId === tile.id)
    ) {
      source = { kind: 'rack', tileId: tile.id }
      origin = rackSlot
    }
  } else if (canManipulateRack && boardCell?.dataset.cellRow !== undefined && boardCell.dataset.cellCol !== undefined) {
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

  if (!interaction.dragging) {
    appRoot.setPointerCapture(event.pointerId)
    if (interaction.source?.kind === 'draft') {
      draggingDraftTileId = interaction.source.tileId
      render()
    }
  }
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
    draggingDraftTileId = null
    if (interaction.source) completeDrop(event, interaction.source)
    clearPointerInteraction()
    render()
  }
  pointerInteraction = null
})

appRoot.addEventListener('pointercancel', (event) => {
  boardPointers.delete(event.pointerId)
  if (pinchInteraction?.pointerIds.includes(event.pointerId)) pinchInteraction = null
  const restoreDraftTile = draggingDraftTileId !== null
  draggingDraftTileId = null
  pointerInteraction = null
  clearPointerInteraction()
  if (restoreDraftTile) render()
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    const newGameDialog = appRoot.querySelector<HTMLDialogElement>('[data-new-game-dialog]')
    if (newGameDialog?.open) {
      event.preventDefault()
      newGameDialog.close()
      return
    }
  }
  const target = event.target
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.closest('[data-instructions-dialog]'))
  ) {
    return
  }
  if (event.defaultPrevented) return
  if (currentView !== 'game') return
  if (exchangeMode) return
  if (event.key === 'Backspace') {
    if (undoAutoPlacement()) event.preventDefault()
    return
  }
  if (
    handoffPending ||
    blankPickerTileId !== null ||
    !/^[A-ZĄĆĘŁŃÓŚŹŻ]$/iu.test(event.key) ||
    !boardCursorState.cursor ||
    isBotTurn() ||
    botThinking ||
    onlineBusy ||
    (isOnlineGame() && !isOnlinePlayerTurn()) ||
    gameState.status !== 'playing'
  ) {
    return
  }

  const letter = event.key.toLocaleUpperCase('pl-PL')
  const draftedTileIds = new Set(draftPlacements.map(({ tileId }) => tileId))
  const tile = getCurrentPlayer().rack.find((rackTile) =>
    rackTile &&
    !rackTile.isBlank &&
    rackTile.letter.toLocaleUpperCase('pl-PL') === letter &&
    !draftedTileIds.has(rackTile.id),
  )
  const targetCell = findNextOpenCell(boardCursorState.cursor, true)
  if (!tile || !targetCell) return

  placeDraftTile(tile.id, targetCell.row, targetCell.col)
  const nextCursor = findNextOpenCell(targetCell) ?? targetCell
  updateBoardCursor(nextCursor)
  event.preventDefault()
  render({ row: nextCursor.row, col: nextCursor.col })
})

appRoot.addEventListener('change', (event) => {
  const target = event.target
  if (target instanceof HTMLInputElement && target.dataset.action === 'room-hints') {
    privateHintsEnabled = target.checked
    void saveOnlineSettings()
    return
  }
  if (target instanceof HTMLInputElement && target.dataset.onlineInput === 'hints') {
    privateHintsEnabled = target.checked
    renderLobby(true)
    return
  }
  if (!(target instanceof HTMLSelectElement)) return
  const select = target
  if (select.dataset.action === 'room-max-players') {
    privateMaxPlayers = Number(select.value)
    void saveOnlineSettings()
    return
  }
  if (select.dataset.action === 'new-game-difficulty') {
    const selectedDifficulty = BOT_DIFFICULTIES.find(
      (difficulty) => difficulty === select.value,
    )
    if (selectedDifficulty) newGameDifficulty = selectedDifficulty
    return
  }
  if (select.dataset.action === 'bot-difficulty') {
    if (hasGameProgress()) return
    const selectedDifficulty = BOT_DIFFICULTIES.find(
      (difficulty) => difficulty === select.value,
    )
    if (selectedDifficulty) {
      botDifficulty = selectedDifficulty
      persistGameState()
      render()
    }
    return
  }
  if (select.dataset.action === 'game-mode') {
    if (hasGameProgress()) return
    const selectedMode = select.value
    if (selectedMode === 'two-player' || selectedMode === 'solo') {
      if (selectedMode !== gameMode) resetGame(selectedMode)
    }
  }
})

appRoot.addEventListener('input', (event) => {
  if (!(event.target instanceof HTMLInputElement)) return
  if (event.target.dataset.onlineInput === 'name') {
    privatePlayerName = event.target.value
  } else if (event.target.dataset.onlineInput === 'code') {
    privateRoomCode = event.target.value
  }
})

appRoot.addEventListener('click', (event) => {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (!(event.target instanceof Element)) return
  if (event.target.matches('[data-approval-dialog]')) return
  if (event.target.matches('[data-blank-picker]')) {
    const dialog = event.target
    if (dialog instanceof HTMLDialogElement) {
      const bounds = dialog.getBoundingClientRect()
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      ) {
        cancelBlankSelection()
      }
    }
    return
  }
  if (event.target.matches('[data-new-game-dialog]')) {
    const dialog = event.target
    if (dialog instanceof HTMLDialogElement) {
      const bounds = dialog.getBoundingClientRect()
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      ) {
        dialog.close()
      }
    }
    return
  }
  if (event.target.matches('[data-instructions-dialog]')) {
    const dialog = event.target
    if (dialog instanceof HTMLDialogElement) dialog.close()
    return
  }
  const button = event.target.closest('button')
  if (!button || !appRoot.contains(button)) return

  if (button.dataset.blankLetter) {
    const tileId = blankPickerTileId
    if (!tileId) return
    draftPlacements = draftPlacements.map((placement) =>
      placement.tileId === tileId
        ? { ...placement, assignedLetter: button.dataset.blankLetter ?? null }
        : placement,
    )
    blankPickerTileId = null
    render()
    return
  }
  if (button.dataset.blankCancel !== undefined) {
    cancelBlankSelection()
    return
  }

  const action = button.dataset.action
  if (action === 'open-new-game' || action === 'new-game') {
    onlineRoom?.unsubscribe()
    clearRoomExpiryTimer()
    roomExpiryRetryAt = 0
    onlineRoom = null
    newGameMode = gameMode
    newGameDifficulty = botDifficulty
    currentView = 'lobby'
    renderLobby(true)
    return
  }
  if (action === 'close-new-game') {
    appRoot.querySelector<HTMLDialogElement>('[data-new-game-dialog]')?.close()
    return
  }
  if (action === 'select-new-game-mode') {
    const selectedMode = button.dataset.mode
    if (selectedMode === 'solo' || selectedMode === 'two-player' || selectedMode === 'private-room') {
      newGameMode = selectedMode
      renderLobby(true)
    }
    return
  }
  if (action === 'private-room-action') {
    if (button.dataset.value === 'create' || button.dataset.value === 'join') {
      privateRoomAction = button.dataset.value
      privateRoomError = ''
      renderLobby(true)
    }
    return
  }
  if (action === 'private-max-players') {
    const count = Number(button.dataset.count)
    if ([2, 3, 4].includes(count)) {
      privateMaxPlayers = count
      renderLobby(true)
    }
    return
  }
  if (action === 'create-private-room') {
    void createPrivateRoom()
    return
  }
  if (action === 'join-private-room') {
    void joinPrivateRoom()
    return
  }
  if (action === 'select-player-count') {
    const count = Number(button.dataset.count)
    if (newGameMode === 'two-player' && [2, 3, 4].includes(count)) {
      newGamePlayerCount = count
      renderLobby(true)
    }
    return
  }
  if (action === 'start-configured-game') {
    if (newGameMode === 'private-room') return
    const activeSave = readGameSave()
    if (
      activeSave?.gameState.status === 'playing' &&
      !window.confirm('Rozpocząć nową grę? Dotychczasowa zapisana partia zostanie nadpisana.')
    ) {
      return
    }
    botDifficulty = newGameDifficulty
    currentView = 'game'
    resetGame(newGameMode, newGamePlayerCount)
    return
  }
  if (action === 'show-lobby') {
    onlineRoom?.unsubscribe()
    clearRoomExpiryTimer()
    roomExpiryRetryAt = 0
    onlineRoom = null
    currentView = 'lobby'
    render()
    return
  }
  if (action === 'resume-online') {
    if (activeOnlineRoomInfo) void connectToOnlineRoom(activeOnlineRoomInfo)
    return
  }
  if (action === 'copy-room-code' && onlineRoom) {
    void copyCurrentRoomCode()
    return
  }
  if (action === 'start-online-game') {
    void startOnlineGame()
    return
  }
  if (action === 'close-online-room') {
    void closeOnlineRoom()
    return
  }
  if (action === 'leave-online-room') {
    void exitOnlineRoom()
    return
  }
  if (action === 'show-rack') {
    if (!handoffPending) return
    handoffPending = false
    render()
    return
  }
  if (action === 'resume-game') {
    const save = readGameSave()
    if (save) resumeGame(save)
    else renderLobby()
    return
  }
  if (action === 'discard-game') {
    const activeSave = readGameSave()
    if (!activeSave) {
      renderLobby()
      return
    }
    const confirmation = activeSave.gameState.status === 'finished'
      ? 'Usunąć zakończoną partię?'
      : 'Porzucić zapisaną partię? Tego nie można cofnąć.'
    if (!window.confirm(confirmation)) return
    try {
      localStorage.removeItem(GAME_SAVE_KEY)
    } catch (error) {
      console.error('Nie udało się usunąć zapisu gry.', error)
      return
    }
    renderLobby()
    return
  }
  if (action === 'approve-move') {
    approvePendingMove()
    return
  }
  if (action === 'reject-move') {
    rejectPendingMove()
    return
  }
  if (action === 'exchange-cancel') {
    exchangeMode = false
    exchangeIndexes = []
    render()
    return
  }
  if (action === 'exchange-confirm') {
    if (!exchangeMode || exchangeIndexes.length === 0) return
    if (onlineBusy || (isOnlineGame() && !isOnlinePlayerTurn())) return
    const activePlayerName = getCurrentPlayer().name
    const nextState = exchangeTiles(gameState, exchangeIndexes)
    if (isOnlineGame()) {
      exchangeMode = false
      exchangeIndexes = []
      clearHint()
      draftPlacements = []
      draftStartCursor = null
      selectedTileId = null
      boardCursorState = resetBoardCursorState()
      blankPickerTileId = null
      botStatus = ''
      validationStatus = ''
      void commitOnlineState(nextState)
      return
    }
    gameState = nextState
    startLocalHandoff(`${activePlayerName} wymienił(a) płytki.`)
    exchangeMode = false
    exchangeIndexes = []
    clearHint()
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    boardCursorState = resetBoardCursorState()
    blankPickerTileId = null
    botStatus = ''
    validationStatus = ''
    persistGameState()
    render()
    runBotTurn()
    return
  }
  if (action === 'help') {
    appRoot.querySelector<HTMLDialogElement>('[data-instructions-dialog]')?.showModal()
    return
  }
  if (action === 'close-instructions') {
    appRoot.querySelector<HTMLDialogElement>('[data-instructions-dialog]')?.close()
    return
  }
  if (action === 'theme-toggle') {
    themePreference = isDarkTheme() ? 'light' : 'dark'
    try {
      localStorage.setItem('literomania-theme', themePreference)
    } catch (error) {
      console.error('Nie udało się zapisać ustawienia motywu.', error)
    }
    render()
    return
  }
  if (action === 'hint') {
    if (isOnlineGame() && (!isOnlinePlayerTurn() || !onlineRoom?.snapshot.room.hints_enabled)) return
    if (hintProposal) {
      commitProposedMove(hintProposal)
    } else {
      void showHint()
    }
    return
  }
  if (isOnlineGame() && !isOnlinePlayerTurn()) {
    if (onlineBusy || gameState.status === 'finished') return
    if (action === 'shuffle') {
      updateCurrentRack(shuffleRack(getRackPlayer().rack))
      rackReorderTileId = null
      render()
      return
    }
    if (button.dataset.rackIndex !== undefined) {
      const rackIndex = Number(button.dataset.rackIndex)
      const tile = getRackPlayer().rack[rackIndex]
      if (!tile) {
        if (rackReorderTileId !== null) {
          reorderRackTile(rackReorderTileId, rackIndex)
          rackReorderTileId = null
          render()
        }
        return
      }
      if (rackReorderTileId === null) {
        rackReorderTileId = tile.id
      } else {
        reorderRackTile(rackReorderTileId, rackIndex)
        rackReorderTileId = null
      }
      render()
    }
    return
  }
  if (isBotTurn() || botThinking) return
  if (handoffPending) return
  if (onlineBusy || (isOnlineGame() && !isOnlinePlayerTurn())) return
  if (gameState.status === 'finished') return
  if (exchangeMode) {
    if (button.dataset.rackIndex !== undefined) {
      const rackIndex = Number(button.dataset.rackIndex)
      const exchangeLimit = Math.min(
        gameState.bag.length,
        getCurrentPlayer().rack.filter((tile) => tile !== null).length,
      )
      if (exchangeIndexes.includes(rackIndex)) {
        exchangeIndexes = exchangeIndexes.filter((index) => index !== rackIndex)
      } else if (exchangeIndexes.length < exchangeLimit) {
        exchangeIndexes = [...exchangeIndexes, rackIndex]
      }
      render()
    }
    return
  }
  if (action === 'exchange') {
    if (gameState.bag.length === 0 || draftPlacements.length > 0) return
    exchangeMode = true
    exchangeIndexes = []
    selectedTileId = null
    clearHint()
    render()
    return
  }

  if (action === 'play') {
    const analysis = getDraftAnalysis(false)
    if (analysis?.ok) {
      beginMoveApproval(analysis.proposal)
    }
    return
  }
  if (action === 'undo') {
    updateBoardCursor(draftStartCursor ? { ...draftStartCursor } : boardCursorState.cursor)
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    blankPickerTileId = null
    clearHint()
    validationStatus = ''
    render()
    return
  }
  if (action === 'shuffle') {
    updateCurrentRack(shuffleRack(getRackPlayer().rack))
    rackReorderTileId = null
    selectedTileId = null
    render()
    return
  }
  if (action === 'pass') {
    const activePlayerName = getCurrentPlayer().name
    const nextState = passTurn(gameState)
    if (isOnlineGame()) {
      clearHint()
      draftPlacements = []
      draftStartCursor = null
      selectedTileId = null
      boardCursorState = resetBoardCursorState()
      blankPickerTileId = null
      botStatus = ''
      validationStatus = ''
      void commitOnlineState(nextState)
      return
    }
    gameState = nextState
    startLocalHandoff(`${activePlayerName} spasował(a).`)
    clearHint()
    draftPlacements = []
    draftStartCursor = null
    selectedTileId = null
    boardCursorState = resetBoardCursorState()
    blankPickerTileId = null
    botStatus = ''
    persistGameState()
    render()
    runBotTurn()
    return
  }

  if (button.dataset.rackIndex !== undefined) {
    const rackIndex = Number(button.dataset.rackIndex)
    const rack = getCurrentPlayer().rack
    const tile = rack[rackIndex]
    let autoPanTarget: Pick<BoardCursor, 'row' | 'col'> | undefined
    if (selectedTileId === null && boardCursorState.cursor) {
      if (tile && !draftPlacements.some(({ tileId }) => tileId === tile.id)) {
        const target = findNextOpenCell(boardCursorState.cursor, true)
        if (target) {
          placeDraftTile(tile.id, target.row, target.col)
          const nextCursor = findNextOpenCell(target) ?? target
          updateBoardCursor(nextCursor)
          autoPanTarget = nextCursor
        }
      }
    } else if (selectedTileId === null) {
      if (tile && !draftPlacements.some(({ tileId }) => tileId === tile.id)) {
        clearHint()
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
      const draft = draftPlacements[existingDraft]
      const tile = draft
        ? getCurrentPlayer().rack.find((candidate) => candidate?.id === draft.tileId)
        : null
      if (draft && tile?.isBlank) {
        blankPickerTileId = draft.tileId
        render()
        return
      }
      const direction = boardCursorState.cursor?.direction ??
        draftStartCursor?.direction ??
        boardCursorState.preferredDirection
      updateBoardCursor({ row, col, direction })
      const removedDraft = draftPlacements[existingDraft]
      if (removedDraft) {
        draftPlacements = removeDraftPlacement(draftPlacements, removedDraft.tileId)
      }
      if (draftPlacements.length === 0) draftStartCursor = null
      selectedTileId = null
      clearHint()
      render({ row, col })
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
      clearHint()
      boardCursorState = selectBoardCell(boardCursorState, row, col)
      if (boardScale === 1) {
        zoomToCell(row, col)
      } else {
        render(boardCursorState.cursor ?? undefined)
      }
      return
    }
    if (boardScale === 1) zoomToCell(row, col)
  }
})

appRoot.addEventListener('cancel', (event) => {
  const target = event.target
  if (target instanceof HTMLDialogElement && target.matches('[data-approval-dialog]')) {
    event.preventDefault()
  } else if (target instanceof HTMLDialogElement && target.matches('[data-blank-picker]')) {
    event.preventDefault()
    cancelBlankSelection()
  }
})

render()
void loadCommonDictionary()
void loadExtendedDictionary()
void loadProfanityDictionary()
