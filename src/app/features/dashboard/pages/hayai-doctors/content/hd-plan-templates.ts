import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import {
  HD_PLAN_CATEGORIES,
  HdDefaultTask,
  HdPlanContent,
  HdPlanTemplate,
  HdPlanTemplateBody,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, OPTION_KEY, fieldErr, intOrNull, sameJson, textOrNull } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';
const MEASURE_FREQ = ['daily', 'weekly', 'monthly', 'once', 'as_needed'];
const FOLLOW_TYPES = ['chat', 'online', 'clinic'];
const MSG_KINDS = ['daily', 'weekly', 'plan_start', 'plan_end'];

interface TaskF { key: string; title: string; description: string; frequency: 'daily' | 'weekly'; weekdays: number[]; time_of_day: string; reminder: boolean; }
interface CForm {
  title: string; source: string; source_ref: string; care_specialty_id: string; category: string; language: string;
  description: string; duration_days: string; plan_type: string;
  goals: string[];
  instructions: string;
  tasks: TaskF[];
  measurements: { key: string; name: string; unit: string; frequency: string; target: string }[];
  follow_up: { after_days: string; type: string; note: string }[];
  scheduled_messages: { kind: string; body: string; time_of_day: string; weekdays: number[]; offset_minutes: string }[];
  sections: { title: string; body: string }[];
}

/**
 * Part C: plans the HAYAI medical team writes for the doctors' plan library.
 * A template carries no dates. Any edit sends it back to draft (doctors stop
 * seeing it until it is approved again); archived is final.
 */
