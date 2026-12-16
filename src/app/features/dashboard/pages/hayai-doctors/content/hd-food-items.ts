import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { AuthService } from '../../../../../core/services/auth.service';
import {
  HD_FOOD_CATEGORIES,
  HD_FOOD_PREPARATIONS,
  HD_FOOD_UNITS,
  HD_FOOD_UNIT_GRAMS,
  HD_NUTRIENTS,
  HdFoodItem,
  HdFoodItemBody,
  hdErrorCode,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, sameJson } from '../hd-shared';

type Owner = 'hayai' | 'doctors';
type Tab = 'draft' | 'approved' | 'archived' | 'all';

interface FForm {
  name_en: string; name_ar: string; category: string; preparation: string; default_unit: string; is_local: boolean;
  source: string; source_ref: string;
  unit_grams: Record<string, string>;
  nutrients: Record<string, string>;
}

/**
 * P2 B: the HAYAI food database. Nothing becomes public without a
 * documented source; approval is a clinical act done by an admin who wrote
 * none of the item's values (four eyes, super admins included). An
 * approved item never changes: editing it opens a draft revision (new id).
 * Doctors' private foods are listed for review and can only be copied.
 */
@Component({
  selector: 'app-hd-food-items',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-food-items.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdFoodItemsPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly categories = HD_FOOD_CATEGORIES;
  readonly preparations = HD_FOOD_PREPARATIONS;
  readonly units = HD_FOOD_UNITS;
  readonly unitGrams = HD_FOOD_UNIT_GRAMS;
  readonly nutrients = HD_NUTRIENTS;
  readonly perPage = 20;

  owner = signal<Owner>('hayai');
  tab = signal<Tab>('draft');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdFoodItem[]>([]);
  total = signal(0);
  page = signal(1);
  fCategory = signal('');
  fLocal = signal('');
  q = signal('');

  editing = signal<HdFoodItem | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<FForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);

  readonly myId = computed(() => this.auth.currentUser()?.id ?? null);

  /** Only a HAYAI draft is written in place; an approved one opens a revision; the rest are read. */
  readonly readOnly = computed(() => {
    const e = this.editing();
    if (!this.canManage()) return true;
    if (e === 'new' || e === null) return false;
    return e.owner !== 'hayai' || e.approval_status === 'archived';
  });

  readonly changes = computed<HdFoodItemBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f, null);
    if (e === 'new') return now;
    const was = toBody(toForm(e), null);
    const full = toBody(f, toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(full) as (keyof HdFoodItemBody)[]) if (!sameJson(now[k], was[k])) out[k] = full[k];
    return out as HdFoodItemBody;
  });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.owner.set(qp.get('owner') === 'doctors' ? 'doctors' : 'hayai');
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : (this.owner() === 'doctors' ? 'all' : 'draft'));
    this.fCategory.set(qp.get('category') || '');
    this.fLocal.set(qp.get('is_local') || '');
    this.q.set(qp.get('q') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.openId(open);
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.foodItems({
      owner: this.owner(), approval_status: this.tab() === 'all' ? null : this.tab(), category: this.fCategory() || null,
      is_local: this.fLocal() === '' ? null : this.fLocal() === '1', q: this.q().trim() || null, page: this.page(), per_page: this.perPage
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
        owner: this.owner() === 'hayai' ? null : 'doctors', tab: this.tab() === (this.owner() === 'doctors' ? 'all' : 'draft') ? null : this.tab(),
        category: this.fCategory() || null, is_local: this.fLocal() || null, q: this.q().trim() || null,
        page: this.page() > 1 ? this.page() : null, open: openId || null
      }
    });
  }

  setOwner(o: Owner): void { this.owner.set(o); this.tab.set(o === 'doctors' ? 'all' : 'draft'); this.page.set(1); this.sync(); this.load(); }
  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); this.load(); }
  setFilter(k: 'fCategory' | 'fLocal' | 'q', v: string): void { this[k].set(v); this.page.set(1); this.sync(); this.load(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); this.load(); }

  // ------------------------------------------------------------ labels

  private tr(prefix: string, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (apiLabel || key) : t;
  }
  catName(k: string | null | undefined, l?: string | null): string { return this.tr('hd.fi.cat.', k, l); }
  prepName(k: string | null | undefined, l?: string | null): string { return this.tr('hd.fi.prep.', k, l); }
  unitName(k: string | null | undefined, l?: string | null): string { return this.tr('hd.fi.unit.', k, l); }
  nutName(k: string): string { return this.tr('hd.fi.nut.', k); }
  nutUnit(u: string): string { return this.tr('hd.fi.nu.', u); }

  /** The name in the screen's language, and the other one under it. */
  otherName(f: HdFoodItem): string {
    const ar = this.i18n.lang() === 'ar';
    const main = (ar ? f.name_ar : f.name_en) || '';
    const other = (ar ? f.name_en : f.name_ar) || '';
    return main && other ? other : '';
  }
  mainName(f: HdFoodItem): string {
    const ar = this.i18n.lang() === 'ar';
    return (ar ? (f.name_ar || f.name_en) : (f.name_en || f.name_ar)) || f.name || '#' + f.id;
  }
  kcal(f: HdFoodItem): string {
    const v = f.nutrients_per_100g?.['calories'];
    return typeof v === 'number' ? '⁦' + v + ' kcal⁩' : '—';
  }

  // ------------------------------------------------------- four eyes

  /** The signed-in admin wrote some of this item's values. */
  wroteIt(f: HdFoodItem): boolean {
    const me = this.myId();
    return me !== null && (f.editor_user_ids ?? []).includes(me);
  }
  canApprove(f: HdFoodItem): boolean {
    return this.canManage() && f.owner === 'hayai' && f.approval_status === 'draft' && !this.wroteIt(f);
  }
  /** The approve button shows, disabled with the reason, when only four eyes stops it. */
  approveBlocked(f: HdFoodItem): boolean {
    return this.canManage() && f.owner === 'hayai' && f.approval_status === 'draft' && this.wroteIt(f);
  }

  // ------------------------------------------------------------ actions

  async approve(f: HdFoodItem): Promise<void> {
    if (!this.canApprove(f)) return;
    const ok = await this.dialog.confirm({ title: 'hd.fi.approve_title', text: 'hd.fi.approve_text', confirmText: 'common.approve', params: { name: this.mainName(f), source: f.source || '—' } });
    if (!ok) return;
    this.svc.approveFoodItem(f.id).subscribe({
      next: saved => {
        this.dialog.toast('success', 'hd.fi.done.approved');
        if (this.editing()) this.adopt(saved);
        this.load();
      },
      error: async e => {
        const code = hdErrorCode(e);
        if (code === 'FOOD_ITEM_SOURCE_REQUIRED') {
          const missing: string[] = (e as { error?: { missing?: string[] } })?.error?.missing ?? ['source', 'source_ref'];
          if (this.editing() === null) await this.openId(f.id);
          const errs: Record<string, string> = {};
          for (const m of missing) errs[m] = 'hd.fi.err.source_required';
          this.errors.set(errs);
          await this.fail(e);
          return;
        }
        await this.fail(e);
        this.load();
        if (code === 'FOOD_ITEM_NOT_DRAFT' && this.editing()) this.reopen();
      }
    });
  }

  async archive(f: HdFoodItem): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.fi.archive_title', text: 'hd.fi.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { name: this.mainName(f) } });
    if (!ok) return;
    this.svc.archiveFoodItem(f.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.fi.done.archived'); if (this.editing()) this.adopt(saved); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  async copy(f: HdFoodItem): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.fi.copy_title', text: 'hd.fi.copy_text', confirmText: 'hd.fi.copy', params: { name: this.mainName(f) } });
    if (!ok) return;
    this.svc.copyFoodItem(f.id).subscribe({
      next: copy => {
        this.dialog.toast('success', 'hd.fi.done.copied');
        // The copy is a HAYAI draft: show it where it now lives.
        this.owner.set('hayai'); this.tab.set('draft'); this.page.set(1);
        this.load();
        this.adopt(copy);
        this.sync(copy.id);
      },
      error: e => this.fail(e)
    });
  }

  // ------------------------------------------------------------ editor

  async openId(id: number): Promise<void> {
    this.errors.set({});
    this.editing.set(null);
    this.form.set(null);
    this.editLoading.set(true);
    return new Promise(resolve => {
      this.svc.foodItem(id).subscribe({
        next: full => { this.editLoading.set(false); this.adopt(full); this.sync(full.id); resolve(); },
        error: e => { this.editLoading.set(false); this.fail(e); resolve(); }
      });
    });
  }
  open(f: HdFoodItem | 'new'): void {
    this.errors.set({});
    if (f === 'new') {
      this.editing.set('new');
      this.form.set({ name_en: '', name_ar: '', category: '', preparation: '', default_unit: '', is_local: false, source: '', source_ref: '', unit_grams: {}, nutrients: {} });
      return;
    }
    this.openId(f.id);
  }
  private adopt(f: HdFoodItem): void { this.editing.set(f); this.form.set(toForm(f)); }
  private reopen(): void { const e = this.editing(); if (e && e !== 'new') this.openId(e.id); }
  close(): void { this.editing.set(null); this.form.set(null); this.errors.set({}); this.sync(null); }

  set(k: 'name_en' | 'name_ar' | 'category' | 'preparation' | 'default_unit' | 'source' | 'source_ref', v: string): void {
    const f = this.form();
    if (f && !this.readOnly()) this.form.set({ ...f, [k]: v });
  }
  setLocal(v: boolean): void { const f = this.form(); if (f && !this.readOnly()) this.form.set({ ...f, is_local: v }); }
  setGrams(u: string, v: string): void { const f = this.form(); if (f && !this.readOnly()) this.form.set({ ...f, unit_grams: { ...f.unit_grams, [u]: v } }); }
  setNutrient(k: string, v: string): void { const f = this.form(); if (f && !this.readOnly()) this.form.set({ ...f, nutrients: { ...f.nutrients, [k]: v } }); }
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
      const ok = await this.dialog.confirm({ title: 'hd.fi.revision_title', text: 'hd.fi.revision_text', confirmText: 'common.save' });
      if (!ok) return;
    }
    this.saving.set(true);
    (e === 'new' ? this.svc.createFoodItem(body) : this.svc.updateFoodItem(e.id, body)).subscribe({
      next: saved => {
        this.saving.set(false);
        // Always the id from the response: an approved item answers with its revision.
        const moved = e !== 'new' && saved.id !== e.id;
        this.dialog.toast('success', moved ? 'hd.fi.done.revision' : 'hd.saved');
        this.adopt(saved);
        this.sync(saved.id);
        this.load();
      },
      error: async err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        const code = hdErrorCode(err);
        if (code === 'FOOD_ITEM_NAME_REQUIRED') { this.errors.set({ name_en: 'hd.fi.err.name', name_ar: 'hd.fi.err.name' }); return; }
        await this.fail(err);
        if (code === 'FOOD_ITEM_ARCHIVED' || code === 'FOOD_ITEM_PRIVATE') { this.reopen(); this.load(); }
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);
const numOrNull = (v: string | undefined) => v === undefined || v.trim() === '' ? null : Number(v);
const textOrNull = (v: string) => v.trim() === '' ? null : v.trim();

function toForm(f: HdFoodItem): FForm {
  const g: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.unit_grams ?? {})) g[k] = s(v);
  const n: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.nutrients_per_100g ?? {})) n[k] = s(v);
  return {
    name_en: f.name_en ?? '', name_ar: f.name_ar ?? '', category: f.category ?? '', preparation: f.preparation ?? '', default_unit: f.default_unit ?? '',
    is_local: !!f.is_local, source: f.source ?? '', source_ref: f.source_ref ?? '', unit_grams: g, nutrients: n
  };
}

