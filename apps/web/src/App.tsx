import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { can, useAuth } from './lib/auth'
import { configured, sb } from './lib/data'
import { Login, Notice } from './pages/Login'
import { Shell } from './shell/Shell'
import { Button, Spinner } from './ui'

const Inbox = lazy(() => import('./pages/crm/Inbox'))
const Contacts = lazy(() => import('./pages/crm/Contacts'))
const Tickets = lazy(() => import('./pages/crm/Tickets'))
const Calendar = lazy(() => import('./pages/crm/Calendar'))
const Day = lazy(() => import('./pages/crm/Day'))
const Automation = lazy(() => import('./pages/crm/Automation'))
const Knowledge = lazy(() => import('./pages/crm/Knowledge'))
const Bots = lazy(() => import('./pages/crm/Bots'))
const Analytics = lazy(() => import('./pages/crm/Analytics'))
const Links = lazy(() => import('./pages/tracking/Links'))
const TrackingAnalytics = lazy(() => import('./pages/tracking/Analytics'))
const TrackingSetup = lazy(() => import('./pages/tracking/Setup'))
const Sources = lazy(() => import('./pages/tracking/Sources'))
const Projects = lazy(() => import('./pages/content/Projects'))
const AllInsights = lazy(() => import('./pages/content/AllInsights'))
const Studio = lazy(() => import('./pages/content/Studio'))
const Workflows = lazy(() => import('./pages/Workflows'))
const Settings = lazy(() => import('./pages/Settings'))
const Account = lazy(() => import('./pages/Account'))

export function App() {
  const { session, me, loading } = useAuth()

  if (!configured) return <Notice>Add your Supabase URL and key to <code>apps/web/.env</code>, then restart.</Notice>
  if (loading) return <div className="h-full"><Spinner /></div>
  if (!session) return <Login />
  if (!me?.active) {
    return (
      <Notice>
        Your account is waiting for an admin to switch it on.
        <Button className="mt-5" onClick={() => sb.auth.signOut()}>Sign out</Button>
      </Notice>
    )
  }

  const crm = can.crm(me.role)
  const content = can.content(me.role)
  const admin = can.admin(me.role)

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
              {admin && <Route path="tracking/setup" element={<TrackingSetup />} />}
            </>
          )}
          {content && (
            <>
              <Route path="content" element={<Projects />} />
              <Route path="content/insights" element={<AllInsights />} />
              <Route path="content/:slug" element={<Studio />} />
            </>
          )}
          {admin && (
            <>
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
