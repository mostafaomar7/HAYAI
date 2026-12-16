import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { HdChatAttachment, HdChatMessage, HdConversation, HdSupportRow, hdErrorCode } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, clientId } from '../hd-shared';

/**
 * Part F: one customer-service chat. The agent sees the messages from the
 * hand-over only, never the earlier medical chat. New messages are polled
 * every 5 seconds while the page is open. Only the agent who claimed the
 * chat writes, and only while it is in support mode: `me.can_write` already
 * applies those rules, so the composer follows it.
 */
@Component({
  selector: 'app-hd-support-chat',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink],
  templateUrl: './hd-support-chat.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css', './hd-support-chat.css']
})
export class HdSupportChatPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_support';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);
  private scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  readonly id = Number(this.route.snapshot.paramMap.get('id'));
  readonly pollMs = 5_000;
  readonly pageSize = 50;

  loading = signal(true);
  /** `gone`: resolved, or no longer this agent's (the API answers 404). */
  state = signal<'ok' | 'gone' | 'failed'>('ok');
  row = signal<HdSupportRow | null>(null);
  conv = signal<HdConversation | null>(null);
  messages = signal<HdChatMessage[]>([]);
  olderLoading = signal(false);
  hasOlder = signal(true);
  draft = signal('');
  files = signal<File[]>([]);
  sending = signal(false);
  sendError = signal<string | null>(null);
  claiming = signal(false);
  resolving = signal(false);

  readonly canWrite = computed(() => this.canManage() && this.conv()?.me?.can_write === true);
  readonly claimedByMe = computed(() => {
    const a = this.row()?.support_agent; const me = this.auth.currentUser() as { id?: number } | null;
    return !!a && !!me && a.id === me.id;
  });
  readonly lastSeq = computed(() => this.messages().reduce((m, x) => Math.max(m, x.seq ?? 0), 0));

  constructor() {
    super();
    this.loadAll();
    let tick = 0;
    const timer = setInterval(() => {
      if (this.state() !== 'ok' || this.loading()) return;
      this.poll();
      // The header (who holds it, can I write) changes less often.
      if (++tick % 6 === 0) this.refreshHeader();
    }, this.pollMs);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  loadAll(): void {
    this.loading.set(true);
    this.state.set('ok');
    this.svc.supportRow(this.id).subscribe({
      next: r => {
        this.row.set(r);
        this.svc.conversation(this.id).subscribe({
          next: c => {
            this.conv.set(c);
            this.svc.messages(this.id, { limit: this.pageSize }).subscribe({
              next: list => { this.merge(list); this.hasOlder.set(list.length >= this.pageSize); this.loading.set(false); this.scrollDown(); },
              error: e => this.onLoadError(e)
            });
          },
          error: e => this.onLoadError(e)
        });
      },
      error: e => this.onLoadError(e)
    });
  }

  private onLoadError(e: unknown): void {
    this.loading.set(false);
    this.state.set((e as { status?: number })?.status === 404 ? 'gone' : 'failed');
  }

  private refreshHeader(): void {
    this.svc.supportRow(this.id).subscribe({
      next: r => this.row.set(r),
      error: e => { if ((e as { status?: number })?.status === 404) this.state.set('gone'); }
    });
    this.svc.conversation(this.id).subscribe({ next: c => this.conv.set(c), error: () => {} });
  }

  private poll(): void {
    this.svc.messages(this.id, { after_seq: this.lastSeq(), limit: 200 }).subscribe({
      next: list => { if (list.length) { const atEnd = this.nearBottom(); this.merge(list); if (atEnd) this.scrollDown(); } },
      error: e => { if ((e as { status?: number })?.status === 404) this.state.set('gone'); }
    });
  }

  loadOlder(): void {
    const first = this.messages()[0];
    if (!first || this.olderLoading()) return;
    this.olderLoading.set(true);
    this.svc.messages(this.id, { before_seq: first.seq, limit: this.pageSize }).subscribe({
      next: list => { this.merge(list); this.hasOlder.set(list.length >= this.pageSize); this.olderLoading.set(false); },
      error: () => this.olderLoading.set(false)
    });
  }

  /** By id, ordered by `seq`: polls and sends may bring the same message twice. */
  private merge(list: HdChatMessage[]): void {
    const byId = new Map(this.messages().map(m => [m.id, m]));
    for (const m of list) if (m && m.id !== undefined) byId.set(m.id, m);
    this.messages.set([...byId.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)));
  }

  private nearBottom(): boolean {
    const el = this.scroller()?.nativeElement;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  private scrollDown(): void {
    setTimeout(() => { const el = this.scroller()?.nativeElement; if (el) el.scrollTop = el.scrollHeight; });
  }

  // --------------------------------------------------------------- display

  /** ISO-8601 UTC from the chat API, in the browser's own time. */
  time(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const p2 = (n: number) => String(n).padStart(2, '0');
    // The dashboard's usual "Y-m-d H:i" shape, in local time, LTR-isolated for Arabic.
    return '⁦' + `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}` + '⁩';
  }

  roleName(m: HdChatMessage): string {
    const k = 'hd.su.role.' + m.sender_role;
    const t = this.i18n.translate(k);
    return t === k ? m.sender_role : t;
  }

  isMine(m: HdChatMessage): boolean { return m.sender_role === 'support'; }

  attName(a: HdChatAttachment): string { return a.name || a.file_name || ('#' + a.id); }

  openAttachment(a: HdChatAttachment): void {
    const url = a.url || this.svc.attachmentUrl(this.id, a.id);
    // A protected file: fetched with the Bearer token, then shown from memory.
    const win = window.open('', '_blank');
    this.svc.fetchFile(url).subscribe({
      next: blob => { const u = URL.createObjectURL(blob); if (win) win.location.href = u; else window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60_000); },
      error: e => { win?.close(); this.fail(e); }
    });
  }

  // --------------------------------------------------------------- actions

  claim(): void {
    if (this.claiming()) return;
    this.claiming.set(true);
    this.svc.claimSupport(this.id).subscribe({
      next: r => { this.claiming.set(false); this.row.set(r); this.refreshHeader(); this.dialog.toast('success', 'hd.su.claimed_done'); },
      error: e => {
        this.claiming.set(false);
        if (hdErrorCode(e) === 'SUPPORT_CLAIMED') { this.dialog.error('hd.su.claim_title', 'hd.code.SUPPORT_CLAIMED'); this.refreshHeader(); return; }
        this.fail(e);
      }
    });
  }

  async resolve(): Promise<void> {
    if (this.resolving()) return;
    const note = await this.dialog.prompt({
      title: 'hd.su.resolve_title', text: 'hd.su.resolve_text', inputType: 'textarea', confirmText: 'hd.su.resolve'
    });
    if (note === null) return;
    this.resolving.set(true);
    this.svc.resolveSupport(this.id, note.trim() || null).subscribe({
      next: r => {
        this.resolving.set(false);
        this.dialog.toast('success', r?.mode === 'doctor' ? 'hd.su.resolved_doctor' : 'hd.su.resolved_assistant');
        this.router.navigate(['/dashboard/hayai-doctors/support']);
      },
      error: e => {
        this.resolving.set(false);
        if ((e as { status?: number })?.status === 404) { this.state.set('gone'); return; }
        this.fail(e);
      }
    });
  }

  onFiles(input: HTMLInputElement): void {
    const picked = Array.from(input.files ?? []);
    input.value = '';
    this.files.set([...this.files(), ...picked].slice(0, 5));
  }
  dropFile(i: number): void { this.files.update(l => l.filter((_, j) => j !== i)); }

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); }
  }

  send(): void {
    const body = this.draft().trim();
    const files = this.files();
    if (this.sending() || (!body && !files.length) || !this.canWrite()) return;
    this.sending.set(true);
    this.sendError.set(null);
    const cid = clientId();
    const call = files.length ? this.svc.sendFiles(this.id, files, fileType(files), body || null, cid) : this.svc.sendText(this.id, body, cid);
    call.subscribe({
      next: m => {
        this.sending.set(false);
        this.draft.set('');
        this.files.set([]);
        if (m && m.id !== undefined) this.merge([m]);
        this.scrollDown();
      },
      error: e => {
        this.sending.set(false);
        if (hdErrorCode(e) === 'CONVERSATION_READ_ONLY') { this.sendError.set('hd.code.CONVERSATION_READ_ONLY'); this.refreshHeader(); return; }
        if ((e as { status?: number })?.status === 404) { this.state.set('gone'); return; }
        this.sendError.set(this.errorText(e));
      }
    });
  }
}

/** One type per send: the server takes `type` for the whole message. */
function fileType(files: File[]): string {
  const t = files[0]?.type ?? '';
  if (files.every(f => f.type.startsWith('image/'))) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'voice';
  return 'document';
}
