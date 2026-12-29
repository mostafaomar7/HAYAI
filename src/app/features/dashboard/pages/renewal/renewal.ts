import { Component, HostListener, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RenewalItem, RenewalQuery, SubscriptionsService } from '../../../../core/services/subscriptions.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { Plan, PlansService } from '../../../../core/services/plans.service';
import { LookupItem, LookupsService } from '../../../../core/services/lookups.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { PaginationComponent } from '../../../../shared/ui/pagination.component/pagination.component';
import { debounce } from '../../../../shared/utils/debounce.util';
import { I18nService } from '../../../../core/i18n/i18n.service';

@Component({
  selector: 'app-renewal',
  standalone: true,
  imports: [CommonModule, CanManageDirective, TPipe, PaginationComponent],
  templateUrl: './renewal.html',
  styleUrl: './renewal.css'
})
export class Renewal {
  private svc = inject(SubscriptionsService);
  private dialog = inject(DialogService);
  private plans = inject(PlansService);
  private lookups = inject(LookupsService);
  private i18n = inject(I18nService);

  loading = signal(true);
  showFilter = false;
  search = signal('');
  userTypeFilter = signal('');
  planFilter = signal('');
  renewalUsers = signal<RenewalItem[]>([]);
  selectedIds = signal<Set<number>>(new Set());
  /** Months to add; empty = each account's own plan length. One value for the whole call. */
  months = signal('');
  monthsError = signal(false);
  /**
   * A renewal call is running. Everything that renews is disabled meanwhile:
   * a second call would add the months again.
   */
  busy = signal(false);

  readonly perPage = 15;
  page = signal(1);
  total = signal(0);
  /** How far ahead the API looks, from `meta.window_days` (7 on 2026-11-19). */
  windowDays = signal(7);
  /** Days an ended term stays usable, from `meta.grace_days` (2 on 2026-11-19). */
  graceDays = signal(2);

  plansList = signal<Plan[]>([]);
  userTypes = signal<LookupItem[]>([]);

  // Fallback if /lookups/user-types fails — these are the provider types that have subscriptions.
  readonly defaultUserTypes: LookupItem[] = [
    { id: 'doctor', label: 'Doctor' },
    { id: 'hospital', label: 'Hospital' },
    { id: 'senior_care', label: 'Senior Care' },
    { id: 'clinic', label: 'Clinic' },
    { id: 'pharmacy', label: 'Pharmacy' },
    { id: 'lab', label: 'Lab / Radiology' },
    { id: 'medical_issuance', label: 'Medical Insurance' },
    { id: 'home_care', label: 'Home Care' },
    { id: 'physical_therapy', label: 'Physical Therapy' },
    { id: 'employment_office', label: 'Employment Office' },
    { id: 'medical_devices', label: 'Medical Devices' }
  ];

  constructor() {
    this.load();
    this.plans.list({ per_page: 100 }).subscribe({
      next: r => this.plansList.set(r.items),
      error: () => this.plansList.set([])
    });
    this.lookups.userTypes().subscribe({
      next: items => {
        // exclude patient/tourist (they don't have plans)
        const filtered = items.filter(i => !['patient', 'tourist'].includes(String(i.id)));
        this.userTypes.set(filtered.length ? filtered : this.defaultUserTypes);
      },
      error: () => this.userTypes.set(this.defaultUserTypes)
    });
  }

  /**
   * The filters the list is showing. Shared by `load()` and "Renew All", so
   * the bulk renew acts on the rows the admin filtered down to and not on
   * every account in the renewal list. Empty filters are left out.
   */
  private filters(): Pick<RenewalQuery, 'search' | 'user_type' | 'plan_id'> {
    return {
      search: this.search() || undefined,
      user_type: this.userTypeFilter() || undefined,
      plan_id: this.planFilter() ? Number(this.planFilter()) : undefined
    };
  }

