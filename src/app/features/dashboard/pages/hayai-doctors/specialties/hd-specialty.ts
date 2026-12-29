import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HD_SWITCHES,
  HdInvitation,
  HdRequiredDocument,
  HdSpecialty,
  HdSpecialtyBody,
  HdSwitch,
  HdTeam,
  hdErrorCode,
  hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { UsersService } from '../../../../../core/services/users.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { debounce } from '../../../../../shared/utils/debounce.util';
import { HdPage, SNAKE_KEY, intOrNull, textOrNull } from '../hd-shared';
import { HdAssistantPanel } from './hd-assistant';
import { HdDoctorAssistantPanel } from './hd-doctor-assistant';
import { HdPolicyPanel } from './hd-policy';
import { HdPlanSettingsPanel } from './hd-plan-settings';
import { HdRatingSettingsPanel } from './hd-rating-settings';
import { HdMedicalUpdatesPanel } from './hd-medical-updates';
import { HdPackagesPage } from '../packages/hd-packages';

type Tab = 'general' | 'eligibility' | 'capabilities' | 'placements' | 'assistant' | 'timeline' | 'plans' | 'ratings' | 'medical_updates' | 'packages' | 'teams' | 'invitations';

/** The four capabilities that change what the apps can do from phase 1B (help text on the switch). */
/** P3: what each existing switch also turns off in the phase-3 tools. */
const CAP_USES = ['reports', 'medical_file_access', 'requests', 'realtime_chat', 'team_management', 'tracking_access', 'dynamic_assessment'];
/** P4: what a capability also opens on one specialty (`hd.sp.cap_on.<specialty>.<capability>`). */
const CAP_ON: Record<string, string[]> = {
  pregnancy_care: ['medical_file_access'],
  womens_health: ['medical_file_access'],
  physiotherapy_rehabilitation: ['care_plan_builder', 'progress_monitoring'],
  family_medicine: ['my_patients', 'follow_up_management', 'reports'],
  // P5 (hospital follow-up): seeded off; each tool needs one of these on.
  postoperative_care: ['medical_file_access', 'progress_monitoring', 'tracking_access', 'dynamic_assessment', 'appointments', 'follow_up_management', 'reports', 'care_plan_builder'],
  wound_care: ['medical_file_access', 'tracking_access'],
  preoperative_assessment: ['dynamic_assessment', 'reports', 'medical_file_access', 'requests'],
  post_icu_care: ['dynamic_assessment', 'medical_file_access', 'tracking_access', 'progress_monitoring', 'team_management', 'requests']
};
/** P5 K: a specialty whose doctors patients pick by the doctor's own field. */
const PICK_BY_OWN_SPECIALTY = ['second_opinion'];
const CAP_HELP = ['realtime_chat', 'smart_chatbot', 'scheduled_messages', 'follow_up_management'];

const TEXT_FIELDS = [
  'name_en', 'name_ar', 'team_name_en', 'team_name_ar', 'description_en', 'description_ar',
  'required_qualifications_en', 'required_qualifications_ar',
  'free_initial_service_en', 'free_initial_service_ar', 'paid_follow_up_en', 'paid_follow_up_ar',
  'terms_version', 'terms_en', 'terms_ar'
] as const;
type TextField = typeof TEXT_FIELDS[number];

/** The editable part of a specialty, as the form holds it. */
interface Form {
  texts: Record<TextField, string>;
  sort_order: string;
  monitoring_staffed: boolean;
  slot_minutes: string;
  buffer_minutes: string;
  doctor_share_percent: string;
  eligible_user_types: string[];
  eligible_specialty_codes: string[];
  eligible_role_codes: string[];
  required_documents: HdRequiredDocument[];
  capabilities: Record<string, boolean>;
  placements: string[];
}

interface DoctorPick { id: number; user_id: number | null; name: string; specialty?: string | null; profile_image?: string | null; }

/**
 * One specialty: its texts, who may apply, the papers they upload, which
 * modules the team gets, where the card shows, the icon, the teams and the
 * invitations. One Save sends only what changed (the contract's rule).
 */
