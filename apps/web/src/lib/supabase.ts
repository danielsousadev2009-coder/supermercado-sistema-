import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase = url && anonKey
  ? createClient(url, anonKey)
  : null

// Fase 1: o bridge desktop valida a reserva fiscal no banco usando a
// sessao do proprietario; URL e chave publishable sao publicas por desenho.
export const supabaseConnection = url && anonKey ? { url, anonKey } : null
