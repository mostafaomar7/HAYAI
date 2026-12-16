import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import {
  HD_FORM_PURPOSES,
  HdFieldTypes,
  HdFormField,
  HdFormTemplate,
  HdFormTemplateBody,
  hdErrorCode,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { HdPage, OPTION_KEY, fieldErr, numOrNull, sameJson, textOrNull } from '../hd-shared';

/** Question keys: a letter, then up to 47 of `a-z0-9_`. */
const QUESTION_KEY = /^[a-z][a-z0-9_]{0,47}$/;
/** `doctor.` keys are the doctors' own forms. */
const FORM_KEY = /^[a-z0-9][a-z0-9_.]{2,63}$/;
const COMMON = ['key', 'type', 'label_en', 'label_ar', 'help_en', 'help_ar', 'required', 'show_if'];
/** What the show answer adds and the update does not need. */
const DISPLAY_ONLY = ['label', 'help', 'type_label', 'unit_label', 'unit_labels'];
const CHOICE = ['single_choice', 'multiple_choice'];

interface Meta {
  key: string; scope: string; care_specialty_id: string;
  title_en: string; title_ar: string; purpose: string;
  description_en: string; description_ar: string; source: string; source_ref: string;
}

/**
 * Part E: one form version — its details and up to 60 questions, built from
 * the server's catalogue of question types. Saving a draft changes it in
 * place; saving an approved version creates the next version as a draft
 * (the approved one stays in use until that draft is approved).
 */
@Component({
  selector: 'app-hd-form',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink],
  templateUrl: './hd-form.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdFormPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly purposes = HD_FORM_PURPOSES;

  id = signal<number | null>(null);
  loading = signal(true);
  failed = signal(false);
  catalogue = signal<HdFieldTypes | null>(null);
  tpl = signal<HdFormTemplate | null>(null);
  meta = signal<Meta>(emptyMeta());
  fields = signal<HdFormField[]>([]);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  /** 409 FORM_TEMPLATE_DRAFT_EXISTS: a newer draft is open; point at it. */
  draftExists = signal(false);
  versions = signal<HdFormTemplate[]>([]);
  open = signal<number | null>(0);

  readonly isNew = computed(() => this.id() === null);
  readonly readOnly = computed(() => !this.canManage() || this.tpl()?.approval_status === 'archived');
  /**
   * P2: the nutrition forms' question keys are read by the app and the progress
   * charts (weight, height, waist…): the saved ones cannot be renamed.
   */
  readonly lockedKeys = computed(() => {
    const t = this.tpl();
    return t && ['nutrition_assessment', 'sports_nutrition_assessment', 'nutrition_weekly_checkin'].includes(t.key)
      ? new Set((t.fields ?? []).map(f => f.key)) : new Set<string>();
  });
  readonly fileTypes = computed(() => new Set((this.catalogue()?.types ?? []).filter(t => t.is_file).map(t => t.key)));
  readonly limits = computed(() => this.catalogue()?.limits ?? { fields: 60, options: 50, text_max_length: 5000 });

  readonly changes = computed<HdFormTemplateBody>(() => {
    const now = this.body();
    const t = this.tpl();
    if (!t) return now;
    const was = toBody(toMeta(t), cleanFields(t.fields ?? []), false);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdFormTemplateBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdFormTemplateBody;
  });
  readonly dirty = computed(() => this.isNew() || Object.keys(this.changes()).length > 0);

  constructor() {
    super();
    this.loadSpecs();
    this.svc.fieldTypes().subscribe({
      next: c => this.catalogue.set(c),
      error: () => { this.svc.resetFieldTypes(); this.failed.set(true); this.loading.set(false); }
    });
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(pm => {
      const raw = pm.get('id');
      const id = raw && raw !== 'new' ? Number(raw) : null;
      this.id.set(id);
      this.errors.set({});
      this.draftExists.set(false);
      if (id === null) {
        this.tpl.set(null);
        this.meta.set(emptyMeta());
        this.fields.set([]);
        this.versions.set([]);
        this.loading.set(false);
      } else this.load();
    });
  }

  load(): void {
    const id = this.id();
    if (id === null) return;
    this.loading.set(true);
    this.failed.set(false);
    this.svc.formTemplate(id).subscribe({
      next: t => { this.adopt(t); this.loading.set(false); },
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
    this.svc.formVersions(id).subscribe({ next: v => this.versions.set(v ?? []), error: () => this.versions.set([]) });
  }

  private adopt(t: HdFormTemplate): void {
    this.tpl.set(t);
    this.meta.set(toMeta(t));
    this.fields.set(cleanFields(t.fields ?? []));
    this.errors.set({});
    this.open.set(null);
  }

  private body(): HdFormTemplateBody { return toBody(this.meta(), this.fields(), this.isNew()); }

  // ------------------------------------------------------------ catalogue

  typeLabel(key: string): string {
    const t = this.catalogue()?.types.find(x => x.key === key);
    return t ? this.pick(t, 'label') : key;
  }
  kl(list: 'units' | 'body_regions', key: string): string {
    const hit = this.catalogue()?.[list].find(x => x.key === key);
    return hit ? this.pick(hit, 'label') : key;
  }
  isFile(type: string): boolean { return this.fileTypes().has(type); }
  fileInfo(type: string) { return this.catalogue()?.types.find(x => x.key === type); }
  condName(op: string): string {
    const k = 'hd.fm.op.' + op;
    const t = this.i18n.translate(k);
    return t === k ? op : t;
  }

  /** `show_if` may point only at an earlier question that is not an upload. */
  earlier(i: number): HdFormField[] { return this.fields().slice(0, i).filter(f => f.key && !this.isFile(f.type)); }
  choicesOf(key: string): { key: string; label_en?: string; label_ar?: string }[] {
    const f = this.fields().find(x => x.key === key);
    return f && CHOICE.includes(f.type) ? ((f['options'] as { key: string }[]) ?? []) : [];
  }

  // ------------------------------------------------------------ editing

  setMeta(k: keyof Meta, v: string): void { if (!this.readOnly()) this.meta.update(m => ({ ...m, [k]: v })); }

  private edit(mut: (list: HdFormField[]) => void): void {
    if (this.readOnly()) return;
    const next: HdFormField[] = JSON.parse(JSON.stringify(this.fields()));
    mut(next);
    this.fields.set(next);
  }

  addQuestion(): void {
    const n = this.fields().length;
    if (n >= this.limits().fields) return;
    this.edit(l => l.push({ key: `q${n + 1}`, type: 'text', label_en: '', label_ar: '', required: false, show_if: null, max_length: 1000, multiline: false }));
    this.open.set(n);
  }
  remove(i: number): void { this.edit(l => l.splice(i, 1)); this.open.set(null); }
  move(i: number, by: number): void { this.edit(l => { const [x] = l.splice(i, 1); l.splice(i + by, 0, x); }); this.open.set(i + by); }
  toggle(i: number): void { this.open.set(this.open() === i ? null : i); }

  set(i: number, k: string, v: unknown): void { this.edit(l => { l[i][k] = v; }); }
  setNum(i: number, k: string, v: string): void { const n = numOrNull(v); this.set(i, k, n === null || isNaN(n) ? null : n); }
  setText(i: number, k: string, v: string): void { this.set(i, k, v.trim() === '' ? null : v); }

  /** A new type keeps the common keys and starts its own settings fresh. */
  setType(i: number, type: string): void {
    this.edit(l => {
      const old = l[i];
      const f: HdFormField = { key: old.key, type };
      for (const k of COMMON) if (k !== 'type' && k in old) f[k] = old[k];
      Object.assign(f, defaultsFor(type));
      l[i] = f;
      // An upload cannot be a condition: drop the conditions that pointed at it.
      if (this.isFile(type)) for (const x of l) if (x.show_if?.field === f.key) x.show_if = null;
    });
  }

  setShowIf(i: number, part: 'field' | 'op' | 'value', v: string): void {
    this.edit(l => {
      const cur = l[i].show_if ?? { field: '', op: 'equals', value: '' };
      const next = { ...cur, [part]: v };
      if (part === 'field' && !v) { l[i].show_if = null; return; }
      if (next.op === 'answered' || next.op === 'not_answered') delete (next as { value?: unknown }).value;
      l[i].show_if = next as HdFormField['show_if'];
    });
  }

  // options of a choice question
  options(i: number): { key: string; label_en: string; label_ar: string }[] { return (this.fields()[i]['options'] as { key: string; label_en: string; label_ar: string }[]) ?? []; }
  addOption(i: number): void { this.edit(l => { const o = (l[i]['options'] as unknown[]) ?? []; o.push({ key: '', label_en: '', label_ar: '' }); l[i]['options'] = o; }); }
  removeOption(i: number, j: number): void { this.edit(l => { (l[i]['options'] as unknown[]).splice(j, 1); }); }
  setOption(i: number, j: number, k: 'key' | 'label_en' | 'label_ar', v: string): void { this.edit(l => { (l[i]['options'] as Record<string, string>[])[j][k] = v; }); }

  // multi-pick settings (units, regions)
  has(i: number, k: string, v: string): boolean { return ((this.fields()[i][k] as string[]) ?? []).includes(v); }
  togglePick(i: number, k: string, v: string, on: boolean): void {
    this.edit(l => { const cur = (l[i][k] as string[]) ?? []; l[i][k] = on ? [...new Set([...cur, v])] : cur.filter(x => x !== v); });
  }
  /** Tooth conditions are free text, one per line. */
  linesOf(i: number, k: string): string { return ((this.fields()[i][k] as string[]) ?? []).join('\n'); }
  setLines(i: number, k: string, v: string): void { this.set(i, k, v.split('\n').map(x => x.trim()).filter(Boolean)); }

  // ------------------------------------------------------------ errors

  err(key: string): string | null { return fieldErr(this.errors(), key); }
  qErr(i: number): string | null { return this.err('fields.' + i); }

  // ------------------------------------------------------------ save

  save(): void {
    if (this.saving() || this.readOnly() || !this.dirty()) return;
    const errs = validate(this.meta(), this.fields(), this.isNew(), this.fileTypes());
    this.errors.set(errs);
    this.draftExists.set(false);
    if (Object.keys(errs).length) {
      const first = Object.keys(errs).find(k => k.startsWith('fields.'));
      if (first) this.open.set(Number(first.split('.')[1]));
      return;
    }
    this.saving.set(true);
    if (this.isNew()) {
      this.svc.createFormTemplate(this.body()).subscribe({
        next: t => { this.saving.set(false); this.dialog.toast('success', 'hd.saved'); this.router.navigate(['/dashboard/hayai-doctors/forms', t.id], { replaceUrl: true }); },
        error: e => this.onError(e)
      });
      return;
    }
    this.svc.updateFormTemplate(this.id()!, this.changes()).subscribe({
      next: r => {
        this.saving.set(false);
        if (r.status === 201 && r.data?.id && r.data.id !== this.id()) {
          // An approved version stays in use; the edit became the next draft.
          this.dialog.toast('success', 'hd.fm.done.new_version', { v: r.data.version });
          this.router.navigate(['/dashboard/hayai-doctors/forms', r.data.id]);
          return;
        }
        this.dialog.toast('success', 'hd.saved');
        if (r.data?.id) this.adopt(r.data); else this.load();
        this.svc.formVersions(this.id()!).subscribe({ next: v => this.versions.set(v ?? []), error: () => {} });
      },
      error: e => this.onError(e)
    });
  }

  private onError(e: unknown): void {
    this.saving.set(false);
    if (hdErrorCode(e) === 'FORM_TEMPLATE_DRAFT_EXISTS') { this.draftExists.set(true); return; }
    if (hdErrorCode(e) === 'FORM_TEMPLATE_KEY_TAKEN') { this.errors.set({ key: 'hd.code.FORM_TEMPLATE_KEY_TAKEN' }); return; }
    const fe = hdFieldErrors(e);
    if (fe) {
      this.errors.set(fe);
      const first = Object.keys(fe).find(k => k.startsWith('fields.'));
      if (first) this.open.set(Number(first.split('.')[1]));
      return;
    }
    this.fail(e);
  }

  async approve(): Promise<void> {
    const t = this.tpl();
    if (!t) return;
    if (this.dirty()) { await this.dialog.error('hd.err.title', 'hd.fm.save_first'); return; }
    const ok = await this.dialog.confirm({ title: 'hd.fm.approve_title', text: 'hd.fm.approve_text', confirmText: 'common.approve', params: { key: t.key, v: t.version } });
    if (!ok) return;
    this.svc.approveFormTemplate(t.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.fm.done.approved'); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  async archive(): Promise<void> {
    const t = this.tpl();
    if (!t) return;
    const ok = await this.dialog.confirm({ title: 'hd.fm.archive_title', text: 'hd.fm.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { key: t.key, v: t.version } });
    if (!ok) return;
    this.svc.archiveFormTemplate(t.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.fm.done.archived'); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  /** The newest draft among the versions, for the "a draft already exists" note. */
  readonly newerDraft = computed(() => this.versions().find(v => v.approval_status === 'draft' && v.id !== this.id()) ?? null);
}

// ------------------------------------------------------------------ helpers

function emptyMeta(): Meta {
  return { key: '', scope: 'hayai', care_specialty_id: '', title_en: '', title_ar: '', purpose: 'assessment', description_en: '', description_ar: '', source: '', source_ref: '' };
}

function toMeta(t: HdFormTemplate): Meta {
  return {
    key: t.key, scope: t.scope, care_specialty_id: t.care_specialty_id ? String(t.care_specialty_id) : '',
    title_en: t.title_en ?? '', title_ar: t.title_ar ?? '', purpose: t.purpose || 'assessment',
    description_en: t.description_en ?? '', description_ar: t.description_ar ?? '', source: t.source ?? '', source_ref: t.source_ref ?? ''
  };
}

/** Drops what the show answer adds for display; the rest goes back as it came. */
function cleanFields(list: HdFormField[]): HdFormField[] {
  return list.map(f => {
    const out: HdFormField = { key: f.key, type: f.type };
    for (const [k, v] of Object.entries(f)) {
      if (DISPLAY_ONLY.includes(k)) continue;
      if (k === 'options' && Array.isArray(v)) { out[k] = v.map((o: Record<string, unknown>) => ({ key: o['key'], label_en: o['label_en'] ?? '', label_ar: o['label_ar'] ?? '' })); continue; }
      out[k] = v;
    }
    return out;
  });
}

function toBody(m: Meta, fields: HdFormField[], isNew: boolean): HdFormTemplateBody {
  const b: HdFormTemplateBody = {
    title_en: textOrNull(m.title_en), title_ar: textOrNull(m.title_ar), purpose: m.purpose,
    description_en: textOrNull(m.description_en), description_ar: textOrNull(m.description_ar),
    source: textOrNull(m.source), source_ref: textOrNull(m.source_ref),
    fields: fields.map(f => {
      const out: HdFormField = { ...f, key: String(f.key ?? '').trim() };
      for (const k of ['label_en', 'label_ar', 'help_en', 'help_ar']) {
        const v = typeof out[k] === 'string' ? (out[k] as string).trim() : out[k];
        if (v === '' || v === undefined) out[k] = null; else out[k] = v;
      }
      out.required = !!out.required;
      if (out.show_if && !out.show_if.field) out.show_if = null;
      return out;
    })
  };
  if (isNew) { b.key = m.key.trim(); b.scope = m.scope; b.care_specialty_id = m.scope === 'specialty' && m.care_specialty_id ? Number(m.care_specialty_id) : null; }
  return b;
}

function defaultsFor(type: string): Record<string, unknown> {
  switch (type) {
    case 'text': return { max_length: 1000, multiline: false };
    case 'number': return { min: null, max: null, integer: false, unit: null };
    case 'single_choice': return { options: [{ key: 'yes', label_en: 'Yes', label_ar: 'نعم' }, { key: 'no', label_en: 'No', label_ar: 'لا' }] };
    case 'multiple_choice': return { options: [{ key: 'a', label_en: '', label_ar: '' }, { key: 'b', label_en: '', label_ar: '' }], min_selected: null, max_selected: null };
    case 'datetime': return { mode: 'date', not_future: false, not_past: false };
    case 'image': case 'video': case 'document': return { max_files: null, max_size_mb: null };
    case 'body_map': return { regions: [], max_marks: 5, with_severity: false };
    case 'measurement': return { units: [], min: null, max: null };
    case 'rating': return { min: 1, max: 5, min_label_en: null, min_label_ar: null, max_label_en: null, max_label_ar: null };
    case 'tooth_chart': return { allow_primary: false, max_teeth: null, conditions: [] };
    default: return {};
  }
}

function validate(m: Meta, fields: HdFormField[], isNew: boolean, files: Set<string>): Record<string, string> {
  const e: Record<string, string> = {};
  if (isNew) {
    const k = m.key.trim();
    if (!FORM_KEY.test(k) || k.startsWith('doctor.')) e['key'] = 'hd.fm.err.key';
    if (m.scope === 'specialty' && !m.care_specialty_id) e['care_specialty_id'] = 'hd.err.required';
  }
  if (!m.title_en.trim() && !m.title_ar.trim()) e['title_en'] = 'hd.fm.err.title';
  if (!fields.length) e['fields'] = 'hd.fm.err.no_questions';
  if (fields.length > 60) e['fields'] = 'hd.fm.err.too_many';
  const seen = new Set<string>();
  fields.forEach((f, i) => {
    const p = 'fields.' + i;
    const k = String(f.key ?? '').trim();
    if (!QUESTION_KEY.test(k)) e[p + '.key'] = 'hd.fm.err.q_key';
    else if (seen.has(k)) e[p + '.key'] = 'hd.err.duplicate_key';
    if (!String(f.label_en ?? '').trim() && !String(f.label_ar ?? '').trim()) e[p + '.label_en'] = 'hd.fm.err.q_label';
    if (CHOICE.includes(f.type)) {
      const opts = (f['options'] as { key: string; label_en: string; label_ar: string }[]) ?? [];
      if (opts.length < 2 || opts.length > 50) e[p + '.options'] = 'hd.fm.err.options';
      const ok = new Set<string>();
      opts.forEach((o, j) => {
        if (!OPTION_KEY.test(String(o.key ?? '').trim()) || ok.has(o.key.trim())) e[`${p}.options.${j}.key`] = 'hd.err.option_key';
        else if (!String(o.label_en ?? '').trim() && !String(o.label_ar ?? '').trim()) e[`${p}.options.${j}.label_en`] = 'hd.fm.err.q_label';
        ok.add(String(o.key ?? '').trim());
      });
    }
    if (f.type === 'measurement') {
      const u = (f['units'] as string[]) ?? [];
      if (u.length < 1 || u.length > 5) e[p + '.units'] = 'hd.fm.err.units';
    }
    if (f.type === 'rating') {
      const mx = Number(f['max']);
      if (!(mx >= 2 && mx <= 10)) e[p + '.max'] = 'hd.fm.err.rating_max';
    }
    if (f.type === 'body_map') {
      const mm = Number(f['max_marks']);
      if (!(mm >= 1 && mm <= 30)) e[p + '.max_marks'] = 'hd.fm.err.max_marks';
    }
    if (f.type === 'text' && f['max_length'] !== null && f['max_length'] !== undefined) {
      const ml = Number(f['max_length']);
      if (!(ml >= 1 && ml <= 5000)) e[p + '.max_length'] = 'hd.fm.err.max_length';
    }
    if (f.show_if?.field) {
      const target = fields.slice(0, i).find(x => x.key === f.show_if!.field);
      if (!target || files.has(target.type)) e[p + '.show_if'] = 'hd.fm.err.show_if';
    }
    seen.add(k);
  });
  return e;
}
