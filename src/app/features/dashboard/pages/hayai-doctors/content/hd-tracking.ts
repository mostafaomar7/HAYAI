import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HD_TRACKING_UNITS, HdTrackingDef, HdTrackingDefBody, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, fieldErr, sameJson } from '../hd-shared';

interface TForm {
  key: string; unit: string; name_en: string; name_ar: string; min_value: string; max_value: string;
  value_type: 'number' | 'integer'; daily_aggregate: 'sum' | 'last' | 'average'; sort_order: string; is_active: boolean;
}
const KEY = /^[a-z][a-z0-9_]*$/;

/**
 * P2 D: the measurements a patient records every day (water, body
 * measurements). Key and unit are fixed once created; the four system
 * parameters take names and bounds only and stay active. The list is a
 * plain array (≤ 500, by sort order), not paged.
 */
@Component({
  selector: 'app-hd-tracking',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.tp.title' | t }}</h2>
            <p class="sub">{{ 'hd.tp.subtitle' | t }}</p>
          </div>
          <div class="actions-area filters">
            <label class="field">
              <span>{{ 'common.search' | t }}</span>
              <input type="search" maxlength="120" data-filter="search" [value]="q()" (change)="setQ($any($event.target).value)" />
            </label>
            <label class="field">
              <span>{{ 'common.status' | t }}</span>
              <select data-filter="active" (change)="setActive($any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                <option value="1" [selected]="active() === '1'">{{ 'hd.tp.active' | t }}</option>
                <option value="0" [selected]="active() === '0'">{{ 'hd.tp.inactive' | t }}</option>
              </select>
            </label>
            @if (canManage()) { <button class="btn-primary" data-act="new-tracking" (click)="open('new')">{{ 'hd.tp.add' | t }}</button> }
          </div>
        </div>
        <div class="notice info" style="margin:12px 20px 0">{{ 'hd.tp.note' | t }}</div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ 'hd.tp.name' | t }}</th>
                <th>{{ 'hd.tp.unit' | t }}</th>
                <th>{{ 'hd.tp.bounds' | t }}</th>
                <th>{{ 'hd.tp.aggregate' | t }}</th>
                <th>{{ 'hd.tp.order' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'common.actions' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (p of items(); track p.id) {
                  <tr [attr.data-tp]="p.key">
                    <td class="name-cell">{{ pick(p) }}
                      @if (p.is_system) { <span class="pill pill-planned" data-system>{{ 'hd.tp.system' | t }}</span> }
                      <span class="sub mono-key" dir="ltr">{{ p.key }}</span>
                    </td>
                    <td>{{ unitName(p.unit, p.unit_label) }}<span class="sub">{{ 'hd.tp.vt.' + p.value_type | t }}</span></td>
                    <td class="num"><bdi dir="ltr">{{ num(p.min_value) }} – {{ num(p.max_value) }}</bdi></td>
                    <td>{{ 'hd.tp.agg.' + p.daily_aggregate | t }}</td>
                    <td class="num">{{ p.sort_order }}</td>
                    <td><span class="pill" [ngClass]="p.is_active ? 'pill-active' : 'pill-off'">{{ (p.is_active ? 'hd.tp.active' : 'hd.tp.inactive') | t }}</span></td>
                    <td>
                      <div class="row-actions">
                        <button class="link-btn" data-act="edit" (click)="open(p)">{{ (canManage() ? 'common.edit' : 'common.view') | t }}</button>
                        @if (canManage() && !p.is_system) {
                          @if (p.is_active) { <button class="link-btn danger" data-act="deactivate" (click)="toggle(p, false)">{{ 'hd.tp.deactivate' | t }}</button> }
                          @else { <button class="link-btn" data-act="activate" (click)="toggle(p, true)">{{ 'hd.tp.activate' | t }}</button> }
                        }
                      </div>
                    </td>
                  </tr>
                } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.tp.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>

    @if (editing(); as ed) {
      @let f = form()!;
      <div class="modal-backdrop" (click)="close()">
        <div class="modal wide" style="max-width:760px" (click)="$event.stopPropagation()" data-modal="tracking">
          <div class="modal-head">
            <h3>{{ (ed === 'new' ? 'hd.tp.add' : (canManage() ? 'hd.tp.edit' : 'hd.tp.view')) | t }}
              @if (ed !== 'new' && ed.is_system) { <span class="pill pill-planned">{{ 'hd.tp.system' | t }}</span> }
            </h3>
            <button class="modal-close" (click)="close()">×</button>
          </div>
          <div class="modal-body">
            @if (system()) { <div class="notice warn" data-note="system">{{ 'hd.tp.system_note' | t }}</div> }
            <fieldset [disabled]="!canManage()" style="border:0;padding:0;margin:0">
              <div class="two-col">
                <div class="form-group">
                  <label>{{ 'hd.key' | t }} @if (ed === 'new') { <span class="req">*</span> }</label>
                  <input type="text" dir="ltr" class="mono-key" maxlength="48" data-f="key" [disabled]="ed !== 'new'" [value]="f.key" (input)="set('key', $any($event.target).value)" />
                  @if (err('key'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.tp.key_hint' | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.unit' | t }} @if (ed === 'new') { <span class="req">*</span> }</label>
                  <select data-f="unit" [disabled]="ed !== 'new'" (change)="set('unit', $any($event.target).value)">
                    <option value="">—</option>
                    @for (u of units; track u) { <option [value]="u" [selected]="f.unit === u">{{ unitName(u) }}</option> }
                  </select>
                  @if (err('unit'); as e) { <span class="field-error">{{ e | t }}</span> } @else if (ed === 'new') { <span class="hint">{{ 'hd.tp.unit_hint' | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.name_en' | t }} <span class="req">*</span></label>
                  <input type="text" dir="ltr" maxlength="120" data-f="name_en" [value]="f.name_en" (input)="set('name_en', $any($event.target).value)" />
                  @if (err('name_en'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.name_ar' | t }} <span class="req">*</span></label>
                  <input type="text" dir="rtl" maxlength="120" data-f="name_ar" [value]="f.name_ar" (input)="set('name_ar', $any($event.target).value)" />
                  @if (err('name_ar'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.min' | t }}</label>
                  <input type="number" dir="ltr" data-f="min_value" [value]="f.min_value" (input)="set('min_value', $any($event.target).value)" />
                  @if (err('min_value'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.max' | t }}</label>
                  <input type="number" dir="ltr" data-f="max_value" [value]="f.max_value" (input)="set('max_value', $any($event.target).value)" />
                  @if (err('max_value'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
              </div>
              <span class="hint block" style="margin-bottom:12px">{{ 'hd.tp.bounds_hint' | t }}</span>
              <div class="three-col">
                <div class="form-group">
                  <label>{{ 'hd.tp.value_type' | t }}</label>
                  <select data-f="value_type" [disabled]="system()" (change)="set('value_type', $any($event.target).value)">
                    @for (v of ['number', 'integer']; track v) { <option [value]="v" [selected]="f.value_type === v">{{ 'hd.tp.vt.' + v | t }}</option> }
                  </select>
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.aggregate' | t }}</label>
                  <select data-f="daily_aggregate" [disabled]="system()" (change)="set('daily_aggregate', $any($event.target).value)">
                    @for (v of ['sum', 'last', 'average']; track v) { <option [value]="v" [selected]="f.daily_aggregate === v">{{ 'hd.tp.agg.' + v | t }}</option> }
                  </select>
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tp.order' | t }}</label>
                  <input type="number" min="0" max="65535" dir="ltr" data-f="sort_order" [disabled]="system()" [value]="f.sort_order" (input)="set('sort_order', $any($event.target).value)" />
                  @if (err('sort_order'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
              </div>
              @if (ed === 'new') {
                <label class="switch"><input type="checkbox" data-f="is_active" [checked]="f.is_active" (change)="setActiveFlag($any($event.target).checked)" /> {{ 'hd.tp.active' | t }}</label>
              }
            </fieldset>
            @if (err('_'); as e) { <div class="notice danger" style="margin-top:10px">{{ e | t }}</div> }
          </div>
          <div class="modal-foot">
            <span style="flex:1"></span>
            <button class="btn-secondary" (click)="close()">{{ (canManage() ? 'common.cancel' : 'common.close') | t }}</button>
            @if (canManage()) { <button class="btn-primary" data-act="save-tracking" [disabled]="saving()" (click)="save()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button> }
          </div>
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdTrackingPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly units = HD_TRACKING_UNITS;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdTrackingDef[]>([]);
  q = signal('');
  active = signal('');

  editing = signal<HdTrackingDef | 'new' | null>(null);
  form = signal<TForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);

  readonly system = computed(() => { const e = this.editing(); return e !== null && e !== 'new' && e.is_system; });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.q.set(qp.get('search') || '');
    this.active.set(qp.get('active') || '');
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.trackingDefs({ search: this.q().trim() || null, active: this.active() === '' ? null : this.active() === '1' }).subscribe({
      next: l => { this.items.set(l); this.loading.set(false); },
      error: () => { this.items.set([]); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { search: this.q().trim() || null, active: this.active() || null } });
    this.load();
  }
  setQ(v: string): void { this.q.set(v); this.sync(); }
  setActive(v: string): void { this.active.set(v); this.sync(); }

  unitName(u: string, label?: string | null): string {
    const k = 'hd.unit.' + u;
    const t = this.i18n.translate(k);
    return t === k ? (label || u) : t;
  }

  async toggle(p: HdTrackingDef, on: boolean): Promise<void> {
    if (!on) {
      const ok = await this.dialog.confirm({ title: 'hd.tp.deactivate_title', text: 'hd.tp.deactivate_text', confirmText: 'hd.tp.deactivate', danger: true, params: { name: this.pick(p) } });
      if (!ok) return;
    }
    (on ? this.svc.activateTrackingDef(p.id) : this.svc.deactivateTrackingDef(p.id)).subscribe({
      next: () => { this.dialog.toast('success', 'hd.saved'); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  // ------------------------------------------------------------ editor

  open(p: HdTrackingDef | 'new'): void {
    this.errors.set({});
    this.editing.set(p);
    this.form.set(p === 'new'
      ? { key: '', unit: '', name_en: '', name_ar: '', min_value: '', max_value: '', value_type: 'number', daily_aggregate: 'last', sort_order: '', is_active: true }
      : toForm(p));
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  set(k: 'key' | 'unit' | 'name_en' | 'name_ar' | 'min_value' | 'max_value' | 'value_type' | 'daily_aggregate' | 'sort_order', v: string): void {
    const f = this.form();
    if (f && this.canManage()) this.form.set({ ...f, [k]: v } as TForm);
  }
  setActiveFlag(v: boolean): void { const f = this.form(); if (f) this.form.set({ ...f, is_active: v }); }
  err(k: string): string | null { return fieldErr(this.errors(), k); }

  save(): void {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || !this.canManage()) return;
    const errs = validate(f, e === 'new');
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    let body: HdTrackingDefBody;
    if (e === 'new') {
      body = { key: f.key.trim(), unit: f.unit, ...editable(f), is_active: f.is_active };
    } else {
      const now = editable(f) as Record<string, unknown>; const was = editable(toForm(e)) as Record<string, unknown>;
      const allowed = e.is_system ? ['name_en', 'name_ar', 'min_value', 'max_value'] : Object.keys(now);
      body = {};
      for (const k of allowed) if (!sameJson(now[k], was[k])) (body as Record<string, unknown>)[k] = now[k];
      if (!Object.keys(body).length) { this.close(); return; }
    }
    this.saving.set(true);
    (e === 'new' ? this.svc.createTrackingDef(body) : this.svc.updateTrackingDef(e.id, body)).subscribe({
      next: () => { this.saving.set(false); this.dialog.toast('success', 'hd.saved'); this.close(); this.load(); },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        if (hdErrorCode(err) === 'TRACKING_PARAMETER_SYSTEM') { this.errors.set({ _: 'hd.code.TRACKING_PARAMETER_SYSTEM' }); return; }
        this.fail(err);
      }
    });
  }
}

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);
const numOrNull = (v: string) => v.trim() === '' ? null : Number(v);

function toForm(p: HdTrackingDef): TForm {
  return {
    key: p.key, unit: p.unit, name_en: p.name_en ?? '', name_ar: p.name_ar ?? '', min_value: s(p.min_value), max_value: s(p.max_value),
    value_type: p.value_type, daily_aggregate: p.daily_aggregate, sort_order: s(p.sort_order), is_active: p.is_active
  };
}

/** What an update may carry. */
function editable(f: TForm): HdTrackingDefBody {
  const out: HdTrackingDefBody = {
    name_en: f.name_en.trim(), name_ar: f.name_ar.trim(), min_value: numOrNull(f.min_value), max_value: numOrNull(f.max_value),
    value_type: f.value_type, daily_aggregate: f.daily_aggregate
  };
  if (f.sort_order.trim() !== '') out.sort_order = Number(f.sort_order);
  return out;
}

function validate(f: TForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (isNew) {
    const k = f.key.trim();
    if (!KEY.test(k) || k.length > 48) e['key'] = 'hd.tp.err.key';
    else if (k === 'records') e['key'] = 'hd.tp.err.key_reserved';
    if (!f.unit) e['unit'] = 'hd.err.required';
  }
  if (!f.name_en.trim()) e['name_en'] = 'hd.err.required';
  if (!f.name_ar.trim()) e['name_ar'] = 'hd.err.required';
  const lo = numOrNull(f.min_value), hi = numOrNull(f.max_value);
  if (lo !== null && isNaN(lo)) e['min_value'] = 'hd.err.number';
  if (hi !== null && isNaN(hi)) e['max_value'] = 'hd.err.number';
  if (lo !== null && hi !== null && !isNaN(lo) && !isNaN(hi) && lo >= hi) e['max_value'] = 'hd.tp.err.bounds';
  if (f.sort_order.trim() !== '') {
    const n = Number(f.sort_order);
    if (!Number.isInteger(n) || n < 0 || n > 65535) e['sort_order'] = 'hd.tp.err.order';
  }
  return e;
}