@Component({
  selector: 'app-hd-plan-templates',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-plan-templates.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPlanTemplatesPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly categories = HD_PLAN_CATEGORIES;
  readonly measureFreq = MEASURE_FREQ;
  readonly followTypes = FOLLOW_TYPES;
  readonly msgKinds = MSG_KINDS;
  readonly isoDays = [1, 2, 3, 4, 5, 6, 7];
  readonly perPage = 20;

  tab = signal<Tab>('draft');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdPlanTemplate[]>([]);
  total = signal(0);
  page = signal(1);
  fSpecialty = signal('');
  fCategory = signal('');

  editing = signal<HdPlanTemplate | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<CForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);

  readonly readOnly = computed(() => {
    const e = this.editing();
    return !this.canManage() || (e !== 'new' && e?.approval_status === 'archived');
  });

  readonly changes = computed<HdPlanTemplateBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdPlanTemplateBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdPlanTemplateBody;
  });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'draft');
    this.fSpecialty.set(qp.get('care_specialty_id') || '');
    this.fCategory.set(qp.get('category') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.planTemplates({
      approval_status: this.tab() === 'all' ? null : this.tab(), care_specialty_id: this.fSpecialty() || null,
      category: this.fCategory() || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { tab: this.tab() === 'draft' ? null : this.tab(), care_specialty_id: this.fSpecialty() || null, category: this.fCategory() || null, page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); }
  setFilter(k: 'fSpecialty' | 'fCategory', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  catName(c: string | null, label?: string | null): string {
    if (!c) return '—';
    const k = 'hd.pt.cat.' + c;
    const t = this.i18n.translate(k);
    return t === k ? (label || c) : t;
  }

  // ------------------------------------------------------------ actions

  async approve(t: HdPlanTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pt.approve_title', text: 'hd.pt.approve_text', confirmText: 'common.approve', params: { title: t.title } });
    if (!ok) return;
    this.svc.approvePlanTemplate(t.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.pt.done.approved'); this.close(); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  async archive(t: HdPlanTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pt.archive_title', text: 'hd.pt.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { title: t.title } });
    if (!ok) return;
    this.svc.archivePlanTemplate(t.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.pt.done.archived'); this.close(); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  // ------------------------------------------------------------ editor

  /** List rows come without `content`; the editor reads the full template. */
  open(t: HdPlanTemplate | 'new'): void {
    this.errors.set({});
    if (t === 'new') { this.editing.set('new'); this.form.set(emptyForm(this.fSpecialty())); return; }
    this.editing.set(t);
    this.form.set(null);
    this.editLoading.set(true);
    this.svc.planTemplate(t.id).subscribe({
      next: full => { this.editLoading.set(false); this.editing.set(full); this.form.set(toForm(full)); },
      error: e => { this.editLoading.set(false); this.editing.set(null); this.fail(e); }
    });
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  edit(mut: (f: CForm) => void): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    const next: CForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: 'title' | 'source' | 'source_ref' | 'care_specialty_id' | 'category' | 'language' | 'description' | 'duration_days' | 'plan_type' | 'instructions', v: string): void {
    this.edit(f => { f[k] = v; });
  }
  /** Generic list editing for the content blocks. */
  add(list: 'goals' | 'tasks' | 'measurements' | 'follow_up' | 'scheduled_messages' | 'sections'): void {
    const blank: Record<string, unknown> = {
      goals: '',
      tasks: { key: '', title: '', description: '', frequency: 'daily', weekdays: [], time_of_day: '', reminder: true },
      measurements: { key: '', name: '', unit: '', frequency: 'weekly', target: '' },
      follow_up: { after_days: '', type: 'chat', note: '' },
      scheduled_messages: { kind: 'daily', body: '', time_of_day: '', weekdays: [], offset_minutes: '' },
      sections: { title: '', body: '' }
    };
    this.edit(f => { (f[list] as unknown[]).push(blank[list]); });
  }
  removeAt(list: 'goals' | 'tasks' | 'measurements' | 'follow_up' | 'scheduled_messages' | 'sections', i: number): void {
    this.edit(f => { (f[list] as unknown[]).splice(i, 1); });
  }
  setGoal(i: number, v: string): void { this.edit(f => { f.goals[i] = v; }); }
  setAt(list: 'tasks' | 'measurements' | 'follow_up' | 'scheduled_messages' | 'sections', i: number, k: string, v: string | boolean): void {
    this.edit(f => { ((f[list] as unknown[])[i] as Record<string, unknown>)[k] = v; });
  }
  toggleDayAt(list: 'tasks' | 'scheduled_messages', i: number, d: number, on: boolean): void {
    this.edit(f => {
      const row = (f[list] as { weekdays: number[] }[])[i];
      row.weekdays = on ? [...new Set([...row.weekdays, d])].sort() : row.weekdays.filter(x => x !== d);
    });
  }

  err(key: string): string | null { return fieldErr(this.errors(), key); }

  async save(): Promise<void> {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || this.readOnly()) return;
    const errs = validate(f, e === 'new');
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    if (e !== 'new' && e.approval_status === 'approved') {
      const ok = await this.dialog.confirm({ title: 'hd.pt.redraft_title', text: 'hd.pt.redraft_text', confirmText: 'common.save' });
      if (!ok) return;
    }
    this.saving.set(true);
    const call = e === 'new' ? this.svc.createPlanTemplate(body) : this.svc.updatePlanTemplate(e.id, body);
    call.subscribe({
      next: saved => {
        this.saving.set(false);
        this.dialog.toast('success', 'hd.saved');
        // The server drops what a template cannot carry: draw what it kept.
        if (saved?.id) { this.editing.set(saved); this.form.set(toForm(saved)); }
        else this.close();
        this.load();
      },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        this.fail(err);
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

function emptyForm(specialty: string): CForm {
  return {
    title: '', source: '', source_ref: '', care_specialty_id: specialty, category: '', language: '', description: '', duration_days: '', plan_type: 'general',
    goals: [], instructions: '', tasks: [], measurements: [], follow_up: [], scheduled_messages: [], sections: []
  };
}

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);

function toForm(t: HdPlanTemplate): CForm {
  const c: HdPlanContent = t.content ?? {};
  return {
    title: t.title ?? '', source: t.source ?? '', source_ref: t.source_ref ?? '', care_specialty_id: s(t.care_specialty_id),
    category: t.category ?? '', language: t.language ?? '', description: t.description ?? '', duration_days: s(t.duration_days), plan_type: t.plan_type || 'general',
    goals: [...(c.goals ?? [])],
    instructions: c.instructions ?? '',
    tasks: (c.tasks ?? []).map(x => ({ key: x.key ?? '', title: x.title ?? '', description: x.description ?? '', frequency: x.frequency === 'weekly' ? 'weekly' : 'daily', weekdays: [...(x.weekdays ?? [])], time_of_day: (x.time_of_day ?? '').slice(0, 5), reminder: x.reminder !== false })),
    measurements: (c.measurements ?? []).map(x => ({ key: x.key ?? '', name: x.name ?? '', unit: x.unit ?? '', frequency: x.frequency ?? 'weekly', target: s(x.target) })),
    follow_up: (c.follow_up ?? []).map(x => ({ after_days: s(x.after_days), type: x.type ?? 'chat', note: x.note ?? '' })),
    scheduled_messages: (c.scheduled_messages ?? []).map(x => ({ kind: x.kind, body: x.body ?? '', time_of_day: (x.time_of_day ?? '').slice(0, 5), weekdays: [...(x.weekdays ?? [])], offset_minutes: s(x.offset_minutes) })),
    sections: (c.sections ?? []).map(x => ({ title: x.title ?? '', body: x.body ?? '' }))
  };
}

function toBody(f: CForm): HdPlanTemplateBody {
  const content: HdPlanContent = {
    goals: f.goals.map(g => g.trim()).filter(Boolean),
    instructions: textOrNull(f.instructions),
    tasks: f.tasks.map(t => {
      const o: HdDefaultTask = { title: t.title.trim(), frequency: t.frequency, reminder: t.reminder };
      if (t.key.trim()) o.key = t.key.trim();
      if (t.description.trim()) o.description = t.description.trim();
      if (t.frequency === 'weekly') o.weekdays = [...t.weekdays];
      if (t.time_of_day) o.time_of_day = t.time_of_day;
      return o;
    }),
    measurements: f.measurements.map(m => {
      const o: { key?: string; name: string; unit?: string; frequency: string; target?: string } = { name: m.name.trim(), frequency: m.frequency };
      if (m.key.trim()) o.key = m.key.trim();
      if (m.unit.trim()) o.unit = m.unit.trim();
      if (m.target.trim()) o.target = m.target.trim();
      return o;
    }),
    follow_up: f.follow_up.map(x => {
      const o: { after_days: number; type: string; note?: string } = { after_days: intOrNull(x.after_days) as number, type: x.type };
      if (x.note.trim()) o.note = x.note.trim();
      return o;
    }),
    scheduled_messages: f.scheduled_messages.map(x => {
      const o: { kind: string; body: string; time_of_day?: string; weekdays?: number[]; offset_minutes?: number } = { kind: x.kind, body: x.body.trim() };
      if ((x.kind === 'daily' || x.kind === 'weekly') && x.time_of_day) o.time_of_day = x.time_of_day;
      if (x.kind === 'weekly') o.weekdays = [...x.weekdays];
      const off = intOrNull(x.offset_minutes);
      if (off !== null && !isNaN(off)) o.offset_minutes = off;
      return o;
    }),
    sections: f.sections.map(x => ({ title: x.title.trim(), body: x.body.trim() }))
  };
  return {
    title: f.title.trim(),
    source: f.source.trim(),
    source_ref: textOrNull(f.source_ref),
    care_specialty_id: f.care_specialty_id ? Number(f.care_specialty_id) : null,
    category: f.category || null,
    language: (f.language || null) as 'en' | 'ar' | null,
    description: textOrNull(f.description),
    duration_days: intOrNull(f.duration_days),
    plan_type: f.plan_type || 'general',
    content
  };
}

function validate(f: CForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.title.trim()) e['title'] = 'hd.err.required';
  if (!f.source.trim()) e['source'] = 'hd.pt.err.source';
  const d = intOrNull(f.duration_days);
  if (d !== null && (isNaN(d) || d < 1 || d > 730)) e['duration_days'] = 'hd.pk.err.duration';
  if (f.goals.length > 20) e['content.goals'] = 'hd.pt.err.goals';
  f.tasks.forEach((t, i) => {
    if (!t.title.trim()) e[`content.tasks.${i}.title`] = 'hd.err.required';
    if (t.key.trim() && !OPTION_KEY.test(t.key.trim())) e[`content.tasks.${i}.key`] = 'hd.err.option_key';
    if (t.frequency === 'weekly' && !t.weekdays.length) e[`content.tasks.${i}.weekdays`] = 'hd.tpl.err.weekdays';
  });
  f.measurements.forEach((m, i) => { if (!m.name.trim()) e[`content.measurements.${i}.name`] = 'hd.err.required'; });
  f.follow_up.forEach((x, i) => {
    const n = intOrNull(x.after_days);
    if (n === null || isNaN(n) || n < 1 || n > 730) e[`content.follow_up.${i}.after_days`] = 'hd.pt.err.after_days';
  });
  f.scheduled_messages.forEach((x, i) => {
    if (!x.body.trim()) e[`content.scheduled_messages.${i}.body`] = 'hd.err.required';
    if ((x.kind === 'daily' || x.kind === 'weekly') && !x.time_of_day) e[`content.scheduled_messages.${i}.time_of_day`] = 'hd.err.required';
    if (x.kind === 'weekly' && !x.weekdays.length) e[`content.scheduled_messages.${i}.weekdays`] = 'hd.tpl.err.weekdays';
  });
  f.sections.forEach((x, i) => { if (!x.title.trim() || !x.body.trim()) e[`content.sections.${i}`] = 'hd.pt.err.section'; });
  if (isNew && !f.goals.length && !f.instructions.trim() && !f.tasks.length && !f.sections.length) e['content'] = 'hd.pt.err.content';
  return e;
}
