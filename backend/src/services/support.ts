import { z } from 'zod';
import { CONTACT_TOPICS, CONTACT_TOPIC_IDS, TICKET_CATEGORIES, TICKET_STATUSES, TICKET_TRANSITIONS, assertTransition, type SupportMessage, type SupportTicket } from '@rootslocker/shared';
import { newId, humanRef } from '../lib/ids';
import { parse, requiredText, text } from '../lib/validation';
import { sendEnquiryEmails } from './enquiry-emails';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { notify } from './notifications';

export const ticketInput = z.object({
  category: z.enum(TICKET_CATEGORIES),
  subject: requiredText(160),
  message: requiredText(5000),
  relatedEntity: z.object({ type: z.enum(['SHOPPING_REQUEST', 'LOCKER_ITEM', 'SHIPMENT', 'PAYMENT', 'ORDER']), id: z.string().max(40) }).optional(),
});

export function newMessage(ticketId: string, authorType: SupportMessage['authorType'], body: string, internal: boolean, now: string, authorId?: string, authorName?: string): SupportMessage {
  return { id: newId(), ticketId, authorType, authorId, authorName, body, internal, createdAt: now };
}

export async function createTicket(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(ticketInput, input);
  const now = deps.clock.now().toISOString();
  const ticket: SupportTicket = {
    id: newId(),
    ticketNumber: humanRef('T'),
    userId,
    category: data.category,
    subject: data.subject,
    status: 'OPEN',
    relatedEntity: data.relatedEntity,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.tickets.create(ticket);
  await deps.repos.tickets.messages.add(ticket.id, newMessage(ticket.id, 'CUSTOMER', data.message, false, now, userId));
  await audit(deps, actor, 'ticket.created', { type: 'TICKET', id: ticket.id, userId }, undefined, { category: ticket.category });
  return ticket;
}

/** Public contact form → guest ticket. Rate limiting is enforced by AWS WAF on /public/contact. */
export const contactInput = z.object({
  name: requiredText(120),
  email: z.string().trim().toLowerCase().email().max(200),
  subject: requiredText(160),
  message: requiredText(5000),
  topic: z.enum(CONTACT_TOPIC_IDS).optional(),
  /** Honeypot: real users never fill this hidden field. */
  website: z.string().max(0).optional(),
});

export async function createContactTicket(deps: Deps, input: unknown) {
  const data = parse(contactInput, input);
  const now = deps.clock.now().toISOString();
  const ticket: SupportTicket = {
    id: newId(),
    ticketNumber: humanRef('T'),
    guestEmail: data.email,
    guestName: data.name,
    category: data.topic === 'shipping-quote' ? 'SHIPPING_QUOTE' : data.topic === 'personal-shopping' ? 'SHOPPING_REQUEST' : 'GENERAL',
    subject: data.subject,
    status: 'OPEN',
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.tickets.create(ticket);
  const topicLabel = CONTACT_TOPICS.find((t) => t.id === data.topic)?.label;
  const body = topicLabel ? `Topic: ${topicLabel}\n\n${data.message}` : data.message;
  await deps.repos.tickets.messages.add(ticket.id, newMessage(ticket.id, 'CUSTOMER', body, false, now, undefined, data.name));
  const { acknowledgementSent } = await sendEnquiryEmails(deps, {
    kind: 'CONTACT',
    reference: ticket.ticketNumber,
    ticketId: ticket.id,
    name: data.name,
    email: data.email,
    details: `${topicLabel ? `Topic: ${topicLabel}\n` : ''}Subject: ${data.subject}\n\n${data.message}`,
  });
  return { ticketNumber: ticket.ticketNumber, acknowledgementSent };
}

export async function listCustomerTickets(deps: Deps, userId: string) {
  return deps.repos.tickets.listAllByOwner(userId);
}

export async function getCustomerTicket(deps: Deps, userId: string, id: string) {
  const ticket = await deps.repos.tickets.getOwned(id, userId, 'Ticket');
  const messages = (await deps.repos.tickets.messages.list(id)).filter((m) => !m.internal);
  // Staff identities are not exposed to customers.
  return { ...ticket, assignedTo: undefined, messages: messages.map((m) => ({ ...m, authorId: m.authorType === 'CUSTOMER' ? m.authorId : undefined })) };
}

export async function customerReply(deps: Deps, userId: string, id: string, input: unknown) {
  const { message } = parse(z.object({ message: requiredText(5000) }), input);
  const ticket = await deps.repos.tickets.getOwned(id, userId, 'Ticket');
  const now = deps.clock.now().toISOString();
  const msg = await deps.repos.tickets.messages.add(id, newMessage(id, 'CUSTOMER', message, false, now, userId));
  const status = ['WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'].includes(ticket.status) ? 'OPEN' : ticket.status;
  await deps.repos.tickets.save({ ...ticket, status, lastMessageAt: now });
  return msg;
}

export async function adminGetTicket(deps: Deps, id: string) {
  const ticket = await deps.repos.tickets.getOrThrow(id, 'Ticket');
  const [messages, customer] = await Promise.all([
    deps.repos.tickets.messages.list(id),
    ticket.userId ? deps.repos.users.get(ticket.userId) : undefined,
  ]);
  return { ...ticket, messages, customer: customer && { userId: customer.userId, fullName: customer.fullName, email: customer.email, lockerId: customer.lockerId } };
}

export const adminReplyInput = z.object({ message: requiredText(5000), internal: z.boolean().default(false) });

export async function adminReply(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(adminReplyInput, input);
  const ticket = await deps.repos.tickets.getOrThrow(id, 'Ticket');
  const now = deps.clock.now().toISOString();
  const msg = await deps.repos.tickets.messages.add(id, newMessage(id, 'ADMIN', data.message, data.internal, now, actor.id, 'RootsLocker Support'));
  if (!data.internal) {
    const status = ticket.status === 'OPEN' || ticket.status === 'ASSIGNED' ? 'WAITING_FOR_CUSTOMER' : ticket.status;
    await deps.repos.tickets.save({ ...ticket, status, lastMessageAt: now });
    if (ticket.userId) await notify(deps, ticket.userId, 'SUPPORT_REPLY', { ticketNumber: ticket.ticketNumber, subject: ticket.subject }, `/account/support/view/?id=${id}`);
    else if (ticket.guestEmail) {
      await deps.email.send({ to: ticket.guestEmail, subject: `Re: ${ticket.subject} [${ticket.ticketNumber}]`, text: `${data.message}\n\n— RootsLocker Support` });
    }
  }
  await audit(deps, actor, data.internal ? 'ticket.internal_note' : 'ticket.replied', { type: 'TICKET', id, userId: ticket.userId });
  return msg;
}

export const adminUpdateTicketInput = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  assignedTo: text(100).optional(),
});

export async function adminUpdateTicket(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(adminUpdateTicketInput, input);
  const ticket = await deps.repos.tickets.getOrThrow(id, 'Ticket');
  const next = { ...ticket };
  if (data.status && data.status !== ticket.status) {
    assertTransition('Ticket', TICKET_TRANSITIONS, ticket.status, data.status);
    next.status = data.status;
  }
  if (data.assignedTo !== undefined) {
    next.assignedTo = data.assignedTo || undefined;
    if (data.assignedTo && next.status === 'OPEN') next.status = 'ASSIGNED';
  }
  const saved = await deps.repos.tickets.save(next);
  await audit(deps, actor, 'ticket.updated', { type: 'TICKET', id, userId: ticket.userId }, ticket, saved);
  return saved;
}
