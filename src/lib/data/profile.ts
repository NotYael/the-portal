"use client";

/**
 * The signed-in user's name, tools and money tracking switch (their profiles
 * row). The tools decide the sidebar, Home's cards and which pages open
 * (lib/access.ts); money tracking turns Expenses into Money. Demo mode has
 * every tool and the seeded name.
 */
import { useEffect, useSyncExternalStore } from "react";
import { ALL_TOOLS, parseTools, type Tool } from "../access";
import { supabaseBrowser } from "../supabase/client";
import { supabaseConfigured } from "../supabase/config";
import { setMoneyTracking as setMockMoneyTracking, usePortalData } from "./store";

export interface Profile {
  name: string;
  tools: readonly Tool[];
  /** Balances, deposits and transfers on the Expenses page (the user's own choice, on /settings). */
  moneyTracking: boolean;
}

export interface ProfileState {
  /** null until the first load finishes. */
  profile: Profile | null;
  error: string | null;
}

const SERVER_STATE: ProfileState = { profile: null, error: null };

let state: ProfileState = SERVER_STATE;
let loading = false;
const listeners = new Set<() => void>();

function emit(next: ProfileState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function load() {
  if (loading || state.profile) return;
  loading = true;
  try {
    // RLS scopes it to the signed-in user's profile.
    const { data, error } = await supabaseBrowser().from("profiles").select("display_name, tools, money_tracking").maybeSingle();
    if (error || !data) {
      emit({ profile: null, error: "Couldn’t load your account. Reload the page to try again." });
      return;
    }
    emit({ profile: { name: data.display_name, tools: parseTools(data.tools), moneyTracking: data.money_tracking }, error: null });
  } finally {
    loading = false;
  }
}

function useSupabaseProfile(): ProfileState {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
  useEffect(() => {
    void load();
  }, []);
  return snapshot;
}

function useMockProfile(): ProfileState {
  const data = usePortalData();
  return {
    profile: data ? { name: data.profile.name, tools: ALL_TOOLS, moneyTracking: data.profile.money_tracking ?? false } : null,
    error: null,
  };
}

/** `supabaseConfigured` is fixed at build time, so each build always calls the same hook. */
export const useProfile: () => ProfileState = supabaseConfigured ? useSupabaseProfile : useMockProfile;

/** Turns money tracking on or off for the signed-in user; false if saving failed. */
export async function setMoneyTracking(on: boolean): Promise<boolean> {
  if (!supabaseConfigured) {
    setMockMoneyTracking(on);
    return true;
  }
  const { data: claims } = await supabaseBrowser().auth.getClaims();
  const userId = claims?.claims.sub;
  if (!userId) return false;
  const { error } = await supabaseBrowser().from("profiles").update({ money_tracking: on }).eq("user_id", userId);
  if (error) return false;
  if (state.profile) emit({ ...state, profile: { ...state.profile, moneyTracking: on } });
  return true;
}
