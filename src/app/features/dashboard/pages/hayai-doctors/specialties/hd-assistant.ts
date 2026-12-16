import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdAssistant, HdAssistantConfig, HdBilingual, HdIntakeQuestion, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, OPTION_KEY, sameJson } from '../hd-shared';
import { HdTagsComponent } from '../hd-tags';

/** The editable assistant settings, as the form holds them. */
interface AForm {
  enabled: boolean;
  welcome_en: string;
  welcome_ar: string;
  /** Every catalog option, in the order the chips show. */
  order: string[];
  on: string[];
  labels: Record<string, { en: string; ar: string }>;
  intake: HdIntakeQuestion[];
  working_hours_en: string;
  working_hours_ar: string;
  languages: string[];
  intent_ai: boolean;
  medical_enabled: boolean;
  medical_module: string;
  kw_en: string[];
  kw_ar: string[];
}

/** The keys this screen writes; Phase 2 keys (`ai_chat_modules`, `doctor_prompts`) are never sent. */
type Body = Omit<HdAssistantConfig, 'ai_chat_modules' | 'doctor_prompts'>;
type Group = 'enabled' | 'welcome' | 'options' | 'intake' | 'working_hours' | 'languages' | 'intent_ai' | 'medical_ai' | 'handover_keywords';
const GROUP_KEYS: Record<Group, (keyof Body)[]> = {
  enabled: ['enabled'],
  welcome: ['welcome_en', 'welcome_ar'],
  options: ['options', 'option_labels'],
  intake: ['intake_questions'],
  working_hours: ['working_hours_en', 'working_hours_ar'],
  languages: ['languages'],
  intent_ai: ['intent_ai'],
  medical_ai: ['medical_ai'],
  handover_keywords: ['handover_keywords']
};

/**
 * Part A: what the HAYAI Smart Assistant says and offers for one specialty.
 * One Save sends only the keys that changed; "Reset" puts a part back to the
 * default (it is sent on Save like any other change).
 */
