import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdLabAlert, HdReferral } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

const LAB_STATUSES = ['open', 'escalated', 'acknowledged', 'retracted', 'corrected'];
/** Withdrawn or corrected: its escalation, safety event and the doctor's task are closed. */
const LAB_CLOSED = ['retracted', 'corrected', 'acknowledged'];

/** Cairo "Y-m-d H:i" now, to compare with `ack_due_at`. */
function cairoNow(): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}`;
}

/**
 * P3 F: critical lab results the patient has not confirmed in time.
 * Metadata only: no test, no value, no note (not even the doctor's
 * withdrawal note). Default filter `escalated`; opened from a staff
 * notification, it lists every status and highlights that alert.
 */
@Component({
  selector: 'app-hd-lab-alerts',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="section filters" style="border-top:0">
      <label class="field">
        <span>{{ 'common.status' | t }}</span>
        <select data-filter="lab_status" (change)="status.set($any($event.target).value); page.set(1); load()">
          <option value="">{{ 'common.all' | t }}</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ ('hd.lab.st.' + s) | t }}</option> }
        </select>
      </label>
      <span class="hint" style="align-self:center">{{ 'hd.lab.hint' | t }}</span>
    </div>
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{{ 'hd.co.request' | t }}</th>
            <th>{{ 'hd.sp.specialty' | t }}</th>
            <th>{{ 'common.status' | t }}</th>
            <th>{{ 'hd.lab.due' | t }}</th>
            <th>{{ 'hd.se.created' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="6" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="6" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (x of items(); track x.id) {
              <tr [attr.data-lab]="x.id" [class.highlight]="x.id === highlight()" [class.overdue]="overdue(x)" [class.closed-row]="closed(x)">
                <td class="num">{{ x.id }}</td>
                <td class="num">
                  <button type="button" class="link-btn" data-act="open-request" (click)="openRequest.emit(x.care_request_id)">#{{ x.care_request_id }}</button>
                  @if (x.request_status) { <span class="sub">{{ x.request_status_label || x.request_status }}</span> }
                  @if (x.care_escalation_id) { <button type="button" class="link-btn" data-act="open-escalation" (click)="openEscalation.emit(x.care_request_id)">{{ 'hd.lab.escalation' | t }}</button> }
                </td>
                <td>{{ specNameByKey(x.specialty) }}</td>
                <td>
                  <span class="pill" [ngClass]="'pill-' + x.status">{{ stName(x.status, x.status_label) }}</span>
                  @if (closed(x)) { <span class="sub" data-closed>{{ 'hd.lab.closed' | t }}</span> }
                  @if (x.acknowledged_at) { <span class="sub">{{ 'hd.se.ack' | t }} <bdi dir="ltr">{{ when(x.acknowledged_at) }}</bdi></span> }
                  @if (x.retracted_at) { <span class="sub">{{ 'hd.lab.retracted_at' | t }} <bdi dir="ltr">{{ when(x.retracted_at) }}</bdi></span> }
                </td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.ack_due_at) }}</bdi>@if (overdue(x)) { <span class="sub warn-num" data-overdue>{{ 'hd.lab.overdue' | t }}</span> }</td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.created_at) }}</bdi></td>
              </tr>
            } @empty { <tr><td colspan="6" class="table-hint">{{ 'hd.lab.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdLabAlertsPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  readonly specialtyId = input('');
  readonly highlight = input<number | null>(null);
  readonly openRequest = output<number>();
  readonly openEscalation = output<number>();
  readonly statuses = LAB_STATUSES;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdLabAlert[]>([]);
  total = signal(0);
  page = signal(1);
  status = signal('escalated');
  private now = cairoNow();

  constructor() {
    super();
    this.loadSpecs();
    effect(() => {
      const hl = this.highlight();
      this.specialtyId();
      untracked(() => { if (hl) this.status.set(''); this.page.set(1); this.load(); });
    });
  }

  load(): void {
    this.now = cairoNow();
    this.loading.set(true);
    this.failed.set(false);
    this.svc.labAlerts({ status: this.status() || null, care_specialty_id: this.specialtyId() || null, page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  closed(x: HdLabAlert): boolean { return LAB_CLOSED.includes(x.status); }
  overdue(x: HdLabAlert): boolean { return !this.closed(x) && !x.acknowledged_at && !!x.ack_due_at && x.ack_due_at < this.now; }
  stName(k: string, l?: string): string {
    const key = 'hd.lab.st.' + k;
    const t = this.i18n.translate(key);
    return t === key ? (l || k) : t;
  }
}

/**
 * P3 F: referrals between specialties, to follow the ones stuck in `sent`
 * and the urgent ones. No reason and no shared data.
 */
@Component({
  selector: 'app-hd-referrals',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="section filters" style="border-top:0">
      <label class="field">
        <span>{{ 'common.status' | t }}</span>
        <select data-filter="ref_status" (change)="setF('status', $any($event.target).value)">
          <option value="">{{ 'common.all' | t }}</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="f().status === s">{{ ('hd.ref.st.' + s) | t }}</option> }
        </select>
      </label>
      <label class="field">
        <span>{{ 'hd.ref.priority' | t }}</span>
        <select data-filter="priority" (change)="setF('priority', $any($event.target).value)">
          <option value="">{{ 'common.all' | t }}</option>
          @for (s of priorities; track s) { <option [value]="s" [selected]="f().priority === s">{{ ('hd.ref.pr.' + s) | t }}</option> }
        </select>
      </label>
      @if (specs().length) {
        <label class="field">
          <span>{{ 'hd.ref.from' | t }}</span>
          <select data-filter="from_specialty_id" (change)="setF('from_specialty_id', $any($event.target).value)">
            <option value="">{{ 'common.all' | t }}</option>
            @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().from_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
          </select>
        </label>
        <label class="field">
          <span>{{ 'hd.ref.to' | t }}</span>
          <select data-filter="to_specialty_id" (change)="setF('to_specialty_id', $any($event.target).value)">
            <option value="">{{ 'common.all' | t }}</option>
            @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().to_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
          </select>
        </label>
      }
      <label class="field"><span>{{ 'hd.an.from' | t }}</span><input type="date" dir="ltr" data-filter="date_from" [value]="f().date_from" (change)="setF('date_from', $any($event.target).value)" /></label>
      <label class="field"><span>{{ 'hd.an.to' | t }}</span><input type="date" dir="ltr" data-filter="date_to" [value]="f().date_to" (change)="setF('date_to', $any($event.target).value)" /></label>
    </div>
    @if (dateError()) { <div class="notice error" style="margin:0 20px 12px" data-error="dates">{{ 'hd.ref.err.dates' | t }}</div> }
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{{ 'hd.co.patient' | t }}</th>
            <th>{{ 'hd.ref.from_to' | t }}</th>
            <th>{{ 'hd.ref.priority' | t }}</th>
            <th>{{ 'common.status' | t }}</th>
            <th>{{ 'hd.ref.shares' | t }}</th>
            <th>{{ 'hd.ref.dates' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (x of items(); track x.id) {
              <tr [attr.data-referral]="x.id" [class.overdue]="x.status === 'sent' && x.priority === 'urgent'">
                <td class="num">{{ x.id }}</td>
                <td>{{ x.patient?.name || '—' }}@if (x.patient) { <span class="sub mono-key">#{{ x.patient.id }}</span> }</td>
                <td>{{ x.from_specialty?.name ? specNameByKey(x.from_specialty!) : '—' }} → {{ x.to_specialty?.name ? specNameByKey(x.to_specialty!) : '—' }}
                  <span class="sub">{{ x.referring_doctor_name || '' }}
                    @if (x.from_care_request_id) { · <button type="button" class="link-btn" data-act="open-from" (click)="openRequest.emit(x.from_care_request_id)">#{{ x.from_care_request_id }}</button> }
                    @if (x.target_care_request_id) { → <button type="button" class="link-btn" data-act="open-target" (click)="openRequest.emit(x.target_care_request_id)">#{{ x.target_care_request_id }}</button> }
                  </span>
                </td>
                <td><span class="pill" [ngClass]="'pill-' + x.priority">{{ prName(x.priority, x.priority_label) }}</span></td>
                <td><span class="pill" [ngClass]="'pill-' + x.status">{{ stName(x.status, x.status_label) }}</span></td>
                <td class="nowrap">{{ 'hd.ref.shares_line' | t : { a: x.accepted_share_count, r: x.requested_share_count } }}</td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.created_at) }}</bdi>
                  @if (x.status === 'sent' && x.expires_at) { <span class="sub">{{ 'hd.ref.expires' | t }} <bdi dir="ltr">{{ when(x.expires_at) }}</bdi></span> }
                  @if (x.answered_at) { <span class="sub">{{ 'hd.ref.answered' | t }} <bdi dir="ltr">{{ when(x.answered_at) }}</bdi></span> }
                </td>
              </tr>
            } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.ref.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdReferralsPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  readonly specialtyId = input('');
  readonly openRequest = output<number>();
  readonly statuses = ['sent', 'accepted', 'declined', 'expired', 'cancelled'];
  readonly priorities = ['routine', 'soon', 'urgent'];
  readonly perPage = 20;

  f = signal({ status: '', priority: '', from_specialty_id: '', to_specialty_id: '', date_from: '', date_to: '' });
  loading = signal(true);
  failed = signal(false);
  items = signal<HdReferral[]>([]);
  total = signal(0);
  page = signal(1);
  readonly dateError = computed(() => { const f = this.f(); return !!f.date_from && !!f.date_to && f.date_to < f.date_from; });

  constructor() {
    super();
    this.loadSpecs();
    effect(() => { const sp = this.specialtyId(); untracked(() => { if (sp) this.f.set({ ...this.f(), to_specialty_id: sp }); this.page.set(1); this.load(); }); });
  }

  setF(k: 'status' | 'priority' | 'from_specialty_id' | 'to_specialty_id' | 'date_from' | 'date_to', v: string): void {
    this.f.set({ ...this.f(), [k]: v }); this.page.set(1); this.load();
  }

  load(): void {
    if (this.dateError()) return;
    this.loading.set(true);
    this.failed.set(false);
    const f = this.f();
    this.svc.referrals({
      status: f.status || null, priority: f.priority || null, from_specialty_id: f.from_specialty_id || null, to_specialty_id: f.to_specialty_id || null,
      date_from: f.date_from || null, date_to: f.date_to || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private tr(prefix: string, key: string, l?: string): string {
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (l || key) : t;
  }
  stName(k: string, l?: string): string { return this.tr('hd.ref.st.', k, l); }
  prName(k: string, l?: string): string { return this.tr('hd.ref.pr.', k, l); }
}
