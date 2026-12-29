import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { AuthService } from '../../../../../core/services/auth.service';
import {
  HD_REPORT_TYPES,
  HD_SECTION_TYPES,
  HdReportSection,
  HdReportTemplate,
  HdReportTemplateBody,
  hdErrorCode,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, sameJson } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';

interface SForm { key: string; title_en: string; title_ar: string; type: string; required: boolean; columns: string }
interface RForm {
  key: string; care_specialty_id: string; report_type: string;
  title_en: string; title_ar: string; description_en: string; description_ar: string;
  source: string; source_ref: string; sections: SForm[];
}

const KEY_RE = /^[a-z0-9][a-z0-9_.]{2,63}$/;
const SECTION_KEY_RE = /^[a-z0-9_]+$/;
const MAX_SECTIONS = 30;

/**
 * P3 B: the structures doctors write reports from. HAYAI's own content, so
 * it is shown in full. Approval is clinical and needs a second admin: whoever
 * created or edited a version may not approve it, super admins included.
 * Editing an approved version opens a new draft version (new id); the
 * approved one stays in use until that draft is approved.
 */
@Component({
  selector: 'app-hd-report-templates',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-report-templates.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdReportTemplatesPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly reportTypes = HD_REPORT_TYPES;
  readonly sectionTypes = HD_SECTION_TYPES;
  readonly perPage = 20;
  readonly maxSections = MAX_SECTIONS;

  tab = signal<Tab>('draft');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdReportTemplate[]>([]);
  total = signal(0);
  page = signal(1);
  q = signal('');
  fType = signal('');
  fSpec = signal('');

  editing = signal<HdReportTemplate | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<RForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  versions = signal<HdReportTemplate[]>([]);
  preview = signal(false);

  readonly myId = computed(() => this.auth.currentUser()?.id ?? null);

  readonly readOnly = computed(() => {
    const e = this.editing();
    if (!this.canManage()) return true;
    if (e === 'new' || e === null) return false;
    return e.approval_status === 'archived';
  });

  readonly changes = computed<HdReportTemplateBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdReportTemplateBody)[]) {
      if (k === 'key') continue; // fixed after create
      if (!sameJson(now[k], was[k])) out[k] = now[k];
    }
    return out as HdReportTemplateBody;
  });

  constructor() {
    super();
    this.loadSpecs();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'draft');
    this.q.set(qp.get('q') || '');
    this.fType.set(qp.get('report_type') || '');
    this.fSpec.set(qp.get('care_specialty_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.openId(open);
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.reportTemplates({
      status: this.tab() === 'all' ? null : this.tab(), q: this.q().trim() || null, report_type: this.fType() || null,
      care_specialty_id: this.fSpec() || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(open?: number | null): void {
    const e = this.editing();
    const openId = open !== undefined ? open : (e && e !== 'new' ? e.id : null);
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: {
        tab: this.tab() === 'draft' ? null : this.tab(), q: this.q().trim() || null, report_type: this.fType() || null,
        care_specialty_id: this.fSpec() || null, page: this.page() > 1 ? this.page() : null, open: openId || null
      }
    });
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); this.load(); }
  setFilter(k: 'q' | 'fType' | 'fSpec', v: string): void { this[k].set(v); this.page.set(1); this.sync(); this.load(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); this.load(); }

  // ------------------------------------------------------------ labels

  private tr(prefix: string, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (apiLabel || key) : t;
  }
  typeName(k: string | null | undefined, l?: string | null): string { return this.tr('hd.rt.type.', k, l); }
  sectionTypeName(k: string): string { return this.tr('hd.rt.st.', k); }
  title(r: HdReportTemplate): string { return this.pick(r, 'title') || r.key; }
  sectionTitle(s: SForm): string { return (this.i18n.lang() === 'ar' ? (s.title_ar || s.title_en) : (s.title_en || s.title_ar)) || s.key || '—'; }
  specLabel(r: HdReportTemplate): string { return r.care_specialty_id ? (r.specialty?.name ? this.specName(r.care_specialty_id) : '#' + r.care_specialty_id) : this.i18n.translate('hd.all_specialties'); }

  // ------------------------------------------------------- four eyes

  /** Pre-hide approve for anyone who wrote this version; the server still checks the full list. */
  wroteIt(r: HdReportTemplate): boolean {
    const me = this.myId();
    if (me === null) return false;
    return r.created_by === me || r.updated_by === me || (r.editor_user_ids ?? []).includes(me);
  }
  canApprove(r: HdReportTemplate): boolean { return this.canManage() && r.approval_status === 'draft' && !this.wroteIt(r); }
  approveBlocked(r: HdReportTemplate): boolean { return this.canManage() && r.approval_status === 'draft' && this.wroteIt(r); }

  // ------------------------------------------------------------ actions

  async approve(r: HdReportTemplate): Promise<void> {
    if (!this.canApprove(r)) return;
    const ok = await this.dialog.confirm({ title: 'hd.rt.approve_title', text: 'hd.rt.approve_text', confirmText: 'common.approve', params: { name: this.title(r), version: r.version, source: r.source || '—' } });
    if (!ok) return;
    this.svc.approveReportTemplate(r.id).subscribe({
      next: saved => {
        this.dialog.toast('success', 'hd.rt.done.approved');
        if (this.editing()) { this.adopt(saved); this.loadVersions(saved.id); }
        this.load();
      },
      error: async e => {
        const code = hdErrorCode(e);
        if (code === 'REPORT_TEMPLATE_SOURCE_REQUIRED') {
          const missing: string[] = (e as { error?: { missing?: string[] } })?.error?.missing ?? ['source', 'source_ref'];
          if (this.editing() === null) await this.openId(r.id);
          const errs: Record<string, string> = {};
          for (const m of missing) errs[m] = 'hd.rt.err.source_required';
          this.errors.set(errs);
          await this.fail(e);
          return;
        }
        await this.fail(e);
        this.load();
        if (this.editing()) this.reopen();
      }
    });
  }

  async archive(r: HdReportTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.rt.archive_title', text: 'hd.rt.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { name: this.title(r), version: r.version } });
    if (!ok) return;
    this.svc.archiveReportTemplate(r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.rt.done.archived'); if (this.editing()) { this.adopt(saved); this.loadVersions(saved.id); } this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  // ------------------------------------------------------------ editor

  async openId(id: number): Promise<void> {
    this.errors.set({});
    this.editing.set(null);
    this.form.set(null);
    this.versions.set([]);
    this.preview.set(false);
    this.editLoading.set(true);
    return new Promise(resolve => {
      this.svc.reportTemplate(id).subscribe({
        next: full => { this.editLoading.set(false); this.adopt(full); this.loadVersions(full.id); this.sync(full.id); resolve(); },
        error: e => { this.editLoading.set(false); this.fail(e); resolve(); }
      });
    });
  }
  open(r: HdReportTemplate | 'new'): void {
    this.errors.set({});
    this.preview.set(false);
    if (r === 'new') {
      this.editing.set('new');
      this.versions.set([]);
      this.form.set({
        key: '', care_specialty_id: '', report_type: 'general', title_en: '', title_ar: '', description_en: '', description_ar: '',
        source: '', source_ref: '', sections: [{ key: 'summary', title_en: 'Summary', title_ar: 'الملخص', type: 'text', required: true, columns: '' }]
      });
      return;
    }
    this.openId(r.id);
  }
  private loadVersions(id: number): void {
    this.svc.reportTemplateVersions(id).subscribe({ next: l => this.versions.set(l ?? []), error: () => this.versions.set([]) });
  }
  private adopt(r: HdReportTemplate): void { this.editing.set(r); this.form.set(toForm(r)); }
  private reopen(): void { const e = this.editing(); if (e && e !== 'new') this.openId(e.id); }
  close(): void { this.editing.set(null); this.form.set(null); this.errors.set({}); this.versions.set([]); this.sync(null); }

  set(k: Exclude<keyof RForm, 'sections'>, v: string): void {
    const f = this.form();
    if (f && !this.readOnly()) this.form.set({ ...f, [k]: v });
  }
  setSection(i: number, k: keyof SForm, v: string | boolean): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    this.form.set({ ...f, sections: f.sections.map((s, j) => j === i ? { ...s, [k]: v } : s) });
  }
  addSection(): void {
    const f = this.form();
    if (!f || this.readOnly() || f.sections.length >= MAX_SECTIONS) return;
    this.form.set({ ...f, sections: [...f.sections, { key: '', title_en: '', title_ar: '', type: 'text', required: false, columns: '' }] });
  }
  removeSection(i: number): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    this.form.set({ ...f, sections: f.sections.filter((_, j) => j !== i) });
  }
  moveSection(i: number, d: -1 | 1): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    const j = i + d;
    if (j < 0 || j >= f.sections.length) return;
    const l = [...f.sections];
    [l[i], l[j]] = [l[j], l[i]];
    this.form.set({ ...f, sections: l });
  }
  columns(s: SForm): string[] { return splitCols(s.columns); }
  err(k: string): string | null { return fieldErr(this.errors(), k); }

  async save(): Promise<void> {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || this.readOnly()) return;
    const errs = validate(f, e === 'new');
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    if (e !== 'new' && e.approval_status === 'approved') {
      const ok = await this.dialog.confirm({ title: 'hd.rt.version_title', text: 'hd.rt.version_text', confirmText: 'common.save', params: { version: e.version } });
      if (!ok) return;
    }
    this.saving.set(true);
    const done = (saved: HdReportTemplate, moved: boolean) => {
      this.saving.set(false);
      this.dialog.toast('success', moved ? 'hd.rt.done.version' : 'hd.saved');
      this.adopt(saved);
      this.loadVersions(saved.id);
      this.sync(saved.id);
      this.load();
    };
    const fail = async (err: unknown) => {
      this.saving.set(false);
      const fe = hdFieldErrors(err);
      if (fe) { this.errors.set(fe); return; }
      const code = hdErrorCode(err);
      if (code === 'REPORT_TEMPLATE_KEY_TAKEN') { this.errors.set({ key: 'hd.code.REPORT_TEMPLATE_KEY_TAKEN' }); return; }
      await this.fail(err);
      if (code === 'REPORT_TEMPLATE_ARCHIVED' || code === 'REPORT_TEMPLATE_DRAFT_EXISTS') { this.reopen(); this.load(); }
    };
    if (e === 'new') {
      this.svc.createReportTemplate(body).subscribe({ next: saved => done(saved, false), error: fail });
    } else {
      // Always the id from the response: an approved version answers 201 with its new draft.
      this.svc.updateReportTemplate(e.id, body).subscribe({ next: r => done(r.data, r.status === 201 || r.data.id !== e.id), error: fail });
    }
  }
}

