import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { AuthService } from '../../../../../core/services/auth.service';
import {
  HD_CATALOGUE_CONTEXTS, HD_CATALOGUE_GROUPS, HD_CATALOGUE_KINDS, HD_REF_TO_CONFIRM, HD_SEED_SOURCES,
  HdCatalogueItem, HdCatalogueKind, hdErrorCode, hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, OPTION_KEY, fieldErr, sameJson } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';

interface CForm {
  key: string; group: string; name_en: string; name_ar: string;
  specialty_keys: string[]; contexts: string[];
  source: string; source_ref: string; sort_order: string;
}

/**
 * P4 C: the clinical name lists the patient and doctor apps pick from
 * (follow-up check types, symptoms, development milestones). Every name
 * starts as a draft and reaches the apps only once another content admin
 * approves it. Names only: no intervals, ages, doses or targets, ever.
 */
@Component({
  selector: 'app-hd-catalogue',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-catalogue.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdCataloguePage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);

  readonly kinds = HD_CATALOGUE_KINDS;
  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly perPage = 25;

  kind = signal<HdCatalogueKind>('followup_check');
  tab = signal<Tab>('draft');
  group = signal('');
  q = signal('');
  page = signal(1);
  loading = signal(true);
  failed = signal(false);
  items = signal<HdCatalogueItem[]>([]);
  total = signal(0);

  editing = signal<HdCatalogueItem | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<CForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  /** Seconds to wait after a 429; the form stays as typed. */
  limited = signal(0);

  readonly groups = computed(() => HD_CATALOGUE_GROUPS[this.kind()]);
  /** Symptoms and (P5) problems after discharge take contexts; every other kind refuses them. */
  readonly contextKeys = computed(() => HD_CATALOGUE_CONTEXTS[this.kind()]);
  readonly myId = computed(() => this.auth.currentUser()?.id ?? null);
  readonly readOnly = computed(() => {
    const e = this.editing();
    if (!this.canManage()) return true;
    return e !== 'new' && e !== null && e.approval_status === 'archived';
  });

  readonly changes = computed<Record<string, unknown>>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(this.kind(), f, e === 'new');
    if (e === 'new') return now;
    const was = toBody(this.kind(), toForm(e), false);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now)) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out;
  });

  constructor() {
    super();
    this.loadSpecs();
    const qp = this.route.snapshot.queryParamMap;
    const k = qp.get('kind') as HdCatalogueKind;
    if ((HD_CATALOGUE_KINDS as readonly string[]).includes(k)) this.kind.set(k);
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'draft');
    const g = qp.get('group') || '';
    this.group.set(this.groups().includes(g) ? g : '');
    this.q.set(qp.get('q') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.openId(open);
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.catalogueItems({
      kind: this.kind(), status: this.tab() === 'all' ? null : this.tab(), group: this.group() || null,
      q: this.q().trim() || null, page: this.page(), per_page: this.perPage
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
        kind: this.kind() === 'followup_check' ? null : this.kind(), tab: this.tab() === 'draft' ? null : this.tab(),
        group: this.group() || null, q: this.q().trim() || null, page: this.page() > 1 ? this.page() : null, open: openId || null
      }
    });
  }

  setKind(k: HdCatalogueKind): void { this.kind.set(k); this.tab.set('draft'); this.group.set(''); this.page.set(1); this.q.set(''); this.sync(null); this.load(); }
  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); this.load(); }
  setGroup(g: string): void { this.group.set(g); this.page.set(1); this.sync(); this.load(); }
  setQ(v: string): void { this.q.set(v.slice(0, 100)); this.page.set(1); this.sync(); this.load(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); this.load(); }

  // ------------------------------------------------------------ labels

  name(r: HdCatalogueItem): string { return this.pick(r) || r.key; }
  groupName(g: string | null | undefined, apiLabel?: string | null): string {
    if (!g) return '—';
    const key = `hd.cat.group.${this.kind()}.${g}`;
    const t = this.i18n.translate(key);
    return t !== key ? t : (apiLabel || g);
  }
  ctxName(c: string): string {
    const t = this.i18n.translate('hd.cat.ctx.' + c);
    return t === 'hd.cat.ctx.' + c ? c : t;
  }
  contextsText(r: HdCatalogueItem): string {
    return r.contexts?.length ? r.contexts.map(c => this.ctxName(c)).join(' · ') : this.i18n.translate('hd.cat.ctx_all');
  }
  specsText(r: HdCatalogueItem): string {
    return r.specialty_keys?.length ? r.specialty_keys.map(k => this.specNameByKey(k)).join(' · ') : this.i18n.translate('hd.all_specialties');
  }
  /** Seeded by the P4/P5 migrations: waiting for the medical team. */
  seeded(r: HdCatalogueItem): boolean { return HD_SEED_SOURCES.includes((r.source ?? '').trim()); }
  /** A citation the medical team must check before approving (P5 B). */
  refToConfirm(r: { source_ref: string | null }): boolean { return (r.source_ref ?? '').toLowerCase().includes(HD_REF_TO_CONFIRM); }

  // ------------------------------------------------------- four eyes

  wroteIt(r: HdCatalogueItem): boolean { const me = this.myId(); return me !== null && (r.editor_user_ids ?? []).includes(me); }
  canApprove(r: HdCatalogueItem): boolean { return this.canManage() && r.approval_status === 'draft' && !this.wroteIt(r); }
  approveBlocked(r: HdCatalogueItem): boolean { return this.canManage() && r.approval_status === 'draft' && this.wroteIt(r); }

  // ------------------------------------------------------------ actions

  async approve(r: HdCatalogueItem): Promise<void> {
    if (!this.canApprove(r)) return;
    const ok = await this.dialog.confirm({ title: 'hd.cat.approve_title', text: 'hd.cat.approve_text', confirmText: 'common.approve', params: { name: this.name(r) } });
    if (!ok) return;
    this.svc.approveCatalogueItem(r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.cat.done.approved'); if (this.editing()) this.adopt(saved); this.load(); },
      error: async e => { await this.fail(e); this.load(); if (this.editing()) this.reopen(); }
    });
  }

  async archive(r: HdCatalogueItem): Promise<void> {
    const text = r.kind === 'milestone' && r.approval_status === 'approved' ? 'hd.cat.archive_milestone_text' : 'hd.cat.archive_text';
    const ok = await this.dialog.confirm({ title: 'hd.cat.archive_title', text, confirmText: 'hd.pw.archive', danger: true, params: { name: this.name(r) } });
    if (!ok) return;
    this.svc.archiveCatalogueItem(r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.cat.done.archived'); if (this.editing()) this.adopt(saved); this.load(); },
      error: async e => { await this.fail(e); this.load(); if (this.editing()) this.reopen(); }
    });
  }

  // ------------------------------------------------------------ editor

  async openId(id: number): Promise<void> {
    this.errors.set({}); this.limited.set(0); this.editing.set(null); this.form.set(null); this.editLoading.set(true);
    return new Promise(resolve => {
      this.svc.catalogueItem(id).subscribe({
        next: full => {
          this.editLoading.set(false);
          // A link to an item of another list opens that list.
          if ((HD_CATALOGUE_KINDS as readonly string[]).includes(full.kind) && full.kind !== this.kind()) {
            this.kind.set(full.kind as HdCatalogueKind); this.group.set(''); this.load();
          }
          this.adopt(full); this.sync(full.id); resolve();
        },
        error: e => { this.editLoading.set(false); this.fail(e); this.sync(null); resolve(); }
      });
    });
  }
  open(r: HdCatalogueItem | 'new'): void {
    this.errors.set({}); this.limited.set(0);
    if (r === 'new') { this.editing.set('new'); this.form.set(emptyForm(this.group())); return; }
    this.openId(r.id);
  }
  private adopt(r: HdCatalogueItem): void { this.editing.set(r); this.form.set(toForm(r)); }
  private reopen(): void { const e = this.editing(); if (e && e !== 'new') this.openId(e.id); }
  close(): void { this.editing.set(null); this.form.set(null); this.errors.set({}); this.limited.set(0); this.sync(null); }

  set(k: 'key' | 'group' | 'name_en' | 'name_ar' | 'source' | 'source_ref' | 'sort_order', v: string): void {
    const f = this.form();
    if (f && !this.readOnly()) this.form.set({ ...f, [k]: v });
  }
  toggle(list: 'specialty_keys' | 'contexts', v: string, on: boolean): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    const cur = f[list].filter(x => x !== v);
    this.form.set({ ...f, [list]: on ? [...cur, v] : cur });
  }
  /** Without the specialties list (no `hayai_doctors.view`) the keys are typed. */
  setSpecText(v: string): void {
    const f = this.form();
    if (f && !this.readOnly()) this.form.set({ ...f, specialty_keys: splitKeys(v) });
  }
  specText(f: CForm): string { return f.specialty_keys.join(', '); }
  /** Keys the form holds that the specialties list does not know (kept, shown as typed). */
  unknownSpecs(f: CForm): string[] { return f.specialty_keys.filter(k => !this.specs().some(s => s.key === k)); }
  err(k: string): string | null { return fieldErr(this.errors(), k); }

  async save(): Promise<void> {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || this.readOnly()) return;
    const errs = validate(this.kind(), f, e === 'new');
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    if (e !== 'new' && e.approval_status === 'approved') {
      const ok = await this.dialog.confirm({ title: 'hd.cat.back_to_draft_title', text: 'hd.cat.back_to_draft_text', confirmText: 'common.save', danger: true });
      if (!ok) return;
    }
    this.saving.set(true);
    this.limited.set(0);
    (e === 'new' ? this.svc.createCatalogueItem(body) : this.svc.updateCatalogueItem(e.id, body)).subscribe({
      next: saved => {
        this.saving.set(false);
        this.dialog.toast('success', e === 'new' ? 'hd.cat.done.created' : 'hd.saved');
        this.adopt(saved); this.sync(saved.id); this.load();
      },
      error: async err => {
        this.saving.set(false);
        const x = err as { status?: number; error?: { retry_after?: number } };
        if (x?.status === 429) { this.limited.set(Number(x.error?.retry_after) || 60); return; }
        const fe = hdFieldErrors(err);
        const code = hdErrorCode(err);
        if (code === 'CATALOGUE_KEY_TAKEN' || code === 'CATALOGUE_KEY_FIXED') { this.errors.set({ key: 'hd.code.' + code }); return; }
        if (fe) { this.errors.set(fe); return; }
        await this.fail(err);
        if (code === 'CATALOGUE_ITEM_ARCHIVED' || code === 'CATALOGUE_ITEM_NOT_FOUND') { this.load(); if (code === 'CATALOGUE_ITEM_ARCHIVED') this.reopen(); else this.close(); }
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);
const textOrNull = (v: string) => v.trim() === '' ? null : v.trim();
function splitKeys(v: string): string[] {
  const out: string[] = [];
  for (const k of v.split(/[,\s]+/).map(x => x.trim()).filter(Boolean)) if (!out.includes(k)) out.push(k);
  return out;
}

function emptyForm(group: string): CForm {
  return { key: '', group, name_en: '', name_ar: '', specialty_keys: [], contexts: [], source: '', source_ref: '', sort_order: '' };
}

function toForm(r: HdCatalogueItem): CForm {
  return {
    key: s(r.key), group: s(r.group), name_en: s(r.name_en), name_ar: s(r.name_ar),
    specialty_keys: [...(r.specialty_keys ?? [])], contexts: [...(r.contexts ?? [])],
    source: s(r.source), source_ref: s(r.source_ref), sort_order: s(r.sort_order)
  };
}

/** The body for this kind: `group` only where the kind has groups, `contexts` only where it takes them. */
function toBody(kind: HdCatalogueKind, f: CForm, isNew: boolean): Record<string, unknown> {
  const b: Record<string, unknown> = {
    name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    specialty_keys: f.specialty_keys.length ? [...f.specialty_keys].sort() : null,
    source: textOrNull(f.source), source_ref: textOrNull(f.source_ref),
    sort_order: f.sort_order.trim() === '' ? 0 : Number(f.sort_order)
  };
  if (HD_CATALOGUE_GROUPS[kind].length) b['group'] = f.group;
  if (HD_CATALOGUE_CONTEXTS[kind].length) b['contexts'] = f.contexts.length ? [...f.contexts].sort() : null;
  if (isNew) { b['kind'] = kind; b['key'] = f.key.trim(); }
  return b;
}

function validate(kind: HdCatalogueKind, f: CForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (isNew) {
    const k = f.key.trim();
    if (!k) e['key'] = 'hd.err.required';
    else if (k.length > 48) e['key'] = 'hd.cat.err.key_long';
    else if (!OPTION_KEY.test(k)) e['key'] = 'hd.cat.err.key_chars';
  }
  if (HD_CATALOGUE_GROUPS[kind].length && !f.group) e['group'] = 'hd.err.required';
  if (!f.name_en.trim()) e['name_en'] = 'hd.err.required'; else if (f.name_en.trim().length > 160) e['name_en'] = 'hd.cat.err.long160';
  if (!f.name_ar.trim()) e['name_ar'] = 'hd.err.required'; else if (f.name_ar.trim().length > 160) e['name_ar'] = 'hd.cat.err.long160';
  if (f.specialty_keys.length > 30) e['specialty_keys'] = 'hd.cat.err.specs_max';
  if (f.source.length > 120) e['source'] = 'hd.cat.err.long120';
  if (f.source_ref.length > 500) e['source_ref'] = 'hd.rt.err.long500';
  if (f.sort_order.trim() !== '') {
    const n = Number(f.sort_order);
    if (!Number.isInteger(n) || n < 0 || n > 100000) e['sort_order'] = 'hd.cat.err.sort';
  }
  return e;
}
