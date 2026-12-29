import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { HD_DRUG_SEVERITIES, HdDrugKind, HdDrugRow, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, sameJson } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';
const KINDS: HdDrugKind[] = ['drug-ingredients', 'drug-products', 'drug-interactions'];

interface DForm {
  key: string; name_en: string; name_ar: string; source: string; source_ref: string;
  aliases: string; form: string; ingredients: { key: string; strength: string }[];
  ingredient_a_key: string; ingredient_b_key: string; severity: string; text_en: string; text_ar: string;
}

/**
 * P3 D: the drug catalogue the medication review checks against. It starts
 * empty and HAYAI writes no drug data of its own: products and interactions
 * need a documented source to be approved, and only approved rows are used.
 * Four eyes: whoever wrote a row may not approve it. Editing an approved row
 * sends it back to draft (no version history), so the screen warns first.
 */
@Component({
  selector: 'app-hd-drugs',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-drugs.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdDrugsPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);

  readonly kinds = KINDS;
  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly severities = HD_DRUG_SEVERITIES;
  readonly perPage = 20;

  kind = signal<HdDrugKind>('drug-ingredients');
  tab = signal<Tab>('draft');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdDrugRow[]>([]);
  total = signal(0);
  page = signal(1);
  q = signal('');

  editing = signal<HdDrugRow | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<DForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  /** Ingredient picker: the last search, any status (a draft can be named, it just blocks approval). */
  picks = signal<HdDrugRow[]>([]);
  private pickTimer: ReturnType<typeof setTimeout> | null = null;

  readonly myId = computed(() => this.auth.currentUser()?.id ?? null);
  readonly readOnly = computed(() => {
    const e = this.editing();
    if (!this.canManage()) return true;
    if (e === 'new' || e === null) return false;
    return e.approval_status === 'archived';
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
    const qp = this.route.snapshot.queryParamMap;
    const k = qp.get('kind') as HdDrugKind;
    if (KINDS.includes(k)) this.kind.set(k);
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'draft');
    this.q.set(qp.get('q') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.openId(open);
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.drugs(this.kind(), { status: this.tab() === 'all' ? null : this.tab(), q: this.q().trim() || null, page: this.page(), per_page: this.perPage }).subscribe({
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
        kind: this.kind() === 'drug-ingredients' ? null : this.kind(), tab: this.tab() === 'draft' ? null : this.tab(),
        q: this.q().trim() || null, page: this.page() > 1 ? this.page() : null, open: openId || null
      }
    });
  }

  setKind(k: HdDrugKind): void { this.kind.set(k); this.tab.set('draft'); this.page.set(1); this.q.set(''); this.sync(null); this.load(); }
  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); this.load(); }
  setQ(v: string): void { this.q.set(v); this.page.set(1); this.sync(); this.load(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); this.load(); }

  // ------------------------------------------------------------ labels

  name(r: HdDrugRow): string {
    if (this.kind() === 'drug-interactions') return `${this.ingName(r.ingredient_a_key, r.ingredient_a?.name)} + ${this.ingName(r.ingredient_b_key, r.ingredient_b?.name)}`;
    return this.pick(r) || r.key || '#' + r.id;
  }
  ingName(key: string | undefined, name?: string | null): string { return name || key || '—'; }
  sevName(k: string | null | undefined, l?: string | null): string {
    if (!k) return '—';
    const t = this.i18n.translate('hd.dr.sev.' + k);
    return t === 'hd.dr.sev.' + k ? (l || k) : t;
  }
  needsSource(): boolean { return this.kind() !== 'drug-ingredients'; }

  // ------------------------------------------------------- four eyes

  wroteIt(r: HdDrugRow): boolean { const me = this.myId(); return me !== null && (r.editor_user_ids ?? []).includes(me); }
  canApprove(r: HdDrugRow): boolean { return this.canManage() && r.approval_status === 'draft' && !this.wroteIt(r); }
  approveBlocked(r: HdDrugRow): boolean { return this.canManage() && r.approval_status === 'draft' && this.wroteIt(r); }

  // ------------------------------------------------------------ actions

  async approve(r: HdDrugRow): Promise<void> {
    if (!this.canApprove(r)) return;
    const ok = await this.dialog.confirm({ title: 'hd.dr.approve_title', text: 'hd.dr.approve_text', confirmText: 'common.approve', params: { name: this.name(r), source: r.source || '—' } });
    if (!ok) return;
    this.svc.approveDrug(this.kind(), r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.dr.done.approved'); if (this.editing()) this.adopt(saved); this.load(); },
      error: async e => {
        const code = hdErrorCode(e);
        const body = (e as { error?: { missing?: string[]; keys?: string[] } })?.error ?? {};
        if (code === 'DRUG_CONTENT_SOURCE_REQUIRED') {
          if (this.editing() === null) await this.openId(r.id);
          const errs: Record<string, string> = {};
          for (const m of body.missing ?? ['source', 'source_ref']) errs[m] = 'hd.dr.err.source_required';
          this.errors.set(errs);
          await this.fail(e);
          return;
        }
        if (code === 'DRUG_INGREDIENT_NOT_APPROVED') {
          await this.dialog.error('hd.err.title', 'hd.code.DRUG_INGREDIENT_NOT_APPROVED', { keys: (body.keys ?? []).join(', ') });
          return;
        }
        await this.fail(e);
        this.load();
        if (this.editing()) this.reopen();
      }
    });
  }

  async archive(r: HdDrugRow): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.dr.archive_title', text: 'hd.dr.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { name: this.name(r) } });
    if (!ok) return;
    this.svc.archiveDrug(this.kind(), r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.dr.done.archived'); if (this.editing()) this.adopt(saved); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  // ------------------------------------------------------------ editor

  async openId(id: number): Promise<void> {
    this.errors.set({}); this.editing.set(null); this.form.set(null); this.editLoading.set(true);
    return new Promise(resolve => {
      this.svc.drug(this.kind(), id).subscribe({
        next: full => { this.editLoading.set(false); this.adopt(full); this.sync(full.id); resolve(); },
        error: e => { this.editLoading.set(false); this.fail(e); resolve(); }
      });
    });
  }
  open(r: HdDrugRow | 'new'): void {
    this.errors.set({});
    if (r === 'new') { this.editing.set('new'); this.form.set(emptyForm()); return; }
    this.openId(r.id);
  }
  private adopt(r: HdDrugRow): void { this.editing.set(r); this.form.set(toForm(r)); }
  private reopen(): void { const e = this.editing(); if (e && e !== 'new') this.openId(e.id); }
  close(): void { this.editing.set(null); this.form.set(null); this.errors.set({}); this.sync(null); }

  set(k: Exclude<keyof DForm, 'ingredients'>, v: string): void {
    const f = this.form();
    if (f && !this.readOnly()) this.form.set({ ...f, [k]: v });
  }
  setIng(i: number, k: 'key' | 'strength', v: string): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    this.form.set({ ...f, ingredients: f.ingredients.map((x, j) => j === i ? { ...x, [k]: v } : x) });
  }
  addIng(): void { const f = this.form(); if (f && !this.readOnly() && f.ingredients.length < 10) this.form.set({ ...f, ingredients: [...f.ingredients, { key: '', strength: '' }] }); }
  removeIng(i: number): void { const f = this.form(); if (f && !this.readOnly()) this.form.set({ ...f, ingredients: f.ingredients.filter((_, j) => j !== i) }); }

  /** Search ingredients as the admin types a key or a name. */
  searchIng(v: string): void {
    if (this.pickTimer) clearTimeout(this.pickTimer);
    const q = v.trim();
    if (q.length < 2) return;
    this.pickTimer = setTimeout(() => {
      this.svc.drugs('drug-ingredients', { q, per_page: 20 }).subscribe({ next: r => this.picks.set(r.items), error: () => {} });
    }, 250);
  }
  pickLabel(r: HdDrugRow): string { return `${this.pick(r) || r.key} (${this.i18n.translate('hd.pw.st.' + r.approval_status)})`; }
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
      const ok = await this.dialog.confirm({ title: 'hd.dr.back_to_draft_title', text: 'hd.dr.back_to_draft_text', confirmText: 'common.save', danger: true });
      if (!ok) return;
    }
    this.saving.set(true);
    (e === 'new' ? this.svc.createDrug(this.kind(), body) : this.svc.updateDrug(this.kind(), e.id, body)).subscribe({
      next: saved => { this.saving.set(false); this.dialog.toast('success', 'hd.saved'); this.adopt(saved); this.sync(saved.id); this.load(); },
      error: async err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        const code = hdErrorCode(err);
        const b = (err as { error?: { keys?: string[]; drug_interaction_id?: number } })?.error ?? {};
        if (code === 'DRUG_INGREDIENT_KEY_TAKEN' || code === 'DRUG_INGREDIENT_KEY_INVALID' || code === 'DRUG_INGREDIENT_KEY_FIXED') { this.errors.set({ key: 'hd.code.' + code }); return; }
        if (code === 'DRUG_INTERACTION_SAME_INGREDIENT') { this.errors.set({ ingredient_b_key: 'hd.code.' + code }); return; }
        if (code === 'DRUG_INGREDIENT_UNKNOWN') {
          const keys = b.keys ?? [];
          const m: Record<string, string> = {};
          f.ingredients.forEach((x, i) => { if (keys.includes(x.key.trim())) m[`ingredients.${i}.key`] = 'hd.dr.err.unknown'; });
          if (keys.includes(f.ingredient_a_key.trim())) m['ingredient_a_key'] = 'hd.dr.err.unknown';
          if (keys.includes(f.ingredient_b_key.trim())) m['ingredient_b_key'] = 'hd.dr.err.unknown';
          this.errors.set(Object.keys(m).length ? m : { _: 'hd.dr.err.unknown' });
          return;
        }
        if (code === 'DRUG_INTERACTION_EXISTS' && b.drug_interaction_id) {
          const go = await this.dialog.confirm({ title: 'hd.err.title', text: 'hd.code.DRUG_INTERACTION_EXISTS', confirmText: 'hd.dr.open_existing' });
          if (go) { this.tab.set('all'); this.load(); this.openId(b.drug_interaction_id); }
          return;
        }
        await this.fail(err);
        if (code === 'DRUG_CONTENT_ARCHIVED') { this.reopen(); this.load(); }
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);
const textOrNull = (v: string) => v.trim() === '' ? null : v.trim();

function emptyForm(): DForm {
  return { key: '', name_en: '', name_ar: '', source: '', source_ref: '', aliases: '', form: '', ingredients: [{ key: '', strength: '' }],
    ingredient_a_key: '', ingredient_b_key: '', severity: '', text_en: '', text_ar: '' };
}

function toForm(r: HdDrugRow): DForm {
  return {
    key: s(r.key), name_en: s(r.name_en), name_ar: s(r.name_ar), source: s(r.source), source_ref: s(r.source_ref),
    aliases: (r.aliases ?? []).join(', '), form: s(r.form),
    ingredients: (r.ingredients ?? []).map(x => ({ key: x.key, strength: s(x.strength) })),
    ingredient_a_key: s(r.ingredient_a_key), ingredient_b_key: s(r.ingredient_b_key), severity: s(r.severity),
    text_en: s(r.text_en), text_ar: s(r.text_ar)
  };
}

function toBody(kind: HdDrugKind, f: DForm, isNew: boolean): Record<string, unknown> {
  const src = { source: textOrNull(f.source), source_ref: textOrNull(f.source_ref) };
  if (kind === 'drug-ingredients') {
    const b: Record<string, unknown> = { name_en: f.name_en.trim(), name_ar: f.name_ar.trim(), ...src };
    if (isNew) b['key'] = f.key.trim();
    return b;
  }
  if (kind === 'drug-products') {
    return {
      name_en: f.name_en.trim(), name_ar: f.name_ar.trim(), form: textOrNull(f.form),
      aliases: f.aliases.split(',').map(x => x.trim()).filter(Boolean),
      ingredients: f.ingredients.map(x => ({ key: x.key.trim(), strength: x.strength.trim() })),
      ...src
    };
  }
  return {
    ingredient_a_key: f.ingredient_a_key.trim(), ingredient_b_key: f.ingredient_b_key.trim(), severity: f.severity,
    text_en: f.text_en.trim(), text_ar: f.text_ar.trim(), ...src
  };
}

function validate(kind: HdDrugKind, f: DForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.source.length > 255) e['source'] = 'hd.rt.err.long255';
  if (f.source_ref.length > 500) e['source_ref'] = 'hd.rt.err.long500';
  if (kind !== 'drug-interactions') {
    if (!f.name_en.trim()) e['name_en'] = 'hd.err.required'; else if (f.name_en.length > 255) e['name_en'] = 'hd.rt.err.long255';
    if (!f.name_ar.trim()) e['name_ar'] = 'hd.err.required'; else if (f.name_ar.length > 255) e['name_ar'] = 'hd.rt.err.long255';
  }
  if (kind === 'drug-ingredients' && isNew && !f.key.trim()) e['key'] = 'hd.err.required';
  if (kind === 'drug-products') {
    const aliases = f.aliases.split(',').map(x => x.trim()).filter(Boolean);
    if (aliases.length > 20) e['aliases'] = 'hd.dr.err.aliases';
    if (f.form.length > 100) e['form'] = 'hd.dr.err.long100';
    if (!f.ingredients.length || f.ingredients.length > 10) e['ingredients'] = 'hd.dr.err.ingredients';
    f.ingredients.forEach((x, i) => {
      if (!x.key.trim()) e[`ingredients.${i}.key`] = 'hd.err.required';
      if (x.strength.length > 100) e[`ingredients.${i}.strength`] = 'hd.dr.err.long100';
    });
  }
  if (kind === 'drug-interactions') {
    if (!f.ingredient_a_key.trim()) e['ingredient_a_key'] = 'hd.err.required';
    if (!f.ingredient_b_key.trim()) e['ingredient_b_key'] = 'hd.err.required';
    if (f.ingredient_a_key.trim() && f.ingredient_a_key.trim() === f.ingredient_b_key.trim()) e['ingredient_b_key'] = 'hd.code.DRUG_INTERACTION_SAME_INGREDIENT';
    if (!f.severity) e['severity'] = 'hd.err.required';
    if (!f.text_en.trim()) e['text_en'] = 'hd.err.required'; else if (f.text_en.length > 2000) e['text_en'] = 'hd.dr.err.long2000';
    if (!f.text_ar.trim()) e['text_ar'] = 'hd.err.required'; else if (f.text_ar.length > 2000) e['text_ar'] = 'hd.dr.err.long2000';
  }
  return e;
}
