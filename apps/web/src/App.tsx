import { Suspense } from 'react'
import { page } from './lib/fresh'
import { Navigate, Route, Routes } from 'react-router-dom'
import { can, useAuth } from './lib/auth'
import { configured, sb } from './lib/data'
import { Login, Notice } from './pages/Login'
import { Shell } from './shell/Shell'
import { Button, Spinner } from './ui'

const Inbox = page(() => import('./pages/crm/Inbox'))
const Contacts = page(() => import('./pages/crm/Contacts'))
const Tickets = page(() => import('./pages/crm/Tickets'))
const Calendar = page(() => import('./pages/crm/Calendar'))
const Day = page(() => import('./pages/crm/Day'))
const Automation = page(() => import('./pages/crm/Automation'))
const Knowledge = page(() => import('./pages/crm/Knowledge'))
const Bots = page(() => import('./pages/crm/Bots'))
const Analytics = page(() => import('./pages/crm/Analytics'))
const Links = page(() => import('./pages/tracking/Links'))
const TrackingAnalytics = page(() => import('./pages/tracking/Analytics'))
const TrackingSetup = page(() => import('./pages/tracking/Setup'))
const Sources = page(() => import('./pages/tracking/Sources'))
const Projects = page(() => import('./pages/content/Projects'))
const AllInsights = page(() => import('./pages/content/AllInsights'))
const Studio = page(() => import('./pages/content/Studio'))
const Reaction = page(() => import('./pages/bot/Reaction'))
const Security = page(() => import('./pages/bot/Security'))
const Workflows = page(() => import('./pages/Workflows'))
const Settings = page(() => import('./pages/Settings'))
const Account = page(() => import('./pages/Account'))

export function App() {
  const { session, me, loading } = useAuth()

  if (!configured) return <Notice>Add your Supabase URL and key to <code>apps/web/.env</code>, then restart.</Notice>
  if (loading) return <div className="h-full"><Spinner /></div>
  if (!session) return <Login />
  if (!me?.active) {
    return (
      <Notice>
        Your account is waiting for the owner to switch it on.
        <Button className="mt-5" onClick={() => sb.auth.signOut()}>Sign out</Button>
      </Notice>
    )
  }

  const crm = can.crm(me.role)
  const content = can.content(me.role)
  const owner = can.owner(me.role)

  return (
    <Suspense fallback={<div className="h-full"><Spinner /></div>}>
      <Routes>
        <Route element={<Shell />}>
          {crm && (
            <>
              <Route path="inbox/:id?" element={<Inbox />} />
              <Route path="contacts" element={<Contacts />} />
              <Route path="tickets" element={<Tickets />} />
              <Route path="calendar" element={<Calendar />} />
              <Route path="calendar/:day" element={<Day />} />
              <Route path="automation" element={<Automation />} />
              <Route path="knowledge" element={<Knowledge />} />
              <Route path="bots" element={<Bots />} />
              <Route path="analytics" element={<Analytics />} />
              <Route path="tracking" element={<Links />} />
              <Route path="tracking/sources" element={<Sources />} />
              <Route path="tracking/analytics" element={<TrackingAnalytics />} />
              {owner && <Route path="tracking/setup" element={<TrackingSetup />} />}
            </>
          )}
          {content && (
            <>
              <Route path="content" element={<Projects />} />
              <Route path="content/insights" element={<AllInsights />} />
              <Route path="content/:slug" element={<Studio />} />
            </>
          )}
          {owner && (
            <>
              <Route path="bot" element={<Navigate to="/bot/reaction" replace />} />
              <Route path="bot/reaction" element={<Reaction />} />
              <Route path="bot/security" element={<Security />} />
              <Route path="workflows" element={<Workflows />} />
              <Route path="settings" element={<Settings />} />
            </>
          )}
          <Route path="account" element={<Account />} />
          <Route path="*" element={<Navigate to={crm ? '/inbox' : '/content'} replace />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
