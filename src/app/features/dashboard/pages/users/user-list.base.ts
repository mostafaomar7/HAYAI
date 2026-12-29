import { DestroyRef, Directive, HostListener, NgZone, computed, inject, signal } from '@angular/core';
import {
  AccountStatus,
  ApprovalStatus,
  BlockableResource,
  PlanStatus,
  UserListQuery,
  UserResource,
  UsersService
} from '../../../../core/services/users.service';
import { APPROVAL_GROUP, ApprovalsService, approvalStatusKey } from '../../../../core/services/approvals.service';
import { PagedResult } from '../../../../core/services/api.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { PLAN_TYPES_FOR_RESOURCE, Plan, PlansService } from '../../../../core/services/plans.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ActivityIdType } from '../../../../core/services/activity.service';
import { debounce } from '../../../../shared/utils/debounce.util';
import { AdminAccessService } from '../../../../core/services/admin-access.service';
import { LISTING_AREAS, ListingArea } from '../../../../core/services/provider-listings.service';

/**
 * Which table each list's row id belongs to. The activity endpoint keys off
 * user ids, and only patients and tourists are listed by one — every provider
 * list hands out an organization / facility / doctor id instead, which the
 * endpoint has to be told about explicitly.
 */
const ACTIVITY_ID_TYPE: Record<UserResource, ActivityIdType> = {
  patients: 'user',
  tourists: 'user',
  doctors: 'doctor',
  hospitals: 'organization',
  'senior-care': 'organization',
  clinics: 'organization',
  pharmacies: 'facility',
  labs: 'facility',
  'medical-issuance': 'facility',
  'home-care': 'facility',
  'physical-therapy': 'facility',
  'employment-offices': 'facility',
  'medical-devices': 'facility'
};

@Directive()
export abstract class UserListBase<T extends { id: number }> {
  abstract resource: UserResource;

  protected router = inject(Router);
  protected svc = inject(UsersService);
  protected approvals = inject(ApprovalsService);
  protected dialog = inject(DialogService);
  protected plans = inject(PlansService);
  protected i18n = inject(I18nService);

  loading = signal(true);

  /** The provider whose listings in the patient app are open ("Remove listing"). */
  listingsOf = signal<{ id: number; name: string | null } | null>(null);

  /** The listings area for this page; null for patients and tourists. */
  get listingArea(): ListingArea | null {
    return (LISTING_AREAS as readonly string[]).includes(this.resource) ? (this.resource as ListingArea) : null;
  }

  openListings(row: { id: number; name?: string | null }) {
    this.openActionMenuId = null;
    this.listingsOf.set({ id: row.id, name: row.name ?? null });
  }
  openActionMenuId: number | null = null;
  showFilter = false;

  /**
   * Viewport coordinates for the open row menu. The menu lives inside
   * `.table-responsive`, which scrolls horizontally, so an absolutely positioned
   * menu gets clipped by that scroll container. Rendering it `position: fixed`
   * at the button's coordinates takes it out of the clip entirely.
   */
  menuPos = { top: 0, left: 0, flip: false };

  /** `undefined` for patients/tourists — they have no approval lifecycle. */
  protected get approvalGroup() { return APPROVAL_GROUP[this.resource]; }

  search = signal('');
  /** Patients/tourists: account status. Providers: approval lifecycle. */
  statusFilter = signal<string>('');
  /** Providers only — the login flag. */
  accountStatusFilter = signal<string>('');
  planFilter = signal<string>('');
  // patient-only
  governateFilter = signal<string>('');
  genderFilter = signal<string>('');
  // doctor-only
  roleFilter = signal<string>('');
  specialtyFilter = signal<string>('');
  subspecialtyFilter = signal<string>('');

  items = signal<T[]>([]);
  total = signal(0);
  plansList = signal<Plan[]>([]);

  /**
   * The plan every account of this resource falls back to. Only patients have
   * one today; for the rest this stays null and the "exception" badge and the
   * reset action never appear.
   */
  defaultPlanId = computed(() => this.plansList().find(p => p.is_default)?.id ?? null);

  readonly perPage = 15;
  page = signal(1);

  /**
   * Query parameters specific to one resource. The base sends none; a list that
   * has its own filter (the tourists' verification queue) overrides this rather
   * than adding a field here that eleven other lists would ignore.
   */
  protected extraQuery(): Record<string, unknown> {
    return {};
  }

  protected init() {
    this.loadPlans();
    this.load();
  }

