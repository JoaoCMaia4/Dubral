import { createClient } from "@supabase/supabase-js";
import { createAuthStore, readRecoveryCallback } from "./auth-flow.js";

const recoveryCallback = readRecoveryCallback(window.location.href);

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn("Variáveis do Supabase não configuradas no .env");
}

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

export const authStore = createAuthStore(supabase.auth, recoveryCallback);
