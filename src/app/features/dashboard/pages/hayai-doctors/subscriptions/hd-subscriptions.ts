import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_PACKAGE_TYPES, HdSubscription, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, numOrNull, textOrNull } from '../hd-shared';

const FILTERS = ['care_specialty_id', 'type', 'status', 'payment_status', 'q', 'from', 'to'] as const;
type Filter = typeof FILTERS[number];

export const HD_SUB_STATUSES = ['pending_payment', 'active', 'ended', 'cancelled', 'expired'] as const;
export const HD_PAY_STATUSES = ['unpaid', 'paid', 'waived'] as const;

/**
 * Part I: manual settlement. The patient agrees in the app and gets a
 * payment reference; the admin records the money here. This list is the
 * inbox: there is no notification for a new subscription.
 */
@Component({
  selector: 'app-hd-subscriptions',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent, RouterLink],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.sb.title' | t }}</h2>
            <p class="sub">{{ 'hd.sb.subtitle' | t }}</p>
          </div>
        </div>
        <div class="tabs" style="padding:0 20px">
          <button class="tab" data-quick="all" [class.active]="quick() === 'all'" (click)="setQuick('all')">{{ 'common.all' | t }}</button>
          <button class="tab" data-quick="active_unpaid" [class.active]="quick() === 'active_unpaid'" (click)="setQuick('active_unpaid')">{{ 'hd.sb.q.active_unpaid' | t }}</button>
          <button class="tab" data-quick="pending_payment" [class.active]="quick() === 'pending_payment'" (click)="setQuick('pending_payment')">{{ 'hd.sb.q.pending_payment' | t }}</button>
        </div>
        <div class="section filters" style="border-top:0">
          @if (specs().length) {
            <label class="field"><span>{{ 'hd.sp.specialty' | t }}</span>
              <select data-filter="specialty" (change)="setFilter('care_specialty_id', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().care_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
              </select>
            </label>
          }
          <label class="field"><span>{{ 'hd.pk.type' | t }}</span>
            <select data-filter="type" (change)="setFilter('type', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (k of types; track k) { <option [value]="k" [selected]="f().type === k">{{ 'hd.pk.type.' + k | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'common.status' | t }}</span>
            <select data-filter="status" (change)="setFilter('status', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (s of statuses; track s) { <option [value]="s" [selected]="f().status === s">{{ 'hd.sb.st.' + s | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.sb.payment' | t }}</span>
            <select data-filter="payment_status" (change)="setFilter('payment_status', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (s of payStatuses; track s) { <option [value]="s" [selected]="f().payment_status === s">{{ 'hd.sb.ps.' + s | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.sb.reference' | t }}</span><input type="search" dir="ltr" maxlength="100" data-filter="q" [placeholder]="'hd.sb.q_ph' | t" [value]="f().q" (change)="setFilter('q', $any($event.target).value.trim())" /></label>
          <label class="field"><span>{{ 'common.from' | t }}</span><input type="date" dir="ltr" data-filter="from" [value]="f().from" (change)="setFilter('from', $any($event.target).value)" /></label>
          <label class="field"><span>{{ 'common.to' | t }}</span><input type="date" dir="ltr" data-filter="to" [value]="f().to" (change)="setFilter('to', $any($event.target).value)" /></label>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{{ 'hd.ap.patient' | t }}</th>
                <th>{{ 'hd.sb.package' | t }}</th>
                <th>{{ 'hd.pk.price' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'hd.sb.payment' | t }}</th>
                <th>{{ 'hd.sb.reference' | t }}</th>
                <th>{{ 'common.created_at' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="8" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="8" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (s of items(); track s.id) {
                  <tr class="clickable" [attr.data-sub]="s.id" (click)="open(s)">
                    <td class="num">{{ s.id }}</td>
                    <td>{{ s.patient?.name || '—' }}@if (s.care_request_id) { <span class="sub">{{ 'hd.co.request' | t }} #{{ s.care_request_id }}</span> }</td>
                    <td>{{ s.package?.name || '—' }}<span class="sub">{{ s.package ? ('hd.pk.type.' + s.package.type | t) : '' }}@if (s.specialty) { · {{ pick(s.specialty) }} }</span>@if (s.payer === 'sponsor') { <span class="sub" data-payer="sponsor">{{ 'hd.pk.paid_by' | t : { name: s.sponsor?.name || '—' } }}</span> }</td>
                    <td class="nowrap">{{ money(s.price, s.currency) }}</td>
                    <td><span class="pill" [ngClass]="'pill-sb-' + s.status">{{ 'hd.sb.st.' + s.status | t }}</span></td>
                    <td><span class="pill" [ngClass]="'pill-' + s.payment_status">{{ 'hd.sb.ps.' + s.payment_status | t }}</span></td>
                    <td class="nowrap"><bdi dir="ltr">{{ s.payment_reference || '—' }}</bdi></td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(s.created_at) }}</bdi></td>
                  </tr>
                } @empty { <tr><td colspan="8" class="table-hint">{{ 'hd.sb.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
        <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
      </div>
    </div>

    @if (selected(); as s) {
      <div class="drawer-backdrop" (click)="selected.set(null)">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="subscription">
          <div class="drawer-head">
            <h3>{{ 'hd.sb.sub_n' | t : { id: s.id } }}</h3>
            <button class="modal-close" (click)="selected.set(null)">×</button>
          </div>
          @if (s.payer === 'sponsor') {
            <div class="notice info" style="margin:12px 20px 0" data-note="sponsor-paid">
              {{ 'hd.sb.sponsor_paid_note' | t : { name: s.sponsor?.name || '—' } }}
              @if (s.sponsor) { <a class="link-btn" data-act="to-unsettled" [routerLink]="['/dashboard/hayai-doctors/sponsors', s.sponsor.id]" [queryParams]="{ tab: 'settle' }">{{ 'hd.sb.to_unsettled' | t }}</a> }
            </div>
          }
          @if (canManage() && (payable(s) || cancellable(s))) {
            <div class="section drawer-actions">
              @if (payable(s)) {
                <button class="btn-success" data-act="mark-paid" [disabled]="busy()" (click)="openPay(s)">{{ 'hd.sb.mark_paid' | t }}</button>
                <button class="btn-secondary" data-act="waive" [disabled]="busy()" (click)="waive(s)">{{ 'hd.sb.waive' | t }}</button>
              }
              @if (cancellable(s)) {
                <button class="btn-danger" data-act="cancel-sub" [disabled]="busy() || sponsoredUsed(s)" [title]="sponsoredUsed(s) ? ('hd.code.SPONSORED_SUBSCRIPTION_USED' | t) : ''" (click)="cancel(s)">{{ 'hd.sb.cancel' | t }}</button>
                @if (sponsoredUsed(s)) { <span class="hint" data-hint="sponsored-used">{{ 'hd.code.SPONSORED_SUBSCRIPTION_USED' | t }}</span> }
              }
            </div>
          }
          <div class="section">
            <dl class="kv">
              <dt>{{ 'common.status' | t }}</dt><dd><span class="pill" [ngClass]="'pill-sb-' + s.status">{{ 'hd.sb.st.' + s.status | t }}</span></dd>
              <dt>{{ 'hd.sb.payment' | t }}</dt><dd><span class="pill" [ngClass]="'pill-' + s.payment_status">{{ 'hd.sb.ps.' + s.payment_status | t }}</span></dd>
              <dt>{{ 'hd.ap.patient' | t }}</dt><dd>{{ s.patient?.name || '—' }}</dd>
              <dt>{{ 'hd.co.request' | t }}</dt><dd>{{ s.care_request_id ? '#' + s.care_request_id : '—' }}</dd>
              <dt>{{ 'hd.sp.specialty' | t }}</dt><dd>{{ s.specialty ? pick(s.specialty) : '—' }}</dd>
              <dt>{{ 'hd.sb.package' | t }}</dt><dd>{{ s.package?.name || '—' }}@if (s.package) { <span class="hint"> · {{ 'hd.pk.type.' + s.package.type | t }}</span> }</dd>
              <dt>{{ 'hd.pk.price' | t }}</dt><dd>{{ money(s.price, s.currency) }}</dd>
              <dt>{{ 'hd.sb.payer' | t }}</dt><dd data-f="payer">{{ s.payer === 'sponsor' ? (s.sponsor?.name || ('hd.sb.payer_sponsor' | t)) : ('hd.sb.payer_patient' | t) }}@if (s.sponsor?.kind_label) { <span class="hint"> · {{ s.sponsor?.kind_label }}</span> }</dd>
              <dt>{{ 'hd.pk.share' | t }}</dt><dd>{{ pct(s.doctor_share_percent) }}</dd>
              <dt>{{ 'hd.sb.payment_ref' | t }}</dt><dd><bdi dir="ltr">{{ s.payment_reference || '—' }}</bdi></dd>
              <dt>{{ 'hd.sb.consented' | t }}</dt><dd><bdi dir="ltr">{{ when(s.consented_at) }}</bdi>@if (s.terms_version) { <span class="hint"> · {{ 'hd.sb.terms' | t : { v: s.terms_version } }}</span> }</dd>
              <dt>{{ 'hd.sb.period' | t }}</dt><dd><bdi dir="ltr">{{ when(s.starts_at) }} → {{ when(s.ends_at) }}</bdi></dd>
              @if (s.paid_at) {
                <dt>{{ 'hd.sb.paid' | t }}</dt><dd data-paid>{{ money(s.paid_amount, s.currency) }} · <bdi dir="ltr">{{ s.paid_reference }}</bdi> · <bdi dir="ltr">{{ when(s.paid_at) }}</bdi>@if (s.paid_note) { <div class="hint">{{ s.paid_note }}</div> }</dd>
              }
              @if (s.waived_at) {
                <dt>{{ 'hd.sb.waived' | t }}</dt><dd><bdi dir="ltr">{{ when(s.waived_at) }}</bdi> · {{ s.waive_reason }}</dd>
              }
              @if (s.cancelled_at) {
                <dt>{{ 'hd.sb.cancelled' | t }}</dt><dd><bdi dir="ltr">{{ when(s.cancelled_at) }}</bdi>@if (s.cancelled_by) { · {{ 'hd.sb.by.' + s.cancelled_by | t }} } · {{ s.cancel_reason }}</dd>
              }
              @if (s.expired_at) { <dt>{{ 'hd.sb.st.expired' | t }}</dt><dd><bdi dir="ltr">{{ when(s.expired_at) }}</bdi></dd> }
              @if (s.ended_at) { <dt>{{ 'hd.sb.st.ended' | t }}</dt><dd><bdi dir="ltr">{{ when(s.ended_at) }}</bdi>@if (s.end_reason) { · {{ s.end_reason }} }</dd> }
            </dl>
            @if (s.status === 'cancelled' && s.payment_status === 'paid') { <div class="notice warn" style="margin-top:10px" data-note="refund">{{ 'hd.sb.refund_note' | t }}</div> }
          </div>
          <div class="section" data-usage>
            <h3>{{ 'hd.sb.usage' | t }}</h3>
            <dl class="kv">
              @for (k of ['consultation', 'plan_review', 'message']; track k) {
                @if (s.usage?.[k]; as u) {
                  <dt>{{ 'hd.sb.u.' + k | t }}</dt>
                  <dd><bdi dir="ltr">{{ u.used }} / {{ u.limit === null ? '∞' : u.limit }}</bdi></dd>
                }
              }
            </dl>
            @if (!s.usage) { <p class="hint">—</p> }
          </div>
          @if (s.package?.type === 'family' || s.members?.length) {
            <div class="section" data-members>
              <h3>{{ 'hd.sb.members' | t }} <span class="hint">({{ s.members?.length ?? s.members_count ?? 0 }}@if (s.package?.max_members) { / {{ s.package?.max_members }} })</span></h3>
              @if (detailLoading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
              @else {
                <ul class="plain-list">
                  @for (m of s.members ?? []; track m.id) {
                    <li>{{ m.name }} <span class="pill" [ngClass]="'pill-' + m.status">{{ m.status_label || m.status }}</span>@if (m.expires_at) { <span class="hint"> · <bdi dir="ltr">{{ when(m.expires_at) }}</bdi></span> }</li>
                  } @empty { <li class="hint">—</li> }
                </ul>
              }
            </div>
          }
        </aside>
      </div>
    }

    @if (paying(); as s) {
      <div class="modal-backdrop" (click)="paying.set(null)">
        <div class="modal" (click)="$event.stopPropagation()" data-modal="mark-paid">
          <div class="modal-head">
            <h3>{{ 'hd.sb.mark_paid' | t }}</h3>
            <button class="modal-close" (click)="paying.set(null)">×</button>
          </div>
          <div class="modal-body">
            <p class="hint">{{ 'hd.sb.mark_paid_text' | t : { ref: s.payment_reference || '#' + s.id, price: money(s.price, s.currency) } }}</p>
            <div class="form-group">
              <label>{{ 'hd.sb.receipt' | t }} *</label>
              <input type="text" dir="ltr" maxlength="100" data-f="reference" [value]="pRef()" (input)="pRef.set($any($event.target).value)" />
              @if (pErrors()['reference']; as e) { <span class="field-error">{{ e }}</span> }
            </div>
            <div class="form-group">
              <label>{{ 'hd.sb.amount' | t }} <span class="hint">({{ 'hd.optional' | t }})</span></label>
              <input type="number" min="0.01" max="1000000" step="0.01" dir="ltr" data-f="amount" [placeholder]="s.price" [value]="pAmount()" (input)="pAmount.set($any($event.target).value)" />
              <span class="hint">{{ 'hd.sb.amount_hint' | t }}</span>
              @if (pErrors()['amount']; as e) { <span class="field-error">{{ e }}</span> }
            </div>
            <div class="form-group">
              <label>{{ 'hd.pk.note' | t }} <span class="hint">({{ 'hd.optional' | t }})</span></label>
              <textarea rows="2" maxlength="500" data-f="note" [value]="pNote()" (input)="pNote.set($any($event.target).value)"></textarea>
            </div>
            @if (pError(); as e) { <div class="notice error" data-error>{{ e | t }}</div> }
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" (click)="paying.set(null)">{{ 'common.cancel' | t }}</button>
            <button class="btn-success" data-act="confirm-paid" [disabled]="busy()" (click)="submitPaid(s)">{{ 'hd.sb.mark_paid' | t }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSubscriptionsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly types = HD_PACKAGE_TYPES;
  readonly statuses = HD_SUB_STATUSES;
  readonly payStatuses = HD_PAY_STATUSES;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdSubscription[]>([]);
  total = signal(0);
  page = signal(1);
  f = signal<Record<Filter, string>>(Object.fromEntries(FILTERS.map(k => [k, ''])) as Record<Filter, string>);
  selected = signal<HdSubscription | null>(null);
  detailLoading = signal(false);
  busy = signal(false);

  paying = signal<HdSubscription | null>(null);
  pRef = signal('');
  pAmount = signal('');
  pNote = signal('');
  pError = signal<string | null>(null);
  pErrors = signal<Record<string, string>>({});

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.f.set(Object.fromEntries(FILTERS.map(k => [k, qp.get(k) || ''])) as Record<Filter, string>);
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
    const open = Number(qp.get('open'));
    if (open > 0) this.openId(open);
  }

  quick(): 'all' | 'active_unpaid' | 'pending_payment' | 'custom' {
    const f = this.f();
    if (f.status === 'active' && f.payment_status === 'unpaid') return 'active_unpaid';
    if (f.status === 'pending_payment' && !f.payment_status) return 'pending_payment';
    if (!f.status && !f.payment_status) return 'all';
    return 'custom';
  }

  setQuick(q: 'all' | 'active_unpaid' | 'pending_payment'): void {
    const [status, payment_status] = q === 'active_unpaid' ? ['active', 'unpaid'] : q === 'pending_payment' ? ['pending_payment', ''] : ['', ''];
    this.f.update(f => ({ ...f, status, payment_status }));
    this.page.set(1);
    this.sync();
  }

  private query(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(this.f())) out[k] = v || null;
    return out;
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.subscriptions({ ...this.query(), page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { ...this.query(), page: this.page() > 1 ? this.page() : null } });
    this.load();
  }

  setFilter(k: Filter, v: string): void { this.f.update(f => ({ ...f, [k]: v })); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  open(s: HdSubscription): void { this.selected.set(s); this.openId(s.id); }

  private openId(id: number): void {
    this.detailLoading.set(true);
    this.svc.subscription(id).subscribe({
      next: full => { this.selected.set(full); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); if (!this.selected()) this.fail(e); }
    });
  }

  payable(s: HdSubscription): boolean {
    // A sponsor-paid package is paid by settling the sponsor, never one by one.
    if (s.payer === 'sponsor') return false;
    return s.payment_status === 'unpaid' && (s.status === 'active' || s.status === 'pending_payment');
  }

  /** Sponsor-paid and already used: the server refuses the cancel (it is billed to the sponsor). */
  sponsoredUsed(s: HdSubscription): boolean {
    return s.payer === 'sponsor' && Object.values(s.usage ?? {}).some(u => (u?.used ?? 0) > 0);
  }

  cancellable(s: HdSubscription): boolean {
    return s.status === 'active' || s.status === 'pending_payment';
  }

  private apply(row: HdSubscription): void {
    this.selected.set(row);
    this.items.update(list => list.map(x => x.id === row.id ? { ...x, ...row } : x));
  }

  /** A stale screen: the server says it changed underneath us, so reload what we show. */
  private async refused(err: unknown, s: HdSubscription): Promise<void> {
    const code = hdErrorCode(err);
    await this.fail(err);
    if (code === 'SUBSCRIPTION_NOT_PAYABLE' || code === 'SUBSCRIPTION_NOT_CANCELLABLE' || code === 'SUBSCRIPTION_SPONSOR_PAID' || code === 'SPONSORED_SUBSCRIPTION_USED') { this.openId(s.id); this.load(); }
  }

  openPay(s: HdSubscription): void {
    this.pRef.set(''); this.pAmount.set(''); this.pNote.set('');
    this.pError.set(null); this.pErrors.set({});
    this.paying.set(s);
  }

  submitPaid(s: HdSubscription): void {
    const errors: Record<string, string> = {};
    const ref = this.pRef().trim();
    if (ref.length < 2 || ref.length > 100) errors['reference'] = this.i18n.translate('hd.sb.err.reference');
    const amount = numOrNull(this.pAmount());
    if (amount !== null && (isNaN(amount) || amount < 0.01 || amount > 1000000)) errors['amount'] = this.i18n.translate('hd.sb.err.amount');
    this.pErrors.set(errors);
    if (Object.keys(errors).length) return;
    this.busy.set(true);
    this.pError.set(null);
    this.svc.markSubscriptionPaid(s.id, { reference: ref, amount, note: textOrNull(this.pNote()) }).subscribe({
      next: row => { this.busy.set(false); this.paying.set(null); this.apply(row); this.dialog.toast('success', 'hd.sb.done.paid'); },
      error: e => {
        this.busy.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.pErrors.set(fe); return; }
        const code = hdErrorCode(e);
        if (code === 'SUBSCRIPTION_NOT_PAYABLE') { this.paying.set(null); this.refused(e, s); return; }
        this.pError.set(this.errorText(e));
      }
    });
  }

  async waive(s: HdSubscription): Promise<void> {
    const reason = await this.askReason({ title: 'hd.sb.waive_title', text: 'hd.sb.waive_text', confirmText: 'hd.sb.waive' });
    if (reason === null) return;
    this.busy.set(true);
    this.svc.waiveSubscription(s.id, reason).subscribe({
      next: row => { this.busy.set(false); this.apply(row); this.dialog.toast('success', 'hd.sb.done.waived'); },
      error: e => { this.busy.set(false); this.refused(e, s); }
    });
  }

  async cancel(s: HdSubscription): Promise<void> {
    const reason = await this.askReason({
      title: 'hd.sb.cancel_title', danger: true, confirmText: 'hd.sb.cancel',
      text: s.payment_status === 'paid' ? 'hd.sb.cancel_text_paid' : 'hd.sb.cancel_text'
    });
    if (reason === null) return;
    this.busy.set(true);
    this.svc.cancelSubscription(s.id, reason).subscribe({
      next: row => { this.busy.set(false); this.apply(row); this.dialog.toast('success', 'hd.sb.done.cancelled'); },
      error: e => { this.busy.set(false); this.refused(e, s); }
    });
  }
}
