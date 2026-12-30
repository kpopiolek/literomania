import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './types.ts'

let client: SupabaseClient<Database> | null = null
let anonymousSignInAttempted = false
let anonymousSignInFailure: unknown = null

export function isOnlineConfigured(): boolean {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
}

export function getSupabaseClient(): SupabaseClient<Database> {
  if (!isOnlineConfigured()) {
    throw new Error('Pokoje online nie są skonfigurowane.')
  }
  if (!client) {
    client = createClient<Database>(
      import.meta.env.VITE_SUPABASE_URL,
      import.meta.env.VITE_SUPABASE_ANON_KEY,
    )
  }
  return client
}

export async function ensureAnonymousSession(): Promise<string> {
  const supabase = getSupabaseClient()
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  if (data.session) return data.session.user.id

  if (anonymousSignInAttempted) {
    if (anonymousSignInFailure) throw anonymousSignInFailure
    throw new Error('Nie udało się potwierdzić sesji anonimowej. Odśwież stronę, aby spróbować ponownie.')
  }
  anonymousSignInAttempted = true
  const { data: signInData, error: signInError } = await supabase.auth.signInAnonymously()
  if (signInError) {
    anonymousSignInFailure = signInError
    throw signInError
  }
  if (!signInData.user) {
    anonymousSignInFailure = new Error('Nie udało się utworzyć sesji anonimowej.')
    throw anonymousSignInFailure
  }
  return signInData.user.id
}
