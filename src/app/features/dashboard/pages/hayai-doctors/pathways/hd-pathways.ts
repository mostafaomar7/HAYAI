import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdPathway, HdPathwayBody, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { DOT_KEY, HdPage, sameJson } from '../hd-shared';
import { HdTagsComponent } from '../hd-tags';

type Tab = 'draft' | 'approved' | 'archived' | 'all';

interface PForm {
  key: string;
  care_specialty_id: string;
  name_en: string;
  name_ar: string;
  tr_en: string[];
  tr_ar: string[];
  alert_en: string;
  alert_ar: string;
  severity: 'urgent' | 'emergency';
  source: string;
  source_ref: string;
}

/**
 * Part E: medical phrases that raise an urgent alert in the chat. Clinical
 * content, so draft → approved → archived: only an approved pathway is used,
 * and any edit sends it back to draft until it is approved again.
 */
@Component({
  selector: 'app-hd-pathways',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent, HdTagsComponent],
  templateUrl: './hd-pathways.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPathwaysPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdPathway[]>([]);
  total = signal(0);
  page = signal(1);
  tab = signal<Tab>('all');
  specialtyId = signal('');

  editing = signal<HdPathway | 'new' | null>(null);
  form = signal<PForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  busyId = signal<number | null>(null);

  readonly changes = computed<HdPathwayBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdPathwayBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdPathwayBody;
  });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.tab.set((qp.get('status') as Tab) || 'all');
    this.specialtyId.set(qp.get('care_specialty_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.pathways({
      approval_status: this.tab() === 'all' ? null : this.tab(), care_specialty_id: this.specialtyId() || null,
      page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { status: this.tab() === 'all' ? null : this.tab(), care_specialty_id: this.specialtyId() || null, page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); }
  setSpecialty(v: string): void { this.specialtyId.set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  approvedBy(p: HdPathway): string {
    const a = p.approved_by;
    if (!a) return '';
    return typeof a === 'string' ? a : a.name;
  }

  // ---------------------------------------------------------- transitions

  async approve(p: HdPathway): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pw.approve_title', text: 'hd.pw.approve_text', confirmText: 'common.approve', params: { name: this.pick(p) } });
    if (!ok) return;
    this.busyId.set(p.id);
    this.svc.approvePathway(p.id).subscribe({
      next: () => { this.busyId.set(null); this.dialog.toast('success', 'hd.pw.approved_done'); this.load(); },
      error: e => {
        this.busyId.set(null);
        if (hdErrorCode(e) === 'PATHWAY_NOT_DRAFT') this.load();
        this.fail(e);
      }
    });
  }

  async archive(p: HdPathway): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pw.archive_title', text: 'hd.pw.archive_text', danger: true, confirmText: 'hd.pw.archive', params: { name: this.pick(p) } });
    if (!ok) return;
    this.busyId.set(p.id);
    this.svc.archivePathway(p.id).subscribe({
      next: () => { this.busyId.set(null); this.dialog.toast('success', 'hd.pw.archived_done'); this.load(); },
      error: e => { this.busyId.set(null); this.fail(e); }
    });
  }

  // ---------------------------------------------------------------- editor

  /** Archived pathways are read only; everything else opens editable for `.manage`. */
  canEdit(p: HdPathway | 'new' | null): boolean {
    return this.canManage() && p !== null && (p === 'new' || p.approval_status !== 'archived');
  }

  open(p: HdPathway | 'new'): void {
    this.editing.set(p);
    this.form.set(p === 'new' ? emptyForm(this.specialtyId()) : toForm(p));
    this.errors.set({});
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  edit(mut: (f: PForm) => void): void {
    const f = this.form();
    if (!f) return;
    const next: PForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: 'key' | 'care_specialty_id' | 'name_en' | 'name_ar' | 'alert_en' | 'alert_ar' | 'source' | 'source_ref', v: string): void { this.edit(f => { f[k] = v; }); }
  setSeverity(v: string): void { this.edit(f => { f.severity = v === 'urgent' ? 'urgent' : 'emergency'; }); }
  setTriggers(lang: 'en' | 'ar', v: string[]): void { this.edit(f => { if (lang === 'en') f.tr_en = v; else f.tr_ar = v; }); }

  async save(): Promise<void> {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving()) return;
    const errs = validate(f);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    if (e !== 'new' && e.approval_status === 'approved') {
      const ok = await this.dialog.confirm({ title: 'hd.pw.back_to_draft_title', text: 'hd.pw.back_to_draft_text', confirmText: 'common.save' });
      if (!ok) return;
    }
    this.saving.set(true);
    const call = e === 'new' ? this.svc.createPathway(body) : this.svc.updatePathway(e.id, body);
    call.subscribe({
      next: () => { this.saving.set(false); this.close(); this.dialog.toast('success', 'hd.pw.saved_draft'); this.load(); },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        if (hdErrorCode(err) === 'PATHWAY_ARCHIVED') { this.close(); this.load(); }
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

function emptyForm(specialtyId: string): PForm {
  return { key: '', care_specialty_id: specialtyId, name_en: '', name_ar: '', tr_en: [], tr_ar: [], alert_en: '', alert_ar: '', severity: 'emergency', source: '', source_ref: '' };
}

function toForm(p: HdPathway): PForm {
  return {
    key: p.key, care_specialty_id: p.care_specialty_id === null ? '' : String(p.care_specialty_id),
    name_en: p.name_en ?? '', name_ar: p.name_ar ?? '', tr_en: [...(p.triggers?.en ?? [])], tr_ar: [...(p.triggers?.ar ?? [])],
    alert_en: p.alert_en ?? '', alert_ar: p.alert_ar ?? '', severity: p.severity === 'urgent' ? 'urgent' : 'emergency',
    source: p.source ?? '', source_ref: p.source_ref ?? ''
  };
}

const orNull = (v: string) => v.trim() === '' ? null : v.trim();

function toBody(f: PForm): HdPathwayBody {
  return {
    key: f.key.trim(),
    care_specialty_id: f.care_specialty_id ? Number(f.care_specialty_id) : null,
    name_en: f.name_en.trim(),
    name_ar: f.name_ar.trim(),
    triggers: { en: f.tr_en, ar: f.tr_ar },
    alert_en: orNull(f.alert_en),
    alert_ar: orNull(f.alert_ar),
    severity: f.severity,
    source: f.source.trim(),
    source_ref: orNull(f.source_ref)
  };
}

function validate(f: PForm): Record<string, string> {
  const e: Record<string, string> = {};
  const k = f.key.trim();
  if (!k) e['key'] = 'hd.err.required';
  else if (!DOT_KEY.test(k) || k.length > 64) e['key'] = 'hd.err.dot_key';
  if (!f.name_en.trim()) e['name_en'] = 'hd.err.required';
  if (!f.name_ar.trim()) e['name_ar'] = 'hd.err.required';
  if (!f.source.trim()) e['source'] = 'hd.pw.err.source';
  return e;
}
