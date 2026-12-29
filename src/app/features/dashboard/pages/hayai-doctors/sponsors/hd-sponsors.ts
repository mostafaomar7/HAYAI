import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_SPONSOR_KINDS, HdSponsor, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HospitalVerificationsService } from '../../../../../core/services/hospital-verifications.service';
import { OPTION_LISTS, OptionListsService } from '../../../../../core/services/option-lists.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, intOrNull, textOrNull } from '../hd-shared';

interface Pick { id: number; name: string; }
interface NewForm {
  kind: string; name_en: string; name_ar: string;
  hospital_id: string; insurance_provider_id: string; voucher_cap: string;
  contact_name: string; contact_phone: string; contact_email: string; notes: string;
}

/** Refusals that belong next to a field. */
const CODE_FIELD: Record<string, string> = { SPONSOR_HOSPITAL_INVALID: 'hospital_id', SPONSOR_INSURER_INVALID: 'insurance_provider_id' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * P5 L: who pays for sponsored packages — hospitals, insurers, companies.
 * One sponsor per hospital and per insurer; the kind and the linked
 * hospital or insurer never change after creation.
 */
@Component({
  selector: 'app-hd-sponsors',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.spn.title' | t }}</h2>
            <p class="sub">{{ 'hd.spn.subtitle' | t }}</p>
          </div>
          @if (canManage()) { <button class="btn-primary" data-act="new-sponsor" (click)="openNew()">{{ 'hd.spn.add' | t }}</button> }
        </div>
        <div class="section filters" style="border-top:0">
          <label class="field"><span>{{ 'hd.spn.kind' | t }}</span>
            <select data-filter="kind" (change)="setF('kind', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (k of kinds; track k) { <option [value]="k" [selected]="f().kind === k">{{ 'hd.spn.k.' + k | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'common.status' | t }}</span>
            <select data-filter="status" (change)="setF('status', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              <option value="active" [selected]="f().status === 'active'">{{ 'hd.spn.st.active' | t }}</option>
              <option value="suspended" [selected]="f().status === 'suspended'">{{ 'hd.spn.st.suspended' | t }}</option>
            </select>
          </label>
          <label class="field"><span>{{ 'common.search' | t }}</span>
            <input type="search" maxlength="100" data-filter="q" [value]="f().q" (change)="setF('q', $any($event.target).value.trim())" />
          </label>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ 'hd.spn.sponsor' | t }}</th>
                <th>{{ 'hd.spn.kind' | t }}</th>
                <th>{{ 'hd.spn.linked' | t }}</th>
                <th>{{ 'hd.spn.voucher_cap' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'common.created_at' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="6" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="6" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (s of items(); track s.id) {
                  <tr class="clickable" [attr.data-sponsor]="s.id" (click)="go(s.id)">
                    <td class="name-cell">{{ s.name || pick(s) }}<span class="sub mono-key">#{{ s.id }}</span></td>
                    <td>{{ kindName(s.kind, s.kind_label) }}</td>
                    <td>{{ s.hospital_name || s.insurance_provider_name || '—' }}</td>
                    <td class="num">{{ s.kind === 'hospital' ? s.voucher_cap : '—' }}</td>
                    <td><span class="pill" [ngClass]="'pill-' + s.status">{{ 'hd.spn.st.' + s.status | t }}</span></td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(s.created_at) }}</bdi></td>
                  </tr>
                } @empty { <tr><td colspan="6" class="table-hint">{{ 'hd.spn.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
        <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); sync()" />
      </div>
    </div>

    @if (form(); as nf) {
      <div class="modal-backdrop" (click)="form.set(null)">
        <div class="modal wide" (click)="$event.stopPropagation()" data-modal="sponsor">
          <div class="modal-head">
            <h3>{{ 'hd.spn.add' | t }}</h3>
            <button class="modal-close" (click)="form.set(null)">×</button>
          </div>
          <div class="modal-body">
            @if (formError(); as e) { <div class="form-error" data-error="form">{{ e | t }}</div> }
            <div class="form-group">
              <label>{{ 'hd.spn.kind' | t }} <span class="req">*</span></label>
              <div class="check-row">
                @for (k of kinds; track k) {
                  <label class="checkbox"><input type="radio" name="spn-kind" [attr.data-kind]="k" [checked]="nf.kind === k" (change)="setKind(k)" /> {{ 'hd.spn.k.' + k | t }}</label>
                }
              </div>
              <span class="hint">{{ 'hd.spn.kind_fixed' | t }}</span>
            </div>
            <div class="two-col">
              <div class="form-group">
                <label>{{ 'hd.fi.name_en' | t }} <span class="req">*</span></label>
                <input type="text" dir="ltr" maxlength="200" data-f="name_en" [value]="nf.name_en" (input)="set('name_en', $any($event.target).value)" />
                @if (err('name_en'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
              <div class="form-group">
                <label>{{ 'hd.fi.name_ar' | t }} <span class="req">*</span></label>
                <input type="text" dir="rtl" maxlength="200" data-f="name_ar" [value]="nf.name_ar" (input)="set('name_ar', $any($event.target).value)" />
                @if (err('name_ar'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
            </div>
            @if (nf.kind === 'hospital') {
              <div class="two-col">
                <div class="form-group" data-group="hospital">
                  <label>{{ 'hd.spn.hospital' | t }} <span class="req">*</span></label>
                  @if (hospitalsFailed()) {
                    <input type="number" min="1" dir="ltr" data-f="hospital_id" [value]="nf.hospital_id" (input)="set('hospital_id', $any($event.target).value)" />
                    <span class="hint">{{ 'hd.spn.hospital_id_hint' | t }}</span>
                  } @else {
                    <input type="search" data-f="hospital_search" [placeholder]="'hd.spn.search_hospital' | t" (change)="loadHospitals($any($event.target).value.trim())" />
                    <select data-f="hospital_id" (change)="set('hospital_id', $any($event.target).value)">
                      <option value="">{{ (hospitalsLoading() ? 'common.loading' : 'common.choose') | t }}</option>
                      @for (h of hospitals(); track h.id) { <option [value]="h.id" [selected]="nf.hospital_id === '' + h.id">{{ h.name }} (#{{ h.id }})</option> }
                    </select>
                  }
                  <span class="hint">{{ 'hd.spn.hospital_hint' | t }}</span>
                  @if (err('hospital_id'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.spn.voucher_cap' | t }}</label>
                  <input type="number" min="0" max="100000" dir="ltr" data-f="voucher_cap" placeholder="0" [value]="nf.voucher_cap" (input)="set('voucher_cap', $any($event.target).value)" />
                  <span class="hint">{{ 'hd.spn.voucher_cap_hint' | t }}</span>
                  @if (err('voucher_cap'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
              </div>
            }
            @if (nf.kind === 'insurance') {
              <div class="form-group" data-group="insurer">
                <label>{{ 'hd.spn.insurer' | t }} <span class="req">*</span></label>
                @if (insurersFailed()) {
                  <input type="number" min="1" dir="ltr" data-f="insurance_provider_id" [value]="nf.insurance_provider_id" (input)="set('insurance_provider_id', $any($event.target).value)" />
                  <span class="hint">{{ 'hd.spn.insurer_id_hint' | t }}</span>
                } @else {
                  <select data-f="insurance_provider_id" (change)="set('insurance_provider_id', $any($event.target).value)">
                    <option value="">{{ (insurersLoading() ? 'common.loading' : 'common.choose') | t }}</option>
                    @for (h of insurers(); track h.id) { <option [value]="h.id" [selected]="nf.insurance_provider_id === '' + h.id">{{ h.name }}</option> }
                  </select>
                }
                @if (err('insurance_provider_id'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
            }
            <h4 class="sub-h" style="margin-top:12px">{{ 'hd.spn.contact_h' | t }} <span class="hint">({{ 'hd.spn.admin_only' | t }})</span></h4>
            <div class="three-col">
              <div class="form-group">
                <label>{{ 'hd.spn.contact_name' | t }}</label>
                <input type="text" maxlength="160" data-f="contact_name" [value]="nf.contact_name" (input)="set('contact_name', $any($event.target).value)" />
                @if (err('contact_name'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
              <div class="form-group">
                <label>{{ 'hd.spn.contact_phone' | t }}</label>
                <input type="tel" dir="ltr" maxlength="32" data-f="contact_phone" [value]="nf.contact_phone" (input)="set('contact_phone', $any($event.target).value)" />
                @if (err('contact_phone'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
              <div class="form-group">
                <label>{{ 'hd.spn.contact_email' | t }}</label>
                <input type="email" dir="ltr" maxlength="191" data-f="contact_email" [value]="nf.contact_email" (input)="set('contact_email', $any($event.target).value)" />
                @if (err('contact_email'); as e) { <span class="field-error">{{ e | t }}</span> }
              </div>
            </div>
            <div class="form-group">
              <label>{{ 'hd.spn.notes' | t }}</label>
              <textarea rows="3" maxlength="5000" data-f="notes" [value]="nf.notes" (input)="set('notes', $any($event.target).value)"></textarea>
              @if (err('notes'); as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" (click)="form.set(null)">{{ 'common.cancel' | t }}</button>
            <button class="btn-primary" data-act="save-sponsor" [disabled]="saving()" (click)="create()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSponsorsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private hospitalsSvc = inject(HospitalVerificationsService);
  private lists = inject(OptionListsService);

  readonly kinds = HD_SPONSOR_KINDS;
  readonly perPage = 20;

  f = signal({ kind: '', status: '', q: '' });
  loading = signal(true);
  failed = signal(false);
  items = signal<HdSponsor[]>([]);
  total = signal(0);
  page = signal(1);

  form = signal<NewForm | null>(null);
  errors = signal<Record<string, string>>({});
  formError = signal<string | null>(null);
  saving = signal(false);
  hospitals = signal<Pick[]>([]);
  hospitalsLoading = signal(false);
  hospitalsFailed = signal(false);
  insurers = signal<Pick[]>([]);
  insurersLoading = signal(false);
  insurersFailed = signal(false);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.f.set({ kind: qp.get('kind') || '', status: qp.get('status') || '', q: qp.get('q') || '' });
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    const f = this.f();
    this.svc.sponsors({ kind: f.kind || null, status: f.status || null, q: f.q || null, page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  sync(): void {
    const f = this.f();
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { kind: f.kind || null, status: f.status || null, q: f.q || null, page: this.page() > 1 ? this.page() : null } });
    this.load();
  }

  setF(k: 'kind' | 'status' | 'q', v: string): void { this.f.set({ ...this.f(), [k]: v.slice(0, 100) }); this.page.set(1); this.sync(); }
  go(id: number): void { this.router.navigate(['/dashboard/hayai-doctors/sponsors', id]); }

  kindName(k: string, l?: string): string {
    const key = 'hd.spn.k.' + k;
    const t = this.i18n.translate(key);
    return t === key ? (l || k) : t;
  }

  // ------------------------------------------------------------ create

  openNew(): void {
    this.form.set({ kind: 'corporate', name_en: '', name_ar: '', hospital_id: '', insurance_provider_id: '', voucher_cap: '', contact_name: '', contact_phone: '', contact_email: '', notes: '' });
    this.errors.set({});
    this.formError.set(null);
  }

  set(k: keyof NewForm, v: string): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, [k]: v });
    if (this.errors()[k]) { const e = { ...this.errors() }; delete e[k]; this.errors.set(e); }
  }

  setKind(k: string): void {
    this.set('kind', k);
    if (k === 'hospital' && !this.hospitals().length) this.loadHospitals('');
    if (k === 'insurance' && !this.insurers().length) this.loadInsurers();
  }

  /** Hospitals only, never a senior-care home: the server refuses one (`SPONSOR_HOSPITAL_INVALID`). */
  loadHospitals(search: string): void {
    this.hospitalsLoading.set(true);
    this.hospitalsSvc.list({ facility_type: 'hospital', search: search || undefined, per_page: 50 }).subscribe({
      next: r => { this.hospitals.set(r.items.filter(h => !h.facility_type || h.facility_type === 'hospital').map(h => ({ id: h.id, name: h.name }))); this.hospitalsLoading.set(false); },
      error: () => { this.hospitalsFailed.set(true); this.hospitalsLoading.set(false); }
    });
  }

  private loadInsurers(): void {
    this.insurersLoading.set(true);
    this.lists.all(OPTION_LISTS['insurance-providers']).subscribe({
      next: r => { this.insurers.set(r.items.map(x => ({ id: x.id, name: x.name }))); this.insurersLoading.set(false); },
      error: () => { this.insurersFailed.set(true); this.insurersLoading.set(false); }
    });
  }

  err(k: string): string | null { return fieldErr(this.errors(), k); }

  create(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    const e: Record<string, string> = {};
    for (const k of ['name_en', 'name_ar'] as const) {
      if (!f[k].trim()) e[k] = 'hd.err.required';
    }
    if (f.kind === 'hospital' && !intOrNull(f.hospital_id)) e['hospital_id'] = 'hd.err.required';
    if (f.kind === 'insurance' && !intOrNull(f.insurance_provider_id)) e['insurance_provider_id'] = 'hd.err.required';
    const cap = intOrNull(f.voucher_cap);
    if (f.kind === 'hospital' && cap !== null && (isNaN(cap) || cap < 0 || cap > 100000)) e['voucher_cap'] = 'hd.spn.err.cap';
    if (f.contact_email.trim() && !EMAIL.test(f.contact_email.trim())) e['contact_email'] = 'hd.spn.err.email';
    this.errors.set(e);
    if (Object.keys(e).length) return;

    const body: Record<string, unknown> = {
      kind: f.kind, name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
      contact_name: textOrNull(f.contact_name), contact_phone: textOrNull(f.contact_phone),
      contact_email: textOrNull(f.contact_email), notes: textOrNull(f.notes)
    };
    if (f.kind === 'hospital') { body['hospital_id'] = intOrNull(f.hospital_id); body['voucher_cap'] = cap ?? 0; }
    if (f.kind === 'insurance') body['insurance_provider_id'] = intOrNull(f.insurance_provider_id);

    this.saving.set(true);
    this.formError.set(null);
    this.svc.createSponsor(body).subscribe({
      next: s => { this.saving.set(false); this.form.set(null); this.dialog.toast('success', 'hd.spn.done.created'); this.go(s.id); },
      error: err => {
        this.saving.set(false);
        const code = hdErrorCode(err);
        if (code && CODE_FIELD[code]) { this.errors.set({ [CODE_FIELD[code]]: 'hd.code.' + code }); return; }
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        this.formError.set(this.errorText(err));
      }
    });
  }
}
