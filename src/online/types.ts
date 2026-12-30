import type { GameState } from '../engine/types.ts'

export type RoomStatus = 'lobby' | 'playing' | 'finished' | 'closed' | 'expired'

export type RoomRecord = {
  id: string
  code: string
  host_id: string
  status: RoomStatus
  max_players: number
  hints_enabled: boolean
  version: number
  state: GameState | null
  created_at: string
  updated_at: string
}

export type RoomPlayerRecord = {
  id: string
  room_id: string
  user_id: string
  name: string
  seat_index: number
  joined_at: string
}

export interface RoomSnapshot {
  room: RoomRecord
  players: RoomPlayerRecord[]
}

export interface Database {
  public: {
    Tables: {
      rooms: {
        Row: RoomRecord
        Insert: Partial<RoomRecord>
        Update: Partial<RoomRecord>
        Relationships: []
      }
      room_players: {
        Row: RoomPlayerRecord
        Insert: Partial<RoomPlayerRecord>
        Update: Partial<RoomPlayerRecord>
        Relationships: []
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      create_room: {
        Args: { p_player_name: string; p_max_players: number; p_hints_enabled: boolean }
        Returns: Array<{ room_id: string; code: string; seat_index: number }>
      }
      join_room: {
        Args: { p_code: string; p_player_name: string }
        Returns: Array<{
          room_id: string
          code: string
          seat_index: number
          status: RoomStatus
        }>
      }
      update_room_settings: {
        Args: { p_room_id: string; p_max_players: number; p_hints_enabled: boolean }
        Returns: undefined
      }
      leave_room: {
        Args: { p_room_id: string }
        Returns: undefined
      }
      commit_room_state: {
        Args: {
          p_room_id: string
          p_expected_version: number
          p_new_state: GameState
          p_new_status: 'playing' | 'finished'
        }
        Returns: Array<{ ok: boolean; current_version: number }>
      }
      close_room: {
        Args: { p_room_id: string }
        Returns: undefined
      }
      expire_room_if_inactive: {
        Args: { p_room_id: string }
        Returns: Array<{ expired: boolean; status: string; current_version: number }>
      }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
