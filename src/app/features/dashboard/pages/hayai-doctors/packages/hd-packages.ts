import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_PACKAGE_TYPES, HD_SPONSORED_TYPES, HdPackage, HdPackageBody, HdSponsor, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, intOrNull, numOrNull, sameJson, textOrNull } from '../hd-shared';

type Tab = 'catalogue' | 'proposed' | 'custom';

interface PkForm {
  type: string;
  name_en: string; name_ar: string;
  description_en: string; description_ar: string;
  consultations: string; plan_reviews: string; messages: string;
  duration_days: string; response_minutes: string;
  consultation_types: string[];
  price: string;
  doctor_share_percent: string;
  max_members: string;
  repeat_after_days: string;
  is_active: boolean;
  sort_order: string;
  /** P5 L: the sponsor paying for a sponsored type; set on create only. */
  care_sponsor_id: string;
}

const SPONSORED: readonly string[] = HD_SPONSORED_TYPES;
/** Sponsored package type → the sponsor kind that pays for it. */
const SPONSOR_KIND: Record<string, string> = { hospital_sponsored: 'hospital', insurance_sponsored: 'insurance', corporate: 'corporate' };
/** Refusals that belong next to a field rather than above the form. */
const CODE_FIELD: Record<string, string> = {
  SPONSOR_KIND_MISMATCH: 'care_sponsor_id', SPONSOR_NOT_ACTIVE: 'care_sponsor_id', SPONSORED_PRICE_REQUIRED: 'price'
};

/**
 * Part H: what patients can buy per specialty, and the doctors' proposals of
 * a custom package for one patient. Nothing is seeded; limits apply only
 * once a specialty has a paid package on sale. A paid package needs a
 * doctor share (its own or the specialty's) before it can go on sale.
 *
 * The same component is the Packages page and the specialty's Packages tab
 * (`specialtyId` set, no tabs, no specialty column).
 */
