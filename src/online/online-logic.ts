import { createEmptyRack } from '../engine/config.ts'
import type { GameState, Rack } from '../engine/types.ts'
import { createInitialGameState, drawStartingPlayerIndex } from '../engine/setup.ts'
import type { RoomPlayerRecord, RoomStatus } from './types.ts'

export function normalizeRoomCode(code: string): string {
  return code.replace(/[\s-]/g, '')
}

export function isValidRoomCode(code: string): boolean {
  return /^\d{6}$/.test(normalizeRoomCode(code))
}

export function formatRoomCode(code: string): string {
  const normalized = normalizeRoomCode(code)
  return normalized.length === 6 ? `${normalized.slice(0, 3)} ${normalized.slice(3)}` : normalized
}

const rpcErrorMessages: Record<string, string> = {
  INVALID_CODE: 'Kod pokoju musi składać się z 6 cyfr.',
  ROOM_NOT_FOUND: 'Nie znaleziono pokoju o podanym kodzie.',
  ROOM_FULL: 'W pokoju nie ma już wolnych miejsc.',
  ROOM_CLOSED: 'Host zamknął pokój.',
  ROOM_EXPIRED: 'Pokój został zamknięty z powodu braku aktywności.',
  ROOM_ALREADY_FINISHED: 'Partia w tym pokoju jest już zakończona.',
  GAME_ALREADY_STARTED: 'Gra w tym pokoju już się rozpoczęła.',
  INVALID_NAME: 'Podaj nick zawierający od 1 do 20 znaków.',
  MIN_TWO_PLAYERS: 'Do rozpoczęcia gry potrzeba co najmniej 2 graczy.',
  TOO_MANY_PLAYERS_JOINED: 'Nie można zmniejszyć limitu poniżej liczby graczy w pokoju.',
  ONLY_HOST: 'Tylko host może zmieniać ustawienia pokoju.',
}

export function mapRoomRpcError(error: unknown): string {
  const record = typeof error === 'object' && error !== null
    ? error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    : null
  const text = typeof error === 'string'
    ? error
    : [
        error instanceof Error ? error.message : record?.message,
        record?.details,
        record?.hint,
        record?.code,
      ]
      .filter((part): part is string => typeof part === 'string')
      .join(' ')
  const code = text.match(/\b(?:INVALID_CODE|ROOM_NOT_FOUND|ROOM_FULL|ROOM_CLOSED|ROOM_EXPIRED|ROOM_ALREADY_FINISHED|GAME_ALREADY_STARTED|INVALID_NAME|MIN_TWO_PLAYERS|TOO_MANY_PLAYERS_JOINED|ONLY_HOST)\b/)?.[0]
  return code ? rpcErrorMessages[code] ?? 'Nie udało się wykonać operacji na pokoju.' : text || 'Wystąpił nieznany błąd pokoju.'
}

export function getRoomExpirationDelay(
  status: RoomStatus,
  updatedAt: string,
  now = Date.now(),
): number | null {
  const inactivityLimit = status === 'lobby'
    ? 30 * 60 * 1000
    : status === 'playing'
      ? 3 * 60 * 60 * 1000
      : null
  if (inactivityLimit === null) return null

  const updatedAtTime = Date.parse(updatedAt)
  if (!Number.isFinite(updatedAtTime)) {
    throw new RangeError('Nieprawidłowa data ostatniej aktualizacji pokoju.')
  }
  return Math.max(0, inactivityLimit - (now - updatedAtTime))
}

export function isMyTurn(state: GameState, mySeatIndex: number): boolean {
  return state.status === 'playing' && state.currentPlayerIndex === mySeatIndex
}

export function preserveRackOrder(
  localRack: Rack,
  snapshotRack: Rack,
): Rack {
  const snapshotTiles = new Map(snapshotRack.flatMap((tile) =>
    tile ? [[tile.id, tile] as const] : [],
  ))
  const retainedIds = new Set<string>()
  const rack = createEmptyRack()

  for (let index = 0; index < rack.length; index += 1) {
    const tile = localRack[index]
    const updatedTile = tile ? snapshotTiles.get(tile.id) : undefined
    if (!updatedTile) continue
    rack[index] = updatedTile
    retainedIds.add(updatedTile.id)
  }

  for (let index = 0; index < snapshotRack.length; index += 1) {
    const tile = snapshotRack[index]
    if (!tile || retainedIds.has(tile.id)) continue
    const targetIndex = rack[index] === null ? index : rack.indexOf(null)
    if (targetIndex < 0) break
    rack[targetIndex] = tile
    retainedIds.add(tile.id)
  }
  return rack
}

export function isRoomCommitConflict(result: { ok: boolean; current_version: number }): boolean {
  return !result.ok
}

export function createOnlineInitialGameState(
  players: RoomPlayerRecord[],
  rng: () => number = Math.random,
  startingPlayerIndex = drawStartingPlayerIndex(players.length, rng),
): GameState {
  if (players.length < 2 || players.length > 4) {
    throw new RangeError('Gra wymaga od 2 do 4 graczy.')
  }
  const state = createInitialGameState(
    players.map((player) => player.name),
    rng,
    { startingPlayerIndex },
  )
  state.players = state.players.map((player, index) => {
    const roomPlayer = players[index]
    if (!roomPlayer) throw new Error('Nie znaleziono gracza dla miejsca w pokoju.')
    return { ...player, id: roomPlayer.user_id, name: roomPlayer.name }
  })
  state.startingPlayerName = state.players[startingPlayerIndex]?.name

  const candidates: Array<{ replace: (tile: GameState['bag'][number]) => void }> = []
  state.bag.forEach((tile, index) => {
    if (!tile.isBlank) candidates.push({ replace: (blank) => { state.bag[index] = blank } })
  })
  state.players.forEach((player, playerIndex) => {
    player.rack.forEach((tile, rackIndex) => {
      if (tile && !tile.isBlank) {
        candidates.push({
          replace: (blank) => {
            const rack = [...state.players[playerIndex]!.rack]
            rack[rackIndex] = blank
            state.players[playerIndex] = { ...state.players[playerIndex]!, rack: rack as typeof player.rack }
          },
        })
      }
    })
  })

  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1))
    ;[candidates[index], candidates[swapIndex]] = [candidates[swapIndex]!, candidates[index]!]
  }
  for (let index = 0; index < 2; index += 1) {
    const candidate = candidates[index]
    if (!candidate) throw new Error('Nie znaleziono płytek do przygotowania blanków.')
    candidate.replace({
      id: `online-blank-${index + 1}`,
      letter: '',
      points: 0,
      isBlank: true,
    })
  }
  return state
}
