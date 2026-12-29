import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdDefaultTask, HdPlanSettings, HdPlanSettingsBody, HdTrackingParameter, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, OPTION_KEY, fieldErr, intOrNull, sameJson } from '../hd-shared';

/** Package types that arrive with hospital integration (P5): a permission on them waits until then. */
const LATER_PACKAGES = ['hospital_sponsored', 'insurance_sponsored', 'corporate'];
/** P2: the fixed order the server saves day types in. */
const DAY_VARIANTS = ['standard', 'workday', 'holiday', 'training', 'rest'];

interface TaskForm { key: string; title: string; description: string; frequency: 'daily' | 'weekly'; weekdays: number[]; time_of_day: string; reminder: boolean; }
interface PForm {
  plan_type: string;
  label_en: string;
  label_ar: string;
  review_frequency_days: string;
  tracking_parameters: { key: string; name_en: string; name_ar: string; unit: string }[];
  required_measurements: string[];
  default_tasks: TaskForm[];
  package_permissions: string[];
  day_variants: string[];
}

/**
 * Part B: how plans of one specialty start — what they may measure, what
 * they must measure, the tasks every new plan gets, how often it is
 * reviewed and which packages it may be sent on. Applies to plans created
 * after the change. PUT, only the keys that changed.
 */
@Component({
  selector: 'app-hd-plan-settings',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    @if (loading()) {
      <div class="section table-hint">{{ 'common.loading' | t }}</div>
    } @else if (failed() || !data() || !form()) {
      <div class="section table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></div>
    } @else {
      @let f = form()!;
      @let d = data()!;
      <fieldset [disabled]="!canManage()" style="border:0;padding:0;margin:0" data-panel="plan-settings">
        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.ps.title' | t }}
                <span class="pill" [ngClass]="d.customised ? 'pill-planned' : 'pill-off'" data-customised>{{ (d.customised ? 'hd.pol.customised' : 'hd.pol.default') | t }}</span>
              </h3>
              <span class="hint">{{ 'hd.ps.hint' | t }}</span>
            </div>
          </div>
          <div class="three-col">
            <div class="form-group">
              <label>{{ 'hd.ps.plan_type' | t }}</label>
              <select data-f="plan_type" (change)="set('plan_type', $any($event.target).value)">
                @for (p of d.choices.plan_types; track p.key) { <option [value]="p.key" [selected]="f.plan_type === p.key">{{ planTypeName(p.key, p.label) }}</option> }
              </select>
              <span class="hint">{{ 'hd.ps.plan_type_hint' | t }}</span>
            </div>
            <div class="form-group">
              <label>{{ 'hd.ps.label_en' | t }}</label>
              <input type="text" dir="ltr" maxlength="120" data-f="label_en" [placeholder]="d.default_label.en" [value]="f.label_en" (input)="set('label_en', $any($event.target).value)" />
            </div>
            <div class="form-group">
              <label>{{ 'hd.ps.label_ar' | t }}</label>
              <input type="text" dir="rtl" maxlength="120" data-f="label_ar" [placeholder]="d.default_label.ar" [value]="f.label_ar" (input)="set('label_ar', $any($event.target).value)" />
            </div>
            <div class="form-group">
              <label>{{ 'hd.ps.review_days' | t }}</label>
              <input type="number" min="1" max="365" dir="ltr" data-f="review_frequency_days" placeholder="30" [value]="f.review_frequency_days" (input)="set('review_frequency_days', $any($event.target).value)" />
              @if (err('review_frequency_days'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.ps.review_hint' | t }}</span> }
            </div>
          </div>
          @if (f.plan_type === 'nutrition' && d.choices.day_variants?.length) {
            <div class="form-group" data-block="day-variants" style="margin-top:12px">
              <label>{{ 'hd.ps.day_variants' | t }}</label>
              <div class="chips">
                @for (v of d.choices.day_variants; track v.key) {
                  <label class="checkbox" style="margin:0 14px 0 0">
                    <input type="checkbox" [attr.data-dv]="v.key" [disabled]="!canManage()" [checked]="f.day_variants.includes(v.key)" (change)="toggleVariant(v.key, $any($event.target).checked)" />
                    {{ variantName(v.key, v.label) }}
                  </label>
                }
              </div>
              @if (err('day_variants'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ (f.day_variants.length ? 'hd.ps.day_variants_hint' : 'hd.ps.day_variants_none') | t }}</span> }
            </div>
          }
          <span class="hint block">{{ 'hd.ps.label_hint' | t }}</span>
        </div>

        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.ps.tracking' | t }}</h3>
              <span class="hint">{{ 'hd.ps.tracking_hint' | t }}</span>
            </div>
            @if (canManage() && f.tracking_parameters.length < 50) { <button type="button" class="btn-secondary btn-sm" data-act="add-param" (click)="addParam()">{{ 'common.add' | t }}</button> }
          </div>
          @if (f.tracking_parameters.length) {
            <div class="row-edit param-row param-head hint">
              <span>{{ 'hd.key' | t }}</span><span>{{ 'hd.ps.name_en' | t }}</span><span>{{ 'hd.ps.name_ar' | t }}</span><span>{{ 'hd.ps.unit' | t }}</span><span>{{ 'hd.ps.required' | t }}</span><span></span>
            </div>
          }
          @for (p of f.tracking_parameters; track $index; let i = $index) {
            <div class="row-edit param-row" [attr.data-param]="i">
              <input type="text" dir="ltr" class="mono-key" maxlength="40" [placeholder]="'hd.key' | t" [value]="p.key" (input)="setParam(i, 'key', $any($event.target).value)" />
              <input type="text" dir="ltr" maxlength="120" [value]="p.name_en" (input)="setParam(i, 'name_en', $any($event.target).value)" />
              <input type="text" dir="rtl" maxlength="120" [value]="p.name_ar" (input)="setParam(i, 'name_ar', $any($event.target).value)" />
              <input type="text" dir="ltr" maxlength="30" [placeholder]="'hd.ps.unit_ph' | t" [value]="p.unit" (input)="setParam(i, 'unit', $any($event.target).value)" />
              <label class="switch"><input type="checkbox" data-f="required" [checked]="f.required_measurements.includes(p.key.trim())" [disabled]="!p.key.trim()" (change)="toggleRequired(p.key, $any($event.target).checked)" /></label>
              @if (canManage()) { <button type="button" class="link-btn danger" (click)="removeParam(i)">×</button> }
            </div>
            @if (err('tracking_parameters.' + i); as e) { <span class="field-error">{{ e | t }}</span> }
            @if (requiredErr(p.key); as e) { <span class="field-error" data-err="required">{{ e | t }}</span> }
          } @empty { <p class="hint">{{ 'hd.ps.no_params' | t }}</p> }
          @for (k of orphans(); track k) {
            <div class="chip-x orphan" [attr.data-orphan]="k" style="margin:6px 0">
              <bdi dir="ltr">{{ k }}</bdi> — {{ (requiredErr(k) || 'hd.ps.err.unknown_required') | t }}
              @if (canManage()) { <button type="button" (click)="toggleRequired(k, false)">×</button> }
            </div>
          }
          @if (errors()['tracking_parameters']; as e) { <span class="field-error">{{ e | t }}</span> }
          @if (errors()['required_measurements']; as e) { <span class="field-error">{{ e | t }}</span> }
        </div>

        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.ps.tasks' | t }}</h3>
              <span class="hint">{{ 'hd.ps.tasks_hint' | t }}</span>
            </div>
            @if (canManage() && f.default_tasks.length < 50) { <button type="button" class="btn-secondary btn-sm" data-act="add-task" (click)="addTask()">{{ 'common.add' | t }}</button> }
          </div>
          @for (tk of f.default_tasks; track $index; let i = $index) {
            <div class="q-card" [attr.data-task]="i">
              <div class="q-head">
                <strong>{{ 'hd.ps.task_n' | t : { n: i + 1 } }}</strong>
                <span class="spacer"></span>
                @if (canManage()) { <button type="button" class="link-btn danger" (click)="removeTask(i)">{{ 'common.delete' | t }}</button> }
              </div>
              <div class="two-col">
                <div class="form-group">
                  <label>{{ 'hd.ps.task_title' | t }} <span class="req">*</span></label>
                  <input type="text" maxlength="200" data-f="title" [value]="tk.title" (input)="setTask(i, 'title', $any($event.target).value)" />
                  @if (err('default_tasks.' + i + '.title'); as e) { <span class="field-error">{{ e | t }}</span> }
                </div>
                <div class="form-group">
                  <label>{{ 'hd.key' | t }}</label>
                  <input type="text" dir="ltr" class="mono-key" maxlength="40" data-f="key" [value]="tk.key" (input)="setTask(i, 'key', $any($event.target).value)" />
                  @if (err('default_tasks.' + i + '.key'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.optional' | t }}</span> }
                </div>
              </div>
              <div class="form-group">
                <label>{{ 'hd.ps.task_desc' | t }}</label>
                <textarea rows="2" maxlength="2000" data-f="description" [value]="tk.description" (input)="setTask(i, 'description', $any($event.target).value)"></textarea>
              </div>
              <div class="three-col">
                <div class="form-group">
                  <label>{{ 'hd.ps.frequency' | t }}</label>
                  <select data-f="frequency" (change)="setTask(i, 'frequency', $any($event.target).value)">
                    <option value="daily" [selected]="tk.frequency === 'daily'">{{ 'hd.ps.freq.daily' | t }}</option>
                    <option value="weekly" [selected]="tk.frequency === 'weekly'">{{ 'hd.ps.freq.weekly' | t }}</option>
                  </select>
                </div>
                <div class="form-group">
                  <label>{{ 'hd.tpl.time_of_day' | t }}</label>
                  <input type="time" dir="ltr" data-f="time_of_day" [value]="tk.time_of_day" (input)="setTask(i, 'time_of_day', $any($event.target).value)" />
                </div>
                <label class="switch" style="align-self:end;margin-bottom:10px">
                  <input type="checkbox" data-f="reminder" [checked]="tk.reminder" (change)="setTaskReminder(i, $any($event.target).checked)" /> {{ 'hd.ps.reminder' | t }}
                </label>
              </div>
              @if (tk.frequency === 'weekly') {
                <div class="chips">
                  @for (dd of isoDays; track dd) {
                    <label class="checkbox" style="margin:0 12px 0 0"><input type="checkbox" [attr.data-wd]="dd" [checked]="tk.weekdays.includes(dd)" (change)="toggleTaskDay(i, dd, $any($event.target).checked)" /> {{ 'hd.isoday.' + dd | t }}</label>
                  }
                </div>
                @if (err('default_tasks.' + i + '.weekdays'); as e) { <span class="field-error">{{ e | t }}</span> }
              }
              @if (otherTaskErr(i); as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
          } @empty { <p class="hint">{{ 'hd.ps.no_tasks' | t }}</p> }
        </div>

        <div class="section">
          <h3>{{ 'hd.ps.packages' | t }}</h3>
          <span class="hint block" style="margin-bottom:10px">{{ 'hd.ps.packages_hint' | t }}</span>
          <div class="cap-grid">
            @for (p of d.choices.package_types; track p.key) {
              <label class="checkbox" [attr.data-perm]="p.key">
                <!-- P3 K: a type no package can have yet is shown, not offered (unless already saved, so it can be taken off). -->
                <input type="checkbox" [checked]="f.package_permissions.includes(p.key)" [disabled]="later(p.key) && !f.package_permissions.includes(p.key)" (change)="togglePerm(p.key, $any($event.target).checked)" />
                {{ pick(p, 'label') }}
                @if (later(p.key)) { <span class="pill pill-later" [attr.title]="'hd.ps.p5_hint' | t">{{ 'hd.ps.p5' | t }}</span> }
              </label>
            }
          </div>
          @if (onlyLater()) { <div class="notice warn" style="margin-top:10px" data-note="only-later">{{ 'hd.ps.only_later' | t }}</div> }
          @if (err('package_permissions'); as e) { <span class="field-error">{{ e | t }}</span> }
        </div>
      </fieldset>
      @if (canManage() && dirty()) {
        <div class="save-bar sticky-save">
          <span>{{ 'hd.unsaved' | t }}</span>
          <span style="flex:1"></span>
          <button class="btn-secondary" (click)="discard()">{{ 'hd.discard' | t }}</button>
          <button class="btn-primary" data-act="save-plan-settings" [disabled]="saving()" (click)="save()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
        </div>
      }
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPlanSettingsPanel extends HdPage {
  readonly specialtyId = input.required<number>();
  readonly isoDays = [1, 2, 3, 4, 5, 6, 7];

  loading = signal(true);
  failed = signal(false);
  saving = signal(false);
  data = signal<HdPlanSettings | null>(null);
  form = signal<PForm | null>(null);
  errors = signal<Record<string, string>>({});

  readonly changes = computed<HdPlanSettingsBody>(() => {
    const d = this.data(); const f = this.form();
    if (!d || !f) return {};
    const now = toBody(f);
    const was = toBody(toForm(d));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdPlanSettingsBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdPlanSettingsBody;
  });
  readonly dirty = computed(() => Object.keys(this.changes()).length > 0);

  /** Required keys with no tracking parameter of that key. */
  readonly orphans = computed(() => {
    const f = this.form();
    if (!f) return [];
    const keys = new Set(f.tracking_parameters.map(p => p.key.trim()));
    return f.required_measurements.filter(k => !keys.has(k));
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.planSettings(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdPlanSettings): void {
    this.data.set(d);
    this.form.set(toForm(d));
    this.errors.set({});
    this.loading.set(false);
  }

  discard(): void { const d = this.data(); if (d) this.adopt(d); }

  planTypeName(key: string, label: string): string {
    const k = 'hd.ps.pt.' + key;
    const t = this.i18n.translate(k);
    return t === k ? label : t;
  }

  /** `choices.package_types[].creatable` (P3 K); the fixed list for a server that predates it. */
  later(key: string): boolean {
    const p = this.data()?.choices.package_types.find(x => x.key === key);
    return typeof p?.creatable === 'boolean' ? !p.creatable : LATER_PACKAGES.includes(key);
  }
  /**
   * Saving only package types patients cannot buy yet (P5, or custom which
   * only a doctor proposal creates) blocks every package on sale today:
   * the server answers 409 PLAN_NOT_IN_PACKAGE for all of them.
   */
  onlyLater(): boolean {
    const p = this.form()?.package_permissions ?? [];
    return p.length > 0 && p.every(k => this.later(k) || k === 'custom');
  }

  // ------------------------------------------------------------ editing

  private edit(mut: (f: PForm) => void): void {
    const f = this.form();
    if (!f || !this.canManage()) return;
    const next: PForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: 'plan_type' | 'label_en' | 'label_ar' | 'review_frequency_days', v: string): void { this.edit(f => { f[k] = v; }); }

  addParam(): void { this.edit(f => { f.tracking_parameters.push({ key: '', name_en: '', name_ar: '', unit: '' }); }); }
  removeParam(i: number): void {
    this.edit(f => {
      const [gone] = f.tracking_parameters.splice(i, 1);
      f.required_measurements = f.required_measurements.filter(k => k !== gone.key.trim());
    });
  }
  /** Renaming a parameter keeps its "required" mark on the new key. */
  setParam(i: number, k: keyof PForm['tracking_parameters'][number], v: string): void {
    this.edit(f => {
      const p = f.tracking_parameters[i];
      if (k === 'key') {
        const old = p.key.trim();
        const at = f.required_measurements.indexOf(old);
        if (old && at >= 0) f.required_measurements[at] = v.trim();
      }
      p[k] = v;
    });
  }
  /** P2: which day types a new nutrition plan starts with (none = standard only). */
  toggleVariant(key: string, on: boolean): void {
    this.edit(f => { f.day_variants = on ? [...new Set([...f.day_variants, key])] : f.day_variants.filter(x => x !== key); });
  }
  variantName(key: string, label?: string): string {
    const k = 'hd.ps.dv.' + key;
    const t = this.i18n.translate(k);
    return t === k ? (label || key) : t;
  }

  toggleRequired(key: string, on: boolean): void {
    const k = key.trim();
    if (!k) return;
    this.edit(f => { f.required_measurements = on ? [...new Set([...f.required_measurements, k])] : f.required_measurements.filter(x => x !== k); });
  }

  addTask(): void { this.edit(f => { f.default_tasks.push({ key: '', title: '', description: '', frequency: 'daily', weekdays: [], time_of_day: '', reminder: true }); }); }
  removeTask(i: number): void { this.edit(f => { f.default_tasks.splice(i, 1); }); }
  setTask(i: number, k: 'key' | 'title' | 'description' | 'frequency' | 'time_of_day', v: string): void {
    this.edit(f => { (f.default_tasks[i] as unknown as Record<string, string>)[k] = v; });
  }
  setTaskReminder(i: number, v: boolean): void { this.edit(f => { f.default_tasks[i].reminder = v; }); }
  toggleTaskDay(i: number, d: number, on: boolean): void {
    this.edit(f => { const t = f.default_tasks[i]; t.weekdays = on ? [...new Set([...t.weekdays, d])].sort() : t.weekdays.filter(x => x !== d); });
  }
  togglePerm(key: string, on: boolean): void {
    this.edit(f => { f.package_permissions = on ? [...new Set([...f.package_permissions, key])] : f.package_permissions.filter(x => x !== key); });
  }

  // ------------------------------------------------------------ errors

  err(key: string): string | null { return fieldErr(this.errors(), key); }

  /** `required_measurements.N` comes back by position; show it on the row with that key. */
  requiredErr(key: string): string | null {
    const f = this.form();
    if (!f) return null;
    const i = f.required_measurements.indexOf(key.trim());
    return i < 0 ? null : (this.errors()['required_measurements.' + i] ?? null);
  }

  otherTaskErr(i: number): string | null {
    const e = this.errors();
    const hit = Object.keys(e).find(k => k.startsWith(`default_tasks.${i}.`) && !/\.(title|key|weekdays)(\.|$)/.test(k));
    return hit ? e[hit] : (e['default_tasks.' + i] ?? null);
  }

  // ------------------------------------------------------------ save

  save(): void {
    const f = this.form();
    if (!f || this.saving() || !this.dirty()) return;
    const errs = validate(f);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    this.saving.set(true);
    this.svc.updatePlanSettings(this.specialtyId(), this.changes()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => {
        this.saving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.fail(e);
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

function toForm(d: HdPlanSettings): PForm {
  return {
    plan_type: d.plan_type,
    label_en: d.label_en ?? '',
    label_ar: d.label_ar ?? '',
    review_frequency_days: d.review_frequency_days === null || d.review_frequency_days === undefined ? '' : String(d.review_frequency_days),
    tracking_parameters: (d.tracking_parameters ?? []).map(p => ({ key: p.key, name_en: p.name_en ?? '', name_ar: p.name_ar ?? '', unit: p.unit ?? '' })),
    required_measurements: [...(d.required_measurements ?? [])],
    default_tasks: (d.default_tasks ?? []).map(t => ({
      key: t.key ?? '', title: t.title ?? '', description: t.description ?? '', frequency: t.frequency === 'weekly' ? 'weekly' : 'daily',
      weekdays: [...(t.weekdays ?? [])], time_of_day: (t.time_of_day ?? '').slice(0, 5), reminder: t.reminder !== false
    })),
    package_permissions: [...(d.package_permissions ?? [])],
    day_variants: [...(d.day_variants ?? [])]
  };
}

const orNull = (v: string) => v.trim() === '' ? null : v.trim();

function toBody(f: PForm): HdPlanSettingsBody {
  return {
    plan_type: f.plan_type,
    label_en: orNull(f.label_en),
    label_ar: orNull(f.label_ar),
    review_frequency_days: intOrNull(f.review_frequency_days),
    tracking_parameters: f.tracking_parameters.map(p => {
      const out: HdTrackingParameter = { key: p.key.trim(), name_en: p.name_en.trim(), name_ar: p.name_ar.trim() };
      if (p.unit.trim()) out.unit = p.unit.trim();
      return out;
    }),
    required_measurements: [...f.required_measurements],
    default_tasks: f.default_tasks.map(t => {
      const out: HdDefaultTask = { title: t.title.trim(), frequency: t.frequency, reminder: t.reminder };
      if (t.key.trim()) out.key = t.key.trim();
      if (t.description.trim()) out.description = t.description.trim();
      if (t.frequency === 'weekly') out.weekdays = [...t.weekdays];
      if (t.time_of_day) out.time_of_day = t.time_of_day;
      return out;
    }),
    package_permissions: [...f.package_permissions],
    day_variants: DAY_VARIANTS.filter(v => f.day_variants.includes(v))
  };
}

function validate(f: PForm): Record<string, string> {
  const e: Record<string, string> = {};
  const n = intOrNull(f.review_frequency_days);
  if (n !== null && (isNaN(n) || n < 1 || n > 365)) e['review_frequency_days'] = 'hd.ps.err.review_days';
  const seen = new Set<string>();
  f.tracking_parameters.forEach((p, i) => {
    const k = p.key.trim();
    if (!OPTION_KEY.test(k) || k.length > 40) e[`tracking_parameters.${i}`] = 'hd.err.option_key';
    else if (seen.has(k)) e[`tracking_parameters.${i}`] = 'hd.err.duplicate_key';
    else if (!p.name_en.trim() || !p.name_ar.trim()) e[`tracking_parameters.${i}`] = 'hd.ps.err.names';
    seen.add(k);
  });
  if (f.required_measurements.length > 30) e['required_measurements'] = 'hd.ps.err.required_max';
  f.required_measurements.forEach((k, i) => { if (!seen.has(k)) e[`required_measurements.${i}`] = 'hd.ps.err.unknown_required'; });
  f.default_tasks.forEach((t, i) => {
    if (!t.title.trim()) e[`default_tasks.${i}.title`] = 'hd.err.required';
    if (t.key.trim() && !OPTION_KEY.test(t.key.trim())) e[`default_tasks.${i}.key`] = 'hd.err.option_key';
    if (t.frequency === 'weekly' && !t.weekdays.length) e[`default_tasks.${i}.weekdays`] = 'hd.tpl.err.weekdays';
  });
  return e;
}
