import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HD_BUTTON_KEYS,
  HD_LIVE_EVENTS,
  HD_RULE_ACTIONS,
  HD_RULE_STATUSES,
  HD_TASK_TYPES,
  HdRule,
  HdRuleBody,
  HdRuleButton,
  HdRuleCatalog,
  HdRuleRun,
  hdErrorCode,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { DOT_KEY, HdPage, intOrNull, sameJson } from '../hd-shared';

/** The patient-app actions a button may carry, in both languages (the option names match the assistant catalog). */
const BUTTON_LABELS: Record<string, [string, string]> = {
  difficulty_reason: ['Tell us what was hard', 'أخبرنا بالصعوبة'],
  complete_data: ['Complete my data', 'استكمال بياناتي'],
  send_documents: ['Send documents', 'إرسال مستندات'],
  talk_to_assistant: ['Talk to the assistant', 'التحدث مع المساعد'],
  request_plan: ['Request a free plan', 'طلب خطة مجانية'],
  contact_doctor: ['Contact the doctor', 'التواصل مع الطبيب'],
  book_appointment: ['Book an appointment', 'حجز موعد'],
  follow_previous: ['Follow up a previous request', 'متابعة طلب سابق'],
  send_meal_photo: ['Send a meal photo', 'إرسال صورة وجبة'],
  request_plan_change: ['Request a plan modification', 'طلب تعديل الخطة'],
  review_progress: ['Review my progress', 'مراجعة تقدمي'],
  prices: ['Follow-up prices', 'معرفة أسعار المتابعة'],
  contact_support: ['Contact customer service', 'التواصل مع خدمة العملاء'],
  other_question: ['Write another question', 'كتابة سؤال آخر']
};

interface RForm {
  key: string;
  event: string;
  action: string;
  care_specialty_id: string;
  delay_minutes: string;
  statuses: string[];
  days: string;
  message_en: string;
  message_ar: string;
  task_type: string;
  buttons: HdRuleButton[];
  is_active: boolean;
  sort_order: string;
}

/**
 * Part D: follow-up rules ("when this happens, after this long, do that") and
 * what each one did. Only some events fire today; the rest are saved and wait
 * for later phases, and the picker says so.
 */
