import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { copyText } from '@/lib/util'
import { Modal, Segmented } from '@/ui'

type Tab = 'dashboard' | 'vps' | 'safety'

/** A command to type on the VPS, with a copy button. */
export function Cmd({ children }: { children: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="mt-2 flex items-center gap-2 rounded-xl border border-line bg-ink/[0.04] py-1.5 pr-1.5 pl-3.5 font-mono text-[12.5px]">
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <button
        aria-label="Copy"
        onClick={async () => { await copyText(children); setDone(true); setTimeout(() => setDone(false), 1200) }}
        className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-ink/[0.08] hover:text-fg"
      >
        {done ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-5">{children}</ol>
}

export function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3.5">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-[12px] font-medium tabular-nums">{n}</span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="font-medium">{title}</div>
        {children && <div className="mt-1 space-y-1.5 text-[13.5px] leading-relaxed text-muted">{children}</div>}
      </div>
    </li>
  )
}

export const B = ({ children }: { children: ReactNode }) => <span className="font-medium text-fg">{children}</span>

export function Guide({ onClose, start = 'dashboard' }: { onClose: () => void; start?: Tab }) {
  const [tab, setTab] = useState<Tab>(start)
  return (
    <Modal title="How to set it up" onClose={onClose} wide>
      <Segmented value={tab} onChange={setTab} options={[
        { value: 'dashboard', label: 'In the dashboard' },
        { value: 'vps', label: 'On the VPS' },
        { value: 'safety', label: 'Keep accounts safe' },
      ]} />

      {tab === 'dashboard' && (
        <Steps>
          <Step n={1} title="Get your Telegram app keys (once)">
            <p>Open <B>my.telegram.org</B> in a browser and log in with any one of your phone numbers.</p>
            <p>Click <B>API development tools</B>, fill in any app name (for example "NS Trade"), and press Create.</p>
            <p>Copy the <B>App api_id</B> and <B>App api_hash</B>. One pair works for all your accounts.</p>
          </Step>
          <Step n={2} title="Paste the keys here">
            <p>Click <B>Telegram keys</B> at the top right of this page, paste both, and Save.</p>
          </Step>
          <Step n={3} title="Add your accounts">
            <p>Click <B>Add account</B> and type the phone number with country code, like <B>+62812…</B></p>
            <p>Telegram sends a login code, usually as a message in the <B>Telegram app on that phone</B>. Type it in.</p>
            <p>If the account has a cloud password (two-step verification), you'll be asked for it next.</p>
            <p>Repeat for each account. Do them a few minutes apart.</p>
          </Step>
          <Step n={4} title="Pick each account's reactions">
            <p>Click an account and tap the emoji it should use. Pick several and it chooses one at random for every post.</p>
            <p>To give every account the same list, use <B>Use for all accounts</B>.</p>
          </Step>
          <Step n={5} title="Add a target">
            <p>Open <B>Targets</B> → <B>Add target</B>. Paste the channel or group: its <B>@name</B>, its <B>t.me link</B>, or an <B>invite link</B> for private ones.</p>
            <p>Want reactions only on posts by certain people (in a group)? Add their <B>@username or user ID</B> under "Only posts from". Leave it empty to react to every post.</p>
          </Step>
          <Step n={6} title="Join, then test">
            <p>Accounts must be members to react. Open the target and click <B>Join with accounts</B>: they join one by one, about 40 seconds apart.</p>
            <p>Then click <B>React to latest post</B> to see it work. Everything shows up in <B>Activity</B>.</p>
          </Step>
        </Steps>
      )}

      {tab === 'vps' && (
        <Steps>
          <Step n={1} title="Update the database (once)">
            <p>In Supabase, open <B>SQL Editor</B> and run <B>0006_reactions.sql</B>, then <B>0007_security.sql</B> (folder supabase/migrations).</p>
          </Step>
          <Step n={2} title="Copy the Reactor to your Windows VPS">
            <p>Copy <B>ns-trade-reactor.zip</B> to the VPS, right-click it → <B>Extract All</B>, into for example <B>C:\nstrade\reactor</B>.</p>
          </Step>
          <Step n={3} title="Double-click install.bat">
            <p>Say <B>Yes</B> when Windows asks for administrator rights. It installs Node.js if needed, then asks once for the Supabase <B>Project URL</B> and <B>service role key</B> (Supabase → Project Settings → API).</p>
            <p>It tests them and starts the Reactor as the Windows service <B>NSTradeReactor</B>, which starts by itself after a reboot.</p>
          </Step>
          <Step n={4} title="Check it">
            <p>Come back to this page: the top right should say <B>Reactor online</B> within 30 seconds.</p>
            <p>In the folder: <B>logs.bat</B> shows what it's doing, <B>restart.bat</B> restarts it, <B>stop.bat</B> stops it.</p>
          </Step>
          <Step n={5} title="Updating later">
            <p>Replace <B>reactor.mjs</B> with the new one and double-click <B>restart.bat</B>. Keep the <B>.env</B> file: it holds the database connection.</p>
          </Step>
          <Step n={6} title="Run only one Reactor">
            <p>If a second one starts (on this or another VPS), it waits and does nothing, and its log says where the other one runs.</p>
          </Step>
        </Steps>
      )}

      {tab === 'safety' && (
        <Steps>
          <Step n={1} title="Keep reactions human-looking">
            <p>Keep the delay range wide (for example 5 to 120 seconds) and set "Share of accounts" below 100% so not every account reacts to every post.</p>
          </Step>
          <Step n={2} title="Go slowly with new accounts">
            <p>Brand-new numbers get limited quickly. Use them normally in the Telegram app for a few days before adding them here.</p>
          </Step>
          <Step n={3} title="Use a proxy for big groups of accounts">
            <p>Many accounts from one server can look suspicious to Telegram. You can give each account its own SOCKS5 proxy in its settings.</p>
          </Step>
          <Step n={4} title="If an account says Logged out">
            <p>Someone ended its session (Telegram app → Settings → Devices) or Telegram did. Click it and choose <B>Log in again</B>.</p>
          </Step>
          <Step n={5} title="Login sessions stay private">
            <p>They're stored like passwords: the dashboard can save them but nobody can read them back. Removing an account here also logs it out of Telegram.</p>
          </Step>
        </Steps>
      )}
    </Modal>
  )
}

