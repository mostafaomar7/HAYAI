import { Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { inject } from '@angular/core';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_SWITCHES, HdSpecialty, HdSwitch, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { debounce } from '../../../../../shared/utils/debounce.util';
import { HdPage, SNAKE_KEY } from '../hd-shared';

/**
 * The 40 specialties (seeded inactive, closed and hidden). The three
 * switches sit on the row because they are what an admin changes most;
 * everything else is on the specialty's own screen.
 */
@Component({
  selector: 'app-hd-specialties',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink],
  templateUrl: './hd-specialties.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSpecialtiesPage extends HdPage {
  private router = inject(Router);

  readonly switches = HD_SWITCHES;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdSpecialty[]>([]);
  busy = signal<Set<string>>(new Set());

  q = signal('');
  active = signal<'' | '1' | '0'>('');

  readonly liveCount = computed(() => this.items().filter(s => s.is_active && s.patient_visible).length);
  readonly openCount = computed(() => this.items().filter(s => s.is_active && s.registration_open).length);

  // ---- create dialog
  creating = signal(false);
  fKey = signal('');
  fNameEn = signal('');
  fNameAr = signal('');
  saving = signal(false);
  fieldErrors = signal<Record<string, string>>({});
  formError = signal<string | null>(null);

  onSearch = debounce((v: string) => { this.q.set(v.trim()); this.load(); });

  constructor() {
    super();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    const a = this.active();
    this.svc.specialties({ q: this.q() || null, is_active: a === '' ? null : (Number(a) as 0 | 1) }).subscribe({
      next: list => { this.items.set(list ?? []); this.loading.set(false); },
      error: () => { this.items.set([]); this.failed.set(true); this.loading.set(false); }
    });
  }

  setActive(v: string): void { this.active.set(v as '' | '1' | '0'); this.load(); }

  isBusy(s: HdSpecialty, sw: HdSwitch): boolean { return this.busy().has(`${s.id}:${sw}`); }

  private setBusy(token: string, on: boolean): void {
    const next = new Set(this.busy());
    if (on) next.add(token); else next.delete(token);
    this.busy.set(next);
  }

  /** What the switches mean together, for the row's small status line. */
  reach(s: HdSpecialty): string {
    if (!s.is_active) return 'hd.sp.reach_off';
    if (s.patient_visible && s.registration_open) return 'hd.sp.reach_both';
    if (s.patient_visible) return 'hd.sp.reach_patients';
    if (s.registration_open) return 'hd.sp.reach_doctors';
    return 'hd.sp.reach_none';
  }

  async toggle(s: HdSpecialty, sw: HdSwitch, box: HTMLInputElement): Promise<void> {
    const next = box.checked;
    if (!this.canManage()) { box.checked = s[sw]; return; }
    const ok = await this.dialog.confirm({
      title: `hd.sp.sw.${sw}.${next ? 'on' : 'off'}_title`,
      text: `hd.sp.sw.${sw}.${next ? 'on' : 'off'}_text`,
      danger: !next,
      params: { name: this.pick(s) }
    });
    if (!ok) { box.checked = s[sw]; return; }
    const token = `${s.id}:${sw}`;
    this.setBusy(token, true);
    this.svc.setSwitches(s.id, { [sw]: next }).subscribe({
      next: row => {
        this.setBusy(token, false);
        this.items.update(list => list.map(x => x.id === s.id ? { ...x, ...(row ?? {}), [sw]: row?.[sw] ?? next } : x));
        this.dialog.toast('success', 'hd.saved');
      },
      error: err => {
        this.setBusy(token, false);
        box.checked = s[sw];
        this.fail(err);
      }
    });
  }

  async remove(s: HdSpecialty): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'hd.sp.delete_title', text: 'hd.sp.delete_text', danger: true,
      confirmText: 'common.delete', params: { name: this.pick(s) }
    });
    if (!ok) return;
    this.svc.deleteSpecialty(s.id).subscribe({
      next: () => {
        this.items.update(list => list.filter(x => x.id !== s.id));
        this.dialog.toast('success', 'hd.deleted');
      },
      error: err => {
        if (hdErrorCode(err) === 'SPECIALTY_IN_USE') {
          this.dialog.error('hd.sp.in_use_title', 'hd.code.SPECIALTY_IN_USE');
          return;
        }
        this.fail(err);
      }
    });
  }

  // ---- create
  openCreate(): void {
    this.fKey.set(''); this.fNameEn.set(''); this.fNameAr.set('');
    this.fieldErrors.set({}); this.formError.set(null);
    this.creating.set(true);
  }

  close(): void { this.creating.set(false); }

  /** Suggests a key from the English name while the key box is untouched. */
  onNameEn(v: string): void {
    const prevSuggest = suggestKey(this.fNameEn());
    this.fNameEn.set(v);
    if (!this.fKey() || this.fKey() === prevSuggest) this.fKey.set(suggestKey(v));
  }

  create(): void {
    if (this.saving()) return;
    const key = this.fKey().trim();
    const en = this.fNameEn().trim();
    const ar = this.fNameAr().trim();
    const errs: Record<string, string> = {};
    if (!SNAKE_KEY.test(key)) errs['key'] = 'hd.err.snake_key';
    if (!en) errs['name_en'] = 'hd.err.required';
    if (!ar) errs['name_ar'] = 'hd.err.required';
    if (Object.keys(errs).length) { this.fieldErrors.set(errs); return; }
    this.saving.set(true);
    this.fieldErrors.set({});
    this.formError.set(null);
    this.svc.createSpecialty({ key, name_en: en, name_ar: ar }).subscribe({
      next: row => {
        this.saving.set(false);
        this.creating.set(false);
        this.dialog.toast('success', 'hd.sp.created');
        if (row?.id) this.router.navigate(['/dashboard/hayai-doctors/specialties', row.id]);
        else this.load();
      },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.fieldErrors.set(fe); return; }
        this.formError.set(this.errorText(err));
      }
    });
  }
}

function suggestKey(name: string): string {
  return name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 's_$1').slice(0, 60);
}
