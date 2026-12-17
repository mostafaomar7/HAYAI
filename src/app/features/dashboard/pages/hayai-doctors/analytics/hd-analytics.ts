import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdAnalyticsBlock, HdAvg, HdDoctorAnalyticsRow, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, cairoDay } from '../hd-shared';

type Tab = 'doctors' | 'chatbot' | 'platform';
const TABS: Tab[] = ['doctors', 'chatbot', 'platform'];

/** The contract refuses a range longer than this. */
const MAX_DAYS = 366;

/** Metric shown → the server definition it is filed under. */
const DEF_ALIAS: Record<string, string> = {
  daily_active_users: 'active_user',
  retention_day_7: 'retention',
  retention_day_30: 'retention',
  mrr: 'monthly_recurring_revenue',
};

type M = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Part L: counts only, never content. Every answer echoes its period and
 * `data_as_of`; `definitions` (English) become info tips and `waiting` lists
 * what a later phase adds.
 */
@Component({
  selector: 'app-hd-analytics',
  standalone: true,
  imports: [CommonModule, RouterLink, TPipe, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.an.title' | t }}</h2>
            <p class="sub">{{ 'hd.an.subtitle' | t }}</p>
          </div>
        </div>
        <div class="tabs" style="padding:0 20px">
          @for (t of tabs; track t) {
            <button class="tab" [attr.data-tab]="t" [class.active]="tab() === t" (click)="setTab(t)">{{ 'hd.an.tab.' + t | t }}</button>
          }
        </div>
        <div class="section filters" style="border-top:0">
          <label class="field"><span>{{ 'common.from' | t }}</span><input type="date" dir="ltr" data-filter="from" [max]="to()" [value]="from()" (change)="setRange('from', $any($event.target).value)" /></label>
          <label class="field"><span>{{ 'common.to' | t }}</span><input type="date" dir="ltr" data-filter="to" [min]="from()" [value]="to()" (change)="setRange('to', $any($event.target).value)" /></label>
          @if (specs().length) {
            <label class="field"><span>{{ 'hd.sp.specialty' | t }}</span>
              <select data-filter="specialty" (change)="setSpecialty($any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="specialty() === '' + sp.id">{{ pick(sp) }}</option> }
              </select>
            </label>
          }
          <div class="quick-ranges">
            @for (d of [7, 30, 90]; track d) { <button type="button" class="chip-btn" [attr.data-range]="d" (click)="lastDays(d)">{{ 'hd.an.last_n' | t : { n: d } }}</button> }
          </div>
          @if (asOf()) { <span class="hint" data-as-of>{{ 'hd.an.as_of' | t : { at: when(asOf()) } }}</span> }
        </div>
        @if (rangeError(); as e) { <div class="notice error" style="margin:0 20px 12px" data-error="range">{{ e | t : { n: maxDays } }}</div> }

        @if (tab() === 'doctors') {
          <div class="table-responsive">
            <table class="data-table analytics-table">
              <thead>
                <tr>
                  <th>{{ 'hd.ap.doctor' | t }}</th>
                  <th [title]="def('requests_received')">{{ 'hd.an.m.requests_received' | t }} ⓘ</th>
                  <th [title]="def('requests_accepted')">{{ 'hd.an.m.requests_accepted' | t }} ⓘ</th>
                  <th [title]="def('first_reply')">{{ 'hd.an.m.first_reply' | t }} ⓘ</th>
                  <th [title]="def('plan_prep')">{{ 'hd.an.m.plan_prep' | t }} ⓘ</th>
                  <th [title]="def('active_patients')">{{ 'hd.an.m.active_patients' | t }} ⓘ</th>
                  <th [title]="def('plans_published')">{{ 'hd.an.m.plans_published' | t }} ⓘ</th>
                  <th [title]="def('overdue_requests')">{{ 'hd.an.m.overdue_requests' | t }} ⓘ</th>
                  <th [title]="def('completed_follow_ups')">{{ 'hd.an.m.completed_follow_ups' | t }} ⓘ</th>
                  <th [title]="def('satisfaction')">{{ 'hd.an.m.satisfaction' | t }} ⓘ</th>
                  <th [title]="def('continuation')">{{ 'hd.an.m.continuation' | t }} ⓘ</th>
                </tr>
              </thead>
              <tbody>
                @if (loading()) {
                  <tr><td colspan="11" class="table-hint">{{ 'common.loading' | t }}</td></tr>
                } @else if (failed()) {
                  <tr><td colspan="11" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
                } @else {
                  @for (r of doctors(); track r.membership_id) {
                    <tr [attr.data-doctor]="r.membership_id">
                      <td>
                        <a [routerLink]="['/dashboard/hayai-doctors/members', r.membership_id]">{{ r.doctor?.name || '#' + r.membership_id }}</a>
                        <span class="sub">{{ specLabel(r.specialty) }}@if (r.status !== 'active') { · {{ 'hd.an.status.' + r.status | t }} }</span>
                        @if (r.awaiting_activation) { <span class="pill pill-awaiting">{{ 'hd.mem.awaiting' | t }}</span> }
                      </td>
                      <td class="num">{{ num(r.metrics.requests_received) }}</td>
                      <td class="num">{{ num(r.metrics.requests_accepted) }}</td>
                      <td class="nowrap">{{ avgMins(r.metrics.average_first_human_reply_minutes) }}<span class="sub">{{ 'hd.an.measured' | t : { n: r.metrics.first_human_reply_measured } }}</span></td>
                      <td class="nowrap">{{ avgMins(r.metrics.average_plan_preparation_minutes) }}<span class="sub">{{ 'hd.an.measured' | t : { n: r.metrics.plan_preparation_measured } }}</span></td>
                      <td class="num">{{ num(r.metrics.active_patients) }}</td>
                      <td class="num">{{ num(r.metrics.plans_published) }}</td>
                      <td class="num" [class.warn-num]="r.metrics.overdue_requests > 0">{{ num(r.metrics.overdue_requests) }}</td>
                      <td class="num">{{ num(r.metrics.completed_follow_ups) }}</td>
                      <td class="nowrap">{{ stars(r.metrics.satisfaction?.['overall']) }}<span class="sub">{{ 'hd.an.measured' | t : { n: r.metrics.satisfaction?.['overall']?.count ?? 0 } }}</span></td>
                      <td class="nowrap">{{ pctOr(r.metrics.continuation_rate_percent) }}</td>
                    </tr>
                  } @empty { <tr><td colspan="11" class="table-hint">{{ 'hd.an.empty_doctors' | t }}</td></tr> }
                }
              </tbody>
            </table>
          </div>
          <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
        }

        @if (tab() !== 'doctors') {
          <div class="section">
            @if (loading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
            @else if (failed() || !block()) { <p class="hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></p> }
            @else {
              @let m = metrics();
              @if (tab() === 'chatbot') {
                <div class="tiles" data-block="chatbot">
                  @for (k of chatbotCounts; track k) {
                    <div class="tile" [attr.data-metric]="k" [title]="def(k)">
                      <p class="tile-label">{{ 'hd.an.m.' + k | t }}@if (def(k)) { <span class="tip">ⓘ</span> }</p>
                      <p class="tile-value">{{ num(m[k]) }}</p>
                      @if (k === 'handed_off_to_doctor') { <span class="hint">{{ pctOr(m['hand_off_rate_percent']) }}</span> }
                      @if (k === 'unanswered_messages') { <span class="hint">{{ pctOr(m['unanswered_rate_percent']) }}</span> }
                    </div>
                  }
                  <div class="tile" data-metric="conversation_satisfaction" [title]="def('conversation_satisfaction')">
                    <p class="tile-label">{{ 'hd.an.m.conversation_satisfaction' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ stars(m['conversation_satisfaction']) }}</p>
                    <span class="hint">{{ 'hd.an.measured' | t : { n: m['conversation_satisfaction']?.count ?? 0 } }}</span>
                  </div>
                </div>
              } @else {
                <div class="tiles" data-block="platform">
                  <div class="tile" data-metric="daily_active_users" [title]="def('daily_active_users')">
                    <p class="tile-label">{{ 'hd.an.m.daily_active_users' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ dec(m['daily_active_users']?.average) }}</p>
                    @if (m['daily_active_users']?.last_day; as d) { <span class="hint">{{ 'hd.an.last_day' | t : { date: d.date, n: d.count } }}</span> }
                  </div>
                  <div class="tile" data-metric="monthly_active_users" [title]="def('monthly_active_users')">
                    <p class="tile-label">{{ 'hd.an.m.monthly_active_users' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ num(m['monthly_active_users']) }}</p>
                    @if (m['month_window_from']) { <span class="hint">{{ 'hd.an.since' | t : { date: m['month_window_from'] } }}</span> }
                  </div>
                  @for (k of ['day_7', 'day_30']; track k) {
                    <div class="tile" [attr.data-metric]="'retention_' + k" [title]="def('retention_' + k)">
                      <p class="tile-label">{{ 'hd.an.m.retention_' + k | t }} <span class="tip">ⓘ</span></p>
                      <p class="tile-value">{{ pctOr(m['retention']?.[k]?.rate_percent) }}</p>
                      <span class="hint">{{ 'hd.an.of_cohort' | t : { n: m['retention']?.[k]?.retained ?? 0, c: m['retention']?.[k]?.cohort ?? 0 } }}</span>
                    </div>
                  }
                  <div class="tile" data-metric="free_to_paid" [title]="def('free_to_paid')">
                    <p class="tile-label">{{ 'hd.an.m.free_to_paid' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ pctOr(m['free_to_paid']?.rate_percent) }}</p>
                    <span class="hint">{{ 'hd.an.of_cohort' | t : { n: m['free_to_paid']?.converted ?? 0, c: m['free_to_paid']?.free_patients ?? 0 } }}</span>
                  </div>
                  <div class="tile" data-metric="active_care_plans" [title]="def('active_care_plans')">
                    <p class="tile-label">{{ 'hd.an.m.active_care_plans' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ num(m['active_care_plans']) }}</p>
                    <span class="hint">{{ 'hd.an.running_n' | t : { n: m['running_care_plans'] ?? 0 } }}</span>
                  </div>
                  <div class="tile" data-metric="mrr" [title]="def('mrr')">
                    <p class="tile-label">{{ 'hd.an.m.mrr' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value green">{{ money(m['monthly_recurring_revenue']?.amount_egp) }}</p>
                    <span class="hint">{{ 'hd.an.paid_packages' | t : { n: m['monthly_recurring_revenue']?.paid_packages ?? 0 } }}</span>
                  </div>
                  <div class="tile" data-metric="ai_tokens" [title]="def('ai_tokens')">
                    <p class="tile-label">{{ 'hd.an.m.ai_tokens' | t }} <span class="tip">ⓘ</span></p>
                    <p class="tile-value">{{ num(m['ai_tokens']?.total_tokens) }}</p>
                    <span class="hint">{{ usd(m['ai_tokens']?.cost_usd) }}</span>
                  </div>
                </div>

                @if (m['free_request_cost']; as c) {
                  <h3 class="sub-h" [title]="def('free_request_cost')">{{ 'hd.an.free_cost' | t }} <span class="tip">ⓘ</span></h3>
                  <div class="tiles" data-block="free_request_cost">
                    <div class="tile"><p class="tile-label">{{ 'hd.an.free_requests' | t }}</p><p class="tile-value">{{ num(c.free_requests) }}</p></div>
                    <div class="tile" data-metric="ai_cost">
                      <p class="tile-label">{{ 'hd.an.ai_cost' | t }}</p>
                      <p class="tile-value">{{ c.ai?.cost_egp === null || c.ai?.cost_egp === undefined ? usd(c.ai?.cost_usd) : money(c.ai.cost_egp) }}</p>
                      <span class="hint">{{ 'hd.an.tokens_n' | t : { n: num(c.ai?.tokens) } }}@if (c.ai?.cost_egp !== null && c.ai?.cost_egp !== undefined) { · {{ usd(c.ai?.cost_usd) }} }</span>
                    </div>
                    <div class="tile" data-metric="average">
                      <p class="tile-label">{{ 'hd.an.avg_per_request' | t }}</p>
                      <p class="tile-value">{{ c.average_egp === null || c.average_egp === undefined ? usd(c.average_ai_usd) : money(c.average_egp) }}</p>
                    </div>
                    <div class="tile" data-metric="total">
                      <p class="tile-label">{{ 'hd.an.total_egp' | t }}</p>
                      <p class="tile-value">{{ money(c.total_egp) }}</p>
                      <span class="hint">{{ 'hd.an.sms_n' | t : { n: c.sms?.count ?? 0 } }}</span>
                    </div>
                  </div>
                  @if (c.ai?.cost_egp === null || c.ai?.cost_egp === undefined) {
                    <div class="notice info" style="margin-top:10px" data-note="no-rate">
                      {{ 'hd.an.no_rate' | t }}
                      @if (access.can('platform_settings')) { <a routerLink="/dashboard/settings" fragment="hayai_doctors.cost_usd_rate_piastres" data-link="settings">{{ 'hd.an.set_rate' | t }}</a> }
                    </div>
                  }
                  <p class="hint" style="margin-top:8px">{{ 'hd.an.doctor_time' | t }}</p>
                }

                @if (m['ai_tokens']?.by_module?.length) {
                  <h3 class="sub-h">{{ 'hd.an.by_module' | t }}</h3>
                  <div class="table-responsive">
                    <table class="data-table" data-by-module>
                      <thead><tr><th>{{ 'hd.an.module' | t }}</th><th>{{ 'hd.an.calls' | t }}</th><th>{{ 'hd.an.m.ai_tokens' | t }}</th><th>USD</th></tr></thead>
                      <tbody>
                        @for (r of m['ai_tokens'].by_module; track r.module_key) {
                          <tr><td><code>{{ r.module_key }}</code></td><td class="num">{{ num(r.calls) }}</td><td class="num">{{ num(r.tokens) }}</td><td class="num">{{ usd(r.cost_usd) }}</td></tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }
              }

              @if (waiting().length) {
                <div class="waiting" data-waiting>
                  @for (w of waiting(); track w[0]) {
                    <span class="waiting-item" [title]="'hd.an.waiting_tip' | t">{{ w[0] }} — {{ 'hd.an.coming_in' | t : { phase: w[1] } }}</span>
                  }
                </div>
              }
              @if (defs().length) {
                <details class="defs" data-definitions>
                  <summary>{{ 'hd.an.definitions' | t }}</summary>
                  <dl class="kv">
                    @for (d of defs(); track d[0]) { <dt><code>{{ d[0] }}</code></dt><dd dir="ltr" lang="en">{{ d[1] }}</dd> }
                  </dl>
                </details>
              }
            }
          </div>
        }
      </div>
    </div>
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdAnalyticsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly maxDays = MAX_DAYS;
  readonly perPage = 20;
  readonly chatbotCounts = ['conversations', 'appointments_booked', 'handed_off_to_doctor', 'escalated_requests', 'patient_messages', 'unanswered_messages'];

  tab = signal<Tab>('doctors');
  from = signal(cairoDay(-29));
  to = signal(cairoDay(0));
  specialty = signal('');
  page = signal(1);

  loading = signal(true);
  failed = signal(false);
  rangeError = signal<string | null>(null);
  doctors = signal<HdDoctorAnalyticsRow[]>([]);
  total = signal(0);
  block = signal<HdAnalyticsBlock | null>(null);
  asOf = signal<string | null>(null);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    if (TABS.includes(t)) this.tab.set(t);
    if (qp.get('from')) this.from.set(qp.get('from')!);
    if (qp.get('to')) this.to.set(qp.get('to')!);
    this.specialty.set(qp.get('care_specialty_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  metrics(): M { return (this.block()?.metrics ?? {}) as M; }
  /**
   * Our own wording first (en/ar, keyed by the metric we show), then the
   * server definition. The server keys some definitions by concept, not by
   * metric, so those go through DEF_ALIAS.
   */
  def(k: string): string {
    const key = 'hd.an.def.' + k;
    const own = this.i18n.translate(key);
    if (own && own !== key) return own;
    const defs = this.block()?.metrics?.definitions ?? {};
    return defs[k] ?? defs[DEF_ALIAS[k] ?? ''] ?? '';
  }
  defs(): [string, string][] { return Object.entries(this.block()?.metrics?.definitions ?? {}); }
  waiting(): [string, string][] { return Object.entries(this.block()?.metrics?.waiting ?? {}); }

  specLabel(s: HdDoctorAnalyticsRow['specialty']): string {
    if (!s) return '—';
    if (typeof s === 'string') return this.specNameByKey(s);
    return this.pick(s) || (s.id ? this.specName(s.id) : '—');
  }

  /** Averages are null without a sample: "–", with the measured count beside. */
  avgMins(v: number | null | undefined): string { return typeof v === 'number' ? this.mins(Math.round(v)) : '–'; }
  stars(a: HdAvg | null | undefined): string { return typeof a?.average === 'number' ? a.average.toFixed(2) + ' ★' : '–'; }
  pctOr(v: number | null | undefined): string { return typeof v === 'number' ? this.pct(v) : '–'; }
  dec(v: number | null | undefined): string { return typeof v === 'number' ? '⁦' + (Math.round(v * 10) / 10).toLocaleString('en') + '⁩' : '–'; }
  usd(v: number | null | undefined): string {
    if (typeof v !== 'number') return '–';
    return '⁦$' + v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + '⁩';
  }

  private spanDays(a: string, b: string): number {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3) + 1;
  }

  private validRange(): boolean {
    const f = this.from(), t = this.to();
    if (!f || !t) { this.rangeError.set('hd.an.err.range_required'); return false; }
    if (f > t) { this.rangeError.set('hd.an.err.range_order'); return false; }
    if (this.spanDays(f, t) > MAX_DAYS) { this.rangeError.set('hd.an.err.range_long'); return false; }
    this.rangeError.set(null);
    return true;
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: {
        tab: this.tab() === 'doctors' ? null : this.tab(), from: this.from(), to: this.to(),
        care_specialty_id: this.specialty() || null, page: this.page() > 1 ? this.page() : null
      }
    });
    this.load();
  }

  setTab(t: Tab): void { if (t !== this.tab()) { this.tab.set(t); this.page.set(1); this.block.set(null); this.sync(); } }
  setRange(k: 'from' | 'to', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  setSpecialty(v: string): void { this.specialty.set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  lastDays(n: number): void {
    this.from.set(cairoDay(-(n - 1)));
    this.to.set(cairoDay(0));
    this.page.set(1);
    this.sync();
  }

  load(): void {
    if (!this.validRange()) { this.loading.set(false); return; }
    this.loading.set(true);
    this.failed.set(false);
    const q = { from: this.from(), to: this.to(), care_specialty_id: this.specialty() || null };
    const fail = (e: unknown) => {
      const fe = hdFieldErrors(e);
      if (fe && (fe['from'] || fe['to'])) this.rangeError.set('hd.an.err.range_long');
      this.failed.set(true);
      this.loading.set(false);
    };
    if (this.tab() === 'doctors') {
      this.svc.analyticsDoctors({ ...q, page: this.page(), per_page: this.perPage }).subscribe({
        next: r => { this.doctors.set(r.items); this.total.set(r.pagination.total); this.asOf.set(null); this.loading.set(false); },
        error: e => { this.doctors.set([]); this.total.set(0); fail(e); }
      });
    } else {
      const call = this.tab() === 'chatbot' ? this.svc.analyticsChatbot(q) : this.svc.analyticsPlatform(q);
      call.subscribe({
        next: b => { this.block.set(b); this.asOf.set(b?.data_as_of ?? null); this.loading.set(false); },
        error: e => { this.block.set(null); fail(e); }
      });
    }
  }
}