@Component({
  selector: 'app-hd-specialty',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent, HdAssistantPanel, HdDoctorAssistantPanel, HdPolicyPanel, HdPlanSettingsPanel, HdRatingSettingsPanel, HdMedicalUpdatesPanel, HdPackagesPage],
  templateUrl: './hd-specialty.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSpecialtyPage extends HdPage {
  private route = inject(ActivatedRoute);
  private users = inject(UsersService);

  readonly switches = HD_SWITCHES;
  readonly textFields = TEXT_FIELDS;
  readonly capHelp = CAP_HELP;
  readonly capUses = CAP_USES;
  readonly pickByOwnSpecialty = computed(() => PICK_BY_OWN_SPECIALTY.includes(this.sp()?.key ?? ''));
  /** The extra line for this specialty and capability, or null. */
  capOn(cap: string): string | null {
    const key = this.sp()?.key ?? '';
    return (CAP_ON[key] ?? []).includes(cap) ? `hd.sp.cap_on.${key}.${cap}` : null;
  }
  readonly tabs: Tab[] = ['general', 'eligibility', 'capabilities', 'placements', 'assistant', 'timeline', 'plans', 'ratings', 'medical_updates', 'packages', 'teams', 'invitations'];

  /** The `smart_chatbot` capability as saved: off means no assistant whatever part A says. */
  readonly chatbotOn = computed(() => (this.sp()?.capabilities ?? []).find(c => c.key === 'smart_chatbot')?.enabled !== false);
  readonly id = Number(this.route.snapshot.paramMap.get('id'));

  tab = signal<Tab>('general');
  loading = signal(true);
  failed = signal(false);
  sp = signal<HdSpecialty | null>(null);
  form = signal<Form | null>(null);
  saving = signal(false);
  fieldErrors = signal<Record<string, string>>({});
  busySwitch = signal<HdSwitch | null>(null);
  iconBusy = signal(false);
  codeDraft = signal('');

  readonly changes = computed<HdSpecialtyBody>(() => {
    const s = this.sp();
    const f = this.form();
    return s && f ? diff(s, f) : {};
  });
  readonly dirty = computed(() => Object.keys(this.changes()).length > 0);

  // ---- teams
  teams = signal<HdTeam[]>([]);
  teamEdit = signal<HdTeam | 'new' | null>(null);
  tNameEn = signal('');
  tNameAr = signal('');
  tActive = signal(true);
  tSaving = signal(false);
  tErrors = signal<Record<string, string>>({});

  // ---- invitations
  invites = signal<HdInvitation[]>([]);
  invTotal = signal(0);
  invPage = signal(1);
  invLoading = signal(false);
  inviting = signal(false);
  doctorQ = signal('');
  doctorHits = signal<DoctorPick[]>([]);
  doctorSearching = signal(false);
  picked = signal<DoctorPick[]>([]);
  invMessage = signal('');
  invSaving = signal(false);
  invError = signal<string | null>(null);
  readonly invPerPage = 15;

  searchDoctors = debounce((v: string) => this.runDoctorSearch(v), 350);

  constructor() {
    super();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.specialty(this.id).subscribe({
      next: s => this.adopt(s),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(s: HdSpecialty): void {
    this.sp.set(s);
    this.form.set(toForm(s));
    this.teams.set(s.teams ?? []);
    this.fieldErrors.set({});
    this.loading.set(false);
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    if (t === 'teams') this.loadTeams();
    if (t === 'invitations' && !this.invites().length) this.loadInvites();
  }

  // ---------------------------------------------------------------- form

  edit(mut: (f: Form) => void): void {
    const f = this.form();
    if (!f || !this.canManage()) return;
    const next: Form = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }

  text(k: string): string { return this.form()?.texts[k as TextField] ?? ''; }
  setText(k: TextField, v: string): void { this.edit(f => { f.texts[k] = v; }); }
  setField(k: 'sort_order' | 'slot_minutes' | 'buffer_minutes' | 'doctor_share_percent', v: string): void { this.edit(f => { f[k] = v; }); }
  setMonitoring(v: boolean): void { this.edit(f => { f.monitoring_staffed = v; }); }

  toggleIn(list: 'eligible_user_types' | 'eligible_role_codes' | 'placements', key: string, on: boolean): void {
    this.edit(f => {
      const set = new Set(f[list]);
      if (on) set.add(key); else set.delete(key);
      f[list] = [...set];
    });
  }

  setCapability(key: string, on: boolean): void { this.edit(f => { f.capabilities[key] = on; }); }
  allCapabilities(on: boolean): void {
    this.edit(f => { for (const c of this.list('capabilities')) f.capabilities[c.key] = on; });
  }
  capabilityOn(key: string): boolean { return this.form()?.capabilities[key] ?? true; }

  addCode(): void {
    const parts = this.codeDraft().split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return;
    this.edit(f => { f.eligible_specialty_codes = [...new Set([...f.eligible_specialty_codes, ...parts])]; });
    this.codeDraft.set('');
  }
  removeCode(code: string): void { this.edit(f => { f.eligible_specialty_codes = f.eligible_specialty_codes.filter(c => c !== code); }); }

  addDocument(): void { this.edit(f => { f.required_documents.push({ key: '', name_en: '', name_ar: '', required: true }); }); }
  setDocument(i: number, k: keyof HdRequiredDocument, v: string | boolean): void {
    this.edit(f => { (f.required_documents[i] as unknown as Record<string, unknown>)[k] = v; });
  }
  removeDocument(i: number): void { this.edit(f => { f.required_documents.splice(i, 1); }); }

  discard(): void {
    const s = this.sp();
    if (s) { this.form.set(toForm(s)); this.fieldErrors.set({}); }
  }

  save(): void {
    if (this.saving() || !this.dirty()) return;
    const errs = validate(this.form()!);
    if (Object.keys(errs).length) { this.fieldErrors.set(errs); this.jumpToError(errs); return; }
    this.saving.set(true);
    this.fieldErrors.set({});
    this.svc.updateSpecialty(this.id, this.changes()).subscribe({
      next: s => {
        this.saving.set(false);
        // Teams are not in every answer; keep the ones we have.
        this.adopt({ ...s, teams: s.teams ?? this.teams() });
        this.dialog.toast('success', 'hd.saved');
      },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.fieldErrors.set(fe); this.jumpToError(fe); return; }
        this.fail(err);
      }
    });
  }

  /** Errors can sit on a tab the admin is not looking at. */
  private jumpToError(errs: Record<string, string>): void {
    const keys = Object.keys(errs);
    const on = (re: RegExp) => keys.some(k => re.test(k));
    if (on(/^(eligible_|required_documents|required_qualifications)/)) this.tab.set('eligibility');
    else if (on(/^capabilities/)) this.tab.set('capabilities');
    else if (on(/^placements/)) this.tab.set('placements');
    else this.tab.set('general');
  }

  err(key: string): string | null {
    const e = this.fieldErrors();
    if (e[key]) return e[key];
    const prefix = key + '.';
    const hit = Object.keys(e).find(k => k.startsWith(prefix));
    return hit ? e[hit] : null;
  }

  // ------------------------------------------------------------ switches

  async toggle(sw: HdSwitch, box: HTMLInputElement): Promise<void> {
    const s = this.sp();
    if (!s || !this.canManage()) { if (s) box.checked = s[sw]; return; }
    const next = box.checked;
    const ok = await this.dialog.confirm({
      title: `hd.sp.sw.${sw}.${next ? 'on' : 'off'}_title`,
      text: `hd.sp.sw.${sw}.${next ? 'on' : 'off'}_text`,
      danger: !next,
      params: { name: this.pick(s) }
    });
    if (!ok) { box.checked = s[sw]; return; }
    this.busySwitch.set(sw);
    this.svc.setSwitches(s.id, { [sw]: next }).subscribe({
      next: row => {
        this.busySwitch.set(null);
        // Only the switches are taken from the answer: the form may hold
        // unsaved edits, and `sp` is what they are compared against.
        this.sp.update(cur => {
          if (!cur) return cur;
          const out = { ...cur };
          for (const k of HD_SWITCHES) out[k] = typeof row?.[k] === 'boolean' ? row[k] : (k === sw ? next : cur[k]);
          return out;
        });
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => { this.busySwitch.set(null); box.checked = s[sw]; this.fail(e); }
    });
  }

  // ---------------------------------------------------------------- icon

  onIcon(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) { this.dialog.error('hd.sp.icon', 'hd.sp.icon_type'); return; }
    if (file.size > 2 * 1024 * 1024) { this.dialog.error('hd.sp.icon', 'hd.sp.icon_size'); return; }
    this.iconBusy.set(true);
    this.svc.uploadIcon(this.id, file).subscribe({
      next: s => { this.iconBusy.set(false); this.sp.update(cur => cur ? { ...cur, icon_path: s?.icon_path ?? cur.icon_path, icon_url: s?.icon_url ?? cur.icon_url } : cur); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.iconBusy.set(false); this.fail(e); }
    });
  }

  async removeIcon(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.sp.icon_remove_title', danger: true, confirmText: 'common.remove' });
    if (!ok) return;
    this.iconBusy.set(true);
    this.svc.deleteIcon(this.id).subscribe({
      next: () => { this.iconBusy.set(false); this.sp.update(cur => cur ? { ...cur, icon_path: null, icon_url: null } : cur); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.iconBusy.set(false); this.fail(e); }
    });
  }

  // --------------------------------------------------------------- teams

  loadTeams(): void {
    this.svc.teams(this.id).subscribe({ next: t => this.teams.set(t ?? []), error: () => {} });
  }

  openTeam(t: HdTeam | 'new'): void {
    this.teamEdit.set(t);
    this.tNameEn.set(t === 'new' ? '' : t.name_en);
    this.tNameAr.set(t === 'new' ? '' : t.name_ar);
    this.tActive.set(t === 'new' ? true : t.is_active);
    this.tErrors.set({});
  }

  saveTeam(): void {
    const t = this.teamEdit();
    if (!t || this.tSaving()) return;
    const body = { name_en: this.tNameEn().trim(), name_ar: this.tNameAr().trim(), is_active: this.tActive() };
    const errs: Record<string, string> = {};
    if (!body.name_en) errs['name_en'] = 'hd.err.required';
    if (!body.name_ar) errs['name_ar'] = 'hd.err.required';
    if (Object.keys(errs).length) { this.tErrors.set(errs); return; }
    this.tSaving.set(true);
    const call = t === 'new' ? this.svc.createTeam(this.id, body) : this.svc.updateTeam(t.id, body);
    call.subscribe({
      next: row => {
        this.tSaving.set(false);
        this.teamEdit.set(null);
        if (t === 'new') this.teams.update(list => [...list, { members_count: 0, ...body, ...row }]);
        else this.teams.update(list => list.map(x => x.id === t.id ? { ...x, ...body, ...row } : x));
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => {
        this.tSaving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.tErrors.set(fe); return; }
        this.fail(e);
      }
    });
  }

  async removeTeam(t: HdTeam): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.team.delete_title', text: 'hd.team.delete_text', danger: true, confirmText: 'common.delete', params: { name: this.pick(t) } });
    if (!ok) return;
    this.svc.deleteTeam(t.id).subscribe({
      next: () => { this.teams.update(list => list.filter(x => x.id !== t.id)); this.dialog.toast('success', 'hd.deleted'); },
      error: e => {
        if (hdErrorCode(e) === 'TEAM_IN_USE') { this.dialog.error('hd.team.in_use_title', 'hd.code.TEAM_IN_USE'); return; }
        this.fail(e);
      }
    });
  }

  // --------------------------------------------------------- invitations

  loadInvites(): void {
    this.invLoading.set(true);
    this.svc.invitations(this.id, { page: this.invPage(), per_page: this.invPerPage }).subscribe({
      next: r => { this.invites.set(r.items); this.invTotal.set(r.pagination.total); this.invLoading.set(false); },
      error: () => { this.invites.set([]); this.invLoading.set(false); }
    });
  }

  invGoTo(p: number): void { this.invPage.set(p); this.loadInvites(); }

  openInvite(): void {
    this.picked.set([]); this.doctorHits.set([]); this.doctorQ.set(''); this.invMessage.set(''); this.invError.set(null);
    this.inviting.set(true);
  }

  private runDoctorSearch(v: string): void {
    const q = v.trim();
    this.doctorQ.set(q);
    if (q.length < 2) { this.doctorHits.set([]); return; }
    this.doctorSearching.set(true);
    this.users.list<DoctorPick>('doctors', { search: q, per_page: 10 }).subscribe({
      next: r => { this.doctorHits.set(r.items); this.doctorSearching.set(false); },
      error: () => { this.doctorHits.set([]); this.doctorSearching.set(false); }
    });
  }

  isPicked(d: DoctorPick): boolean { return this.picked().some(x => x.id === d.id); }
  pickDoctor(d: DoctorPick): void { if (!this.isPicked(d) && d.user_id !== null) this.picked.update(l => [...l, d]); }
  unpick(d: DoctorPick): void { this.picked.update(l => l.filter(x => x.id !== d.id)); }

  sendInvites(): void {
    if (this.invSaving() || !this.picked().length) return;
    this.invSaving.set(true);
    this.invError.set(null);
    this.svc.invite(this.id, { doctor_ids: this.picked().map(d => d.id), message: textOrNull(this.invMessage()) }).subscribe({
      next: r => {
        this.invSaving.set(false);
        this.inviting.set(false);
        const invited = r?.invited?.length ?? 0;
        const skipped = r?.skipped_members?.length ?? 0;
        if (skipped) this.dialog.info('hd.inv.result_title', 'hd.inv.result_skipped', { invited, skipped });
        else this.dialog.toast('success', 'hd.inv.result_ok', { invited });
        this.invPage.set(1);
        this.loadInvites();
      },
      error: e => {
        this.invSaving.set(false);
        if (hdErrorCode(e) === 'DOCTOR_NOT_FOUND') {
          const ids: number[] = (e as { error?: { doctor_ids?: number[] } })?.error?.doctor_ids ?? [];
          const names = this.picked().filter(d => ids.includes(d.id)).map(d => d.name).join('، ');
          this.invError.set(this.i18n.translate('hd.code.DOCTOR_NOT_FOUND') + (names ? ` (${names})` : ''));
          return;
        }
        this.invError.set(this.errorText(e));
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

function toForm(s: HdSpecialty): Form {
  const texts = {} as Record<TextField, string>;
  for (const k of TEXT_FIELDS) texts[k] = (s[k] as string | null) ?? '';
  const caps: Record<string, boolean> = {};
  for (const c of s.capabilities ?? []) caps[c.key] = !!c.enabled;
  return {
    texts,
    sort_order: s.sort_order === null || s.sort_order === undefined ? '' : String(s.sort_order),
    monitoring_staffed: !!s.monitoring_staffed,
    slot_minutes: s.slot_minutes === null || s.slot_minutes === undefined ? '' : String(s.slot_minutes),
    buffer_minutes: s.buffer_minutes === null || s.buffer_minutes === undefined ? '' : String(s.buffer_minutes),
    doctor_share_percent: s.doctor_share_percent === null || s.doctor_share_percent === undefined ? '' : String(s.doctor_share_percent),
    eligible_user_types: [...(s.eligible_user_types ?? [])],
    eligible_specialty_codes: [...(s.eligible_specialty_codes ?? [])],
    eligible_role_codes: [...(s.eligible_role_codes ?? [])],
    required_documents: (s.required_documents ?? []).map(d => ({ key: d.key, name_en: d.name_en ?? '', name_ar: d.name_ar ?? '', required: !!d.required })),
    capabilities: caps,
    placements: (s.placements ?? []).map(p => p.key)
  };
}

function numField(v: string): number | null {
  const t = v.trim();
  return t === '' ? null : Number(t);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (a: string[]) => [...a].sort();

/** Only what changed; `key` is never sent. */
function diff(s: HdSpecialty, f: Form): HdSpecialtyBody {
  const out: Record<string, unknown> = {};
  const base = toForm(s);
  for (const k of TEXT_FIELDS) {
    if (f.texts[k].trim() !== base.texts[k].trim()) {
      const v = f.texts[k].trim();
      out[k] = v === '' ? null : v;
    }
  }
  for (const k of ['sort_order', 'slot_minutes', 'buffer_minutes', 'doctor_share_percent'] as const) {
    if (f[k].trim() !== base[k].trim()) out[k] = numField(f[k]);
  }
  if (f.monitoring_staffed !== base.monitoring_staffed) out['monitoring_staffed'] = f.monitoring_staffed;
  for (const k of ['eligible_user_types', 'eligible_specialty_codes', 'eligible_role_codes', 'placements'] as const) {
    if (!same(sorted(f[k]), sorted(base[k]))) out[k] = f[k];
  }
  const docs = f.required_documents.map(d => ({ key: d.key.trim(), name_en: d.name_en.trim(), name_ar: d.name_ar.trim(), required: d.required }));
  if (!same(docs, base.required_documents)) out['required_documents'] = docs;
  const capDiff: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(f.capabilities)) if ((base.capabilities[k] ?? true) !== v) capDiff[k] = v;
  if (Object.keys(capDiff).length) out['capabilities'] = { ...base.capabilities, ...f.capabilities };
  return out as HdSpecialtyBody;
}

function validate(f: Form): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.texts.name_en.trim()) e['name_en'] = 'hd.err.required';
  if (!f.texts.name_ar.trim()) e['name_ar'] = 'hd.err.required';
  const range = (k: keyof Form, lo: number, hi: number, required = false) => {
    const raw = String(f[k] ?? '').trim();
    if (raw === '') { if (required) e[k] = 'hd.err.required'; return; }
    const n = intOrNull(raw);
    if (n === null || isNaN(n) || n < lo || n > hi) e[k] = `hd.err.range_${lo}_${hi}`;
  };
  range('sort_order', 0, 10000);
  range('slot_minutes', 5, 240);
  range('buffer_minutes', 0, 120);
  range('doctor_share_percent', 0, 100);
  const keys = new Set<string>();
  f.required_documents.forEach((d, i) => {
    const k = d.key.trim();
    if (!SNAKE_KEY.test(k)) e[`required_documents.${i}.key`] = 'hd.err.snake_key';
    else if (keys.has(k)) e[`required_documents.${i}.key`] = 'hd.err.duplicate_key';
    keys.add(k);
    if (!d.name_en.trim()) e[`required_documents.${i}.name_en`] = 'hd.err.required';
    if (!d.name_ar.trim()) e[`required_documents.${i}.name_ar`] = 'hd.err.required';
  });
  return e;
}
