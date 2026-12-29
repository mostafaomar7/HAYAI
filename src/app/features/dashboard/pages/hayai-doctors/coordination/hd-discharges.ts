import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HD_DISCHARGE_KINDS, HD_DISCHARGE_STATUSES, HdDischarge, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

type F = { hospital_id: string; status: string; kind: string; from: string; to: string };

/**
 * P5 E: the discharge files hospitals sent to patients' HAYAI accounts.
 * Metadata only: the server never sends the file, the patient, the
 * hospital's file number or the claim code, and there is no action here.
 */
@Component({
  selector: 'app-hd-discharges',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="notice info" style="margin:12px 20px 0" data-note="discharges">{{ 'hd.dc.note' | t }}</div>
    <div class="section filters" style="border-top:0">
      <label class="field"><span>{{ 'hd.dc.hospital_id' | t }}</span>
        <input type="number" min="1" dir="ltr" data-filter="hospital_id" [value]="f().hospital_id" (change)="setF('hospital_id', $any($event.target).value)" />
      </label>
      <label class="field"><span>{{ 'common.status' | t }}</span>
        <select data-filter="status" (change)="setF('status', $any($event.target).value)">
          <option value="">{{ 'common.all' | t }}</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="f().status === s">{{ 'hd.dc.st.' + s | t }}</option> }
        </select>
      </label>
      <label class="field"><span>{{ 'common.type' | t }}</span>
        <select data-filter="kind" (change)="setF('kind', $any($event.target).value)">
          <option value="">{{ 'common.all' | t }}</option>
          @for (k of kinds; track k) { <option [value]="k" [selected]="f().kind === k">{{ 'hd.dc.kind.' + k | t }}</option> }
        </select>
      </label>
      <label class="field"><span>{{ 'hd.dc.discharged_from' | t }}</span><input type="date" dir="ltr" data-filter="from" [value]="f().from" (change)="setF('from', $any($event.target).value)" /></label>
      <label class="field"><span>{{ 'hd.dc.discharged_to' | t }}</span><input type="date" dir="ltr" data-filter="to" [value]="f().to" (change)="setF('to', $any($event.target).value)" /></label>
    </div>
    @if (dateError()) { <div class="notice error" style="margin:0 20px 12px" data-error="dates">{{ 'hd.ref.err.dates' | t }}</div> }
    @if (filterError(); as e) { <div class="notice error" style="margin:0 20px 12px" data-error="filters">{{ e }}</div> }
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{{ 'hd.dc.hospital' | t }}</th>
            <th>{{ 'common.type' | t }}</th>
            <th>{{ 'common.status' | t }}</th>
            <th>{{ 'hd.dc.discharged_on' | t }}</th>
            <th>{{ 'hd.dc.documents' | t }}</th>
            <th>{{ 'hd.co.request' | t }}</th>
            <th>{{ 'common.created_at' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="8" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="8" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
          } @else {
            @for (x of items(); track x.id) {
              <tr class="clickable" [attr.data-discharge]="x.id" (click)="openId(x.id)">
                <td class="num">{{ x.id }}</td>
                <td>{{ x.hospital?.name || '—' }}@if (x.hospital?.id) { <span class="sub mono-key">#{{ x.hospital?.id }}</span> } @else { <span class="sub">{{ 'hd.dc.hospital_deleted' | t }}</span> }</td>
                <td>{{ kindName(x) }}</td>
                <td>
                  <span class="pill" [ngClass]="'pill-' + x.status" data-col="status">{{ 'hd.dc.st.' + x.status | t }}</span>
                  <span class="sub" data-col="hospital-status">{{ 'hd.dc.hospital_sees' | t }}: {{ 'hd.dc.hs.' + x.hospital_status | t }}</span>
                </td>
                <td class="nowrap"><bdi dir="ltr">{{ x.discharged_on }}</bdi></td>
                <td class="num">{{ x.documents_count }}</td>
                <td>
                  @if (x.care_request_id) { <button type="button" class="link-btn" data-act="open-request" (click)="$event.stopPropagation(); openRequest.emit(x.care_request_id)">#{{ x.care_request_id }}</button> } @else { — }
                </td>
                <td class="nowrap"><bdi dir="ltr">{{ when(x.created_at) }}</bdi></td>
              </tr>
            } @empty { <tr><td colspan="8" class="table-hint">{{ 'hd.dc.empty' | t }}</td></tr> }
          }
        </tbody>
      </table>
    </div>
    <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); load()" />

    @if (selected(); as d) {
      <div class="drawer-backdrop" (click)="selected.set(null)">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="discharge">
          <div class="drawer-head">
            <h3>{{ 'hd.dc.file_n' | t : { id: d.id } }}</h3>
            <button class="modal-close" (click)="selected.set(null)">×</button>
          </div>
          <div class="section">
            <dl class="kv">
              <dt>{{ 'hd.dc.hospital' | t }}</dt><dd>{{ d.hospital?.name || '—' }}@if (d.hospital?.id) { <span class="hint"> #{{ d.hospital?.id }}</span> }</dd>
              <dt>{{ 'common.type' | t }}</dt><dd>{{ kindName(d) }}</dd>
              <dt>{{ 'common.status' | t }}</dt><dd>{{ 'hd.dc.st.' + d.status | t }}<div class="hint">{{ 'hd.dc.st_help.' + d.status | t }}</div></dd>
              <dt>{{ 'hd.dc.hospital_sees' | t }}</dt><dd>{{ 'hd.dc.hs.' + d.hospital_status | t }}</dd>
              <dt>{{ 'hd.dc.discharged_on' | t }}</dt><dd><bdi dir="ltr">{{ d.discharged_on }}</bdi></dd>
              <dt>{{ 'hd.dc.sent_at' | t }}</dt><dd><bdi dir="ltr">{{ when(d.created_at) }}</bdi></dd>
              @for (k of stamps; track k) {
                @if (d[k]) { <dt>{{ 'hd.dc.at.' + k | t }}</dt><dd><bdi dir="ltr">{{ when(d[k]) }}</bdi></dd> }
              }
              <dt>{{ 'hd.dc.documents' | t }}</dt><dd>{{ d.documents_count }}</dd>
              <dt>{{ 'hd.co.request' | t }}</dt>
              <dd>@if (d.care_request_id) { <button type="button" class="link-btn" data-act="drawer-request" (click)="selected.set(null); openRequest.emit(d.care_request_id)">#{{ d.care_request_id }}</button> } @else { — }</dd>
            </dl>
            <p class="hint" style="margin-top:12px">{{ 'hd.dc.privacy' | t }}</p>
          </div>
        </aside>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdDischargesPanel extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  /** A file to open on arrival (`?tab=discharges&open=<id>`). */
  readonly openOnLoad = input<number | null>(null);
  readonly openRequest = output<number>();

  readonly statuses = HD_DISCHARGE_STATUSES;
  readonly kinds = HD_DISCHARGE_KINDS;
  readonly stamps = ['claimed_at', 'enrolled_at', 'declined_at', 'expired_at', 'cancelled_at'] as const;
  readonly perPage = 20;

  f = signal<F>({ hospital_id: '', status: '', kind: '', from: '', to: '' });
  loading = signal(true);
  failed = signal(false);
  filterError = signal<string | null>(null);
  items = signal<HdDischarge[]>([]);
  total = signal(0);
  page = signal(1);
  selected = signal<HdDischarge | null>(null);
  readonly dateError = computed(() => { const f = this.f(); return !!f.from && !!f.to && f.to < f.from; });

  constructor() {
    super();
    this.load();
    effect(() => { const id = this.openOnLoad(); if (id) untracked(() => this.openId(id)); });
  }

  setF(k: keyof F, v: string): void { this.f.set({ ...this.f(), [k]: v }); this.page.set(1); this.load(); }

  load(): void {
    if (this.dateError()) return;
    const f = this.f();
    const hid = f.hospital_id.trim();
    this.filterError.set(null);
    this.loading.set(true);
    this.failed.set(false);
    this.svc.hospitalDischarges({
      hospital_id: hid && Number(hid) >= 1 ? Math.floor(Number(hid)) : null,
      status: f.status || null, kind: f.kind || null, from: f.from || null, to: f.to || null,
      page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: e => {
        this.items.set([]); this.total.set(0); this.loading.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.filterError.set(Object.values(fe)[0]); return; }
        this.failed.set(true);
      }
    });
  }

  openId(id: number): void {
    const row = this.items().find(x => x.id === id);
    if (row) this.selected.set(row);
    this.svc.hospitalDischarge(id).subscribe({
      next: d => this.selected.set(d),
      error: e => {
        if (hdErrorCode(e) === 'DISCHARGE_NOT_FOUND' || (e as { status?: number })?.status === 404) { this.selected.set(null); this.dialog.toast('error', 'hd.code.DISCHARGE_NOT_FOUND'); return; }
        if (!row) this.fail(e);
      }
    });
  }

  kindName(d: HdDischarge): string {
    const k = 'hd.dc.kind.' + d.kind;
    const t = this.i18n.translate(k);
    return t === k ? (d.kind_label || d.kind) : t;
  }
}