  load() {
    this.loading.set(true);
    this.svc.renewals({
      page: this.page(),
      per_page: this.perPage,
      ...this.filters()
    }).subscribe({
      next: r => {
        // Renewing the last row of the last page leaves us past the end.
        if (!r.items.length && this.page() > 1) {
          this.page.update(p => p - 1);
          this.load();
          return;
        }
        this.renewalUsers.set(r.items);
        this.total.set(r.pagination.total);
        const days = Number(r.meta?.["window_days"]);
        if (days > 0) this.windowDays.set(days);
        const grace = Number(r.meta?.["grace_days"]);
        if (grace >= 0 && r.meta?.["grace_days"] != null) this.graceDays.set(grace);
        this.selectedIds.set(new Set());
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Search and filters change the result set — restart from page 1. */
  private reload() { this.page.set(1); this.load(); }

  /**
   * The row is not a lapsed subscription but a corrupt one: the API returned a
   * term that ends on the day it starts, which no plan can produce — every plan
   * carries a duration in months. Renewing it will not clear it from the list.
   */
  isZeroLength(row: { started_at?: string | null; ended_at?: string | null }): boolean {
    if (!row.started_at || !row.ended_at) return false;
    return String(row.started_at).slice(0, 10) === String(row.ended_at).slice(0, 10);
  }

  goToPage(page: number) { this.page.set(page); this.load(); }

  onSearch = debounce((value: string) => {
    this.search.set(value);
    this.reload();
  });

  toggleFilter() { this.showFilter = !this.showFilter; }
  preventClose(event: Event) { event.stopPropagation(); }

  @HostListener('document:click')
  closeFilter() { /* keep popup open until X */ }

  applyFilters() {
    this.showFilter = false;
    this.reload();
  }

  resetFilters() {
    this.userTypeFilter.set('');
    this.planFilter.set('');
    this.showFilter = false;
    this.reload();
  }

  toggleRow(id: number) {
    const set = new Set(this.selectedIds());
    if (set.has(id)) set.delete(id); else set.add(id);
    this.selectedIds.set(set);
  }

  /** Every row on this page is selected (drives the header box). */
  allOnPage(): boolean {
    const rows = this.renewalUsers();
    return rows.length > 0 && rows.every(r => this.selectedIds().has(r.id));
  }

  onMonths(v: string) { this.months.set(v.trim()); this.monthsError.set(false); }

  /** undefined = the plan's own length; null = invalid (shown on the field). */
  private monthsValue(): number | undefined | null {
    const v = this.months();
    if (!v) return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }

  /** The line every confirmation carries, so the admin sees what will be added. */
  private monthsLine(m: number | undefined): string {
    return m ? this.i18n.translate('renewal.months_line_n', { n: m }) : this.i18n.translate('renewal.months_line_plan');
  }

  /** Validates the months field; false when the call must not go out. */
  private readMonths(): { ok: boolean; value?: number } {
    const m = this.monthsValue();
    if (m === null) { this.monthsError.set(true); return { ok: false }; }
    return { ok: true, value: m };
  }

  /** `renewed` lower than asked: say so, with the server's reasons. */
  private reportBulk(asked: number, r: { renewed: number; skipped?: number; failed?: { id: number; reason: string }[] }) {
    if (r.renewed < asked) {
      const reasons = (r.failed ?? []).map(f => `#${f.id}: ${f.reason}`).join(' · ');
      this.dialog.warning('renewal.partial_title', reasons ? 'renewal.partial_text_reasons' : 'renewal.partial_text',
        { renewed: r.renewed, asked, reasons });
    } else {
      this.dialog.toast('success', 'renewal.renewed_count', { count: r.renewed });
    }
  }

  toggleAll(checked: boolean) {
    if (checked) {
      this.selectedIds.set(new Set(this.renewalUsers().map(r => r.id)));
    } else {
      this.selectedIds.set(new Set());
    }
  }

  initials(name?: string | null): string {
    if (!name) return '?';
    const cleaned = name.trim();
    if (!cleaned) return '?';
    const parts = cleaned.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase();
  }

  avatarColor(name?: string | null): string {
    const palette = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'];
    const s = name ?? '';
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return palette[h % palette.length];
  }

  /**
   * Renew one subscription.
   *
   * The row is passed in rather than just its id so the confirmation can name
   * what it is about to change. It used to ask "Renew subscription?" and
   * nothing else — with fifteen rows on screen and the dialog covering the
   * table, there was no way to check you had pressed the right button.
   */
  async renewOne(row: RenewalItem) {
    if (this.busy()) return;
    const m = this.readMonths();
    if (!m.ok) return;
    const ok = await this.dialog.confirm({
      title: 'renewal.renew_title',
      text: 'renewal.renew_text',
      params: {
        name: row.user?.name ?? String(row.id),
        plan: row.plan?.name ?? '—',
        date: String(row.ended_at ?? '').slice(0, 10) || '—',
        months: this.monthsLine(m.value)
      },
      icon: 'question',
      confirmText: 'common.renew'
    });
    if (!ok) return;
    const id = row.id;
    this.busy.set(true);
    this.svc.renew(id, m.value).subscribe({
      next: () => { this.busy.set(false); this.dialog.toast('success', 'renewal.renewed'); this.load(); },
      error: err => { this.busy.set(false); this.dialog.error('renewal.renew_failed', err.error?.message ?? 'dialog.try_again'); }
    });
  }

  async renewAll() {
    if (this.busy()) return;
    const m = this.readMonths();
    if (!m.ok) return;
    const months = m.value;
    const ids = Array.from(this.selectedIds());
    if (ids.length) {
      const ok = await this.dialog.confirm({
        title: 'renewal.renew_selected_title',
        text: 'renewal.renew_selected_text',
        params: { count: ids.length, months: this.monthsLine(months) },
        icon: 'question',
        confirmText: 'renewal.renew_selected'
      });
      if (!ok) return;
      this.busy.set(true);
      this.svc.renewBulk({ subscription_ids: ids, months }).subscribe({
        next: r => { this.busy.set(false); this.reportBulk(ids.length, r); this.load(); },
        error: err => { this.busy.set(false); this.dialog.error('renewal.bulk_failed', err.error?.message ?? 'dialog.try_again'); }
      });
    } else {
      const ok = await this.dialog.confirm({
        title: 'renewal.renew_all_title',
        text: 'renewal.renew_all_text',
        params: { count: this.total(), months: this.monthsLine(months) },
        icon: 'warning',
        confirmText: 'renewal.renew_all_confirm'
      });
      if (!ok) return;
      // JSON drops the undefined keys, so an empty filter is not sent.
      const asked = this.total();
      this.busy.set(true);
      this.svc.renewBulk({ all: true, ...this.filters(), months }).subscribe({
        next: r => { this.busy.set(false); this.reportBulk(asked, r); this.load(); },
        error: err => { this.busy.set(false); this.dialog.error('renewal.bulk_failed', err.error?.message ?? 'dialog.try_again'); }
      });
    }
  }
}