// ------------------------------------------------------------------ helpers

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);
const textOrNull = (v: string) => v.trim() === '' ? null : v.trim();
function splitCols(v: string): string[] { return v.split(',').map(x => x.trim()).filter(Boolean); }

function toForm(r: HdReportTemplate): RForm {
  return {
    key: r.key, care_specialty_id: r.care_specialty_id ? String(r.care_specialty_id) : '', report_type: r.report_type,
    title_en: s(r.title_en), title_ar: s(r.title_ar), description_en: s(r.description_en), description_ar: s(r.description_ar),
    source: s(r.source), source_ref: s(r.source_ref),
    sections: (r.sections ?? []).map(x => ({ key: x.key, title_en: s(x.title_en), title_ar: s(x.title_ar), type: x.type, required: !!x.required, columns: (x.columns ?? []).join(', ') }))
  };
}

function toBody(f: RForm): HdReportTemplateBody {
  return {
    key: f.key.trim(), care_specialty_id: f.care_specialty_id ? Number(f.care_specialty_id) : null, report_type: f.report_type,
    title_en: f.title_en.trim(), title_ar: f.title_ar.trim(), description_en: textOrNull(f.description_en), description_ar: textOrNull(f.description_ar),
    source: textOrNull(f.source), source_ref: textOrNull(f.source_ref),
    sections: f.sections.map(x => {
      const out: HdReportSection = { key: x.key.trim(), title_en: x.title_en.trim(), title_ar: x.title_ar.trim(), type: x.type, required: x.required };
      if (x.type === 'table') out.columns = splitCols(x.columns);
      return out;
    })
  };
}