/** The "!" guide on the Security page. */
export function SecurityGuide({ onClose, start = 'dashboard' }: { onClose: () => void; start?: 'dashboard' | 'vps' }) {
  const [tab, setTab] = useState<'dashboard' | 'vps'>(start)
  return (
    <Modal title="How Security works" onClose={onClose} wide>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'dashboard', label: 'In the dashboard' }, { value: 'vps', label: 'On the VPS' }]} />

      {tab === 'dashboard' && (
        <Steps>
          <Step n={1} title="Have an account online in Reaction">
            <p>Security uses the same Telegram accounts as <B>Bot → Reaction</B>. Any account that shows a green dot there can be a guard.</p>
          </Step>
          <Step n={2} title="Make that account an admin of your group">
            <p>In Telegram, open the group → <B>Edit</B> → <B>Administrators</B> → <B>Add admin</B>, and choose the account.</p>
            <p>Switch on <B>Delete messages</B> and <B>Ban users</B>. The rest can stay off.</p>
          </Step>
          <Step n={3} title="Add the group here">
            <p>On <B>Groups</B>, click <B>Add group</B>, paste the group's @name, link or invite link, and pick the guard account.</p>
            <p>It checks the admin rights for you. A green <B>Ready</B> means it's guarding.</p>
          </Step>
          <Step n={4} title="Add rules">
            <p><B>Name</B> rules catch people whose name or username contains the text, even written as "N.S Trade Adm1n" or with look-alike letters. Good against fake admins.</p>
            <p><B>Word</B> rules catch messages that contain the word or phrase as whole words. Anything with a dot or slash, like <B>t.me/</B>, is caught anywhere in the message.</p>
            <p>For each rule choose what happens: <B>Delete message</B>, <B>Kick</B> (removed, can come back), or <B>Ban</B> (removed for good, all their messages deleted). Name rules also check people when they join.</p>
            <p>Your group's admins and your own accounts are never touched.</p>
          </Step>
          <Step n={5} title="Choose who gets the reports">
            <p>Click <B>Reports</B> at the top and type your team member's Telegram <B>@username</B>. Every time the guard acts, it sends them a short message from the guard account.</p>
            <p>Press <B>Send test</B> to check it arrives.</p>
          </Step>
          <Step n={6} title="Watch Activity">
            <p>Everything the guard did is listed there, with the reason. If something could not be done (for example a missing admin right), it says so.</p>
          </Step>
        </Steps>
      )}

      {tab === 'vps' && (
        <Steps>
          <Step n={1} title="Update the database (once)">
            <p>In Supabase, open <B>SQL Editor</B>, paste <B>supabase/migrations/0007_security.sql</B>, and press Run.</p>
          </Step>
          <Step n={2} title="Nothing new to install">
            <p>Security runs inside the same Reactor as Reaction on your Windows VPS. If you got a newer <B>reactor.mjs</B>, put it in the Reactor folder and double-click <B>restart.bat</B>.</p>
          </Step>
          <Step n={3} title="Check it">
            <p>The top right of this page should say <B>Reactor online</B>. To see the guard at work, double-click <B>logs.bat</B> in the Reactor folder.</p>
          </Step>
        </Steps>
      )}
    </Modal>
  )
}
