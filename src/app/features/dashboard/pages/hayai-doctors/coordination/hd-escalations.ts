import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdEscalation, HdSafetyEvent, hdErrorCode } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

/** The reply-timeline levels that reach coordination (part B's keys). */
const LEVELS = ['doctor_reminder_1', 'doctor_reminder_2', 'expected_available_max', 'expected_busy', 'team_leader', 'coordinator'];

/**
 * Part G: requests whose doctor is late to reply, as the reply timeline
 * escalated them. Metadata only. Resolving one is safe to repeat.
 */
@Component({
  selector: 'app-hd-escalations',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="section filters" style="border-top:0">
      <label class="field">
        <span>{{ 'common.status' | t }}</span>
        <select data-filter="open" (change)="open.set($any($event.target).value); page.set(1); load()">
          <option value="1" [selected]="open() === '1'">{{ 'hd.esc.open' | t }}</option>
          <option value="0" [selected]="open() === '0'">{{ 'hd.esc.resolved' | t }}</option>
          <option value="" [selected]="open() === ''">{{ 'common.all' | t }}</option>
        </select>
      </label>
      <label class="field">
        <span>{{ 'hd.esc.level' | t }}</span>
        <select data-filter="level" (change)="level.set($any($event.target).value); page.set(1); load()">
          <option value="">{{ 'common.all' | t }}</option>
          @for (l of levels; track l) { <option [value]="l" [selected]="level() === l">{{ levelName(l) }}</option> }
        </select>
      </label>
    </div>
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>{{ 'hd.co.request' | t }}</th>
            <th>{{ 'hd.esc.level' | t }}</th>
            <th>{{ 'hd.sp.specialty' | t }}</th>
            <th>{{ 'hd.esc.waiting_since' | t }}</th>
            <th>{{ 'hd.esc.fired_at' | t }}</th>
            <th>{{ 'hd.esc.resolved_at' | t }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (x of items(); track x.id) {
              <tr [attr.data-esc]="x.id">
                <td class="num">#{{ x.care_request_id }}<span class="sub">{{ x.request_status ? label('request_statuses', x.request_status) : '' }}@if (x.care_membership_id) { · {{ 'hd.esc.member' | t : { id: x.care_membership_id } }} }</span></td>
                <td><span class="pill" [ngClass]="x.level === 'coordinator' ? 'pill-urgent' : 'pill-pending'">{{ levelName(x.level) }}</span></td>
                <td>{{ specNameByKey(x.specialty) }}</td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.awaiting_reply_since) }}</bdi></td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.fired_at) }}</bdi></td>
                <td class="nowrap">@if (x.resolved_at) { <bdi dir="ltr">{{ when(x.resolved_at) }}</bdi> } @else { <span class="pill pill-open">{{ 'hd.esc.open' | t }}</span> }</td>
                <td>@if (canManage() && !x.resolved_at) { <button class="btn-secondary btn-sm" data-act="resolve-esc" [disabled]="busy() === x.id" (click)="resolve(x)">{{ 'hd.esc.resolve' | t }}</button> }</td>
              </tr>
            } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.esc.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdEscalationsPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  readonly specialtyId = input('');
  readonly levels = LEVELS;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdEscalation[]>([]);
  total = signal(0);
  page = signal(1);
  open = signal('1');
  level = signal('');
  busy = signal<number | null>(null);

  constructor() {
    super();
    this.loadSpecs();
    // Runs once at start, then again whenever the page's specialty filter changes.
    effect(() => { this.specialtyId(); untracked(() => { this.page.set(1); this.load(); }); });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.escalations({ open: this.open() || null, level: this.level() || null, care_specialty_id: this.specialtyId() || null, page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  levelName(l: string): string {
    const t = this.i18n.translate('hd.pol.' + l);
    return t === 'hd.pol.' + l ? l : t;
  }

  resolve(x: HdEscalation): void {
    this.busy.set(x.id);
    this.svc.resolveEscalation(x.id).subscribe({
      next: r => {
        this.busy.set(null);
        this.items.update(l => l.map(y => y.id === x.id ? { ...y, resolved_at: r?.resolved_at ?? y.resolved_at ?? '—' } : y));
        this.dialog.toast('success', 'hd.esc.resolved_done');
        if (this.open() === '1') this.load();
      },
      error: e => { this.busy.set(null); this.fail(e); }
    });
  }
}

/**
 * Part G: urgent alerts raised in chats (HAYAI's red flags and the approved
 * pathways). Read only here: the doctor acknowledges and resolves them in
 * the Partner app.
 */
@Component({
  selector: 'app-hd-safety-events',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="section filters" style="border-top:0">
      <label class="field">
        <span>{{ 'common.status' | t }}</span>
        <select data-filter="safety_status" (change)="status.set($any($event.target).value); page.set(1); load()">
          <option value="">{{ 'common.all' | t }}</option>
          @for (s of ['open', 'acknowledged', 'resolved']; track s) { <option [value]="s" [selected]="status() === s">{{ 'hd.se.st.' + s | t }}</option> }
        </select>
      </label>
      <span class="hint" style="align-self:center">{{ (canClose() ? 'hd.se.close_hint' : 'hd.se.read_only') | t }}</span>
    </div>
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>{{ 'hd.co.request' | t }}</th>
            <th>{{ 'hd.se.risk' | t }}</th>
            <th>{{ 'hd.se.source' | t }}</th>
            <th>{{ 'hd.sp.specialty' | t }}</th>
            <th>{{ 'common.status' | t }}</th>
            <th>{{ 'hd.se.team_alerted' | t }}</th>
            <th>{{ 'hd.se.created' | t }}</th>
            @if (canClose()) { <th></th> }
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td [attr.colspan]="cols()" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td [attr.colspan]="cols()" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (x of items(); track x.id) {
              <tr [attr.data-se]="x.id" [class.highlight]="x.id === highlight()" [class.closed-row]="x.status === 'resolved'">
                <td class="num">
                  @if (x.care_request_id) {
                    <button type="button" class="link-btn" data-act="open-request" (click)="openRequest.emit(x.care_request_id)">#{{ x.care_request_id }}</button>
                  } @else { <span class="sub" data-no-request>{{ 'hd.se.no_request' | t }}</span> }
                  @if (x.care_membership_id) { <span class="sub">{{ 'hd.esc.member' | t : { id: x.care_membership_id } }}</span> }
                </td>
                <td><span class="pill" [ngClass]="'pill-' + x.risk_level">{{ 'hd.se.risk.' + x.risk_level | t }}</span></td>
                <td>{{ 'hd.se.src.' + x.source | t }}</td>
                <td>{{ specNameByKey(x.specialty) }}</td>
                <td>
                  <span class="pill" [ngClass]="'pill-' + x.status">{{ 'hd.se.st.' + x.status | t }}</span>
                  @if (x.acknowledged_at) { <span class="sub">{{ 'hd.se.ack' | t }} <bdi dir="ltr">{{ when(x.acknowledged_at) }}</bdi></span> }
                  @if (x.resolved_at) { <span class="sub">{{ 'hd.se.res' | t }} <bdi dir="ltr">{{ when(x.resolved_at) }}</bdi></span> }
                </td>
                <td>{{ (x.team_alerted ? 'common.yes' : 'common.no') | t }}</td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.created_at) }}</bdi></td>
                @if (canClose()) {
                  <td>@if (x.status !== 'resolved') { <button type="button" class="btn-secondary btn-sm" data-act="close-alert" [disabled]="busy() === x.id" (click)="close(x)">{{ 'hd.se.close' | t }}</button> }</td>
                }
              </tr>
            } @empty { <tr><td [attr.colspan]="cols()" class="table-hint">{{ 'hd.se.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSafetyEventsPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  readonly specialtyId = input('');
  /** From the `hayai_care_side_effect_unrouted` notification: the list has no id filter. */
  readonly highlight = input<number | null>(null);
  readonly openRequest = output<number>();
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdSafetyEvent[]>([]);
  total = signal(0);
  page = signal(1);
  status = signal('open');
  busy = signal<number | null>(null);
  /** P3 N: "Close alert" is coordination.manage, or a super admin. */
  readonly canClose = computed(() => this.access.isSuperAdmin() || this.access.can('hayai_doctors_coordination', 'manage'));
  readonly cols = computed(() => this.canClose() ? 8 : 7);

  constructor() {
    super();
    this.loadSpecs();
    // Runs once at start, then again whenever the page's specialty filter changes.
    effect(() => {
      const hl = this.highlight();
      this.specialtyId();
      untracked(() => { if (hl) this.status.set(''); this.page.set(1); this.load(); });
    });
  }

  async close(x: HdSafetyEvent): Promise<void> {
    const note = await this.dialog.prompt({
      title: 'hd.se.close_title', text: 'hd.se.close_help', inputType: 'textarea', confirmText: 'hd.se.close',
      required: true, minLength: 3, minLengthText: 'hd.se.close_min', maxLength: 300
    });
    if (note === null) return;
    this.busy.set(x.id);
    this.svc.closeSafetyEvent(x.id, note.trim()).subscribe({
      next: row => {
        this.busy.set(null);
        this.items.update(l => l.map(y => y.id === x.id ? (row?.id ? row : { ...y, status: 'resolved' }) : y));
        this.dialog.toast('success', 'hd.se.closed_done');
      },
      error: e => {
        this.busy.set(null);
        const code = hdErrorCode(e);
        const status = (e as { status?: number })?.status;
        // Resolved meanwhile, or gone: the list is out of date.
        if (code === 'SAFETY_EVENT_CLOSED' || status === 404) this.load();
        this.fail(e);
      }
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.safetyEvents({ status: this.status() || null, care_specialty_id: this.specialtyId() || null, page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }
}
