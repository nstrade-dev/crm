// The chatbot menu: a tree of screens. Each screen is a message with buttons, and each button
// opens another screen, a link, the AI, or the team. The tree is built in the dashboard (Automation → Chatbot).
import { db, must } from '../db.ts';
import type { Button } from '../telegram/adapter.ts';
import type { ContactRow, ConversationRow } from '../types.ts';
import { queueOutbound, systemMessage } from './ai.ts';
import { tagContact } from './flows.ts';

export interface MenuNode {
  id: string;
  label: string;
  type: 'menu' | 'link' | 'ai' | 'team';
  text?: string;
  url?: string;
  tag?: string;
  assignee_id?: string;
  children?: MenuNode[];
}

export interface MenuRow {
  id: string;
  bot_id: string | null;
  enabled: boolean;
  tree: MenuNode;
  fallback: 'menu' | 'ai' | 'team';
  back_label: string;
  home_label: string;
  resume_hours: number;
}

export interface Tap {
  id: string;
  via: 'button' | 'back' | 'home';
}

export const ROOT = 'root';
const PREFIX = 'm:';
const RESEND_GAP_MS = 5_000;

/** A bot's own menu wins over the one shared by every bot. Returns null when there is none or it is switched off. */
export async function menuFor(botId: string): Promise<MenuRow | null> {
  const rows = must(await db.from('menus').select('*').or(`bot_id.is.null,bot_id.eq.${botId}`)) as MenuRow[];
  const menu = rows.find((r) => r.bot_id === botId) ?? rows[0];
  return menu?.enabled && menu.tree?.id ? menu : null;
}

/** Reads what a tapped menu button carries. Null for any other button. */
export function parseTap(data: string): Tap | null {
  if (!data.startsWith(PREFIX)) return null;
  const [id, flag] = data.slice(PREFIX.length).split(':');
  return id ? { id, via: flag === 'b' ? 'back' : flag === 'h' ? 'home' : 'button' } : null;
}

/** The screens from the first one down to the wanted one, or null when it no longer exists. */
export function pathTo(node: MenuNode, id: string, trail: MenuNode[] = []): MenuNode[] | null {
  const here = [...trail, node];
  if (node.id === id) return here;
  for (const child of node.children ?? []) {
    const found = pathTo(child, id, here);
    if (found) return found;
  }
  return null;
}

/** Buttons that are not finished in the editor are left out instead of breaking the whole screen. */
const usable = (n: MenuNode) => Boolean(n.label?.trim()) && (n.type !== 'link' || /^(https?|tg):\/\/\S+$/i.test(n.url ?? ''));

/** What the customer sees for a screen: its text, its own buttons, then Back / Main menu. */
export function render(menu: MenuRow, path: MenuNode[], name: string): { text: string; buttons: Button[][] } {
  const node = path.at(-1)!;
  const buttons: Button[][] = (node.type === 'menu' ? (node.children ?? []) : [])
    .filter(usable)
    .map((c) => [c.type === 'link' ? { text: c.label, url: c.url } : { text: c.label, data: PREFIX + c.id }]);

  const nav: Button[] = [];
  const parent = path.at(-2);
  if (parent && menu.back_label.trim()) nav.push({ text: menu.back_label, data: `${PREFIX}${parent.id}:b` });
  if (path.length > 2 && menu.home_label.trim()) nav.push({ text: menu.home_label, data: `${PREFIX}${ROOT}:h` });
  if (nav.length) buttons.push(nav);

  const text = (node.text?.trim() || node.label).replaceAll('{name}', name || 'there');
  return { text, buttons };
}

/** How a tap reads in the inbox, so the team can follow the path a customer took. */
export function tapLabel(menu: MenuRow, tap: Tap): string {
  if (tap.via === 'back') return menu.back_label;
  if (tap.via === 'home') return menu.home_label;
  return pathTo(menu.tree, tap.id)?.at(-1)?.label ?? menu.home_label;
}

/**
 * Shows a screen and does what it stands for. A tapped button rewrites the message it sits on (`editMessageId`);
 * anything else arrives as a new message. A screen that was deleted since falls back to the first one.
 */
export async function openScreen(menu: MenuRow, conv: ConversationRow, contact: ContactRow, id: string, editMessageId?: number) {
  const path = pathTo(menu.tree, id) ?? [menu.tree];
  const node = path.at(-1)!;
  const { text, buttons } = render(menu, path, contact.name);
  await queueOutbound(conv.id, { text, sender_type: 'bot', buttons: buttons.length ? buttons : undefined, edit_message_id: editMessageId });

  const patch: Record<string, unknown> = { menu_shown_at: new Date().toISOString() };
  if (node.type === 'team') {
    // The bot's own reply marked the chat as read; a chat waiting for a person has to stand out in the inbox.
    Object.assign(patch, { handler: 'team', status: 'open', unread: 1 });
    if (node.assignee_id) patch.assignee_id = node.assignee_id;
  } else if (node.type === 'ai') {
    patch.handler = 'ai';
  } else if (conv.handler === 'ai') {
    patch.handler = 'bot';
  }
  must(await db.from('conversations').update(patch).eq('id', conv.id));

  if (node.type === 'team' && conv.handler !== 'team') await systemMessage(conv.id, 'Asked for the team');
  if (node.tag) await tagContact(contact.id, node.tag);
}

/**
 * Decides what a typed message (not a tap) does while a menu is on.
 * 'done' = the menu answered, 'ai' = the AI should answer, 'team' = leave it to the people in the inbox.
 */
export async function onTyped(menu: MenuRow, conv: ConversationRow, contact: ContactRow, text: string): Promise<'done' | 'ai' | 'team'> {
  const lastActivity = Math.max(Date.parse(conv.last_inbound_at ?? '') || 0, Date.parse(conv.last_outbound_at ?? '') || 0);
  const quiet = menu.resume_hours > 0 && Date.now() - lastActivity > menu.resume_hours * 3_600_000;
  const restart = /^\/(start|menu)\b/i.test(text.trim());
  const firstTime = !conv.menu_shown_at && conv.handler !== 'team';

  if (restart || quiet || firstTime) {
    if (conv.handler !== 'bot') must(await db.from('conversations').update({ handler: 'bot' }).eq('id', conv.id));
    await openScreen(menu, { ...conv, handler: 'bot' }, contact, ROOT);
    return 'done';
  }
  if (conv.handler === 'team') return 'team';
  if (conv.handler === 'ai' || menu.fallback === 'ai') return 'ai';
  if (menu.fallback === 'team') {
    must(await db.from('conversations').update({ handler: 'team', status: 'open' }).eq('id', conv.id));
    await systemMessage(conv.id, 'Sent to the team');
    return 'team';
  }
  // Several quick messages in a row ("hi", "hello?") get one menu, not three.
  if (Date.now() - Date.parse(conv.menu_shown_at ?? '') > RESEND_GAP_MS) await openScreen(menu, conv, contact, ROOT);
  return 'done';
}