function validate(f: RForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (isNew && !KEY_RE.test(f.key.trim())) e['key'] = 'hd.rt.err.key';
  if (!f.report_type) e['report_type'] = 'hd.err.required';
  if (!f.title_en.trim()) e['title_en'] = 'hd.err.required'; else if (f.title_en.length > 200) e['title_en'] = 'hd.rt.err.long200';
  if (!f.title_ar.trim()) e['title_ar'] = 'hd.err.required'; else if (f.title_ar.length > 200) e['title_ar'] = 'hd.rt.err.long200';
  if (f.description_en.length > 1000) e['description_en'] = 'hd.rt.err.long1000';
  if (f.description_ar.length > 1000) e['description_ar'] = 'hd.rt.err.long1000';
  if (f.source.length > 255) e['source'] = 'hd.rt.err.long255';
  if (f.source_ref.length > 500) e['source_ref'] = 'hd.rt.err.long500';
  if (!f.sections.length) e['sections'] = 'hd.rt.err.sections';
  if (f.sections.length > MAX_SECTIONS) e['sections'] = 'hd.rt.err.sections';
  const seen = new Set<string>();
  f.sections.forEach((x, i) => {
    const k = x.key.trim();
    if (!SECTION_KEY_RE.test(k)) e[`sections.${i}.key`] = 'hd.rt.err.section_key';
    else if (seen.has(k)) e[`sections.${i}.key`] = 'hd.err.duplicate_key';
    seen.add(k);
    if (!x.title_en.trim()) e[`sections.${i}.title_en`] = 'hd.err.required';
    if (!x.title_ar.trim()) e[`sections.${i}.title_ar`] = 'hd.err.required';
    if (x.type === 'table' && !splitCols(x.columns).length) e[`sections.${i}.columns`] = 'hd.rt.err.columns';
  });
  return e;
}
