import type { RealtimeChannel } from '@supabase/supabase-js'
import { ensureAnonymousSession, getSupabaseClient } from './supabase.ts'
import { normalizeRoomCode } from './online-logic.ts'
import type { Database, RoomSnapshot, RoomStatus } from './types.ts'
import type { GameState } from '../engine/types.ts'

export interface CreateRoomResult {
  roomId: string
  code: string
  seatIndex: number
}

export interface JoinRoomResult extends CreateRoomResult {
  status: RoomStatus
}

export async function createRoom(
  playerName: string,
  maxPlayers: number,
  hintsEnabled: boolean,
): Promise<CreateRoomResult> {
  await ensureAnonymousSession()
  const { data: rows, error } = await getSupabaseClient().rpc<
    'create_room',
    Database['public']['Functions']['create_room']['Args']
  >('create_room', {
    p_player_name: playerName,
    p_max_players: maxPlayers,
    p_hints_enabled: hintsEnabled,
  })
  if (error) throw error
  const row = rows[0]
  if (!row) throw new Error('Baza nie zwróciła utworzonego pokoju.')
  return { roomId: row.room_id, code: row.code, seatIndex: row.seat_index }
}

export async function joinRoom(code: string, playerName: string): Promise<JoinRoomResult> {
  await ensureAnonymousSession()
  const { data: rows, error } = await getSupabaseClient().rpc<
    'join_room',
    Database['public']['Functions']['join_room']['Args']
  >('join_room', {
    p_code: normalizeRoomCode(code),
    p_player_name: playerName,
  })
  if (error) throw error
  const row = rows[0]
  if (!row) throw new Error('Baza nie zwróciła informacji o dołączeniu do pokoju.')
  return {
    roomId: row.room_id,
    code: row.code,
    seatIndex: row.seat_index,
    status: row.status,
  }
}

export async function updateRoomSettings(
  roomId: string,
  maxPlayers: number,
  hintsEnabled: boolean,
): Promise<void> {
  await ensureAnonymousSession()
  const { error } = await getSupabaseClient().rpc<
    'update_room_settings',
    Database['public']['Functions']['update_room_settings']['Args']
  >('update_room_settings', {
    p_room_id: roomId,
    p_max_players: maxPlayers,
    p_hints_enabled: hintsEnabled,
  })
  if (error) throw error
}

export async function leaveRoom(roomId: string): Promise<void> {
  await ensureAnonymousSession()
  const { error } = await getSupabaseClient().rpc<
    'leave_room',
    Database['public']['Functions']['leave_room']['Args']
  >('leave_room', { p_room_id: roomId })
  if (error) throw error
}

export async function closeRoom(roomId: string): Promise<void> {
  await ensureAnonymousSession()
  const { error } = await getSupabaseClient().rpc<
    'close_room',
    Database['public']['Functions']['close_room']['Args']
  >('close_room', { p_room_id: roomId })
  if (error) throw error
}

export async function expireRoomIfInactive(
  roomId: string,
): Promise<{ expired: boolean; status: string; current_version: number }> {
  await ensureAnonymousSession()
  const { data: rows, error } = await getSupabaseClient().rpc<
    'expire_room_if_inactive',
    Database['public']['Functions']['expire_room_if_inactive']['Args']
  >('expire_room_if_inactive', { p_room_id: roomId })
  if (error) throw error
  const result = rows[0]
  if (!result) throw new Error('Baza nie zwróciła wyniku sprawdzenia bezczynności pokoju.')
  return result
}

export async function commitRoomState(
  roomId: string,
  expectedVersion: number,
  newState: GameState,
  newStatus: 'playing' | 'finished',
): Promise<{ ok: boolean; current_version: number }> {
  await ensureAnonymousSession()
  const { data: rows, error } = await getSupabaseClient().rpc<
    'commit_room_state',
    Database['public']['Functions']['commit_room_state']['Args']
  >('commit_room_state', {
    p_room_id: roomId,
    p_expected_version: expectedVersion,
    p_new_state: newState,
    p_new_status: newStatus,
  })
  if (error) throw error
  const result = rows[0]
  if (!result) throw new Error('Baza nie zwróciła wyniku zapisu stanu pokoju.')
  return result
}

export async function fetchRoomSnapshot(roomId: string): Promise<RoomSnapshot> {
  await ensureAnonymousSession()
  const supabase = getSupabaseClient()
  const [roomResult, playersResult] = await Promise.all([
    supabase.from('rooms').select('*').eq('id', roomId).single(),
    supabase.from('room_players').select('*').eq('room_id', roomId).order('seat_index'),
  ])
  if (roomResult.error) throw roomResult.error
  if (playersResult.error) throw playersResult.error
  return { room: roomResult.data, players: playersResult.data }
}

export function subscribeToRoom(
  roomId: string,
  onSnapshot: (snapshot: RoomSnapshot) => void,
  onError: (error: unknown) => void,
): () => void {
  const client = getSupabaseClient()
  let channel: RealtimeChannel | null = null
  let channelStatus = ''
  let disposed = false
  let refreshing = false
  let reconnectRequested = false
  let connecting = false

  const refresh = async (reconnect: boolean): Promise<void> => {
    if (disposed) return
    if (refreshing) {
      if (reconnect) reconnectRequested = true
      return
    }
    refreshing = true
    try {
      const snapshot = await fetchRoomSnapshot(roomId)
      if (!disposed) onSnapshot(snapshot)
    } catch (error) {
      if (!disposed) onError(error)
    } finally {
      refreshing = false
    }
    const shouldReconnect = reconnect || reconnectRequested
    reconnectRequested = false
    if (shouldReconnect && !disposed && channelStatus !== 'SUBSCRIBED') {
      await connect()
    }
  }

  const connect = async (): Promise<void> => {
    if (disposed || connecting) return
    connecting = true
    try {
      if (channel) {
        const previousChannel = channel
        channel = null
        await client.removeChannel(previousChannel)
      }
      if (disposed) return
      channelStatus = ''
      channel = client
        .channel(`room:${roomId}`)
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'rooms',
          filter: `id=eq.${roomId}`,
        }, () => { void refresh(false) })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${roomId}`,
        }, () => { void refresh(false) })
        .subscribe((status) => {
          channelStatus = status
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error('Połączenie z pokojem zostało przerwane.'))
          }
        })
    } finally {
      connecting = false
    }
  }

  const onWake = (): void => {
    if (document.visibilityState === 'visible') void refresh(true)
  }
  const onFocus = (): void => { void refresh(true) }
  const onOnline = (): void => { void refresh(true) }
  document.addEventListener('visibilitychange', onWake)
  window.addEventListener('focus', onFocus)
  window.addEventListener('online', onOnline)
  void connect()
  void refresh(false)

  return () => {
    disposed = true
    document.removeEventListener('visibilitychange', onWake)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('online', onOnline)
    if (channel) void client.removeChannel(channel)
    channel = null
  }
}
