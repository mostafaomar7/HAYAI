import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HdEarning,
  HdFinanceSummary,
  HdPayout,
  hdErrorCode,
  hdFieldErrors,
  inputToCairo
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, textOrNull } from '../hd-shared';

type Tab = 'earnings' | 'payouts' | 'summary';
const TABS: Tab[] = ['earnings', 'payouts', 'summary'];

/**
 * Part J: the ledger. A paid subscription writes an earning for the doctor
 * who held the request; rows go pending → approved → paid. Approved rows of
 * one doctor are grouped into a payout, which is marked transferred.
 */
@Component({
  selector: 'app-hd-finance',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.fn.title' | t }}</h2>
            <p class="sub">{{ 'hd.fn.subtitle' | t }}</p>
          </div>
        </div>
        <div class="tabs" style="padding:0 20px">
          @for (t of tabs; track t) {
            <button class="tab" [attr.data-tab]="t" [class.active]="tab() === t" (click)="setTab(t)">{{ 'hd.fn.tab.' + t | t }}</button>
          }
        </div>
        <div class="section filters" style="border-top:0">
          @if (specs().length) {
            <label class="field"><span>{{ 'hd.sp.specialty' | t }}</span>
              <select data-filter="specialty" (change)="set('specialty', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="specialty() === '' + sp.id">{{ pick(sp) }}</option> }
              </select>
            </label>
          }
          <label class="field"><span>{{ 'hd.fn.member' | t }}</span>
            <input type="number" min="1" dir="ltr" data-filter="member" [placeholder]="'hd.fn.member_ph' | t" [value]="member()" (change)="set('member', $any($event.target).value)" />
          </label>
          @if (tab() !== 'summary') {
            <label class="field"><span>{{ 'common.status' | t }}</span>
              <select data-filter="status" (change)="set('status', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (s of (tab() === 'earnings' ? earnStatuses : payStatuses); track s) { <option [value]="s" [selected]="status() === s">{{ 'hd.fn.st.' + s | t }}</option> }
              </select>
            </label>
          }
          @if (tab() === 'earnings') {
            <label class="field"><span>{{ 'hd.fn.kind' | t }}</span>
              <select data-filter="kind" (change)="set('kind', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                <option value="earning" [selected]="kind() === 'earning'">{{ 'hd.fn.k.earning' | t }}</option>
                <option value="reversal" [selected]="kind() === 'reversal'">{{ 'hd.fn.k.reversal' | t }}</option>
              </select>
            </label>
          }
          @if (tab() !== 'payouts') {
            <label class="field"><span>{{ 'common.from' | t }}</span><input type="date" dir="ltr" data-filter="from" [value]="from()" (change)="set('from', $any($event.target).value)" /></label>
            <label class="field"><span>{{ 'common.to' | t }}</span><input type="date" dir="ltr" data-filter="to" [value]="to()" (change)="set('to', $any($event.target).value)" /></label>
          }
        </div>

        @if (tab() === 'earnings') {
          @if (canManage()) {
            <div class="section bulk-bar" data-bulk>
              <span class="hint">{{ 'hd.fn.selected_n' | t : { n: picked().length } }}</span>
              <button class="btn-success" data-act="approve-earnings" [disabled]="busy() || !pendingPicked().length" (click)="approve()">{{ 'hd.fn.approve_n' | t : { n: pendingPicked().length } }}</button>
              <button class="btn-primary" data-act="create-payout" [disabled]="busy() || !payoutMember()" [title]="payoutHint() | t" (click)="openPayout()">{{ 'hd.fn.create_payout' | t }}</button>
              @if (picked().length && !payoutMember()) { <span class="hint" data-hint="payout">{{ payoutHint() | t }}</span> }
              @if (status() !== 'approved' || !member()) {
                <span class="hint">{{ 'hd.fn.payout_flow' | t }}</span>
              }
            </div>
          }
          @if (skipped().length) {
            <div class="notice warn" style="margin:0 20px 12px" data-skipped>
              <strong>{{ 'hd.fn.skipped_title' | t : { n: skipped().length } }}</strong>
              <ul class="plain-list">@for (s of skipped(); track s.id) { <li>#{{ s.id }} — {{ 'hd.fn.skip.' + s.reason | t }}</li> }</ul>
            </div>
          }
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  @if (canManage()) { <th class="check"><input type="checkbox" data-f="pick_all" [checked]="allPicked()" (change)="pickAll($any($event.target).checked)" [attr.aria-label]="'hd.fn.pick_all' | t" /></th> }
                  <th>#</th>
                  <th>{{ 'hd.ap.doctor' | t }}</th>
                  <th>{{ 'hd.fn.kind' | t }}</th>
                  <th>{{ 'hd.fn.gross' | t }}</th>
                  <th>{{ 'hd.pk.share' | t }}</th>
                  <th>{{ 'hd.fn.doctor_amount' | t }}</th>
                  <th>{{ 'hd.fn.platform_amount' | t }}</th>
                  <th>{{ 'common.status' | t }}</th>
                  <th>{{ 'common.created_at' | t }}</th>
                </tr>
              </thead>
              <tbody>
                @if (loading()) {
                  <tr><td colspan="10" class="table-hint">{{ 'common.loading' | t }}</td></tr>
                } @else if (failed()) {
                  <tr><td colspan="10" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
                } @else {
                  @for (e of earnings(); track e.id) {
                    <tr [attr.data-earning]="e.id" [class.reversal]="e.kind === 'reversal'">
                      @if (canManage()) { <td class="check"><input type="checkbox" [checked]="isPicked(e.id)" [disabled]="e.status === 'paid'" (change)="togglePick(e.id, $any($event.target).checked)" /></td> }
                      <td class="num">{{ e.id }}@if (e.care_subscription_id) { <span class="sub">{{ 'hd.fn.sub_n' | t : { id: e.care_subscription_id } }}</span> }</td>
                      <td>{{ e.doctor?.name || ('hd.fn.no_doctor' | t) }}@if (e.care_membership_id) { <span class="sub">#{{ e.care_membership_id }}</span> }</td>
                      <td>{{ 'hd.fn.k.' + e.kind | t }}@if (e.package_type) { <span class="sub">{{ 'hd.pk.type.' + e.package_type | t }}</span> }@if (e.payer === 'sponsor') { <span class="sub" data-payer="sponsor">{{ 'hd.fn.payer_sponsor' | t }}@if (e.care_sponsor_id) { #{{ e.care_sponsor_id }} }</span> }</td>
                      <td class="nowrap">{{ money(e.gross, e.currency) }}</td>
                      <td class="nowrap">{{ pct(e.share_percent) }}</td>
                      <td class="nowrap"><strong>{{ money(e.doctor_amount, e.currency) }}</strong></td>
                      <td class="nowrap">{{ money(e.platform_amount, e.currency) }}</td>
                      <td><span class="pill" [ngClass]="'pill-fn-' + e.status">{{ 'hd.fn.st.' + e.status | t }}</span>@if (e.care_payout_id) { <span class="sub">{{ 'hd.fn.payout_n' | t : { id: e.care_payout_id } }}</span> }</td>
                      <td class="nowrap"><bdi dir="ltr">{{ when(e.created_at) }}</bdi></td>
                    </tr>
                  } @empty { <tr><td colspan="10" class="table-hint">{{ 'hd.fn.empty_earnings' | t }}</td></tr> }
                }
              </tbody>
            </table>
          </div>
          <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
        }

        @if (tab() === 'payouts') {
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{{ 'hd.ap.doctor' | t }}</th>
                  <th>{{ 'hd.fn.total' | t }}</th>
                  <th>{{ 'hd.fn.earnings_count' | t }}</th>
                  <th>{{ 'common.status' | t }}</th>
                  <th>{{ 'hd.fn.reference' | t }}</th>
                  <th>{{ 'common.created_at' | t }}</th>
                </tr>
              </thead>
              <tbody>
                @if (loading()) {
                  <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
                } @else if (failed()) {
                  <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
                } @else {
                  @for (p of payouts(); track p.id) {
                    <tr class="clickable" [attr.data-payout]="p.id" (click)="openPayoutDetail(p.id)">
                      <td class="num">{{ p.id }}</td>
                      <td>{{ p.doctor?.name || '—' }}<span class="sub">#{{ p.care_membership_id }}</span></td>
                      <td class="nowrap"><strong>{{ money(p.total, p.currency) }}</strong></td>
                      <td class="num">{{ p.earnings_count }}</td>
                      <td><span class="pill" [ngClass]="'pill-fn-' + p.status">{{ 'hd.fn.st.' + p.status | t }}</span></td>
                      <td class="nowrap"><bdi dir="ltr">{{ p.reference || '—' }}</bdi>@if (p.paid_at) { <span class="sub"><bdi dir="ltr">{{ when(p.paid_at) }}</bdi></span> }</td>
                      <td class="nowrap"><bdi dir="ltr">{{ when(p.created_at) }}</bdi></td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.fn.empty_payouts' | t }}</td></tr> }
                }
              </tbody>
            </table>
          </div>
          <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
        }

        @if (tab() === 'summary') {
          <div class="section" data-summary>
            @if (loading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
            @else if (failed() || !summary()) { <p class="hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></p> }
            @else {
              @let s = summary()!;
              <div class="tiles">
                <div class="tile" data-tile="collected"><p class="tile-label">{{ 'hd.fn.collected' | t }}</p><p class="tile-value green">{{ money(s.collected, s.currency) }}</p></div>
                <div class="tile" data-tile="refunded"><p class="tile-label">{{ 'hd.fn.refunded' | t }}</p><p class="tile-value amber">{{ money(s.refunded, s.currency) }}</p><span class="hint">{{ 'hd.fn.refunded_hint' | t }}</span></div>
                <div class="tile" data-tile="net"><p class="tile-label">{{ 'hd.fn.net' | t }}</p><p class="tile-value blue">{{ money(s.net, s.currency) }}</p></div>
                <div class="tile" data-tile="payouts_pending"><p class="tile-label">{{ 'hd.fn.payouts_pending' | t }}</p><p class="tile-value">{{ money(s.payouts.pending, s.currency) }}</p></div>
                <div class="tile" data-tile="payouts_paid"><p class="tile-label">{{ 'hd.fn.payouts_paid' | t }}</p><p class="tile-value">{{ money(s.payouts.paid, s.currency) }}</p></div>
              </div>
              <h3 class="sub-h">{{ 'hd.fn.tab.earnings' | t }}</h3>
              <div class="table-responsive">
                <table class="data-table" data-earnings-summary>
                  <thead><tr><th>{{ 'common.status' | t }}</th><th>{{ 'hd.fn.count' | t }}</th><th>{{ 'hd.fn.gross' | t }}</th><th>{{ 'hd.fn.doctor_amount' | t }}</th><th>{{ 'hd.fn.platform_amount' | t }}</th></tr></thead>
                  <tbody>
                    @for (k of earnStatuses; track k) {
                      @if (s.earnings[k]; as b) {
                        <tr [attr.data-row]="k">
                          <td><span class="pill" [ngClass]="'pill-fn-' + k">{{ 'hd.fn.st.' + k | t }}</span></td>
                          <td class="num">{{ b.count }}</td>
                          <td class="nowrap">{{ money(b.gross, s.currency) }}</td>
                          <td class="nowrap">{{ money(b.doctor_amount, s.currency) }}</td>
                          <td class="nowrap">{{ money(b.platform_amount, s.currency) }}</td>
                        </tr>
                      }
                    }
                  </tbody>
                </table>
              </div>
              <div class="two-col">
                <div>
                  <h3 class="sub-h">{{ 'hd.fn.subs_by_status' | t }}</h3>
                  <dl class="kv">
                    @for (e of entries(s.subscriptions.by_status); track e[0]) { <dt>{{ 'hd.sb.st.' + e[0] | t }}</dt><dd class="num">{{ e[1] }}</dd> } @empty { <dd class="hint">—</dd> }
                  </dl>
                </div>
                <div>
                  <h3 class="sub-h">{{ 'hd.fn.subs_by_payment' | t }}</h3>
                  <dl class="kv">
                    @for (e of entries(s.subscriptions.by_payment_status); track e[0]) { <dt>{{ 'hd.sb.ps.' + e[0] | t }}</dt><dd class="num">{{ e[1] }}</dd> } @empty { <dd class="hint">—</dd> }
                  </dl>
                </div>
              </div>
              @if (member()) { <p class="hint" style="margin-top:12px">{{ 'hd.fn.member_note' | t }}</p> }
            }
          </div>
        }
      </div>
    </div>

    @if (creating()) {
      <div class="modal-backdrop" (click)="creating.set(false)">
        <div class="modal" (click)="$event.stopPropagation()" data-modal="create-payout">
          <div class="modal-head">
            <h3>{{ 'hd.fn.create_payout' | t }}</h3>
            <button class="modal-close" (click)="creating.set(false)">×</button>
          </div>
          <div class="modal-body">
            <p>{{ 'hd.fn.create_text' | t : { n: picked().length, doctor: payoutDoctor(), total: money(pickedTotal()) } }}</p>
            <div class="form-group">
              <label>{{ 'hd.pk.note' | t }} <span class="hint">({{ 'hd.optional' | t }})</span></label>
              <textarea rows="2" maxlength="1000" data-f="payout_note" [value]="cNote()" (input)="cNote.set($any($event.target).value)"></textarea>
            </div>
            @if (cError(); as e) { <div class="notice error" data-error>{{ e | t }}</div> }
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" (click)="creating.set(false)">{{ 'common.cancel' | t }}</button>
            <button class="btn-primary" data-act="confirm-payout" [disabled]="busy()" (click)="submitPayout()">{{ 'hd.fn.create_payout' | t }}</button>
          </div>
        </div>
      </div>
    }

    @if (payout(); as p) {
      <div class="drawer-backdrop" (click)="payout.set(null)">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="payout">
          <div class="drawer-head">
            <h3>{{ 'hd.fn.payout_n' | t : { id: p.id } }}</h3>
            <button class="modal-close" (click)="payout.set(null)">×</button>
          </div>
          @if (canManage() && p.status === 'pending') {
            <div class="section drawer-actions">
              <button class="btn-success" data-act="mark-transferred" (click)="openTransfer(p)">{{ 'hd.fn.mark_transferred' | t }}</button>
            </div>
          }
          <div class="section">
            <dl class="kv">
              <dt>{{ 'common.status' | t }}</dt><dd><span class="pill" [ngClass]="'pill-fn-' + p.status">{{ 'hd.fn.st.' + p.status | t }}</span></dd>
              <dt>{{ 'hd.ap.doctor' | t }}</dt><dd>{{ p.doctor?.name || '—' }} <span class="hint">#{{ p.care_membership_id }}</span></dd>
              <dt>{{ 'hd.fn.total' | t }}</dt><dd><strong>{{ money(p.total, p.currency) }}</strong></dd>
              <dt>{{ 'hd.fn.reference' | t }}</dt><dd><bdi dir="ltr">{{ p.reference || '—' }}</bdi></dd>
              <dt>{{ 'hd.fn.paid_at' | t }}</dt><dd><bdi dir="ltr">{{ when(p.paid_at) }}</bdi></dd>
              <dt>{{ 'common.created_at' | t }}</dt><dd><bdi dir="ltr">{{ when(p.created_at) }}</bdi></dd>
              @if (p.note) { <dt>{{ 'hd.pk.note' | t }}</dt><dd>{{ p.note }}</dd> }
            </dl>
          </div>
          <div class="section">
            <h3>{{ 'hd.fn.tab.earnings' | t }} <span class="hint">({{ p.earnings_count }})</span></h3>
            @if (payoutLoading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
            @else {
              <div class="table-responsive">
                <table class="data-table" data-payout-earnings>
                  <thead><tr><th>#</th><th>{{ 'hd.fn.kind' | t }}</th><th>{{ 'hd.fn.doctor_amount' | t }}</th><th>{{ 'common.created_at' | t }}</th></tr></thead>
                  <tbody>
                    @for (e of p.earnings ?? []; track e.id) {
                      <tr><td class="num">{{ e.id }}</td><td>{{ 'hd.fn.k.' + e.kind | t }}</td><td class="nowrap">{{ money(e.doctor_amount, e.currency) }}</td><td class="nowrap"><bdi dir="ltr">{{ when(e.created_at) }}</bdi></td></tr>
                    } @empty { <tr><td colspan="4" class="table-hint">—</td></tr> }
                  </tbody>
                </table>
              </div>
            }
          </div>
        </aside>
      </div>
    }

    @if (transferring(); as p) {
      <div class="modal-backdrop" (click)="transferring.set(null)">
        <div class="modal" (click)="$event.stopPropagation()" data-modal="mark-transferred">
          <div class="modal-head">
            <h3>{{ 'hd.fn.mark_transferred' | t }}</h3>
            <button class="modal-close" (click)="transferring.set(null)">×</button>
          </div>
          <div class="modal-body">
            <p class="hint">{{ 'hd.fn.transfer_text' | t : { total: money(p.total, p.currency), doctor: p.doctor?.name || '#' + p.care_membership_id } }}</p>
            <div class="form-group">
              <label>{{ 'hd.fn.transfer_ref' | t }} *</label>
              <input type="text" dir="ltr" maxlength="100" data-f="reference" [value]="tRef()" (input)="tRef.set($any($event.target).value)" />
              @if (tErrors()['reference']; as e) { <span class="field-error">{{ e }}</span> }
            </div>
            <div class="form-group">
              <label>{{ 'hd.fn.paid_at' | t }} <span class="hint">({{ 'hd.fn.paid_at_hint' | t }})</span></label>
              <input type="datetime-local" dir="ltr" data-f="paid_at" [value]="tAt()" (input)="tAt.set($any($event.target).value)" />
              @if (tErrors()['paid_at']; as e) { <span class="field-error">{{ e }}</span> }
            </div>
            @if (tError(); as e) { <div class="notice error" data-error>{{ e | t }}</div> }
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" (click)="transferring.set(null)">{{ 'common.cancel' | t }}</button>
            <button class="btn-success" data-act="confirm-transferred" [disabled]="busy()" (click)="submitTransfer(p)">{{ 'hd.fn.mark_transferred' | t }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdFinancePage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly earnStatuses = ['pending', 'approved', 'paid'] as const;
  readonly payStatuses = ['pending', 'paid'] as const;
  /** The contract refuses more than 50 a page. */
  readonly perPage = 50;

  tab = signal<Tab>('earnings');
  specialty = signal('');
  member = signal('');
  status = signal('');
  kind = signal('');
  from = signal('');
  to = signal('');
  page = signal(1);

  loading = signal(true);
  failed = signal(false);
  total = signal(0);
  earnings = signal<HdEarning[]>([]);
  payouts = signal<HdPayout[]>([]);
  summary = signal<HdFinanceSummary | null>(null);

  picked = signal<number[]>([]);
  skipped = signal<{ id: number; reason: string }[]>([]);
  busy = signal(false);

  creating = signal(false);
  cNote = signal('');
  cError = signal<string | null>(null);

  payout = signal<HdPayout | null>(null);
  payoutLoading = signal(false);
  transferring = signal<HdPayout | null>(null);
  tRef = signal('');
  tAt = signal('');
  tError = signal<string | null>(null);
  tErrors = signal<Record<string, string>>({});

  private pickedRows = computed(() => this.earnings().filter(e => this.picked().includes(e.id)));
  pendingPicked = computed(() => this.pickedRows().filter(e => e.status === 'pending').map(e => e.id));
  pickedTotal = computed(() => this.pickedRows().reduce((a, e) => a + (Number(e.doctor_amount) || 0), 0));
  allPicked = computed(() => {
    const open = this.earnings().filter(e => e.status !== 'paid');
    return open.length > 0 && open.every(e => this.picked().includes(e.id));
  });

  /** A payout is one doctor's approved rows, not yet in another payout. */
  payoutMember = computed<number | null>(() => {
    const rows = this.pickedRows();
    if (!rows.length) return null;
    const m = rows[0].care_membership_id;
    if (!m) return null;
    return rows.every(e => e.status === 'approved' && !e.care_payout_id && e.care_membership_id === m) ? m : null;
  });

  payoutHint = computed(() => {
    const rows = this.pickedRows();
    if (!rows.length) return 'hd.fn.hint.pick';
    if (rows.some(e => e.status !== 'approved' || e.care_payout_id)) return 'hd.fn.hint.approved_only';
    return 'hd.fn.hint.one_doctor';
  });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    if (TABS.includes(t)) this.tab.set(t);
    this.specialty.set(qp.get('care_specialty_id') || '');
    this.member.set(qp.get('care_membership_id') || '');
    this.status.set(qp.get('status') || '');
    this.kind.set(qp.get('kind') || '');
    this.from.set(qp.get('from') || '');
    this.to.set(qp.get('to') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
    const open = Number(qp.get('open'));
    if (open > 0 && this.tab() === 'payouts') this.openPayoutDetail(open);
  }

  entries(o: Record<string, number> | null | undefined): [string, number][] {
    return Object.entries(o ?? {});
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: {
        tab: this.tab() === 'earnings' ? null : this.tab(),
        care_specialty_id: this.specialty() || null, care_membership_id: this.member() || null,
        status: this.status() || null, kind: this.kind() || null, from: this.from() || null, to: this.to() || null,
        page: this.page() > 1 ? this.page() : null
      }
    });
    this.load();
  }

  setTab(t: Tab): void {
    if (t === this.tab()) return;
    this.tab.set(t);
    this.status.set('');
    this.kind.set('');
    this.page.set(1);
    this.picked.set([]);
    this.skipped.set([]);
    this.sync();
  }

  set(k: 'specialty' | 'member' | 'status' | 'kind' | 'from' | 'to', v: string): void {
    this[k].set(v);
    this.page.set(1);
    this.picked.set([]);
    this.sync();
  }

  goToPage(p: number): void { this.page.set(p); this.picked.set([]); this.sync(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    const base = { care_specialty_id: this.specialty() || null, care_membership_id: this.member() || null };
    const done = () => this.loading.set(false);
    const fail = () => { this.failed.set(true); this.loading.set(false); };
    if (this.tab() === 'earnings') {
      this.svc.earnings({ ...base, status: this.status() || null, kind: this.kind() || null, from: this.from() || null, to: this.to() || null, page: this.page(), per_page: this.perPage }).subscribe({
        next: r => { this.earnings.set(r.items); this.total.set(r.pagination.total); done(); },
        error: () => { this.earnings.set([]); this.total.set(0); fail(); }
      });
    } else if (this.tab() === 'payouts') {
      this.svc.payouts({ ...base, status: this.status() || null, page: this.page(), per_page: this.perPage }).subscribe({
        next: r => { this.payouts.set(r.items); this.total.set(r.pagination.total); done(); },
        error: () => { this.payouts.set([]); this.total.set(0); fail(); }
      });
    } else {
      this.svc.financeSummary({ ...base, from: this.from() || null, to: this.to() || null }).subscribe({
        next: s => { this.summary.set(s); done(); },
        error: () => { this.summary.set(null); fail(); }
      });
    }
  }

  // ------------------------------------------------------------- earnings

  isPicked(id: number): boolean { return this.picked().includes(id); }

  togglePick(id: number, on: boolean): void {
    this.picked.update(l => on ? (l.includes(id) ? l : [...l, id]) : l.filter(x => x !== id));
  }

  pickAll(on: boolean): void {
    this.picked.set(on ? this.earnings().filter(e => e.status !== 'paid').map(e => e.id) : []);
  }

  approve(): void {
    const ids = this.pendingPicked();
    if (!ids.length) return;
    this.busy.set(true);
    this.skipped.set([]);
    this.svc.approveEarnings(ids).subscribe({
      next: r => {
        this.busy.set(false);
        this.skipped.set(r.skipped ?? []);
        this.picked.set([]);
        this.dialog.toast(r.approved?.length ? 'success' : 'warning', 'hd.fn.done.approved', { n: r.approved?.length ?? 0 });
        this.load();
      },
      error: e => { this.busy.set(false); this.fail(e); }
    });
  }

  payoutDoctor(): string {
    const m = this.payoutMember();
    const row = this.pickedRows()[0];
    return row?.doctor?.name || (m ? '#' + m : '—');
  }

  openPayout(): void {
    if (!this.payoutMember()) return;
    this.cNote.set('');
    this.cError.set(null);
    this.creating.set(true);
  }

  submitPayout(): void {
    const m = this.payoutMember();
    if (!m) return;
    this.busy.set(true);
    this.cError.set(null);
    this.svc.createPayout({ care_membership_id: m, earning_ids: this.picked(), note: textOrNull(this.cNote()) }).subscribe({
      next: p => {
        this.busy.set(false);
        this.creating.set(false);
        this.picked.set([]);
        this.dialog.toast('success', 'hd.fn.done.payout');
        // Straight to the payout, where it is marked transferred.
        this.tab.set('payouts');
        this.status.set('');
        this.kind.set('');
        this.page.set(1);
        this.sync();
        this.payout.set(p);
      },
      error: e => {
        this.busy.set(false);
        const fe = hdFieldErrors(e);
        const code = hdErrorCode(e);
        this.cError.set(code ? this.errorText(e) : fe ? Object.values(fe)[0] : this.errorText(e));
      }
    });
  }

  // -------------------------------------------------------------- payouts

  openPayoutDetail(id: number): void {
    const row = this.payouts().find(p => p.id === id);
    if (row) this.payout.set(row);
    this.payoutLoading.set(true);
    this.svc.payout(id).subscribe({
      next: p => { this.payout.set(p); this.payoutLoading.set(false); },
      error: e => { this.payoutLoading.set(false); if (!this.payout()) this.fail(e); }
    });
  }

  openTransfer(p: HdPayout): void {
    this.tRef.set('');
    this.tAt.set('');
    this.tError.set(null);
    this.tErrors.set({});
    this.transferring.set(p);
  }

  submitTransfer(p: HdPayout): void {
    const errors: Record<string, string> = {};
    const ref = this.tRef().trim();
    if (ref.length < 2 || ref.length > 100) errors['reference'] = this.i18n.translate('hd.sb.err.reference');
    this.tErrors.set(errors);
    if (Object.keys(errors).length) return;
    this.busy.set(true);
    this.tError.set(null);
    this.svc.markPayoutPaid(p.id, { reference: ref, paid_at: this.tAt() ? inputToCairo(this.tAt()) : null }).subscribe({
      next: row => {
        this.busy.set(false);
        this.transferring.set(null);
        this.payout.set({ ...p, ...row });
        this.payouts.update(l => l.map(x => x.id === row.id ? { ...x, ...row } : x));
        this.dialog.toast('success', 'hd.fn.done.transferred');
      },
      error: e => {
        this.busy.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.tErrors.set(fe); return; }
        if (hdErrorCode(e) === 'PAYOUT_NOT_PENDING') { this.transferring.set(null); this.fail(e); this.openPayoutDetail(p.id); this.load(); return; }
        this.tError.set(this.errorText(e));
      }
    });
  }
}
