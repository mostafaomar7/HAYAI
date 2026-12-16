import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HD_SCHEDULE_KINDS,
  HD_TEMPLATE_KINDS,
  HdBilingual,
  HdTemplate,
  HdTemplateBody,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { DOT_KEY, HdPage, OPTION_KEY, intOrNull, sameJson } from '../hd-shared';

interface TForm {
  key: string;
  kind: string;
  care_specialty_id: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  options: HdBilingual[];
  schedule_kind: string;
  time_of_day: string;
  weekdays: number[];
  every_days: string;
  is_active: boolean;
  sort_order: string;
}

/**
 * Part C: the messages doctors pick when they schedule one. The text is
 * copied at that moment, so editing a template never changes messages that
 * are already scheduled.
 */
@Component({
  selector: 'app-hd-templates',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-templates.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdTemplatesPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly kinds = HD_TEMPLATE_KINDS;
  readonly scheduleKinds = HD_SCHEDULE_KINDS;
  /** 1 = Monday … 7 = Sunday, as the API counts. */
  readonly isoDays = [1, 2, 3, 4, 5, 6, 7];
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdTemplate[]>([]);
  total = signal(0);
  page = signal(1);
  kind = signal('');
  specialtyId = signal('');
  active = signal('');
  busyId = signal<number | null>(null);

  editing = signal<HdTemplate | 'new' | null>(null);
  form = signal<TForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);

  readonly changes = computed<HdTemplateBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdTemplateBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdTemplateBody;
  });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.kind.set(qp.get('kind') || '');
    this.specialtyId.set(qp.get('care_specialty_id') || '');
    this.active.set(qp.get('is_active') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.templates({
      kind: this.kind() || null, care_specialty_id: this.specialtyId() || null, is_active: this.active() || null,
      page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { kind: this.kind() || null, care_specialty_id: this.specialtyId() || null, is_active: this.active() || null, page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setFilter(k: 'kind' | 'specialtyId' | 'active', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  scheduleText(t: HdTemplate): string {
    const s = t.schedule;
    if (!s?.kind) return '—';
    let out = this.i18n.translate('hd.tpl.sk.' + s.kind);
    if (s.time_of_day) out += ' · ⁦' + s.time_of_day.slice(0, 5) + '⁩';
    if (s.weekdays?.length) out += ' · ' + s.weekdays.map(d => this.i18n.translate('hd.isoday.' + d)).join('، ');
    if (s.every_days) out += ' · ' + this.i18n.translate('hd.tpl.every_n', { n: s.every_days });
    return out;
  }

  // ------------------------------------------------------------ on / off

  async toggle(t: HdTemplate, box: HTMLInputElement): Promise<void> {
    if (!this.canManage()) { box.checked = t.is_active; return; }
    const next = box.checked;
    this.busyId.set(t.id);
    this.svc.updateTemplate(t.id, { is_active: next }).subscribe({
      next: row => { this.busyId.set(null); this.items.update(l => l.map(x => x.id === t.id ? { ...x, ...row, is_active: row?.is_active ?? next } : x)); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.busyId.set(null); box.checked = t.is_active; this.fail(e); }
    });
  }

  async remove(t: HdTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.tpl.delete_title', text: 'hd.tpl.delete_text', danger: true, confirmText: 'common.delete', params: { key: t.key } });
    if (!ok) return;
    this.svc.deleteTemplate(t.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.deleted'); this.load(); },
      error: e => this.fail(e)
    });
  }

  // ---------------------------------------------------------------- editor

  open(t: HdTemplate | 'new'): void {
    this.editing.set(t);
    this.form.set(t === 'new' ? emptyForm(this.specialtyId()) : toForm(t));
    this.errors.set({});
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  edit(mut: (f: TForm) => void): void {
    const f = this.form();
    if (!f) return;
    const next: TForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: Exclude<keyof TForm, 'options' | 'weekdays' | 'is_active'>, v: string): void { this.edit(f => { (f as unknown as Record<string, string>)[k] = v; }); }
  setActive(v: boolean): void { this.edit(f => { f.is_active = v; }); }
  toggleDay(d: number, on: boolean): void { this.edit(f => { f.weekdays = on ? [...new Set([...f.weekdays, d])].sort() : f.weekdays.filter(x => x !== d); }); }
  addOption(): void { this.edit(f => { f.options.push({ key: '', label_en: '', label_ar: '' }); }); }
  removeOption(i: number): void { this.edit(f => { f.options.splice(i, 1); }); }
  setOption(i: number, k: 'key' | 'label_en' | 'label_ar', v: string): void { this.edit(f => { f.options[i][k] = v; }); }

  save(): void {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving()) return;
    const errs = validate(f);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    this.saving.set(true);
    const call = e === 'new' ? this.svc.createTemplate(body) : this.svc.updateTemplate(e.id, body);
    call.subscribe({
      next: () => { this.saving.set(false); this.close(); this.dialog.toast('success', 'hd.saved'); this.load(); },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        this.fail(err);
      }
    });
  }

  err(key: string): string | null {
    const e = this.errors();
    if (e[key]) return e[key];
    const hit = Object.keys(e).find(k => k.startsWith(key + '.'));
    return hit ? e[hit] : null;
  }
}

// ------------------------------------------------------------------ helpers

function emptyForm(specialtyId: string): TForm {
  return {
    key: '', kind: 'scheduled', care_specialty_id: specialtyId, title_en: '', title_ar: '', body_en: '', body_ar: '',
    options: [], schedule_kind: '', time_of_day: '', weekdays: [], every_days: '', is_active: true, sort_order: '0'
  };
}

function toForm(t: HdTemplate): TForm {
  return {
    key: t.key, kind: t.kind, care_specialty_id: t.care_specialty_id === null ? '' : String(t.care_specialty_id),
    title_en: t.title_en ?? '', title_ar: t.title_ar ?? '', body_en: t.body_en ?? '', body_ar: t.body_ar ?? '',
    options: (t.options ?? []).map(o => ({ key: o.key, label_en: o.label_en ?? '', label_ar: o.label_ar ?? '' })),
    schedule_kind: t.schedule?.kind ?? '', time_of_day: (t.schedule?.time_of_day ?? '').slice(0, 5),
    weekdays: [...(t.schedule?.weekdays ?? [])], every_days: t.schedule?.every_days ? String(t.schedule.every_days) : '',
    is_active: !!t.is_active, sort_order: String(t.sort_order ?? 0)
  };
}

const orNull = (v: string) => v.trim() === '' ? null : v.trim();

function toBody(f: TForm): HdTemplateBody {
  let schedule: HdTemplate['schedule'] = null;
  if (f.schedule_kind) {
    schedule = { kind: f.schedule_kind };
    if (f.time_of_day) schedule.time_of_day = f.time_of_day;
    if (f.schedule_kind === 'weekly' && f.weekdays.length) schedule.weekdays = [...f.weekdays];
    const n = intOrNull(f.every_days);
    if (n) schedule.every_days = n;
  }
  return {
    key: f.key.trim(),
    kind: f.kind,
    care_specialty_id: f.care_specialty_id ? Number(f.care_specialty_id) : null,
    title_en: orNull(f.title_en),
    title_ar: orNull(f.title_ar),
    body_en: f.body_en.trim(),
    body_ar: f.body_ar.trim(),
    options: f.options.map(o => ({ key: o.key.trim(), label_en: o.label_en.trim(), label_ar: o.label_ar.trim() })),
    schedule,
    is_active: f.is_active,
    sort_order: intOrNull(f.sort_order) ?? 0
  };
}

function validate(f: TForm): Record<string, string> {
  const e: Record<string, string> = {};
  const k = f.key.trim();
  if (!k) e['key'] = 'hd.err.required';
  else if (!DOT_KEY.test(k) || k.length > 64) e['key'] = 'hd.err.dot_key';
  if (!f.body_en.trim()) e['body_en'] = 'hd.err.required';
  if (!f.body_ar.trim()) e['body_ar'] = 'hd.err.required';
  if (f.options.length > 8) e['options'] = 'hd.tpl.err.max_options';
  const seen = new Set<string>();
  f.options.forEach((o, i) => {
    const ok = o.key.trim();
    if (!OPTION_KEY.test(ok) || ok.length > 40) e[`options.${i}.key`] = 'hd.err.option_key';
    else if (seen.has(ok)) e[`options.${i}.key`] = 'hd.err.duplicate_key';
    seen.add(ok);
    if (!o.label_en.trim() || !o.label_ar.trim()) e[`options.${i}.label`] = 'hd.as.err.choice_labels';
  });
  if (f.schedule_kind === 'weekly' && !f.weekdays.length) e['schedule.weekdays'] = 'hd.tpl.err.weekdays';
  if (f.every_days.trim()) {
    const n = intOrNull(f.every_days);
    if (n === null || isNaN(n) || n < 1 || n > 365) e['schedule.every_days'] = 'hd.tpl.err.every_days';
  }
  const so = intOrNull(f.sort_order);
  if (so !== null && (isNaN(so) || so < 0 || so > 10000)) e['sort_order'] = 'hd.err.range_0_10000';
  return e;
}
