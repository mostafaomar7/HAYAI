import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdHandover } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';
import { HdLeadPhysicianCard } from './hd-lead-physician';

const STATUSES = ['waiting', 'open', 'closed', 'cancelled'];
const TRIGGERS = ['transfer', 'doctor_proposal', 'patient_choice', 'membership_ended', 'admin_handover', 'reassigned'];

/**
 * P3 H: medical handovers when a request changes doctor. Metadata only:
 * never the summary, the outgoing note, the AI draft or the consent items.
 */
@Component({
  selector: 'app-hd-handovers',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent, HdLeadPhysicianCard],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.ho.title' | t }}</h2>
            <p class="sub">{{ 'hd.ho.subtitle' | t }}</p>
          </div>
        </div>
        <div class="notice info" style="margin:12px 20px 0" data-note="metadata">{{ 'hd.ho.metadata_only' | t }}</div>
        <div class="section filters" style="border-top:0">
          <label class="field">
            <span>{{ 'common.status' | t }}</span>
            <select data-filter="status" (change)="setF('status', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (s of statuses; track s) { <option [value]="s" [selected]="f().status === s">{{ ('hd.ho.st.' + s) | t }}</option> }
            </select>
          </label>
          <label class="field">
            <span>{{ 'hd.ho.trigger' | t }}</span>
            <select data-filter="trigger" (change)="setF('trigger', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (s of triggers; track s) { <option [value]="s" [selected]="f().trigger === s">{{ ('hd.ho.tr.' + s) | t }}</option> }
            </select>
          </label>
          <label class="field">
            <span>{{ 'hd.sp.specialty' | t }}</span>
            <select data-filter="care_specialty_id" (change)="setF('care_specialty_id', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().care_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.co.request' | t }} #</span><input type="number" min="1" dir="ltr" style="width:110px" data-filter="care_request_id" [value]="f().care_request_id" (change)="setF('care_request_id', $any($event.target).value)" /></label>
          <label class="field"><span>{{ 'hd.rv.patient_id' | t }}</span><input type="number" min="1" dir="ltr" style="width:110px" data-filter="patient_id" [value]="f().patient_id" (change)="setF('patient_id', $any($event.target).value)" /></label>
        </div>

        @if (f().patient_id && +f().patient_id > 0) {
          <div class="section" style="border-top:0;padding-top:0"><app-hd-lead-physician [patientId]="+f().patient_id" /></div>
        }

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{{ 'hd.co.request' | t }}</th>
                <th>{{ 'hd.ho.doctors' | t }}</th>
                <th>{{ 'hd.ho.trigger' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'hd.ho.consent' | t }}</th>
                <th>{{ 'hd.ho.handed_over' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (h of items(); track h.id) {
                  <tr class="clickable" [attr.data-handover]="h.id" (click)="open(h)">
                    <td class="num">{{ h.id }}</td>
                    <td class="num">#{{ h.care_request_id }}<span class="sub">{{ h.specialty?.name ? specNameByKey(h.specialty!) : '' }}</span></td>
                    <td>{{ h.from_doctor?.name || '—' }} → {{ h.to_doctor?.name || '—' }}</td>
                    <td>{{ trName(h.trigger, h.trigger_label) }}</td>
                    <td><span class="pill" [ngClass]="'pill-' + h.status">{{ stName(h.status, h.status_label) }}</span>
                      @if (h.close_reason) { <span class="sub" data-close-reason>{{ crName(h.close_reason, h.close_reason_label) }}</span> }
                    </td>
                    <td>{{ csName(h.consent_status, h.consent_status_label) }}</td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(h.handed_over_at) }}</bdi></td>
                  </tr>
                } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.ho.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
        <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); sync(); load()" />
      </div>
    </div>

    @if (selected(); as h) {
      <div class="drawer-backdrop" (click)="close()">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="handover">
          <div class="drawer-head">
            <h3>{{ 'hd.ho.one' | t }} #{{ h.id }}</h3>
            <button class="modal-close" (click)="close()">×</button>
          </div>
          <div class="section"><div class="metadata-note">{{ 'hd.ho.metadata_only' | t }}</div></div>
          <div class="section">
            <dl class="kv">
              <dt>{{ 'common.status' | t }}</dt><dd><span class="pill" [ngClass]="'pill-' + h.status">{{ stName(h.status, h.status_label) }}</span>@if (h.close_reason) { · {{ crName(h.close_reason, h.close_reason_label) }} }</dd>
              <dt>{{ 'hd.co.request' | t }}</dt><dd>#{{ h.care_request_id }} · {{ h.specialty?.name ? specNameByKey(h.specialty!) : '—' }}</dd>
              <dt>{{ 'hd.ho.from' | t }}</dt><dd>@if (h.from_doctor) { <a class="crumb" [routerLink]="['/dashboard/hayai-doctors/members', h.from_doctor.membership_id]">{{ h.from_doctor.name }}</a> } @else { — }</dd>
              <dt>{{ 'hd.ho.to' | t }}</dt><dd>@if (h.to_doctor) { <a class="crumb" [routerLink]="['/dashboard/hayai-doctors/members', h.to_doctor.membership_id]">{{ h.to_doctor.name }}</a> } @else { — }</dd>
              <dt>{{ 'hd.ho.trigger' | t }}</dt><dd>{{ trName(h.trigger, h.trigger_label) }}</dd>
              <dt>{{ 'hd.ho.handed_over' | t }}</dt><dd><bdi dir="ltr">{{ when(h.handed_over_at) }}</bdi></dd>
              <dt>{{ 'hd.ho.opened' | t }}</dt><dd><bdi dir="ltr">{{ when(h.opened_at) }}</bdi></dd>
              <dt>{{ 'hd.co.closed_at' | t }}</dt><dd><bdi dir="ltr">{{ when(h.closed_at) }}</bdi></dd>
              <dt>{{ 'hd.ho.note' | t }}</dt><dd>{{ (h.has_note ? 'hd.ho.note_yes' : 'hd.ho.note_no') | t }}@if (h.note_until) { <span class="sub">{{ 'hd.ho.note_until' | t }} <bdi dir="ltr">{{ when(h.note_until) }}</bdi></span> }</dd>
              <dt>{{ 'hd.ho.ai_draft' | t }}</dt><dd>{{ (h.has_ai_draft ? 'common.yes' : 'common.no') | t }}</dd>
              <dt>{{ 'hd.ho.consent' | t }}</dt><dd>{{ csName(h.consent_status, h.consent_status_label) }}@if (h.consent_expires_at) { <span class="sub">{{ 'hd.ho.consent_until' | t }} <bdi dir="ltr">{{ when(h.consent_expires_at) }}</bdi></span> }</dd>
              <dt>{{ 'hd.ho.grants' | t }}</dt>
              <dd data-grants>{{ 'hd.ho.grants_line' | t : { listed: h.grants_listed, moved: h.grants_moved, refused: h.grants_refused, carried: h.grants_carried } }}</dd>
            </dl>
            @if (h.grants_carried) { <span class="hint">{{ 'hd.ho.carried_hint' | t }}</span> }
          </div>
          <div class="section"><app-hd-lead-physician [patientId]="h.patient_id" /></div>
        </aside>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdHandoversPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = STATUSES;
  readonly triggers = TRIGGERS;
  readonly perPage = 20;

  f = signal({ status: '', trigger: '', care_specialty_id: '', care_request_id: '', patient_id: '' });
  page = signal(1);
  loading = signal(true);
  failed = signal(false);
  items = signal<HdHandover[]>([]);
  total = signal(0);
  selected = signal<HdHandover | null>(null);

  constructor() {
    super();
    this.loadSpecs();
    const qp = this.route.snapshot.queryParamMap;
    this.f.set({
      status: qp.get('status') || '', trigger: qp.get('trigger') || '', care_specialty_id: qp.get('care_specialty_id') || '',
      care_request_id: qp.get('care_request_id') || '', patient_id: qp.get('patient_id') || ''
    });
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.svc.handover(open).subscribe({ next: h => this.selected.set(h), error: e => this.fail(e) });
  }

  setF(k: 'status' | 'trigger' | 'care_specialty_id' | 'care_request_id' | 'patient_id', v: string): void {
    this.f.set({ ...this.f(), [k]: v }); this.page.set(1); this.sync(); this.load();
  }
  sync(): void {
    const q: Record<string, string | number | null> = { page: this.page() > 1 ? this.page() : null, open: this.selected()?.id ?? null };
    for (const [k, v] of Object.entries(this.f())) q[k] = v || null;
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: q });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    const f = this.f();
    this.svc.handovers({
      status: f.status || null, trigger: f.trigger || null, care_specialty_id: f.care_specialty_id || null,
      care_request_id: f.care_request_id || null, patient_id: f.patient_id || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  open(h: HdHandover): void {
    this.selected.set(h);
    this.sync();
    this.svc.handover(h.id).subscribe({ next: full => { if (this.selected()?.id === h.id && full) this.selected.set(full); }, error: () => {} });
  }
  close(): void { this.selected.set(null); this.sync(); }

  private tr(prefix: string, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (apiLabel || key) : t;
  }
  stName(k: string, l?: string): string { return this.tr('hd.ho.st.', k, l); }
  trName(k: string, l?: string): string { return this.tr('hd.ho.tr.', k, l); }
  crName(k: string, l?: string | null): string { return this.tr('hd.ho.cr.', k, l); }
  csName(k: string | null, l?: string | null): string { return this.tr('hd.ho.cs.', k, l); }
}