@Component({
  selector: 'app-hd-rules',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-rules.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdRulesPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly actions = HD_RULE_ACTIONS;
  readonly taskTypes = HD_TASK_TYPES;
  readonly statuses = HD_RULE_STATUSES;
  readonly buttonKeys = HD_BUTTON_KEYS;
  readonly runStatuses = ['pending', 'running', 'done', 'skipped', 'failed'];
  readonly perPage = 20;

  catalog = signal<HdRuleCatalog>({ events: [], actions: [] });
  loading = signal(true);
  failed = signal(false);
  items = signal<HdRule[]>([]);
  total = signal(0);
  page = signal(1);
  event = signal('');
  specialtyId = signal('');
  active = signal('');
  busyId = signal<number | null>(null);

  editing = signal<HdRule | 'new' | null>(null);
  form = signal<RForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);

  // ---- runs drawer
  runsOf = signal<HdRule | null>(null);
  runs = signal<HdRuleRun[]>([]);
  runsTotal = signal(0);
  runsPage = signal(1);
  runsStatus = signal('');
  runsLoading = signal(false);
  runsFailed = signal(false);

  readonly changes = computed<HdRuleBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdRuleBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdRuleBody;
  });

  /** The catalog's events, or the contract's eleven when the catalog did not load. */
  readonly events = computed(() => this.catalog().events.length ? this.catalog().events.map(e => e.key) : [
    'plan_received_not_opened', 'plan_opened_not_accepted', 'plan_accepted', 'meal_logged', 'no_meal_log',
    'plan_modification_requested', 'lab_result_uploaded', 'appointment_near', 'package_ended', 'doctor_no_reply', 'sharing_revoked'
  ]);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.event.set(qp.get('event') || '');
    this.specialtyId.set(qp.get('care_specialty_id') || '');
    this.active.set(qp.get('is_active') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.svc.ruleCatalog().subscribe({ next: c => this.catalog.set(c ?? { events: [], actions: [] }), error: () => this.svc.resetRuleCatalog() });
    this.loadSpecs();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.rules({
      event: this.event() || null, care_specialty_id: this.specialtyId() || null, is_active: this.active() || null,
      page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { event: this.event() || null, care_specialty_id: this.specialtyId() || null, is_active: this.active() || null, page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setFilter(k: 'event' | 'specialtyId' | 'active', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  /** Our own wording in both languages; the server's label (English) for anything new. */
  eventName(key: string, apiLabel?: string | null): string {
    const t = this.i18n.translate('hd.rule.ev.' + key);
    return t === 'hd.rule.ev.' + key ? (apiLabel || this.catalog().events.find(e => e.key === key)?.label || key) : t;
  }
  actionName(key: string, apiLabel?: string | null): string {
    const t = this.i18n.translate('hd.rule.ac.' + key);
    return t === 'hd.rule.ac.' + key ? (apiLabel || this.catalog().actions.find(e => e.key === key)?.label || key) : t;
  }
  isLive(event: string): boolean { return HD_LIVE_EVENTS.includes(event); }

  buttonName(key: string): string {
    const l = BUTTON_LABELS[key];
    return l ? (this.i18n.lang() === 'ar' ? l[1] : l[0]) : key;
  }

  // ------------------------------------------------------------ on / off

  toggle(r: HdRule, box: HTMLInputElement): void {
    if (!this.canManage()) { box.checked = r.is_active; return; }
    this.setActiveRemote(r, box.checked, () => { box.checked = r.is_active; });
  }

  private setActiveRemote(r: HdRule, on: boolean, revert?: () => void): void {
    this.busyId.set(r.id);
    this.svc.updateRule(r.id, { is_active: on }).subscribe({
      next: row => { this.busyId.set(null); this.items.update(l => l.map(x => x.id === r.id ? { ...x, ...row, is_active: row?.is_active ?? on } : x)); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.busyId.set(null); revert?.(); this.fail(e); }
    });
  }

  async remove(r: HdRule): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.rule.delete_title', text: 'hd.rule.delete_text', danger: true, confirmText: 'common.delete', params: { key: r.key } });
    if (!ok) return;
    this.svc.deleteRule(r.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.deleted'); this.load(); },
      error: async e => {
        if (hdErrorCode(e) === 'RULE_HAS_RUNS') {
          if (!r.is_active) { this.dialog.error('hd.rule.has_runs_title', 'hd.rule.has_runs_off'); return; }
          const off = await this.dialog.confirm({ title: 'hd.rule.has_runs_title', text: 'hd.rule.has_runs_text', confirmText: 'hd.rule.switch_off' });
          if (off) this.setActiveRemote(r, false);
          return;
        }
        this.fail(e);
      }
    });
  }

  // ---------------------------------------------------------------- editor

  open(r: HdRule | 'new'): void {
    this.editing.set(r);
    this.form.set(r === 'new' ? emptyForm(this.specialtyId()) : toForm(r));
    this.errors.set({});
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  edit(mut: (f: RForm) => void): void {
    const f = this.form();
    if (!f) return;
    const next: RForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: 'key' | 'event' | 'action' | 'care_specialty_id' | 'delay_minutes' | 'days' | 'message_en' | 'message_ar' | 'task_type' | 'sort_order', v: string): void {
    this.edit(f => { f[k] = v; });
  }
  setActive(v: boolean): void { this.edit(f => { f.is_active = v; }); }
  toggleStatus(s: string, on: boolean): void { this.edit(f => { f.statuses = on ? [...new Set([...f.statuses, s])] : f.statuses.filter(x => x !== s); }); }
  addButton(): void { this.edit(f => { f.buttons.push({ key: '', label_en: '', label_ar: '' }); }); }
  removeButton(i: number): void { this.edit(f => { f.buttons.splice(i, 1); }); }
  setButton(i: number, k: 'key' | 'label_en' | 'label_ar', v: string): void {
    this.edit(f => {
      f.buttons[i][k] = v;
      // Picking an action fills empty labels with its usual wording.
      const l = BUTTON_LABELS[v];
      if (k === 'key' && l && !f.buttons[i].label_en && !f.buttons[i].label_ar) [f.buttons[i].label_en, f.buttons[i].label_ar] = l;
    });
  }

  save(): void {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving()) return;
    const errs = validate(f);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    this.saving.set(true);
    const call = e === 'new' ? this.svc.createRule(body) : this.svc.updateRule(e.id, body);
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

  // ------------------------------------------------------------------ runs

  openRuns(r: HdRule): void {
    this.runsOf.set(r);
    this.runsPage.set(1);
    this.runsStatus.set('');
    this.loadRuns();
  }
  closeRuns(): void { this.runsOf.set(null); }
  setRunsStatus(v: string): void { this.runsStatus.set(v); this.runsPage.set(1); this.loadRuns(); }
  runsGoTo(p: number): void { this.runsPage.set(p); this.loadRuns(); }

  loadRuns(): void {
    const r = this.runsOf();
    if (!r) return;
    this.runsLoading.set(true);
    this.runsFailed.set(false);
    this.svc.ruleRuns(r.id, { status: this.runsStatus() || null, page: this.runsPage(), per_page: 20 }).subscribe({
      next: res => { this.runs.set(res.items); this.runsTotal.set(res.pagination.total); this.runsLoading.set(false); },
      error: () => { this.runs.set([]); this.runsTotal.set(0); this.runsFailed.set(true); this.runsLoading.set(false); }
    });
  }

  resultText(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'string') {
      // Known results get a sentence (P2: `no_grant` = skipped, no consent).
      const k = 'hd.rule.res.' + v;
      const t = this.i18n.translate(k);
      return t === k ? v : t;
    }
    return JSON.stringify(v);
  }
}

// ------------------------------------------------------------------ helpers

function emptyForm(specialtyId: string): RForm {
  return {
    key: '', event: 'lab_result_uploaded', action: 'doctor_task', care_specialty_id: specialtyId, delay_minutes: '0',
    statuses: [], days: '', message_en: '', message_ar: '', task_type: 'lab_result', buttons: [], is_active: true, sort_order: '0'
  };
}

function toForm(r: HdRule): RForm {
  return {
    key: r.key, event: r.event, action: r.action, care_specialty_id: r.care_specialty_id === null ? '' : String(r.care_specialty_id),
    delay_minutes: String(r.delay_minutes ?? 0), statuses: [...(r.conditions?.statuses ?? [])], days: r.conditions?.days ? String(r.conditions.days) : '',
    message_en: r.message_en ?? '', message_ar: r.message_ar ?? '', task_type: r.options?.task_type ?? '',
    buttons: (r.options?.buttons ?? []).map(b => ({ key: b.key, label_en: b.label_en ?? '', label_ar: b.label_ar ?? '', ...(b.data ? { data: b.data } : {}) })),
    is_active: !!r.is_active, sort_order: String(r.sort_order ?? 0)
  };
}

const orNull = (v: string) => v.trim() === '' ? null : v.trim();

function toBody(f: RForm): HdRuleBody {
  const days = intOrNull(f.days);
  const conditions = f.statuses.length || days ? { statuses: [...f.statuses], ...(days ? { days } : {}) } : null;
  const buttons = f.buttons.map(b => ({ key: b.key, label_en: b.label_en.trim(), label_ar: b.label_ar.trim(), ...(b.data ? { data: b.data } : {}) }));
  const task = f.action === 'doctor_task' && f.task_type ? f.task_type : null;
  const options = task || buttons.length ? { ...(task ? { task_type: task } : {}), ...(buttons.length ? { buttons } : {}) } : null;
  return {
    key: f.key.trim(),
    event: f.event,
    action: f.action,
    care_specialty_id: f.care_specialty_id ? Number(f.care_specialty_id) : null,
    delay_minutes: intOrNull(f.delay_minutes) ?? 0,
    conditions,
    message_en: orNull(f.message_en),
    message_ar: orNull(f.message_ar),
    options,
    is_active: f.is_active,
    sort_order: intOrNull(f.sort_order) ?? 0
  };
}

function validate(f: RForm): Record<string, string> {
  const e: Record<string, string> = {};
  const k = f.key.trim();
  if (!k) e['key'] = 'hd.err.required';
  else if (!DOT_KEY.test(k) || k.length > 64) e['key'] = 'hd.err.dot_key';
  const d = intOrNull(f.delay_minutes);
  if (d === null || isNaN(d) || d < 0 || d > 43200) e['delay_minutes'] = 'hd.rule.err.delay';
  if (f.days.trim()) {
    const n = intOrNull(f.days);
    if (n === null || isNaN(n) || n < 1 || n > 60) e['conditions.days'] = 'hd.rule.err.days';
  }
  if (f.action === 'assistant_message') {
    if (!f.message_en.trim()) e['message_en'] = 'hd.rule.err.message';
    if (!f.message_ar.trim()) e['message_ar'] = 'hd.rule.err.message';
  }
  if (f.action === 'doctor_task' && !f.task_type) e['options.task_type'] = 'hd.err.required';
  if (f.buttons.length > 8) e['options.buttons'] = 'hd.tpl.err.max_options';
  const seen = new Set<string>();
  f.buttons.forEach((b, i) => {
    if (!b.key) e[`options.buttons.${i}.key`] = 'hd.err.required';
    else if (seen.has(b.key)) e[`options.buttons.${i}.key`] = 'hd.err.duplicate_key';
    seen.add(b.key);
    if (!b.label_en.trim() || !b.label_ar.trim()) e[`options.buttons.${i}.label`] = 'hd.as.err.choice_labels';
  });
  const so = intOrNull(f.sort_order);
  if (so !== null && (isNaN(so) || so < 0 || so > 10000)) e['sort_order'] = 'hd.err.range_0_10000';
  return e;
}