  /**
   * Only the plans that apply to this resource — a hospital must not be offered
   * a pharmacy plan. Filtering happens server-side so the `per_page` cap can
   * never hide a valid plan behind a hundred irrelevant ones.
   *
   * `plan_type` takes one value per request, and doctors span four types, so
   * the calls are issued together and merged.
   */
  private loadPlans() {
    const types = PLAN_TYPES_FOR_RESOURCE[this.resource];
    if (!types?.length) {
      this.plansList.set([]);
      return;
    }
    forkJoin(types.map(type => this.plans.list({ per_page: 100, plan_type: type }))).subscribe({
      next: results => this.plansList.set(results.flatMap(r => r.items)),
      error: () => this.plansList.set([])
    });
  }

  load() {
    this.loading.set(true);
    const query: UserListQuery = {
      page: this.page(),
      per_page: this.perPage,
      search: this.search() || undefined,
      status: this.statusFilter() || undefined,
      account_status: this.accountStatusFilter() || undefined,
      plan_id: this.planFilter() ? Number(this.planFilter()) : undefined,
      governate: this.governateFilter() || undefined,
      gender: this.genderFilter() || undefined,
      doctor_role_id: this.roleFilter() ? Number(this.roleFilter()) : undefined,
      specialty_id: this.specialtyFilter() ? Number(this.specialtyFilter()) : undefined,
      subspecialty_id: this.subspecialtyFilter() ? Number(this.subspecialtyFilter()) : undefined,
      // Filters that belong to one list only, contributed by that list.
      ...this.extraQuery()
    };
    this.svc.list<T>(this.resource, query).subscribe({
      next: (r: PagedResult<T>) => {
        // Blocking/removing the last row of the last page leaves us past the end.
        if (!r.items.length && this.page() > 1) {
          this.page.update(p => p - 1);
          this.load();
          return;
        }
        this.items.set(r.items);
        this.total.set(r.pagination.total);
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Search and filters change the result set — restart from page 1. */
  protected reload() { this.page.set(1); this.load(); }

  goToPage(page: number) { this.page.set(page); this.load(); }

  onSearch = debounce((value: string) => {
    this.search.set(value);
    this.reload();
  });

  toggleActionMenu(id: number, event: Event) {
    event.stopPropagation();
    this.openActionMenuId = this.openActionMenuId === id ? null : id;
    this.showFilter = false;
    if (this.openActionMenuId !== null) this.positionMenu(event.currentTarget as HTMLElement | null);
  }

  /**
   * Anchors the menu to the trigger button in viewport space. `left` is the
   * button's inline-end edge and the menu is pulled back by its own width in
   * CSS, so the two edges line up without needing to measure the menu. Near the
   * bottom of the viewport it opens upwards instead — a fixed element cannot be
   * scrolled into view.
   */
  private positionMenu(trigger: HTMLElement | null) {
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    // Tallest menu is a provider row: 6 items, measured at 242px. 260px keeps
    // a margin so a row near the bottom opens upwards instead of being cut off.
    const flip = rect.bottom + 260 > window.innerHeight;
    // The menu can grow to its CSS `max-width` (260px) plus an 8px gutter.
    // Clamping against that — not the old 140px guess, which the Arabic
    // "Reset password" label outgrew — keeps both edges on screen.
    const MENU_MAX_W = Math.min(260, window.innerWidth - 16) + 8;
    const anchor = rtl ? rect.left : rect.right;
    const left = rtl
      ? Math.max(8, Math.min(anchor, window.innerWidth - MENU_MAX_W))
      : Math.min(window.innerWidth - 8, Math.max(anchor, MENU_MAX_W));
    this.menuPos = { top: flip ? rect.top - 4 : rect.bottom + 4, left, flip };
  }

  @HostListener('window:resize')
  closeActionMenu() { this.openActionMenuId = null; }

  /**
   * A fixed menu does not travel with its row, so any scroll has to dismiss it.
   * The page scrolls in the shell's `.dashboard-content`, not on the window, and
   * scroll events do not bubble — hence a capture-phase listener on `document`,
   * which also covers the table's own horizontal scroller. It is registered
   * outside Angular so ordinary scrolling costs nothing; it only re-enters to
   * close an open menu.
   */
  private readonly scrollDismiss = ((): void => {
    const zone = inject(NgZone);
    const destroyRef = inject(DestroyRef);
    const onScroll = () => {
      if (this.openActionMenuId === null) return;
      zone.run(() => (this.openActionMenuId = null));
    };
    zone.runOutsideAngular(() => document.addEventListener('scroll', onScroll, true));
    destroyRef.onDestroy(() => document.removeEventListener('scroll', onScroll, true));
  })();

  toggleFilter(event: Event) {
    event.stopPropagation();
    this.showFilter = !this.showFilter;
    this.openActionMenuId = null;
  }

  preventClose(event: Event) { event.stopPropagation(); }

  @HostListener('document:click')
  closeDropdowns() {
    this.openActionMenuId = null;
    this.showFilter = false;
  }

  /**
   * Blocks a provider's account. Same enforcement as blocking a patient —
   * tokens are revoked and the session ends immediately — so it is confirmed
   * first. Approval state (`status`) is untouched.
   */
  async blockProvider(id: number) {
    this.openActionMenuId = null;
    const ok = await this.dialog.confirm({
      title: 'users.block_title',
      text: 'users.block_text',
      icon: 'warning',
      confirmText: 'users.actions.block_account',
      danger: true
    });
    if (!ok) return;
    this.setAccountStatus(id, 'blocked');
  }

  unblockProvider(id: number) {
    this.openActionMenuId = null;
    this.setAccountStatus(id, 'active');
  }

  /**
   * Deletes an account for good.
   *
   * What the backend does depends on the kind: a patient or tourist is removed
   * outright, a provider is closed and wiped of its name, email, phone and
   * photo but keeps its row, so the orders and records of patients who used it
   * are not left pointing at nothing. Either way it cannot be undone and the
   * account can never be unblocked back into service.
   *
   * Confirmed by typing the word, not by clicking: this sits in the same menu
   * as Block, one row apart, and an ordinary confirm is a reflex away from
   * deleting the account somebody meant to suspend.
   */
  async deleteAccount(id: number, name?: string | null) {
    this.openActionMenuId = null;
    const ok = await this.dialog.confirmTyped({
      title: 'users.delete_account.title',
      text: 'users.delete_account.text',
      word: 'DELETE',
      confirmText: 'users.delete_account.action',
      params: { name: name ?? '' }
    });
    if (!ok) return;
    this.svc.deleteAccount(this.resource, id).subscribe({
      next: res => {
        // `erased` means the account held patients' records, so it was closed
        // and wiped rather than removed. The admin is told how many were kept;
        // `kept_records` keys them by table name, which means nothing to them,
        // so only the total is shown.
        if (res.mode === 'erased') {
          this.dialog.toast('success', 'users.delete_account.erased_toast',
            { count: keptRecordCount(res.kept_records) });
        } else {
          this.dialog.toast('success', 'users.delete_account.deleted_toast');
        }
        this.load();
      },
      error: err =>
        this.dialog.error('users.delete_account.failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  private setAccountStatus(id: number, status: AccountStatus) {
    this.svc.setStatus(this.resource, id, status).subscribe({
      next: res => {
        this.patchRow(id, { account_status: res?.account_status ?? status });
        this.dialog.toast('success', status === 'blocked' ? 'users.blocked_toast' : 'users.unblocked_toast');
      },
      error: err => this.dialog.error('users.status_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  /**
   * Blocking force-signs-out the account, so it is confirmed first. Only
   * patients and tourists expose these endpoints.
   */
  async blockUser(id: number) {
    const resource = this.blockableResource();
    if (!resource) return;
    this.openActionMenuId = null;
    const ok = await this.dialog.confirm({
      title: 'users.block_title',
      text: 'users.block_text',
      icon: 'warning',
      confirmText: 'users.actions.block',
      danger: true
    });
    if (!ok) return;
    this.svc.block(resource, id).subscribe({
      next: res => {
        this.patchRow(id, { status: res?.status ?? 'blocked' });
        this.dialog.toast('success', 'users.blocked_toast');
      },
      error: err => this.dialog.error('users.status_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  unblockUser(id: number) {
    const resource = this.blockableResource();
    if (!resource) return;
    this.openActionMenuId = null;
    this.svc.unblock(resource, id).subscribe({
      next: res => {
        this.patchRow(id, { status: res?.status ?? 'active' });
        this.dialog.toast('success', 'users.unblocked_toast');
      },
      error: err => this.dialog.error('users.status_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  /**
   * Only patients and tourists have the dedicated block/unblock endpoints.
   * Providers go through `PATCH /status` instead — same enforcement.
   */
  private blockableResource(): BlockableResource | null {
    return this.resource === 'patients' || this.resource === 'tourists' ? this.resource : null;
  }

  /**
   * Writes what the backend reported onto the row in place. Patients and
   * tourists carry the login flag in `status`; providers in `account_status`.
   */
  private patchRow(id: number, patch: Partial<Record<'status' | 'account_status', AccountStatus>>) {
    this.items.update(list =>
      list.map(u => (u.id === id ? { ...u, ...patch } as T : u))
    );
  }

  async approve(id: number) {
    const group = this.approvalGroup;
    if (!group) return;
    this.openActionMenuId = null;

    const ok = await this.dialog.confirm({
      title: 'approval.approve_title',
      icon: 'question',
      confirmText: 'common.approve'
    });
    if (!ok) return;

    this.approvals.approve(group, id).subscribe({
      next: () => { this.dialog.toast('success', 'approval.approve_success'); this.load(); },
      // 422 carries "Only pending facilities can be approved." — surface it.
      error: err => this.dialog.error('approval.approve_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  async reject(id: number) {
    const group = this.approvalGroup;
    if (!group) return;
    this.openActionMenuId = null;

    const reason = await this.dialog.prompt({
      title: 'approval.reject_title',
      text: 'approval.reject_text',
      placeholder: 'approval.reject_placeholder',
      inputType: 'textarea',
      confirmText: 'common.reject'
    });
    if (reason === null) return;
    if (!reason.trim()) {
      this.dialog.error('approval.reason_required');
      return;
    }

    this.approvals.reject(group, id, reason.trim()).subscribe({
      next: () => { this.dialog.toast('success', 'approval.reject_success'); this.load(); },
      error: err => this.dialog.error('approval.reject_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  /**
   * Opens the cross-vertical timeline for one row. `user_id` is preferred where
   * the backend sends it — it needs no `id_type` and cannot be misclassified.
   * Without it the row id is passed along with the table it came from.
   */
  goToActivity(row: { id: number; user_id?: number | null }) {
    this.openActionMenuId = null;
    const userId = row.user_id ?? null;
    this.router.navigate(
      ['/dashboard/users', userId ?? row.id, 'activity'],
      userId ? {} : { queryParams: { id_type: ACTIVITY_ID_TYPE[this.resource] } }
    );
  }

  /** Hayai points belong to members only, and need `loyalty.view`. */
  readonly canSeePoints = computed(() =>
    (this.resource === 'patients' || this.resource === 'tourists') && this.adminAccess.can('loyalty')
  );
  private adminAccess = inject(AdminAccessService);

  /** Patient and tourist rows carry the user id itself. */
  goToPoints(row: { id: number; user_id?: number | null }) {
    this.openActionMenuId = null;
    this.router.navigate(['/dashboard/loyalty/accounts', row.user_id ?? row.id]);
  }

  /**
   * Provider rows are keyed by organization / facility / doctor id; the endpoint
   * wants the owning account. A row with no `user_id` cannot be reset — which is
   * a data gap, not something to paper over with the wrong id.
   */
  async resetPassword(row: { id: number; user_id?: number | null; name?: string }) {
    this.openActionMenuId = null;
    const userId = row.user_id ?? null;
    if (!userId) {
      this.dialog.error('users.reset_password.no_account', 'users.reset_password.no_account_hint');
      return;
    }

    const ok = await this.dialog.confirm({
      title: 'users.reset_password.title',
      text: 'users.reset_password.text',
      params: { name: row.name ?? String(userId) },
      confirmText: 'users.reset_password.confirm',
      danger: true
    });
    if (!ok) return;

    this.svc.resetPassword(userId).subscribe({
      next: r => this.dialog.revealSecret({
        title: 'users.reset_password.done',
        text: 'users.reset_password.done_hint',
        secret: r.password
      }),
      error: err => this.dialog.error(
        'users.reset_password.failed',
        err?.error?.message ?? 'dialog.try_again'
      )
    });
  }

  /** i18n key for a provider's approval badge. */
  approvalLabel(status: ApprovalStatus | null | undefined): string {
    return approvalStatusKey(status);
  }

  async changePlan(id: number) {
    this.openActionMenuId = null;
    const row = this.items().find(r => r.id === id) as (T & { plan_status?: PlanStatus | null; plan?: { id: number; name: string } | null }) | undefined;
    const current = row?.plan_status ?? null;

    // Only active plans of the account's own type: the server is not relied on
    // to refuse a wrong one. Doctors span four types, so the row's own
    // `plan_type` narrows it when known.
    let pool = this.plansList().filter(p => p.status === 'active');
    if (current?.plan_type && pool.some(p => p.plan_type === current.plan_type)) {
      pool = pool.filter(p => p.plan_type === current.plan_type);
    }
    const options = pool.reduce<Record<string, string>>((acc, p) => {
      acc[String(p.id)] = `${p.name} — ${p.plan_type}${p.months === 0 ? ' · ' + this.i18n.translate('users.plan_no_end') : ''}`;
      return acc;
    }, {});

    if (!Object.keys(options).length) {
      this.dialog.info('users.no_plans', 'users.no_plans_text');
      return;
    }

    const choice = await this.dialog.select({
      title: 'users.change_plan_title',
      options,
      placeholder: 'users.select_plan',
      confirmText: 'common.next'
    });
    if (!choice) return;
    const plan = pool.find(p => String(p.id) === String(choice));
    if (!plan) return;

    // The new term starts today with the new plan's length; time left on the
    // old plan is lost. Both end dates are shown before anything is sent.
    const noEnd = this.i18n.translate('users.plan_no_end');
    const oldEnd = current?.ends_at ? String(current.ends_at).slice(0, 10) : (current?.plan_id ? noEnd : this.i18n.translate('users.plan_default'));
    const months = Number(plan.months);
    let newEnd = noEnd;
    if (months > 0) {
      const d = new Date();
      d.setMonth(d.getMonth() + months);
      newEnd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    const ok = await this.dialog.confirm({
      title: 'users.change_plan_confirm_title',
      text: 'users.change_plan_confirm_text',
      params: {
        old: current?.plan_name ?? row?.plan?.name ?? '—',
        plan: plan.name,
        old_end: oldEnd,
        new_end: newEnd
      },
      icon: 'warning',
      confirmText: 'common.update'
    });
    if (!ok) return;

    this.svc.setPlan(this.resource, id, plan.id).subscribe({
      next: () => { this.dialog.toast('success', 'users.plan_updated'); this.load(); },
      error: err => this.dialog.error('users.plan_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  /**
   * True when this account was moved off the default plan. Rendered as an
   * "exception" badge so an admin can see at a glance which rows were changed
   * by hand — everyone else silently follows the default.
   */
  isPlanException(planStatus: PlanStatus | null | undefined, hasException?: boolean): boolean {
    // The server says so outright since 2026-11-01; the comparison is the
    // fallback for a payload without the flag.
    if (typeof hasException === 'boolean') return hasException;
    const fallback = this.defaultPlanId();
    return !!planStatus?.plan_id && fallback !== null && planStatus.plan_id !== fallback;
  }

  /** Puts an account back on the default plan for its type. */
  async resetPlan(id: number) {
    this.openActionMenuId = null;
    const ok = await this.dialog.confirm({
      title: 'users.reset_plan_title',
      text: 'users.reset_plan_text',
      icon: 'question',
      confirmText: 'users.actions.reset_plan'
    });
    if (!ok) return;

    this.svc.clearPlan(this.resource, id).subscribe({
      next: () => { this.dialog.toast('success', 'users.plan_reset'); this.load(); },
      error: err => this.dialog.error('users.plan_failed', err.error?.message ?? 'dialog.try_again')
    });
  }

  applyFilters() {
    this.showFilter = false;
    this.reload();
  }

  resetFilters() {
    this.statusFilter.set('');
    this.accountStatusFilter.set('');
    this.planFilter.set('');
    this.governateFilter.set('');
    this.genderFilter.set('');
    this.roleFilter.set('');
    this.specialtyFilter.set('');
    this.subspecialtyFilter.set('');
    this.showFilter = false;
    this.reload();
  }

  /** First two letters of the name (uppercased). */
  initials(name?: string | null): string {
    if (!name) return '?';
    const cleaned = name.trim();
    if (!cleaned) return '?';
    const parts = cleaned.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase();
  }

  /** Deterministic background color from the name. */
  avatarColor(name?: string | null): string {
    const palette = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'];
    const s = name ?? '';
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return palette[h % palette.length];
  }
}

/**
 * How many of other people's records kept an account from being deleted.
 *
 * The API answers `{"patient_doctor_requests": 3, "medical_orders": 1}`. The
 * keys are its own table names and are not worth putting in front of an admin;
 * the total is the part that answers "how much is being kept".
 */
export function keptRecordCount(kept: Record<string, number> | null | undefined): number {
  if (!kept) return 0;
  return Object.values(kept).reduce((sum, n) => sum + (Number(n) || 0), 0);
}
