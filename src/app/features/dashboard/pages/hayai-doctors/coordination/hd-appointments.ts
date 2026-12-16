import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HD_APPT_STATUSES, HdAppointment, cairoToInput, hdFieldErrors, inputToCairo } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

/** Statuses a coordinator may still cancel or move (the server has the last word). */
const LIVE = ['held', 'proposed', 'confirmed'];

/**
 * Part A: appointments and online consultations across teams. Metadata only:
 * the patient's first name, never a reason the patient or the doctor wrote.
 * A coordinator cancels or moves one with a reason; a patient's live hold is
 * theirs until it is confirmed or lapses.
 */
@Component({
  selector: 'app-hd-appointments',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="section filters" style="border-top:0">
      <label class="field">
        <span>{{ 'common.status' | t }}</span>
        <select data-filter="appt-status" (change)="status.set($any($event.target).value); page.set(1); load()">
          <option value="upcoming" [selected]="status() === 'upcoming'">{{ 'hd.ap.upcoming' | t }}</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ 'hd.ap.st.' + s | t }}</option> }
        </select>
      </label>
      <label class="field">
        <span>{{ 'common.from' | t }}</span>
        <input type="date" dir="ltr" data-filter="from" [value]="from()" (change)="from.set($any($event.target).value); page.set(1); load()" />
      </label>
      <label class="field">
        <span>{{ 'common.to' | t }}</span>
        <input type="date" dir="ltr" data-filter="to" [value]="to()" (change)="to.set($any($event.target).value); page.set(1); load()" />
      </label>
      <span class="hint" style="align-self:center">{{ 'hd.cairo_time' | t }}</span>
    </div>
    <div class="metadata-note" style="margin:0 20px 12px">{{ 'hd.ap.metadata' | t }}</div>
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{{ 'hd.ap.when' | t }}</th>
            <th>{{ 'hd.ap.type' | t }}</th>
            <th>{{ 'common.status' | t }}</th>
            <th>{{ 'hd.ap.doctor' | t }}</th>
            <th>{{ 'hd.ap.patient' | t }}</th>
            <th>{{ 'hd.sp.specialty' | t }}</th>
            <th>{{ 'hd.ap.booked_by' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="8" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="8" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (a of items(); track a.id) {
              <tr class="clickable" [attr.data-appt]="a.id" (click)="openRow(a)">
                <td class="num">{{ a.id }}</td>
                <td class="nowrap"><bdi dir="ltr">{{ when(a.starts_at) }}</bdi><span class="sub">{{ mins(a.duration_minutes) }}@if (a.rescheduled_count) { · {{ 'hd.ap.moved_n' | t : { n: a.rescheduled_count } }} }</span></td>
                <td>{{ typeName(a) }}</td>
                <td><span class="pill" [ngClass]="'pill-ap-' + a.status">{{ 'hd.ap.st.' + a.status | t }}</span>
                  @if (a.status === 'no_show' && a.no_show_party) { <span class="sub">{{ 'hd.ap.party.' + a.no_show_party | t }}</span> }
                  @if (a.status === 'cancelled' && a.cancelled_by) { <span class="sub">{{ 'hd.ap.by.' + a.cancelled_by | t }}@if (a.cancel_code) { · {{ a.cancel_code_label || a.cancel_code }} }</span> }
                </td>
                <td>{{ a.doctor?.name || '—' }}</td>
                <td>{{ a.patient?.first_name || '—' }}</td>
                <td>{{ specLabel(a) }}</td>
                <td>{{ a.booked_by ? ('hd.ap.by.' + a.booked_by | t) : '—' }}</td>
              </tr>
            } @empty { <tr><td colspan="8" class="table-hint">{{ 'hd.ap.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />

    @if (selected(); as a) {
      <div class="drawer-backdrop" (click)="close()">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="appointment">
          <div class="drawer-head">
            <h3>{{ 'hd.ap.title_n' | t : { id: a.id } }}</h3>
            <button class="modal-close" (click)="close()">×</button>
          </div>
          <div class="section">
            <dl class="kv">
              <dt>{{ 'common.status' | t }}</dt><dd><span class="pill" data-status [ngClass]="'pill-ap-' + a.status">{{ 'hd.ap.st.' + a.status | t }}</span></dd>
              <dt>{{ 'hd.ap.when' | t }}</dt><dd><bdi dir="ltr">{{ when(a.starts_at) }} → {{ when(a.ends_at) }}</bdi> · {{ mins(a.duration_minutes) }}</dd>
              <dt>{{ 'hd.ap.type' | t }}</dt><dd>{{ typeName(a) }}</dd>
              <dt>{{ 'hd.ap.doctor' | t }}</dt><dd>{{ a.doctor?.name || '—' }}@if (a.doctor?.title) { <span class="sub">{{ a.doctor?.title }}</span> }</dd>
              <dt>{{ 'hd.ap.patient' | t }}</dt><dd>{{ a.patient?.first_name || '—' }}</dd>
              <dt>{{ 'hd.sp.specialty' | t }}</dt><dd>{{ specLabel(a) }}</dd>
              <dt>{{ 'hd.co.request' | t }}</dt><dd>{{ a.care_request_id ? '#' + a.care_request_id : '—' }}</dd>
              <dt>{{ 'hd.ap.booked_by' | t }}</dt><dd>{{ a.booked_by ? ('hd.ap.by.' + a.booked_by | t) : '—' }}</dd>
              @if (a.cancelled_at) {
                <dt>{{ 'hd.ap.cancelled' | t }}</dt><dd><bdi dir="ltr">{{ when(a.cancelled_at) }}</bdi> · {{ a.cancelled_by ? ('hd.ap.by.' + a.cancelled_by | t) : '' }}@if (a.cancel_code) { · {{ a.cancel_code_label || a.cancel_code }} }</dd>
              }
              @if (a.no_show_party) { <dt>{{ 'hd.ap.missed_by' | t }}</dt><dd>{{ 'hd.ap.party.' + a.no_show_party | t }}</dd> }
              <dt>{{ 'hd.ap.rescheduled' | t }}</dt><dd>{{ a.rescheduled_count ?? 0 }}</dd>
              <dt>{{ 'common.created_at' | t }}</dt><dd><bdi dir="ltr">{{ when(a.created_at) }}</bdi></dd>
              @if (a.confirmed_at) { <dt>{{ 'hd.ap.confirmed_at' | t }}</dt><dd><bdi dir="ltr">{{ when(a.confirmed_at) }}</bdi></dd> }
            </dl>
          </div>
          @if (canManage() && isLive(a)) {
            <div class="section">
              @if (a.status === 'held') { <div class="notice info" data-note="held" style="margin-bottom:10px">{{ 'hd.ap.held_note' | t }}</div> }
              <div class="action-bar">
                <button class="btn-secondary" data-act="reschedule" [disabled]="a.status === 'held' || acting()" (click)="openMove(a)">{{ 'hd.ap.reschedule' | t }}</button>
                <button class="btn-danger" data-act="cancel-appt" [disabled]="a.status === 'held' || acting()" (click)="cancel(a)">{{ 'hd.ap.cancel' | t }}</button>
              </div>
            </div>
          }
          <div class="section">
            <h3>{{ 'hd.ap.trail' | t }}</h3>
            @if (detailLoading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
            @else {
              <ol class="timeline" data-trail>
                @for (x of a.audits ?? []; track $index) {
                  <li>
                    <div class="tl-head"><strong>{{ actionName(x.action) }}</strong> <bdi dir="ltr" class="hint">{{ when(x.at) }}</bdi></div>
                    <div class="hint">{{ x.actor_role ? ('hd.ap.by.' + x.actor_role | t) : '—' }}@if (x.starts_at) { · {{ 'hd.ap.time_was' | t }} <bdi dir="ltr">{{ when(x.starts_at) }}</bdi> }</div>
                    @if (x.reason) { <div class="text-cell" style="margin-top:4px">{{ x.reason }}</div> }
                  </li>
                } @empty { <li class="hint">{{ 'hd.ap.no_trail' | t }}</li> }
              </ol>
            }
          </div>
        </aside>
      </div>
    }

    @if (moving(); as a) {
      <div class="modal-backdrop" (click)="moving.set(null)">
        <div class="modal" (click)="$event.stopPropagation()" data-modal="reschedule">
          <div class="modal-head">
            <h3>{{ 'hd.ap.reschedule' | t }}</h3>
            <button class="modal-close" (click)="moving.set(null)">×</button>
          </div>
          <div class="modal-body">
            <p class="hint">{{ 'hd.ap.move_hint' | t : { doctor: a.doctor?.name || '—' } }}</p>
            <div class="form-group">
              <label>{{ 'hd.ap.new_time' | t }} <span class="req">*</span></label>
              <input type="datetime-local" dir="ltr" data-f="starts_at" [value]="mWhen()" (input)="mWhen.set($any($event.target).value)" />
              <span class="hint">{{ 'hd.cairo_time' | t }}</span>
              @if (mErrors()['starts_at']; as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
            <div class="form-group">
              <label>{{ 'hd.ap.reason' | t }} <span class="req">*</span></label>
              <textarea rows="3" maxlength="1000" data-f="reason" [value]="mReason()" (input)="mReason.set($any($event.target).value)"></textarea>
              <span class="hint">{{ 'hd.ap.reason_hint' | t }}</span>
              @if (mErrors()['reason']; as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
            @if (mError(); as e) { <div class="notice error" data-error>{{ e | t }}</div> }
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" (click)="moving.set(null)">{{ 'common.cancel' | t }}</button>
            <button class="btn-primary" data-act="save-move" [disabled]="acting()" (click)="saveMove()">{{ (acting() ? 'common.saving' : 'hd.ap.move') | t }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdAppointmentsPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  private route = inject(ActivatedRoute);

  readonly specialtyId = input('');
  readonly membershipId = input('');
  readonly statuses = HD_APPT_STATUSES;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdAppointment[]>([]);
  total = signal(0);
  page = signal(1);
  status = signal('upcoming');
  from = signal('');
  to = signal('');

  selected = signal<HdAppointment | null>(null);
  detailLoading = signal(false);
  acting = signal(false);

  moving = signal<HdAppointment | null>(null);
  mWhen = signal('');
  mReason = signal('');
  mErrors = signal<Record<string, string>>({});
  mError = signal<string | null>(null);

  constructor() {
    super();
    effect(() => {
      this.specialtyId(); this.membershipId();
      untracked(() => { this.page.set(1); this.load(); });
    });
    // From an admin notification: `?tab=appointments&open=<id>`.
    const open = Number(this.route.snapshot.queryParamMap.get('open'));
    if (open) this.openById(open);
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.appointments({
      status: this.status() || null, care_specialty_id: this.specialtyId() || null, care_membership_id: this.membershipId() || null,
      from: this.from() || null, to: this.to() || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  typeName(a: HdAppointment): string {
    return this.i18n.translate('hd.ap.ct.' + a.consultation_type) === 'hd.ap.ct.' + a.consultation_type
      ? (a.consultation_type_label || a.consultation_type) : this.i18n.translate('hd.ap.ct.' + a.consultation_type);
  }

  specLabel(a: HdAppointment): string { return a.specialty ? (this.pick(a.specialty) || this.specName(a.specialty.id)) : '—'; }

  actionName(action: string): string {
    const k = 'hd.ap.act.' + action;
    const t = this.i18n.translate(k);
    return t === k ? action.replace(/_/g, ' ') : t;
  }

  isLive(a: HdAppointment): boolean { return LIVE.includes(a.status); }

  // ------------------------------------------------------------ drawer

  openRow(a: HdAppointment): void {
    this.selected.set(a);
    this.refreshDetail(a.id);
  }

  private openById(id: number): void {
    this.detailLoading.set(true);
    this.svc.appointment(id).subscribe({
      next: a => { this.selected.set(a); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); this.fail(e); }
    });
  }

  private refreshDetail(id: number): void {
    this.detailLoading.set(true);
    this.svc.appointment(id).subscribe({
      next: full => { if (this.selected()?.id === id && full) this.selected.set(full); this.detailLoading.set(false); },
      error: () => this.detailLoading.set(false)
    });
  }

  close(): void { this.selected.set(null); }

  private adopt(row: HdAppointment): void {
    this.items.update(l => l.map(x => x.id === row.id ? { ...x, ...row } : x));
    if (this.selected()?.id === row.id) this.selected.set(row);
  }

  /** A refusal that means the row is stale: reload the list and the drawer. */
  private stale(e: unknown): boolean {
    const code = (e as { error?: { error_code?: string } })?.error?.error_code;
    return code === 'APPOINTMENT_NOT_ACTIVE' || code === 'HOLD_EXPIRED' || code === 'APPOINTMENT_STARTED';
  }

  // ------------------------------------------------------------ cancel

  async cancel(a: HdAppointment): Promise<void> {
    const reason = await this.askReason({
      title: 'hd.ap.cancel_title', text: 'hd.ap.cancel_text', confirmText: 'hd.ap.cancel', danger: true,
      params: { name: a.patient?.first_name ?? '—', at: this.when(a.starts_at) }
    });
    if (reason === null) return;
    this.acting.set(true);
    this.svc.cancelAppointment(a.id, reason).subscribe({
      next: row => {
        this.acting.set(false);
        // A hold that lapsed meanwhile answers 200 with `expired`: say so.
        this.dialog.toast(row?.status === 'expired' ? 'info' : 'success', row?.status === 'expired' ? 'hd.ap.done.expired' : 'hd.ap.done.cancelled');
        if (row?.id) this.adopt(row);
        this.load();
      },
      error: e => { this.acting.set(false); this.fail(e); if (this.stale(e)) { this.load(); this.refreshDetail(a.id); } }
    });
  }

  // ---------------------------------------------------------- reschedule

  openMove(a: HdAppointment): void {
    this.mWhen.set(cairoToInput(a.starts_at));
    this.mReason.set('');
    this.mErrors.set({});
    this.mError.set(null);
    this.moving.set(a);
  }

  saveMove(): void {
    const a = this.moving();
    if (!a || this.acting()) return;
    const errs: Record<string, string> = {};
    const at = inputToCairo(this.mWhen());
    if (!at) errs['starts_at'] = 'hd.err.required';
    else if (at === this.when(a.starts_at).replace(/[⁦⁩]/g, '')) errs['starts_at'] = 'hd.code.APPOINTMENT_SAME_TIME';
    const reason = this.mReason().trim();
    if (reason.length < 2) errs['reason'] = 'hd.err.reason_min';
    this.mErrors.set(errs);
    this.mError.set(null);
    if (Object.keys(errs).length) return;
    this.acting.set(true);
    this.svc.rescheduleAppointment(a.id, at!, reason).subscribe({
      next: row => {
        this.acting.set(false);
        this.moving.set(null);
        this.dialog.toast('success', 'hd.ap.done.moved');
        if (row?.id) this.adopt(row);
        this.load();
      },
      error: e => {
        this.acting.set(false);
        const fe = hdFieldErrors(e);
        if (fe && (fe['starts_at'] || fe['reason'])) { this.mErrors.set(fe); return; }
        this.mError.set(this.errorText(e));
        if (this.stale(e)) { this.load(); this.refreshDetail(a.id); }
      }
    });
  }
}