@Component({
  selector: 'app-hd-assistant',
  standalone: true,
  imports: [CommonModule, TPipe, HdTagsComponent],
  templateUrl: './hd-assistant.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdAssistantPanel extends HdPage {
  readonly specialtyId = input.required<number>();
  readonly teamName = input<string>('');
  /** The specialty's `smart_chatbot` capability: off means no assistant whatever this says. */
  readonly capabilityOn = input(true);

  loading = signal(true);
  failed = signal(false);
  data = signal<HdAssistant | null>(null);
  form = signal<AForm | null>(null);
  saving = signal(false);
  errors = signal<Record<string, string>>({});
  previewLang = signal<'ar' | 'en'>('ar');
  renaming = signal<string | null>(null);

  readonly changes = computed<Partial<Body>>(() => {
    const d = this.data(); const f = this.form();
    if (!d || !f) return {};
    const now = toBody(f); const was = toBody(toForm(d.config, d.options_catalog));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof Body)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as Partial<Body>;
  });
  readonly dirty = computed(() => Object.keys(this.changes()).length > 0);

  /** The language the preview is drawn in: the only one when a single language is set. */
  readonly shownLang = computed<'ar' | 'en'>(() => {
    const l = this.form()?.languages ?? [];
    return l.length === 1 ? (l[0] as 'ar' | 'en') : this.previewLang();
  });

  ngOnInit(): void {
    this.previewLang.set(this.i18n.lang() === 'ar' ? 'ar' : 'en');
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.assistant(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdAssistant): void {
    this.data.set(d);
    this.form.set(toForm(d.config, d.options_catalog));
    this.errors.set({});
    this.loading.set(false);
  }

  edit(mut: (f: AForm) => void): void {
    const f = this.form();
    if (!f || !this.canManage()) return;
    const next: AForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }

  // ------------------------------------------------------------- options

  catalogName(key: string): string {
    const c = this.data()?.options_catalog.find(o => o.key === key);
    return c ? this.pick(c, 'label') : key;
  }

  /** The chip text a patient sees: the rename when there is one, the catalog name otherwise. */
  chipText(key: string, lang: 'ar' | 'en'): string {
    const f = this.form();
    const renamed = f?.labels[key]?.[lang]?.trim();
    if (renamed) return renamed;
    const c = this.data()?.options_catalog.find(o => o.key === key);
    return c ? (lang === 'ar' ? c.label_ar : c.label_en) || key : key;
  }

  isOn(key: string): boolean { return this.form()?.on.includes(key) ?? false; }
  toggleOption(key: string, on: boolean): void {
    this.edit(f => { f.on = on ? [...new Set([...f.on, key])] : f.on.filter(k => k !== key); });
  }
  move(i: number, by: -1 | 1): void {
    this.edit(f => {
      const j = i + by;
      if (j < 0 || j >= f.order.length) return;
      [f.order[i], f.order[j]] = [f.order[j], f.order[i]];
    });
  }
  optLabel(key: string, lang: 'en' | 'ar'): string { return this.form()?.labels[key]?.[lang] ?? ''; }
  setLabel(key: string, lang: 'en' | 'ar', v: string): void {
    this.edit(f => { f.labels[key] = { en: f.labels[key]?.en ?? '', ar: f.labels[key]?.ar ?? '', [lang]: v }; });
  }

  // ---------------------------------------------------------------- intake

  addQuestion(): void {
    this.edit(f => { f.intake.push({ key: '', label_en: '', label_ar: '', type: 'text', options: [] }); });
  }
  removeQuestion(i: number): void { this.edit(f => { f.intake.splice(i, 1); }); }
  moveQuestion(i: number, by: -1 | 1): void {
    this.edit(f => {
      const j = i + by;
      if (j < 0 || j >= f.intake.length) return;
      [f.intake[i], f.intake[j]] = [f.intake[j], f.intake[i]];
    });
  }
  setQuestion(i: number, k: 'key' | 'label_en' | 'label_ar' | 'type', v: string): void {
    this.edit(f => {
      const q = f.intake[i] as unknown as Record<string, unknown>;
      q[k] = v;
      if (k === 'type' && v === 'choice' && !(f.intake[i].options ?? []).length) f.intake[i].options = [{ key: '', label_en: '', label_ar: '' }, { key: '', label_en: '', label_ar: '' }];
    });
  }
  addChoice(i: number): void { this.edit(f => { (f.intake[i].options ??= []).push({ key: '', label_en: '', label_ar: '' }); }); }
  removeChoice(i: number, j: number): void { this.edit(f => { f.intake[i].options?.splice(j, 1); }); }
  setChoice(i: number, j: number, k: 'key' | 'label_en' | 'label_ar', v: string): void {
    this.edit(f => { (f.intake[i].options![j] as unknown as Record<string, string>)[k] = v; });
  }

  // ---------------------------------------------------------------- simple

  setText(k: 'welcome_en' | 'welcome_ar' | 'working_hours_en' | 'working_hours_ar', v: string): void { this.edit(f => { f[k] = v; }); }
  setFlag(k: 'enabled' | 'intent_ai' | 'medical_enabled', v: boolean): void { this.edit(f => { f[k] = v; }); }
  setModule(v: string): void { this.edit(f => { f.medical_module = v; }); }
  toggleLanguage(l: 'ar' | 'en', on: boolean): void {
    this.edit(f => { f.languages = (['ar', 'en'] as const).filter(x => x === l ? on : f.languages.includes(x)); });
  }
  setKeywords(lang: 'en' | 'ar', v: string[]): void { this.edit(f => { if (lang === 'en') f.kw_en = v; else f.kw_ar = v; }); }

  moduleName(m: string): string {
    const t = this.i18n.translate('hd.as.module.' + m);
    return t === 'hd.as.module.' + m ? m.replace(/_/g, ' ') : t;
  }

  // ----------------------------------------------------------------- reset

  /** A part differs from the default (so "Reset" has something to do). */
  isCustom(g: Group): boolean {
    const d = this.data(); const f = this.form();
    if (!d || !f) return false;
    const now = toBody(f); const def = toBody(toForm(d.defaults, d.options_catalog));
    return GROUP_KEYS[g].some(k => !sameJson(now[k], def[k]));
  }

  reset(g: Group): void {
    const d = this.data();
    if (!d) return;
    const def = toForm(d.defaults, d.options_catalog);
    this.edit(f => {
      switch (g) {
        case 'enabled': f.enabled = def.enabled; break;
        case 'welcome': f.welcome_en = def.welcome_en; f.welcome_ar = def.welcome_ar; break;
        case 'options': f.order = def.order; f.on = def.on; f.labels = def.labels; break;
        case 'intake': f.intake = def.intake; break;
        case 'working_hours': f.working_hours_en = def.working_hours_en; f.working_hours_ar = def.working_hours_ar; break;
        case 'languages': f.languages = def.languages; break;
        case 'intent_ai': f.intent_ai = def.intent_ai; break;
        case 'medical_ai': f.medical_enabled = def.medical_enabled; f.medical_module = def.medical_module; break;
        case 'handover_keywords': f.kw_en = def.kw_en; f.kw_ar = def.kw_ar; break;
      }
    });
  }

  // ------------------------------------------------------------------ save

  discard(): void {
    const d = this.data();
    if (d) { this.form.set(toForm(d.config, d.options_catalog)); this.errors.set({}); }
  }

  save(): void {
    if (this.saving() || !this.dirty()) return;
    const errs = validate(this.form()!);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    this.saving.set(true);
    this.svc.updateAssistant(this.specialtyId(), this.changes()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => {
        this.saving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.fail(e);
      }
    });
  }

  err(key: string): string | null {
    const e = this.errors();
    if (e[key]) return e[key];
    const hit = Object.keys(e).find(k => k.startsWith(key + '.'));
    return hit ? e[hit] : null;
  }

  // --------------------------------------------------------------- preview

  /** The welcome as the patient reads it, with sample values in the placeholders. */
  previewWelcome(): string | null {
    const f = this.form();
    if (!f) return null;
    const lang = this.shownLang();
    const raw = (lang === 'ar' ? f.welcome_ar : f.welcome_en).trim();
    if (!raw) return null;
    const team = this.teamName() || (lang === 'ar' ? 'فريق التخصص' : 'the specialty team');
    return raw.replace(/:name/g, lang === 'ar' ? 'منى' : 'Mona').replace(/:team/g, team);
  }

  previewChips(): string[] {
    const f = this.form();
    return f ? f.order.filter(k => f.on.includes(k)).map(k => this.chipText(k, this.shownLang())) : [];
  }
}

