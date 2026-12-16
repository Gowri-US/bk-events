import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Put, Req, Res } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { Apps, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthUser } from '../auth/auth.types.js';
import { INVITATION_SCRIPT } from './invitation-script.js';

const uuid = new ParseUUIDPipe();
export const INVITATION_TEMPLATES = ['marigold', 'peacock', 'rose', 'midnight'] as const;

export class InvitationDto {
  @IsIn(INVITATION_TEMPLATES) template!: (typeof INVITATION_TEMPLATES)[number];
  @IsString() @Length(1, 80) title!: string;
  @IsOptional() @IsString() @MaxLength(80) intro?: string;
  @IsOptional() @IsString() @MaxLength(160) hosts?: string;
  @IsOptional() @IsString() @MaxLength(400) message?: string;
  @IsOptional() @IsString() @MaxLength(200) venue?: string;
}

interface Content {
  title: string;
  intro: string;
  hosts: string;
  message: string;
  venue: string;
}

/** Digital invitation per event (docs/02 FR-EVT): card + film made in the guest's browser, so it costs nothing to run. */
@Injectable()
export class InvitationsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string, eventId: string, base: string) {
    await this.ownEvent(userId, eventId);
    const i = await this.prisma.invitation.findUnique({ where: { eventId } });
    return { invitation: i && view(i, base), templates: INVITATION_TEMPLATES };
  }

  /** Saving keeps the same link, so guests who already have it see the latest version. */
  async save(userId: string, eventId: string, dto: InvitationDto, base: string) {
    await this.ownEvent(userId, eventId);
    const clean = (v?: string) => v?.trim() ?? '';
    const content: Content = { title: clean(dto.title), intro: clean(dto.intro), hosts: clean(dto.hosts), message: clean(dto.message), venue: clean(dto.venue) };
    if (!content.title) throw AppError.rule('Add a title', [{ field: 'title', issue: 'required' }]);
    const data = { templateKey: dto.template, content: content as unknown as Prisma.InputJsonValue, publishedAt: new Date() };
    const i = await this.prisma.invitation.upsert({
      where: { eventId },
      create: { eventId, publicSlug: randomBytes(12).toString('base64url'), ...data },
      update: data,
    });
    return { invitation: view(i, base) };
  }

  /** The link stops working at once. */
  async remove(userId: string, eventId: string) {
    await this.ownEvent(userId, eventId);
    await this.prisma.invitation.deleteMany({ where: { eventId } });
  }

  async publicData(slug: string) {
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(slug)) return null;
    const i = await this.prisma.invitation.findUnique({ where: { publicSlug: slug }, include: { event: { select: { startsAt: true, timezone: true, deletedAt: true } } } });
    if (!i?.publishedAt || i.event.deletedAt) return null;
    const c = i.content as unknown as Content;
    const at = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: i.event.timezone, ...o }).format(i.event.startsAt);
    return { template: i.templateKey, ...c, date: at({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), time: at({ hour: 'numeric', minute: '2-digit' }) };
  }

  private async ownEvent(userId: string, eventId: string) {
    const e = await this.prisma.event.findFirst({ where: { id: eventId, customerId: userId, deletedAt: null }, select: { id: true } });
    if (!e) throw AppError.notFound('Event');
  }
}

function view(i: { templateKey: string; content: unknown; publicSlug: string; updatedAt: Date }, base: string) {
  return { template: i.templateKey, ...(i.content as Content), url: `${base}/invite/${i.publicSlug}`, updated_at: i.updatedAt };
}

/** Public address of this API: PUBLIC_WEB_URL in production, otherwise the host the app used to reach us. */
function baseUrl(req: Request): string {
  return (process.env.PUBLIC_WEB_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

@Controller('events/:id/invitation')
@Apps('CUSTOMER')
@RequirePermissions('event:manage')
export class EventInvitationController {
  constructor(private readonly svc: InvitationsService) {}

  @Get()
  get(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.svc.get(u.userId, id, baseUrl(req));
  }

  @Put()
  save(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: InvitationDto, @Req() req: Request) {
    return this.svc.save(u.userId, id, dto, baseUrl(req));
  }

  @Delete() @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    await this.svc.remove(u.userId, id);
  }
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Guest page. Everything inline under a per-request nonce; nothing is loaded from other sites. */
export function invitationPage(d: Record<string, string> | null, nonce: string): string {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">`;
  const css = `<style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:flex;flex-direction:column;align-items:center;gap:14px;padding:16px;background:#17141a;color:#f6f1ea;font:16px/1.5 system-ui,sans-serif}canvas{display:block;width:min(100%,calc((100dvh - 170px)*.5625));border-radius:18px;box-shadow:0 18px 60px rgba(0,0,0,.5)}.row{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}button{font:600 15px system-ui,sans-serif;padding:12px 18px;min-height:46px;border-radius:12px;border:1px solid #57505c;background:#2a252f;color:inherit;cursor:pointer}button.main{background:#f4b942;border-color:#f4b942;color:#2b1a00}button:disabled{opacity:.5;cursor:default}button:focus-visible{outline:3px solid #fff;outline-offset:2px}#note{margin:0;min-height:1.5em;text-align:center;color:#cfc6d6;font-size:14px}</style>`;
  if (!d) return `${head}<title>Invitation not found</title>${css}</head><body><h1>Invitation not found</h1><p>The link may be wrong, or the host removed it.</p></body></html>`;
  const label = [d.title, d.hosts, d.message, d.date, d.time, d.venue].filter(Boolean).join('. ');
  // `<` is escaped so text can never close the script element.
  const json = JSON.stringify(d).replace(/</g, '\\u003c');
  return `${head}<title>${escapeHtml(d.title)}</title><meta property="og:title" content="${escapeHtml(d.title)}"><meta property="og:description" content="${escapeHtml(`${d.date}${d.venue ? `, ${d.venue}` : ''}`)}">${css}</head>
<body><canvas id="c" role="img" aria-label="${escapeHtml(label)}"></canvas>
<div class="row"><button id="video" class="main">Save video</button><button id="image">Save card</button><button id="share">Share</button></div>
<p id="note" aria-live="polite"></p>
<script nonce="${nonce}">window.INVITE=${json};</script><script nonce="${nonce}">${INVITATION_SCRIPT}</script></body></html>`;
}

@Public()
@Controller('invite')
export class PublicInvitationController {
  constructor(private readonly svc: InvitationsService) {}

  @Get(':slug')
  async page(@Param('slug') slug: string, @Res() res: Response) {
    const d = await this.svc.publicData(slug);
    const nonce = randomBytes(16).toString('base64');
    res.status(d ? 200 : 404);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src blob: data:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    res.send(invitationPage(d, nonce));
  }
}

@Module({ controllers: [EventInvitationController, PublicInvitationController], providers: [InvitationsService] })
export class InvitationsModule {}
