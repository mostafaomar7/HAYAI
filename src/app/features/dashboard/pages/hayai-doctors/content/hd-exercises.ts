import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdExerciseItem, HdKeyLabel, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, sameJson } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';
type Media = 'image' | 'video';

interface XForm {
  name_en: string; name_ar: string; instructions_en: string; instructions_ar: string;
  body_regions: string[]; source: string; source_ref: string;
}

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp'];
const VIDEO_EXT = ['mp4', 'mov', 'm4v', '3gp', 'webm'];
const IMAGE_MB = 5;
const VIDEO_MB = 50;

/**
 * P4 I: the HAYAI exercise library Physiotherapy doctors pick from. Content
 * admins write an exercise as a draft with a cited source, and another
 * content admin approves it (`approvable_by_me`). How-to text only: sets,
 * repetitions and durations are the doctor's, per plan. Doctors' own
 * exercises and anything a patient sent never show here.
 */
@Component({
  selector: 'app-hd-exercises',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  templateUrl: './hd-exercises.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdExercisesPage extends HdPage implements OnDestroy {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly perPage = 20;
  readonly imageAccept = IMAGE_EXT.map(x => '.' + x).join(',');
  readonly videoAccept = VIDEO_EXT.map(x => '.' + x).join(',');

  tab = signal<Tab>('draft');
  region = signal('');
  q = signal('');
  page = signal(1);
  loading = signal(true);
  failed = signal(false);
  items = signal<HdExerciseItem[]>([]);
  total = signal(0);
  regions = signal<HdKeyLabel[]>([]);

  editing = signal<HdExerciseItem | 'new' | null>(null);
  editLoading = signal(false);
  form = signal<XForm | null>(null);
  errors = signal<Record<string, string>>({});
  /** The fields `EXERCISE_ITEM_INCOMPLETE` named; highlighted until changed. */
  missing = signal<string[]>([]);
  saving = signal(false);
  limited = signal(0);

  newImage = signal<File | null>(null);
  newVideo = signal<File | null>(null);
  removeImage = signal(false);
  removeVideo = signal(false);
  /** Object URLs of the protected files, loaded on demand and revoked on close. */
  preview = signal<Partial<Record<Media, string>>>({});
  previewLoading = signal<Media | null>(null);
  previewError = signal<Media | null>(null);

  readonly readOnly = computed(() => {
    const e = this.editing();
    if (!this.canManage()) return true;
    return e !== 'new' && e !== null && e.approval_status === 'archived';
  });

  readonly changes = computed<Record<string, unknown>>(() => {
    const e = this.editing(); const f = this.form();
    if (!e || !f) return {};
    const now = toBody(f);
    if (e === 'new') return now;
    const was = toBody(toForm(e));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(now)) if (!sameJson(now[k], was[k])) out[k] = now[k];
    return out;
  });
  readonly fileChanges = computed(() => !!(this.newImage() || this.newVideo() || this.removeImage() || this.removeVideo()));

  constructor() {
    super();
    this.svc.fieldTypes().subscribe({ next: t => this.regions.set(t?.body_regions ?? []), error: () => this.svc.resetFieldTypes() });
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'draft');
    this.region.set(qp.get('region') || '');
    this.q.set(qp.get('q') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const open = Number(qp.get('open'));
    if (open) this.openId(open);
  }

  ngOnDestroy(): void { this.dropPreviews(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.exerciseItems({
      approval_status: this.tab() === 'all' ? null : this.tab(), region: this.region() || null,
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
        tab: this.tab() === 'draft' ? null : this.tab(), region: this.region() || null,
        q: this.q().trim() || null, page: this.page() > 1 ? this.page() : null, open: openId || null
      }
    });
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); this.load(); }
  setRegion(r: string): void { this.region.set(r); this.page.set(1); this.sync(); this.load(); }
  setQ(v: string): void { this.q.set(v.slice(0, 100)); this.page.set(1); this.sync(); this.load(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); this.load(); }

  // ------------------------------------------------------------ labels

  name(r: HdExerciseItem): string { return this.pick(r) || '#' + r.id; }
  regionName(key: string, apiLabel?: string): string {
    const hit = this.regions().find(x => x.key === key);
    return hit ? this.pick(hit, 'label') : (apiLabel || key);
  }
  regionsText(r: HdExerciseItem): string {
    return (r.body_regions ?? []).map(x => this.regionName(x.key, x.label)).join(' · ') || '—';
  }
  /** Keys the form holds that the region list does not know. */
  unknownRegions(f: XForm): string[] { return f.body_regions.filter(k => !this.regions().some(x => x.key === k)); }

  canApprove(r: HdExerciseItem): boolean { return this.canManage() && r.approval_status === 'draft' && r.approvable_by_me === true; }
  approveBlocked(r: HdExerciseItem): boolean { return this.canManage() && r.approval_status === 'draft' && r.approvable_by_me !== true; }

  // ------------------------------------------------------------ actions

  async approve(r: HdExerciseItem): Promise<void> {
    if (!this.canApprove(r)) return;
    const ok = await this.dialog.confirm({ title: 'hd.ex.approve_title', text: 'hd.ex.approve_text', confirmText: 'common.approve', params: { name: this.name(r) } });
    if (!ok) return;
    this.svc.approveExerciseItem(r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.ex.done.approved'); if (this.editing()) this.adopt(saved); this.load(); },
      error: async e => {
        const code = hdErrorCode(e);
        if (code === 'EXERCISE_ITEM_INCOMPLETE') {
          const m = (e as { error?: { missing?: string[] } })?.error?.missing ?? ['name_en', 'name_ar', 'source', 'source_ref'];
          if (!this.editing() || this.editing() === 'new') await this.openId(r.id);
          this.missing.set(m);
          const errs: Record<string, string> = {};
          for (const k of m) errs[k] = 'hd.ex.err.needed_to_approve';
          this.errors.set(errs);
          await this.dialog.error('hd.err.title', 'hd.code.EXERCISE_ITEM_INCOMPLETE');
          return;
        }
        await this.fail(e);
        if (code === 'EXERCISE_ITEM_NOT_FOUND') { this.close(); this.load(); return; }
        this.load();
        if (this.editing()) this.reopen();
      }
    });
  }

  async archive(r: HdExerciseItem): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.ex.archive_title', text: 'hd.ex.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { name: this.name(r) } });
    if (!ok) return;
    this.svc.archiveExerciseItem(r.id).subscribe({
      next: saved => { this.dialog.toast('success', 'hd.ex.done.archived'); if (this.editing()) this.adopt(saved); this.load(); },
      error: async e => { await this.fail(e); this.load(); if (hdErrorCode(e) === 'EXERCISE_ITEM_NOT_FOUND') this.close(); }
    });
  }

  // ------------------------------------------------------------ editor

  async openId(id: number): Promise<void> {
    this.resetEditor(); this.editLoading.set(true);
    return new Promise(resolve => {
      this.svc.exerciseItem(id).subscribe({
        next: full => { this.editLoading.set(false); this.adopt(full); this.sync(full.id); resolve(); },
        error: e => { this.editLoading.set(false); this.fail(e); this.sync(null); resolve(); }
      });
    });
  }
  open(r: HdExerciseItem | 'new'): void {
    if (r === 'new') { this.resetEditor(); this.editing.set('new'); this.form.set(emptyForm()); return; }
    this.openId(r.id);
  }
  private adopt(r: HdExerciseItem): void {
    this.dropPreviews();
    this.editing.set(r); this.form.set(toForm(r));
    this.newImage.set(null); this.newVideo.set(null); this.removeImage.set(false); this.removeVideo.set(false);
  }
  private reopen(): void { const e = this.editing(); if (e && e !== 'new') this.openId(e.id); }
  private resetEditor(): void {
    this.dropPreviews();
    this.errors.set({}); this.missing.set([]); this.limited.set(0);
    this.editing.set(null); this.form.set(null);
    this.newImage.set(null); this.newVideo.set(null); this.removeImage.set(false); this.removeVideo.set(false);
  }
  close(): void { this.resetEditor(); this.sync(null); }

  set(k: Exclude<keyof XForm, 'body_regions'>, v: string): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    this.form.set({ ...f, [k]: v });
    if (this.missing().includes(k)) this.missing.set(this.missing().filter(x => x !== k));
  }
  toggleRegion(key: string, on: boolean): void {
    const f = this.form();
    if (!f || this.readOnly()) return;
    const cur = f.body_regions.filter(x => x !== key);
    this.form.set({ ...f, body_regions: on ? [...cur, key] : cur });
  }
  isMissing(k: string): boolean { return this.missing().includes(k); }
  err(k: string): string | null { return fieldErr(this.errors(), k); }

  // ------------------------------------------------------------- files

  pickFile(kind: Media, input: HTMLInputElement): void {
    const file = input.files?.[0] ?? null;
    const errs = { ...this.errors() };
    delete errs[kind];
    if (file) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const okExt = (kind === 'image' ? IMAGE_EXT : VIDEO_EXT).includes(ext);
      const maxMb = kind === 'image' ? IMAGE_MB : VIDEO_MB;
      if (!okExt) errs[kind] = kind === 'image' ? 'hd.ex.err.image_type' : 'hd.ex.err.video_type';
      else if (file.size > maxMb * 1024 * 1024) errs[kind] = kind === 'image' ? 'hd.ex.err.image_size' : 'hd.ex.err.video_size';
      if (errs[kind]) { input.value = ''; this.errors.set(errs); (kind === 'image' ? this.newImage : this.newVideo).set(null); return; }
    }
    this.errors.set(errs);
    (kind === 'image' ? this.newImage : this.newVideo).set(file);
    if (file) (kind === 'image' ? this.removeImage : this.removeVideo).set(false);
  }
  setRemove(kind: Media, on: boolean): void {
    (kind === 'image' ? this.removeImage : this.removeVideo).set(on);
    if (on) (kind === 'image' ? this.newImage : this.newVideo).set(null);
  }

  /** Loads the protected file once through the Bearer route and shows it inline. */
  showMedia(kind: Media): void {
    const e = this.editing();
    if (!e || e === 'new' || this.preview()[kind] || this.previewLoading()) return;
    this.previewLoading.set(kind); this.previewError.set(null);
    this.svc.exerciseMedia(e.id, kind).subscribe({
      next: blob => {
        this.previewLoading.set(null);
        if (this.editing() !== e) return;
        this.preview.set({ ...this.preview(), [kind]: URL.createObjectURL(blob) });
      },
      error: () => { this.previewLoading.set(null); this.previewError.set(kind); }
    });
  }
  private dropPreviews(): void {
    for (const u of Object.values(this.preview())) if (u) URL.revokeObjectURL(u);
    this.preview.set({});
    this.previewError.set(null);
  }

  async save(): Promise<void> {
    const e = this.editing(); const f = this.form();
    if (!e || !f || this.saving() || this.readOnly()) return;
    const errs = validate(f);
    for (const k of ['image', 'video']) if (this.errors()[k]) errs[k] = this.errors()[k];
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    const body = this.changes();
    if (e !== 'new' && !Object.keys(body).length && !this.fileChanges()) { this.close(); return; }
    if (e !== 'new' && e.approval_status === 'approved') {
      const ok = await this.dialog.confirm({ title: 'hd.ex.back_to_draft_title', text: 'hd.ex.back_to_draft_text', confirmText: 'common.save', danger: true });
      if (!ok) return;
    }
    const form = toFormData(body, e === 'new');
    if (this.newImage()) form.append('image', this.newImage()!);
    if (this.newVideo()) form.append('video', this.newVideo()!);
    if (e !== 'new') {
      if (this.removeImage() && !this.newImage()) form.append('remove_image', '1');
      if (this.removeVideo() && !this.newVideo()) form.append('remove_video', '1');
    }
    this.saving.set(true);
    this.limited.set(0);
    (e === 'new' ? this.svc.createExerciseItem(form) : this.svc.updateExerciseItem(e.id, form)).subscribe({
      next: saved => {
        this.saving.set(false);
        this.dialog.toast('success', e === 'new' ? 'hd.ex.done.created' : 'hd.saved');
        this.errors.set({}); this.missing.set([]);
        this.adopt(saved); this.sync(saved.id); this.load();
      },
      error: async err => {
        this.saving.set(false);
        const x = err as { status?: number; error?: { retry_after?: number } };
        if (x?.status === 429) { this.limited.set(Number(x.error?.retry_after) || 60); return; }
        const code = hdErrorCode(err);
        if (code === 'EXERCISE_ITEM_NAME_REQUIRED') { this.errors.set({ name_en: 'hd.code.EXERCISE_ITEM_NAME_REQUIRED', name_ar: 'hd.code.EXERCISE_ITEM_NAME_REQUIRED' }); return; }
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); return; }
        await this.fail(err);
        if (code === 'EXERCISE_ITEM_ARCHIVED') { this.load(); this.reopen(); }
        else if (code === 'EXERCISE_ITEM_NOT_FOUND') { this.load(); this.close(); }
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

const s = (v: unknown) => v === null || v === undefined ? '' : String(v);

function emptyForm(): XForm {
  return { name_en: '', name_ar: '', instructions_en: '', instructions_ar: '', body_regions: [], source: '', source_ref: '' };
}

function toForm(r: HdExerciseItem): XForm {
  return {
    name_en: s(r.name_en), name_ar: s(r.name_ar), instructions_en: s(r.instructions_en), instructions_ar: s(r.instructions_ar),
    body_regions: (r.body_regions ?? []).map(x => x.key), source: s(r.source), source_ref: s(r.source_ref)
  };
}

function toBody(f: XForm): Record<string, unknown> {
  return {
    name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    instructions_en: f.instructions_en.trim(), instructions_ar: f.instructions_ar.trim(),
    body_regions: [...f.body_regions].sort(), source: f.source.trim(), source_ref: f.source_ref.trim()
  };
}

/**
 * Multipart: an empty text clears the field. An emptied region list goes
 * as one empty `body_regions` value, the way a form posts "none".
 */
function toFormData(body: Record<string, unknown>, isNew: boolean): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(body)) {
    if (k === 'body_regions') {
      const list = v as string[];
      if (list.length) for (const r of list) form.append('body_regions[]', r);
      else if (!isNew) form.append('body_regions', '');
      continue;
    }
    if (isNew && v === '') continue;
    form.append(k, String(v ?? ''));
  }
  return form;
}

function validate(f: XForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name_en.trim() && !f.name_ar.trim()) { e['name_en'] = 'hd.ex.err.one_name'; e['name_ar'] = 'hd.ex.err.one_name'; }
  if (f.name_en.trim().length > 160) e['name_en'] = 'hd.cat.err.long160';
  if (f.name_ar.trim().length > 160) e['name_ar'] = 'hd.cat.err.long160';
  if (f.instructions_en.length > 4000) e['instructions_en'] = 'hd.ex.err.long4000';
  if (f.instructions_ar.length > 4000) e['instructions_ar'] = 'hd.ex.err.long4000';
  if (f.source.length > 120) e['source'] = 'hd.cat.err.long120';
  if (f.source_ref.length > 500) e['source_ref'] = 'hd.rt.err.long500';
  return e;
}