// ------------------------------------------------------------------ helpers

function toForm(c: HdAssistantConfig, catalog: HdBilingual[]): AForm {
  const opts = c.options ?? [];
  const order = [...opts, ...catalog.map(o => o.key).filter(k => !opts.includes(k))];
  const labels: AForm['labels'] = {};
  const raw = Array.isArray(c.option_labels) ? {} : (c.option_labels ?? {});
  for (const [k, v] of Object.entries(raw)) labels[k] = { en: v?.en ?? '', ar: v?.ar ?? '' };
  return {
    enabled: !!c.enabled,
    welcome_en: c.welcome_en ?? '',
    welcome_ar: c.welcome_ar ?? '',
    order,
    on: [...opts],
    labels,
    intake: (c.intake_questions ?? []).map(q => ({
      key: q.key, label_en: q.label_en ?? '', label_ar: q.label_ar ?? '', type: q.type,
      options: (q.options ?? []).map(o => ({ key: o.key, label_en: o.label_en ?? '', label_ar: o.label_ar ?? '' }))
    })),
    working_hours_en: c.working_hours_en ?? '',
    working_hours_ar: c.working_hours_ar ?? '',
    languages: (['ar', 'en'] as const).filter(l => (c.languages ?? []).includes(l)),
    intent_ai: !!c.intent_ai,
    medical_enabled: !!c.medical_ai?.enabled,
    medical_module: c.medical_ai?.module ?? '',
    kw_en: [...(c.handover_keywords?.en ?? [])],
    kw_ar: [...(c.handover_keywords?.ar ?? [])]
  };
}

const orNull = (v: string) => v.trim() === '' ? null : v.trim();

function toBody(f: AForm): Body {
  const option_labels: Record<string, { en: string | null; ar: string | null }> = {};
  for (const [k, v] of Object.entries(f.labels)) {
    const en = orNull(v.en ?? ''), ar = orNull(v.ar ?? '');
    if (en || ar) option_labels[k] = { en, ar };
  }
  return {
    enabled: f.enabled,
    welcome_en: orNull(f.welcome_en),
    welcome_ar: orNull(f.welcome_ar),
    options: f.order.filter(k => f.on.includes(k)),
    option_labels,
    intake_questions: f.intake.map(q => {
      const out: HdIntakeQuestion = { key: q.key.trim(), label_en: q.label_en.trim(), label_ar: q.label_ar.trim(), type: q.type };
      if (q.type === 'choice') out.options = (q.options ?? []).map(o => ({ key: o.key.trim(), label_en: o.label_en.trim(), label_ar: o.label_ar.trim() }));
      return out;
    }),
    working_hours_en: orNull(f.working_hours_en),
    working_hours_ar: orNull(f.working_hours_ar),
    languages: f.languages as ('ar' | 'en')[],
    intent_ai: f.intent_ai,
    medical_ai: { enabled: f.medical_enabled, module: f.medical_module || null },
    handover_keywords: { en: f.kw_en, ar: f.kw_ar }
  };
}

function validate(f: AForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.on.length) e['options'] = 'hd.as.err.one_option';
  if (!f.languages.length) e['languages'] = 'hd.as.err.one_language';
  if (f.medical_enabled && !f.medical_module) e['medical_ai.module'] = 'hd.as.err.module';
  if (f.intake.length > 15) e['intake_questions'] = 'hd.as.err.max_questions';
  const keys = new Set<string>();
  f.intake.forEach((q, i) => {
    const k = q.key.trim();
    if (!OPTION_KEY.test(k) || k.length > 40) e[`intake_questions.${i}.key`] = 'hd.err.option_key';
    else if (keys.has(k)) e[`intake_questions.${i}.key`] = 'hd.err.duplicate_key';
    keys.add(k);
    if (!q.label_en.trim()) e[`intake_questions.${i}.label_en`] = 'hd.err.required';
    if (!q.label_ar.trim()) e[`intake_questions.${i}.label_ar`] = 'hd.err.required';
    if (q.type === 'choice') {
      const opts = q.options ?? [];
      if (!opts.length || opts.length > 12) e[`intake_questions.${i}.options`] = 'hd.as.err.choices';
      const ok = new Set<string>();
      opts.forEach((o, j) => {
        const ck = o.key.trim();
        if (!OPTION_KEY.test(ck) || ck.length > 40) e[`intake_questions.${i}.options.${j}.key`] = 'hd.err.option_key';
        else if (ok.has(ck)) e[`intake_questions.${i}.options.${j}.key`] = 'hd.err.duplicate_key';
        ok.add(ck);
        if (!o.label_en.trim() || !o.label_ar.trim()) e[`intake_questions.${i}.options.${j}.label`] = 'hd.as.err.choice_labels';
      });
    }
  });
  return e;
}