@Component({
  selector: 'app-hd-packages',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-packages.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPackagesPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  /** Set when embedded in a specialty; the page then shows that specialty only. */
  readonly specialtyId = input<number | null>(null);
  readonly embedded = computed(() => this.specialtyId() !== null);

  readonly types = HD_PACKAGE_TYPES;
  readonly tabs: Tab[] = ['catalogue', 'proposed', 'custom'];
  readonly perPage = 20;

  tab = signal<Tab>('catalogue');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdPackage[]>([]);
  total = signal(0);
  page = signal(1);
  fSpecialty = signal('');
  fType = signal('');
  fActive = signal('');
  busyId = signal<number | null>(null);

  // ---- editor
  editing = signal<HdPackage | 'new' | null>(null);
  form = signal<PkForm | null>(null);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  /** The share refusal, shown above the form with a way to the share field. */
  shareError = signal(false);
  newSpecialty = signal('');
  /** Active sponsors of the kind the new package's type is for. */
  sponsors = signal<HdSponsor[]>([]);
  sponsorsLoading = signal(false);
  sponsorsFailed = signal(false);

  // ---- custom approval
  approving = signal<HdPackage | null>(null);
  aShare = signal('');
  aNote = signal('');
  aError = signal<string | null>(null);

  readonly readOnly = computed(() => {
    const e = this.editing();
    return !this.canManage() || (e !== 'new' && e?.type === 'custom');
  });

  readonly changes = computed<HdPackageBody>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f, e === 'new');
    if (e === 'new') return now;
    const was = toBody(toForm(e), false);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now) as (keyof HdPackageBody)[]) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out as HdPackageBody;
  });

  constructor() {
    super();
    this.loadSpecs();
    const qp = this.route.snapshot.queryParamMap;
    effect(() => {
      const sid = this.specialtyId();
      untracked(() => {
        if (sid === null) {
          const t = qp.get('tab') as Tab;
          this.tab.set(this.tabs.includes(t) ? t : 'catalogue');
          this.fSpecialty.set(qp.get('care_specialty_id') || '');
          this.fType.set(qp.get('type') && qp.get('type') !== 'custom' ? qp.get('type')! : '');
          this.page.set(Number(qp.get('page')) || 1);
        }
        this.load();
      });
    });
    // From the `hayai_care_custom_package_proposed` notification.
    // `open` from our links, `package_id` from the staff notification path (P3 J).
    const open = Number(qp.get('open') || qp.get('package_id'));
    if (open) this.svc.package(open).subscribe({ next: p => this.open(p), error: e => this.fail(e) });
    // From a sponsor's page: "New sponsored package" (`?new=<type>&sponsor=<id>`).
    const nt = qp.get('new');
    if (!open && nt && SPONSORED.includes(nt) && this.canManage()) {
      this.open('new');
      this.set('type', nt);
      this.set('care_sponsor_id', qp.get('sponsor') || '');
    }
  }

  private query(): Record<string, string | number | null> {
    const sid = this.specialtyId();
    const t = this.tab();
    return {
      care_specialty_id: sid ?? (this.fSpecialty() || null),
      type: t === 'catalogue' ? (this.fType() || null) : 'custom',
      status: t === 'proposed' ? 'proposed' : null,
      is_active: t === 'catalogue' ? (this.fActive() || null) : null,
      page: this.page(), per_page: this.perPage
    };
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.packages(this.query()).subscribe({
      next: r => {
        // The catalogue lists the specialty's own packages; custom ones live in their tabs.
        const rows = this.tab() === 'catalogue' && !this.fType() ? r.items.filter(p => p.type !== 'custom') : r.items;
        this.items.set(rows); this.total.set(r.pagination.total); this.loading.set(false);
      },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    if (!this.embedded()) {
      this.router.navigate([], {
        relativeTo: this.route, replaceUrl: true,
        queryParams: {
          tab: this.tab() === 'catalogue' ? null : this.tab(), care_specialty_id: this.fSpecialty() || null,
          type: this.fType() || null, page: this.page() > 1 ? this.page() : null
        }
      });
    }
    this.load();
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); }
  setFilter(k: 'fSpecialty' | 'fType' | 'fActive', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  // ------------------------------------------------------------ display

  typeName(p: { type: string; type_label?: string | null }): string {
    const k = 'hd.pk.type.' + p.type;
    const t = this.i18n.translate(k);
    return t === k ? (p.type_label || p.type) : t;
  }

  statusName(p: HdPackage): string {
    const k = 'hd.pk.st.' + p.status;
    const t = this.i18n.translate(k);
    return t === k ? (p.status_label || p.status) : t;
  }

  limit(v: number | null | undefined): string {
    return v === null || v === undefined ? this.i18n.translate('hd.pk.unlimited') : String(v);
  }

  limits(p: HdPackage): string {
    const parts = [
      this.i18n.translate('hd.pk.n_consultations', { n: this.limit(p.consultations) }),
      this.i18n.translate('hd.pk.n_messages', { n: this.limit(p.messages) })
    ];
    if (p.duration_days) parts.push(this.i18n.translate('hd.pk.n_days', { n: p.duration_days }));
    return parts.join(' · ');
  }

  isSponsored(type: string): boolean { return SPONSORED.includes(type); }

  private loadSponsors(type: string): void {
    this.sponsors.set([]);
    this.sponsorsFailed.set(false);
    if (!SPONSORED.includes(type)) return;
    this.sponsorsLoading.set(true);
    this.svc.sponsors({ kind: SPONSOR_KIND[type], status: 'active', per_page: 50 }).subscribe({
      next: r => { this.sponsors.set(r.items.filter(x => x.status === 'active' && x.package_type === type)); this.sponsorsLoading.set(false); },
      error: () => { this.sponsorsFailed.set(true); this.sponsorsLoading.set(false); }
    });
  }

  isPaid(p: { type: string; price: number | null }): boolean { return p.type !== 'free_initial' && Number(p.price) > 0; }

  specialtyShare(id: number | null | undefined): number | null {
    if (!id) return null;
    return this.specs().find(s => s.id === id)?.doctor_share_percent ?? null;
  }

  // ------------------------------------------------------------ on sale

  async toggleSale(p: HdPackage, box: HTMLInputElement): Promise<void> {
    if (!this.canManage()) { box.checked = p.is_active; return; }
    const on = box.checked;
    this.busyId.set(p.id);
    this.svc.setPackageOnSale(p.id, on).subscribe({
      next: row => { this.busyId.set(null); this.replace({ ...p, ...row, is_active: row?.is_active ?? on }); this.dialog.toast('success', on ? 'hd.pk.done.on' : 'hd.pk.done.off'); },
      error: async e => {
        this.busyId.set(null);
        box.checked = p.is_active;
        if (hdErrorCode(e) === 'DOCTOR_SHARE_REQUIRED') {
          const go = await this.dialog.confirm({ title: 'hd.err.title', text: 'hd.code.DOCTOR_SHARE_REQUIRED', confirmText: 'hd.pk.set_share', icon: 'error' });
          if (go) { this.open(p); this.focusShare(); }
          return;
        }
        this.fail(e);
      }
    });
  }

  private replace(row: HdPackage): void { this.items.update(l => l.map(x => x.id === row.id ? row : x)); }

  async remove(p: HdPackage): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pk.delete_title', text: 'hd.pk.delete_text', danger: true, confirmText: 'common.delete', params: { name: this.pick(p) } });
    if (!ok) return;
    this.svc.deletePackage(p.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.deleted'); this.load(); },
      error: e => this.fail(e)
    });
  }

  // ------------------------------------------------------------ editor

  open(p: HdPackage | 'new'): void {
    this.editing.set(p);
    this.form.set(p === 'new' ? emptyForm() : toForm(p));
    this.errors.set({});
    this.shareError.set(false);
    this.newSpecialty.set(this.specialtyId() ? String(this.specialtyId()) : this.fSpecialty());
  }
  close(): void { this.editing.set(null); this.form.set(null); }

  private focusShare(): void {
    setTimeout(() => (document.querySelector('[data-modal="package"] [data-f="doctor_share_percent"]') as HTMLInputElement | null)?.focus(), 50);
  }

  edit(mut: (f: PkForm) => void): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    const next: PkForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  set(k: Exclude<keyof PkForm, 'consultation_types' | 'is_active'>, v: string): void {
    const wasType = this.form()?.type;
    this.edit(f => {
      (f as unknown as Record<string, string>)[k] = v;
      if (k === 'type' && v !== wasType) f.care_sponsor_id = '';
    });
    if (k === 'type' && v !== wasType && this.editing() === 'new') this.loadSponsors(v);
  }
  setActive(v: boolean): void { this.edit(f => { f.is_active = v; }); }
  toggleCt(k: string, on: boolean): void { this.edit(f => { f.consultation_types = on ? ['online', 'clinic'].filter(x => x === k || f.consultation_types.includes(x)) : f.consultation_types.filter(x => x !== k); }); }

  err(key: string): string | null { return fieldErr(this.errors(), key); }

  /** The share that will apply: the package's own, else the specialty's (1A form). */
  shownShare(): string {
    const e = this.editing(); const f = this.form();
    if (!f) return '—';
    const own = numOrNull(f.doctor_share_percent);
    if (own !== null && !isNaN(own)) return this.pct(own);
    if (e && e !== 'new' && e.resolved_share_percent !== null && !f.doctor_share_percent) return this.pct(e.resolved_share_percent);
    const sid = e === 'new' ? Number(this.newSpecialty()) : (e as HdPackage | null)?.care_specialty_id;
    const sp = this.specialtyShare(sid);
    return sp === null ? '—' : this.pct(sp);
  }

  save(): void {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || this.readOnly()) return;
    const errs = validate(f, e === 'new');
    if (e === 'new' && !this.newSpecialty()) errs['care_specialty_id'] = 'hd.err.required';
    this.errors.set(errs);
    this.shareError.set(false);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length) { this.close(); return; }
    this.saving.set(true);
    const call = e === 'new' ? this.svc.createPackage(Number(this.newSpecialty()), body) : this.svc.updatePackage(e.id, body);
    call.subscribe({
      next: () => { this.saving.set(false); this.close(); this.dialog.toast('success', 'hd.saved'); this.load(); },
      error: err => {
        this.saving.set(false);
        const code = hdErrorCode(err);
        if (code === 'DOCTOR_SHARE_REQUIRED') { this.shareError.set(true); this.focusShare(); return; }
        if (code && CODE_FIELD[code]) { this.errors.set({ [CODE_FIELD[code]]: 'hd.code.' + code }); if (code === 'SPONSOR_NOT_ACTIVE') this.loadSponsors(f.type); return; }
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        this.fail(err);
      }
    });
  }

  // ------------------------------------------------------- custom packages

  openApprove(p: HdPackage): void {
    this.aShare.set(p.doctor_share_percent === null ? '' : String(p.doctor_share_percent));
    this.aNote.set('');
    this.aError.set(null);
    this.approving.set(p);
  }

  submitApprove(): void {
    const p = this.approving();
    if (!p || this.saving()) return;
    const share = numOrNull(this.aShare());
    if (share !== null && (isNaN(share) || share < 0 || share > 100)) { this.aError.set('hd.pk.err.share'); return; }
    this.saving.set(true);
    this.svc.approvePackage(p.id, { doctor_share_percent: share, note: textOrNull(this.aNote()) }).subscribe({
      next: () => { this.saving.set(false); this.approving.set(null); this.dialog.toast('success', 'hd.pk.done.approved'); this.load(); },
      error: e => { this.saving.set(false); this.aError.set(this.errorText(e)); }
    });
  }

  async reject(p: HdPackage): Promise<void> {
    const reason = await this.askReason({ title: 'hd.pk.reject_title', text: 'hd.pk.reject_text', confirmText: 'common.reject', danger: true });
    if (reason === null) return;
    this.svc.rejectPackage(p.id, reason).subscribe({
      next: () => { this.dialog.toast('success', 'hd.pk.done.rejected'); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }
}

// ------------------------------------------------------------------ helpers

function emptyForm(): PkForm {
  return {
    type: 'monthly_follow_up', name_en: '', name_ar: '', description_en: '', description_ar: '',
    consultations: '', plan_reviews: '', messages: '', duration_days: '30', response_minutes: '',
    consultation_types: [], price: '', doctor_share_percent: '', max_members: '', repeat_after_days: '',
    is_active: false, sort_order: '0', care_sponsor_id: ''
  };
}

const s = (v: number | null | undefined) => v === null || v === undefined ? '' : String(v);

function toForm(p: HdPackage): PkForm {
  return {
    type: p.type, name_en: p.name_en ?? '', name_ar: p.name_ar ?? '', description_en: p.description_en ?? '', description_ar: p.description_ar ?? '',
    consultations: s(p.consultations), plan_reviews: s(p.plan_reviews), messages: s(p.messages),
    duration_days: s(p.duration_days), response_minutes: s(p.response_minutes),
    consultation_types: [...(p.consultation_types ?? [])], price: s(p.price), doctor_share_percent: s(p.doctor_share_percent),
    max_members: s(p.max_members), repeat_after_days: s(p.repeat_after_days), is_active: !!p.is_active, sort_order: s(p.sort_order ?? 0),
    care_sponsor_id: s(p.care_sponsor_id)
  };
}

function toBody(f: PkForm, isNew: boolean): HdPackageBody {
  const b: HdPackageBody = {
    name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    description_en: textOrNull(f.description_en), description_ar: textOrNull(f.description_ar),
    consultations: intOrNull(f.consultations), plan_reviews: intOrNull(f.plan_reviews), messages: intOrNull(f.messages),
    duration_days: intOrNull(f.duration_days), response_minutes: intOrNull(f.response_minutes),
    consultation_types: [...f.consultation_types],
    doctor_share_percent: numOrNull(f.doctor_share_percent),
    sort_order: intOrNull(f.sort_order) ?? 0
  };
  if (f.type !== 'free_initial') b.price = numOrNull(f.price) ?? 0;
  if (f.type === 'family') b.max_members = intOrNull(f.max_members);
  // The sponsor is fixed: sent on create only, refused on edit.
  if (isNew && SPONSORED.includes(f.type)) b.care_sponsor_id = intOrNull(f.care_sponsor_id);
  if (f.type === 'free_initial') b.repeat_after_days = intOrNull(f.repeat_after_days);
  if (isNew) { b.type = f.type; b.is_active = f.is_active; }
  return b;
}

function validate(f: PkForm, isNew: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  for (const k of ['name_en', 'name_ar'] as const) {
    const l = f[k].trim().length;
    if (l < 2 || l > 120) e[k] = 'hd.pk.err.name';
  }
  const range = (k: keyof PkForm, min: number, max: number, msg: string) => {
    const n = intOrNull(f[k] as string);
    if (n !== null && (isNaN(n) || n < min || n > max)) e[k] = msg;
  };
  range('consultations', 0, 1000, 'hd.pk.err.limit_1000');
  range('plan_reviews', 0, 1000, 'hd.pk.err.limit_1000');
  range('messages', 0, 100000, 'hd.pk.err.messages');
  range('duration_days', 1, 730, 'hd.pk.err.duration');
  range('response_minutes', 5, 10080, 'hd.pk.err.response');
  range('sort_order', 0, 10000, 'hd.err.range_0_10000');
  if (f.type !== 'free_initial') {
    const p = numOrNull(f.price);
    if (p === null) e['price'] = 'hd.err.required';
    else if (isNaN(p) || p < 0 || p > 1000000 || Math.round(p * 100) !== p * 100) e['price'] = 'hd.pk.err.price';
  }
  if (SPONSORED.includes(f.type)) {
    if (isNew && !intOrNull(f.care_sponsor_id)) e['care_sponsor_id'] = 'hd.pk.err.sponsor';
    const p = numOrNull(f.price);
    if (!e['price'] && (p === null || p <= 0)) e['price'] = 'hd.code.SPONSORED_PRICE_REQUIRED';
  }
  const sh = numOrNull(f.doctor_share_percent);
  if (sh !== null && (isNaN(sh) || sh < 0 || sh > 100)) e['doctor_share_percent'] = 'hd.pk.err.share';
  if (f.type === 'family') {
    const m = intOrNull(f.max_members);
    if (m === null) e['max_members'] = 'hd.code.FAMILY_MEMBERS_REQUIRED';
    else if (isNaN(m) || m < 2 || m > 20) e['max_members'] = 'hd.pk.err.members';
  }
  if (f.type === 'free_initial') range('repeat_after_days', 1, 3650, 'hd.pk.err.repeat');
  return e;
}
