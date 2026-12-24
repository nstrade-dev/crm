import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { sb, useQ } from './data'
import type { Profile, Role } from './types'

interface Auth { session: Session | null; me: Profile | null; loading: boolean }
const Ctx = createContext<Auth>({ session: null, me: null, loading: true })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setReady(true)
    })
    const { data } = sb.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  const profile = useQ<Profile | null>(['profiles', 'me', uid], () => sb.from('profiles').select().eq('id', uid!).maybeSingle(), { enabled: Boolean(uid) })

  return (
    <Ctx.Provider value={{ session, me: profile.data ?? null, loading: !ready || (Boolean(uid) && profile.isLoading) }}>
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)

/** The signed-in teammate. Only call inside the app shell, where it is guaranteed to exist. */
export function useMe(): Profile {
  return useContext(Ctx).me as Profile
}

/**
 * What each role sees. The owner sees everything. Admins and agents work in the CRM and look at Tracking (view-only);
 * creators only have Content. Hiding a page keeps the dashboard simple; what people may *change* is guarded in the database.
 */
export const can = {
  owner: (r: Role) => r === 'owner',
  crm: (r: Role) => r !== 'creator',
  content: (r: Role) => r === 'owner' || r === 'creator',
  /** Runs the CRM: bots, the persona, the Calendar's layout and day end. */
  admin: (r: Role) => r === 'owner' || r === 'admin',
}

/** Everyone on the team, for "assign to" pickers and showing names. */
export function useTeam() {
  const { data } = useQ<Profile[]>(['profiles', 'team'], () => sb.from('profiles').select().order('name'))
  const team = data ?? []
  return { team, byId: (id: string | null | undefined) => team.find((p) => p.id === id) }
}