/**
 * The request body. With `was`, a nutrient that had a value and is now empty
 * is sent as `null` (not known) so the server clears it.
 */
function toBody(f: FForm, was: FForm | null): HdFoodItemBody {
  const grams: Record<string, number> = {};
  for (const u of HD_FOOD_UNIT_GRAMS) { const v = numOrNull(f.unit_grams[u]); if (v !== null) grams[u] = v; }
  const nut: Record<string, number | null> = {};
  for (const n of HD_NUTRIENTS) {
    const v = numOrNull(f.nutrients[n.key]);
    if (v !== null) nut[n.key] = v;
    else if (was && numOrNull(was.nutrients[n.key]) !== null) nut[n.key] = null;
  }
  return {
    name_en: textOrNull(f.name_en), name_ar: textOrNull(f.name_ar), category: f.category, preparation: f.preparation || null,
    default_unit: f.default_unit || null, is_local: f.is_local, source: textOrNull(f.source), source_ref: textOrNull(f.source_ref),
    unit_grams: Object.keys(grams).length ? grams : null,
    nutrients_per_100g: Object.keys(nut).length ? nut : null
  };
}

function validate(f: FForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name_en.trim() && !f.name_ar.trim()) { e['name_en'] = 'hd.fi.err.name'; e['name_ar'] = 'hd.fi.err.name'; }
  if (f.name_en.length > 191) e['name_en'] = 'hd.fi.err.long';
  if (f.name_ar.length > 191) e['name_ar'] = 'hd.fi.err.long';
  if (isNew && !f.category) e['category'] = 'hd.err.required';
  if (f.source.length > 191) e['source'] = 'hd.fi.err.long';
  if (f.source_ref.length > 500) e['source_ref'] = 'hd.fi.err.long';
  for (const u of HD_FOOD_UNIT_GRAMS) {
    const v = numOrNull(f.unit_grams[u]);
    if (v === null) continue;
    const max = u === 'milliliter' ? 5 : 10000;
    if (isNaN(v) || v <= 0 || v > max) e[`unit_grams.${u}`] = u === 'milliliter' ? 'hd.fi.err.density' : 'hd.fi.err.grams';
  }
  for (const n of HD_NUTRIENTS) {
    const v = numOrNull(f.nutrients[n.key]);
    if (v === null) continue;
    if (isNaN(v) || v < 0 || v > n.max) e[`nutrients_per_100g.${n.key}`] = 'hd.fi.err.nutrient';
  }
  return e;
}
