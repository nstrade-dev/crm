// Pure helpers for the chatbot menu tree. Nothing here touches the screen or the database.
import type { ChatMenu, MenuNode } from '@/lib/types'

export const ROOT = 'root'
export type Draft = Pick<ChatMenu, 'enabled' | 'tree' | 'fallback' | 'back_label' | 'home_label' | 'resume_hours'>
export type Where = 'before' | 'after' | 'inside'

const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10)

export const blank = (patch: Partial<MenuNode> = {}): MenuNode => ({ id: newId(), label: '', type: 'menu', text: '', url: '', tag: '', assignee_id: '', children: [], ...patch })

/** What a brand-new menu starts as, so nobody faces an empty page. */
export const starter = (): MenuNode =>
  blank({
    id: ROOT,
    text: 'Hi {name} 👋\nHow can we help?',
    children: [
      blank({ id: 'join', label: 'I want to join', text: 'Great! Here is how to get started.' }),
      blank({ id: 'products', label: 'Ask about products', text: 'What would you like to know?' }),
      blank({ id: 'team', label: 'Chat with team', type: 'team', text: 'A teammate will reply here shortly.' }),
    ],
  })

/** Same fields in the same order every time, so a saved menu and an edited one can be compared. */
function tidy(n: Partial<MenuNode>, trim: boolean): MenuNode {
  const t = (s?: string) => (trim ? (s ?? '').trim() : (s ?? ''))
  return { id: n.id || newId(), label: t(n.label), type: n.type ?? 'menu', text: t(n.text), url: t(n.url), tag: t(n.tag), assignee_id: n.assignee_id ?? '', children: (n.children ?? []).map((c) => tidy(c, trim)) }
}

export function toDraft(m?: Partial<Draft>, trim = false): Draft {
  return {
    enabled: m?.enabled ?? false,
    tree: m?.tree?.id ? tidy(m.tree, trim) : starter(),
    fallback: m?.fallback ?? 'menu',
    back_label: m?.back_label ?? '‹ Back',
    home_label: m?.home_label ?? 'Main menu',
    resume_hours: m?.resume_hours ?? 24,
  }
}

/** The buttons a screen shows. Only a screen of type `menu` has any. */
export const kids = (n: MenuNode) => (n.type === 'menu' ? n.children : [])

/** The screens from the first one down to the wanted one. */
export function pathTo(node: MenuNode, id: string, trail: MenuNode[] = []): MenuNode[] | null {
  const here = [...trail, node]
  if (node.id === id) return here
  for (const child of node.children) {
    const found = pathTo(child, id, here)
    if (found) return found
  }
  return null
}

export const count = (n: MenuNode): number => n.children.reduce((sum, c) => sum + 1 + count(c), 0)

/** Every change works on a copy, so undo is just "go back to the previous tree". */
function change(tree: MenuNode, fn: (find: (id: string) => MenuNode[] | null) => void): MenuNode {
  const next = structuredClone(tree)
  fn((id) => pathTo(next, id))
  return next
}

export const patchNode = (tree: MenuNode, id: string, patch: Partial<MenuNode>) =>
  change(tree, (find) => { const node = find(id)?.at(-1); if (node) Object.assign(node, patch) })

export const addChild = (tree: MenuNode, parentId: string, child: MenuNode) =>
  change(tree, (find) => { find(parentId)?.at(-1)?.children.push(child) })

export const removeNode = (tree: MenuNode, id: string) =>
  change(tree, (find) => { const parent = find(id)?.at(-2); if (parent) parent.children = parent.children.filter((c) => c.id !== id) })

/** Moves a button one place up (-1) or down (+1) among its neighbours. */
export const shiftNode = (tree: MenuNode, id: string, by: -1 | 1) =>
  change(tree, (find) => {
    const list = find(id)?.at(-2)?.children
    if (!list) return
    const i = list.findIndex((c) => c.id === id)
    const j = i + by
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
  })

/** Copies a button and everything under it, placing the copy right after the original. */
export function duplicateNode(tree: MenuNode, id: string): { tree: MenuNode; id: string } {
  const reId = (n: MenuNode): MenuNode => ({ ...n, id: newId(), children: n.children.map(reId) })
  let copyId = id
  const next = change(tree, (find) => {
    const path = find(id)
    const parent = path?.at(-2)
    if (!path || !parent) return
    const copy = reId(path.at(-1)!)
    copyId = copy.id
    parent.children.splice(parent.children.findIndex((c) => c.id === id) + 1, 0, copy)
  })
  return { tree: next, id: copyId }
}

/** Can `id` be dropped at this spot? Not onto itself, not inside its own branch, and never beside the first screen. */
export function canMove(tree: MenuNode, id: string, targetId: string, where: Where): boolean {
  const moving = pathTo(tree, id)?.at(-1)
  const target = pathTo(tree, targetId)?.at(-1)
  if (!moving || !target || id === ROOT || pathTo(moving, targetId)) return false
  return where === 'inside' ? target.type === 'menu' : targetId !== ROOT
}

export function moveNode(tree: MenuNode, id: string, targetId: string, where: Where): MenuNode {
  if (!canMove(tree, id, targetId, where)) return tree
  return change(tree, (find) => {
    const from = find(id)!
    const node = from.at(-1)!
    const oldParent = from.at(-2)!
    oldParent.children = oldParent.children.filter((c) => c.id !== id)
    const to = find(targetId)!
    if (where === 'inside') return void to.at(-1)!.children.push(node)
    const list = to.at(-2)!.children
    list.splice(list.findIndex((c) => c.id === targetId) + (where === 'after' ? 1 : 0), 0, node)
  })
}

export const validUrl = (url: string) => /^(https?|tg):\/\/\S+$/i.test(url.trim())

/** What still has to be filled in before this screen can go live. Null when it is fine. */
export function issue(n: MenuNode): string | null {
  if (n.id !== ROOT && !n.label.trim()) return 'Name the button'
  if (n.type === 'link') return validUrl(n.url) ? null : 'Add a link starting with https://'
  return n.text.trim() ? null : 'Write the message'
}

export function issues(tree: MenuNode): { id: string; message: string }[] {
  const mine = issue(tree)
  return [...(mine ? [{ id: tree.id, message: mine }] : []), ...kids(tree).flatMap(issues)]
}

export interface ScreenButton { label: string; to?: string; url?: string }

/** Exactly what the customer gets in Telegram for a screen. Mirrors `render` in the engine. */
export function screenOf(draft: Draft, path: MenuNode[], name = 'Alex'): { text: string; rows: ScreenButton[][] } {
  const node = path.at(-1)!
  const rows: ScreenButton[][] = kids(node)
    .filter((c) => c.label.trim() && (c.type !== 'link' || validUrl(c.url)))
    .map((c) => [c.type === 'link' ? { label: c.label, url: c.url } : { label: c.label, to: c.id }])
  const nav = navOf(draft, path)
  if (nav.length) rows.push(nav)
  return { text: (node.text.trim() || node.label).replaceAll('{name}', name), rows }
}

/** The Back / Main menu buttons added to every screen below the first. */
export function navOf(draft: Draft, path: MenuNode[]): ScreenButton[] {
  const nav: ScreenButton[] = []
  const parent = path.at(-2)
  if (parent && draft.back_label.trim()) nav.push({ label: draft.back_label, to: parent.id })
  if (path.length > 2 && draft.home_label.trim()) nav.push({ label: draft.home_label, to: ROOT })
  return nav
}
