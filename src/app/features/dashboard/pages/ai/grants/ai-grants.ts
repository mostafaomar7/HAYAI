import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AiAccount,
  AiAllocation,
  AiAllocationSource,
  AiInsightsService
} from '../../../../../core/services/ai-insights.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { debounce } from '../../../../../shared/utils/debounce.util';
import { DialogService } from '../../../../../core/services/dialog.service';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../../shared/directives/can-manage.directive';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';

/**
 * Token grants: what each account was given, by whom and how much is left
 * (backend brief of 2026-10-22).
 *
 * Three sources sit in one list and mean very different things —
 * `subscription` is a doctor's plan allowance that arrives by itself,
 * `purchase` was paid for, and `admin_grant` is somebody here deciding to
 * spend money. The filter exists so the third can be read on its own.
 *
 * A grant made here notifies nobody. A patient who asked through the app is
 * answered from the token-request queue instead, which tells them and records
 * the note they read.
 */
@Component({
  selector: 'app-ai-grants',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, CanManageDirective, PaginationComponent],
  templateUrl: './ai-grants.html',
  styleUrls: ['../../website/shared/website.shared.css', './ai-grants.css']
})
export class AiGrants {
  private svc = inject(AiInsightsService);
  private dialog = inject(DialogService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private i18n = inject(I18nService);

  readonly sources: AiAllocationSource[] = ['admin_grant', 'purchase', 'subscription', 'loyalty_points'];

  loading = signal(true);
  failed = signal(false);
  items = signal<AiAllocation[]>([]);
  total = signal(0);

  source = signal<'' | AiAllocationSource>('');
  userId = signal<number | null>(null);
  userName = signal('');
  /** From an approved request: the row worth pointing at. */
  highlight = signal<number | null>(null);

  readonly perPage = 15;
  page = signal(1);

  // ---- the grant form ----
  formOpen = signal(false);
  saving = signal(false);
  formError = signal<string | null>(null);
  fieldErrors = signal<Record<string, string>>({});
  // The account is picked from a search (2026-11-30), never typed as a
  // number: a doctor's profile number is not their account number, and a
  // typed id could silently grant to a deleted clinic.
  fSearch = signal('');
  results = signal<AiAccount[]>([]);
  searching = signal(false);
  searched = signal(false);
  picked = signal<AiAccount | null>(null);
  private searchSeq = 0;
  fTokens = signal('');
  fEndsAt = signal('');
  fNotes = signal('');

  readonly notesMax = 500;
  readonly minDate = new Date().toISOString().slice(0, 10);

  constructor() {
    this.route.queryParamMap.subscribe(q => {
      const s = q.get('source') as AiAllocationSource | null;
      this.source.set(s && this.sources.includes(s) ? s : '');
      const u = Number(q.get('user_id'));
      this.userId.set(Number.isFinite(u) && u > 0 ? u : null);
      this.userName.set(q.get('user_name') || '');
      const h = Number(q.get('highlight'));
      this.highlight.set(Number.isFinite(h) && h > 0 ? h : null);
      this.page.set(Math.max(1, Number(q.get('page')) || 1));
      this.load();
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.allocations({
      ...(this.source() ? { source: this.source() as AiAllocationSource } : {}),
      ...(this.userId() ? { user_id: this.userId()! } : {}),
      page: this.page(),
      per_page: this.perPage
    }).subscribe({
      next: r => {
        this.items.set(r.items);
        this.total.set(r.pagination.total);
        this.loading.set(false);
      },
      error: () => {
        this.items.set([]);
        this.total.set(0);
        this.failed.set(true);
        this.loading.set(false);
      }
    });
  }

  private navigate(patch: Record<string, string | number | null>): void {
    const current: Record<string, string | number | null> = {
      source: this.source() || null,
      user_id: this.userId(),
      user_name: this.userName() || null,
      highlight: this.highlight(),
      page: this.page() > 1 ? this.page() : null
    };
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { ...current, page: null, ...patch }
    });
  }

  setSource(v: string): void { this.navigate({ source: v || null }); }
  clearUser(): void { this.navigate({ user_id: null, user_name: null, highlight: null }); }
  goToPage(page: number): void { this.navigate({ page: page > 1 ? page : null }); }

  // ---------------------------------------------------------------- form

  openForm(): void {
    this.formOpen.set(true);
    this.formError.set(null);
    this.fieldErrors.set({});
    // Arriving for one account: look it up by its account number and pick it
    // when the search returns exactly that account.
    const uid = this.userId();
    if (uid && !this.picked()) {
      this.fSearch.set(String(uid));
      this.runSearch(String(uid), uid);
    }
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.searchSeq++;
    this.fSearch.set('');
    this.results.set([]);
    this.searched.set(false);
    this.searching.set(false);
    this.picked.set(null);
    this.fTokens.set('');
    this.fEndsAt.set('');
    this.fNotes.set('');
  }

  setSearch(v: string): void {
    this.fSearch.set(v);
    this.picked.set(null);
    this.fieldErrors.update(({ user_id: _drop, ...rest }) => rest);
    const q = v.trim();
    if (!q) {
      this.results.set([]);
      this.searched.set(false);
      return;
    }
    this.searchLater(q);
  }

  private searchLater = debounce((q: string) => this.runSearch(q), 300);

  private runSearch(q: string, autoPickId: number | null = null): void {
    const seq = ++this.searchSeq;
    this.searching.set(true);
    this.svc.accounts(q.slice(0, 100)).subscribe({
      next: rows => {
        if (seq !== this.searchSeq) return; // an older answer, after a newer question
        this.searching.set(false);
        this.searched.set(true);
        this.results.set(rows ?? []);
        const exact = autoPickId ? (rows ?? []).find(r => r.id === autoPickId) : null;
        if (exact) this.pick(exact);
      },
      error: () => {
        if (seq !== this.searchSeq) return;
        this.searching.set(false);
        this.searched.set(true);
        this.results.set([]);
      }
    });
  }

  pick(a: AiAccount): void {
    this.picked.set(a);
    this.results.set([]);
    this.fieldErrors.update(({ user_id: _drop, ...rest }) => rest);
  }

  unpick(): void {
    this.picked.set(null);
    if (this.fSearch().trim()) this.runSearch(this.fSearch().trim());
  }

  /** "name · type · phone · balance" pieces for a search row. */
  accountType(a: AiAccount | null | undefined): string {
    const t = (a?.user_type || '').trim();
    if (!t) return '—';
    return ['patient', 'tourist', 'doctor'].includes(t) ? this.i18n.translate(`ai.requests.type.${t}`) : t;
  }

  accountName(a: AiAccount | null | undefined): string {
    return (a?.name || '').trim() || a?.phone || a?.email || (a ? `#${a.id}` : '—');
  }
  setTokens(v: string): void { this.fTokens.set(v); }
  setEndsAt(v: string): void { this.fEndsAt.set(v); }
  setNotes(v: string): void { this.fNotes.set(v); }

  private asInt(v: string): number {
    const n = Number(String(v).trim());
    return Number.isInteger(n) ? n : NaN;
  }

  tokensValue = computed(() => this.asInt(this.fTokens()));
  notesTooLong = computed(() => this.fNotes().length > this.notesMax);

  canSubmit = computed(() =>
    !this.saving() &&
    !!this.picked() &&
    this.tokensValue() > 0 &&
    !this.notesTooLong()
  );

  async submit(): Promise<void> {
    if (!this.canSubmit()) return;

    // Real AI spend, and nobody is told it happened. Worth a stop.
    const account = this.picked()!;
    const ok = await this.dialog.confirm({
      title: 'ai.grants.confirm_title',
      text: 'ai.grants.confirm_text',
      confirmText: 'ai.grants.submit',
      params: { count: this.num(this.tokensValue()), name: this.accountName(account), id: account.id }
    });
    if (!ok) return;

    this.saving.set(true);
    this.formError.set(null);
    this.fieldErrors.set({});
    this.svc.createAllocation({
      user_id: account.id,
      tokens: this.tokensValue(),
      ends_at: this.fEndsAt().trim() || null,
      notes: this.fNotes().trim() || null
    }).subscribe({
      next: res => {
        this.saving.set(false);
        const after = res?.user?.available_tokens;
        const count = this.num(this.tokensValue());
        this.closeForm();
        // The balance AFTER the grant, as the API returns it on 201.
        if (typeof after === 'number') {
          this.dialog.toast('success', 'ai.grants.created_toast_balance', { count, name: this.accountName({ ...account, ...(res.user ?? {}) } as AiAccount), balance: this.num(after) });
        } else {
          this.dialog.toast('success', 'ai.grants.created_toast');
        }
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        const body = err.error as { errors?: Record<string, string[]>; error_code?: string; user_type?: string; data?: { user_type?: string } } | null;
        const errors = body?.errors;
        // The account cannot take a grant: say why, under the account picker.
        if (body?.error_code === 'AI_GRANT_ACCOUNT_ERASED' || body?.error_code === 'AI_GRANT_ACCOUNT_NOT_ELIGIBLE') {
          const type = body.user_type ?? body.data?.user_type ?? '';
          this.fieldErrors.set({
            user_id: body.error_code === 'AI_GRANT_ACCOUNT_ERASED'
              ? this.i18n.translate('ai.grants.err_erased')
              : this.i18n.translate('ai.grants.err_not_eligible', { type: type || '—' })
          });
          this.picked.set(null);
          return;
        }
        if (err.status === 422 && errors) {
          const flat: Record<string, string> = {};
          for (const [k, v] of Object.entries(errors)) flat[k] = Array.isArray(v) ? v[0] : String(v);
          this.fieldErrors.set(flat);
          return;
        }
        this.formError.set(
          (err.error as { message?: string } | null)?.message || 'ai.grants.save_failed'
        );
      }
    });
  }

  // ---------------------------------------------------------------- render

  who(a: AiAllocation): string {
    const u = a.user;
    if (!u) return '—';
    return (u.name || '').trim() || `#${u.id}`;
  }

  /**
   * The account type, translated when it is one we know and printed as it
   * arrived when it is not. Grants reach doctors as well as patients, so the
   * list here is wider than the token queue's.
   */
  typeKey(a: AiAllocation): string {
    const type = (a.user?.user_type || '').trim();
    if (!type) return '';
    return ['patient', 'tourist', 'doctor'].includes(type)
      ? `ai.requests.type.${type}`
      : type;
  }

  sourceKey(a: AiAllocation): string {
    const s = String(a.source || '');
    return this.sources.includes(s as AiAllocationSource) ? `ai.grants.source.${s}` : (s || '—');
  }

  sourceClass(a: AiAllocation): string {
    const s = String(a.source || '');
    if (s === 'admin_grant') return 'pill-approved';
    if (s === 'purchase' || s === 'loyalty_points') return 'pill-ok';
    return 'pill-draft';
  }

  /** `Token request #12. …` — the request this grant came from, if any. */
  requestId(a: AiAllocation): number | null {
    const m = /^Token request #(\d+)\./.exec(a.notes || '');
    return m ? Number(m[1]) : null;
  }

  usedPercent(a: AiAllocation): number {
    const total = a.tokens ?? 0;
    if (!total) return 0;
    return Math.min(100, Math.round(((a.consumed_tokens ?? 0) / total) * 100));
  }

  num(v: number | null | undefined): string {
    return typeof v === 'number' ? v.toLocaleString('en') : '—';
  }

  usageParams(a: AiAllocation): Record<string, string> {
    return { user_id: String(a.user?.id ?? ''), user_name: this.who(a) };
  }
}
