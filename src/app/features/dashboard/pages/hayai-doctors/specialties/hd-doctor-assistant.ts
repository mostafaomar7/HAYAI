import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdDoctorAssistant, HdDoctorPrompt, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, sameJson } from '../hd-shared';

interface PromptRow { key: string; text_en: string; text_ar: string; enabled: boolean; isDefault: boolean; isNew: boolean; }

const MAX_PROMPTS = 40;
const CUSTOM_KEY = /^custom_[a-z0-9_]+$/;

/**
 * P2 E: the doctor AI assistant of one specialty — the ready questions a
 * doctor can ask (reword, reorder, switch off, add `custom_` ones, reset)
 * and which of the patient's AI chats a doctor may ask to read (the
 * catalog only: today `nutrition`). Admins never see an answer here.
 */
@Component({
  selector: 'app-hd-doctor-assistant',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    @if (loading()) {
      <div class="section table-hint">{{ 'common.loading' | t }}</div>
    } @else if (failed() || !data()) {
      <div class="section table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></div>
    } @else {
      @let d = data()!;
      <div data-panel="doctor-assistant">
        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.da.title' | t }}</h3>
              <span class="hint">{{ 'hd.da.hint' | t }}</span>
            </div>
          </div>
          @if (!d.switch_on) { <div class="notice warn" data-note="switch-off">{{ 'hd.da.switch_off' | t }}</div> }
          @if (!d.capability_on) { <div class="notice warn" data-note="capability-off">{{ 'hd.da.capability_off' | t }}</div> }
          <div class="notice info">{{ 'hd.da.privacy' | t }}</div>
        </div>

        <!-- prompts -->
        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.da.prompts' | t }} <span class="hint">({{ rows().length }}/{{ max }})</span></h3>
              <span class="hint">{{ 'hd.da.prompts_hint' | t }}</span>
            </div>
            @if (canManage()) {
              <div class="action-bar">
                @if (customised()) { <button class="link-btn" data-act="reset-prompts" (click)="resetPrompts()">{{ 'common.reset' | t }}</button> }
                @if (rows().length < max) { <button class="btn-secondary btn-sm" data-act="add-prompt" (click)="addPrompt()">{{ 'hd.da.add' | t }}</button> }
              </div>
            }
          </div>
          <ul class="opt-list">
            @for (p of rows(); track $index; let i = $index; let first = $first; let last = $last) {
              <li [attr.data-prompt]="p.key || 'new-' + i" [class.off]="!p.enabled">
                <div class="opt-line">
                  <label class="switch" [class.readonly]="!canManage()">
                    <input type="checkbox" data-f="enabled" [disabled]="!canManage()" [checked]="p.enabled" (change)="setRow(i, 'enabled', $any($event.target).checked)" />
                    <span>{{ isAr() ? (p.text_ar || p.text_en) : (p.text_en || p.text_ar) || ('hd.da.untitled' | t) }}</span>
                  </label>
                  @if (!p.isDefault) { <span class="pill pill-planned">{{ 'hd.da.custom' | t }}</span> }
                  @else if (isChanged(p)) { <span class="pill pill-planned">{{ 'hd.as.renamed' | t }}</span> }
                  <span class="mono-key" dir="ltr">{{ p.key }}</span>
                  <span class="spacer"></span>
                  @if (canManage()) {
                    <button type="button" class="icon-btn" data-act="reword" (click)="open.set(open() === i ? null : i)" [attr.aria-label]="'hd.as.rename' | t">✎</button>
                    <button type="button" class="icon-btn" data-act="up" [disabled]="first" (click)="move(i, -1)" aria-label="up">↑</button>
                    <button type="button" class="icon-btn" data-act="down" [disabled]="last" (click)="move(i, 1)" aria-label="down">↓</button>
                    @if (!p.isDefault) { <button type="button" class="link-btn danger" data-act="remove" (click)="remove(i)">×</button> }
                  }
                </div>
                @if (open() === i || p.isNew) {
                  <div class="opt-rename">
                    @if (p.isNew) {
                      <div class="form-group" style="max-width:360px">
                        <label>{{ 'hd.key' | t }} <span class="req">*</span></label>
                        <input type="text" dir="ltr" class="mono-key" maxlength="64" data-f="prompt_key" [value]="p.key" (input)="setRow(i, 'key', $any($event.target).value)" />
                        @if (err('prompts.' + i + '.key'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.da.key_hint' | t }}</span> }
                      </div>
                    }
                    <div class="two-col">
                      <div class="form-group">
                        <label>{{ 'hd.as.lang.en' | t }} @if (!p.isDefault) { <span class="req">*</span> }</label>
                        <textarea rows="2" dir="ltr" maxlength="500" data-f="text_en" [value]="p.text_en" (input)="setRow(i, 'text_en', $any($event.target).value)"></textarea>
                        @if (err('prompts.' + i + '.text_en'); as e) { <span class="field-error">{{ e | t }}</span> }
                      </div>
                      <div class="form-group">
                        <label>{{ 'hd.as.lang.ar' | t }} @if (!p.isDefault) { <span class="req">*</span> }</label>
                        <textarea rows="2" dir="rtl" maxlength="500" data-f="text_ar" [value]="p.text_ar" (input)="setRow(i, 'text_ar', $any($event.target).value)"></textarea>
                        @if (err('prompts.' + i + '.text_ar'); as e) { <span class="field-error">{{ e | t }}</span> }
                      </div>
                    </div>
                    @if (p.isDefault) { <span class="hint block">{{ 'hd.da.default_text_hint' | t }}</span> }
                  </div>
                }
              </li>
            }
          </ul>
          @if (err('prompts'); as e) { <span class="field-error">{{ e | t }}</span> }
          @if (canManage() && dirty()) {
            <div class="save-bar sticky-save">
              <span>{{ 'hd.unsaved' | t }}</span>
              <span style="flex:1"></span>
              <button class="btn-secondary" (click)="discard()">{{ 'hd.discard' | t }}</button>
              <button class="btn-primary" data-act="save-prompts" [disabled]="saving()" (click)="savePrompts()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
            </div>
          }
        </div>

        <!-- AI-chat modules -->
        <div class="section" data-block="ai-modules">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.da.modules' | t }}</h3>
              <span class="hint">{{ 'hd.da.modules_hint' | t }}</span>
            </div>
          </div>
          <div class="stack">
            <label class="checkbox">
              <input type="radio" name="mod-mode" data-f="modules_default" [disabled]="!canManage()" [checked]="modMode() === 'default'" (change)="modMode.set('default')" />
              {{ 'hd.da.modules_default' | t }}
            </label>
            <label class="checkbox">
              <input type="radio" name="mod-mode" data-f="modules_custom" [disabled]="!canManage()" [checked]="modMode() === 'custom'" (change)="modMode.set('custom')" />
              {{ 'hd.da.modules_custom' | t }}
            </label>
            @if (modMode() === 'custom') {
              <div class="chips" style="margin-inline-start:24px">
                @for (m of d.ai_modules_catalog; track m) {
                  <label class="checkbox" style="margin:0 14px 0 0">
                    <input type="checkbox" [attr.data-module]="m" [disabled]="!canManage()" [checked]="modPick().includes(m)" (change)="toggleModule(m, $any($event.target).checked)" />
                    {{ moduleName(m) }}
                  </label>
                }
                @if (!modPick().length) { <span class="hint" data-note="modules-none">{{ 'hd.da.modules_none' | t }}</span> }
              </div>
            }
          </div>
          <p class="hint" data-now>{{ 'hd.da.modules_now' | t }}:
            @for (m of d.ai_chat_modules; track m.key; let l = $last) { <strong>{{ moduleName(m.key, m.label) }}</strong>@if (!l) {, } }
            @empty { <strong>{{ 'hd.da.modules_nothing' | t }}</strong> }
          </p>
          @if (modErr(); as e) { <span class="field-error">{{ e | t }}</span> }
          <span class="hint block">{{ 'hd.da.modules_grant_hint' | t }}</span>
          @if (canManage() && modDirty()) {
            <div class="action-bar" style="margin-top:10px">
              <button class="btn-primary btn-sm" data-act="save-modules" [disabled]="saving()" (click)="saveModules()">{{ 'common.save' | t }}</button>
            </div>
          }
        </div>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdDoctorAssistantPanel extends HdPage {
  readonly specialtyId = input.required<number>();
  readonly max = MAX_PROMPTS;

  loading = signal(true);
  failed = signal(false);
  saving = signal(false);
  data = signal<HdDoctorAssistant | null>(null);
  rows = signal<PromptRow[]>([]);
  open = signal<number | null>(null);
  errors = signal<Record<string, string>>({});
  modMode = signal<'default' | 'custom'>('default');
  modPick = signal<string[]>([]);
  modErr = signal<string | null>(null);

  readonly isAr = computed(() => this.i18n.lang() === 'ar');
  readonly dirty = computed(() => {
    const d = this.data();
    return !!d && !sameJson(this.rows().map(strip), toRows(d.prompts).map(strip));
  });
  readonly customised = computed(() => (this.data()?.prompts ?? []).some(p => p.customised || !p.is_default || !p.enabled));
  readonly modDirty = computed(() => {
    const saved = this.data()?.ai_chat_modules_saved ?? null;
    const now = this.modMode() === 'default' ? null : [...this.modPick()].sort();
    return !sameJson(now, saved === null ? null : [...saved].sort());
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.doctorAssistant(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdDoctorAssistant): void {
    this.data.set(d);
    this.rows.set(toRows(d.prompts));
    this.errors.set({});
    this.open.set(null);
    const saved = d.ai_chat_modules_saved;
    // A saved key outside the catalog is ignored by the server: so here.
    this.modMode.set(saved === null || saved === undefined ? 'default' : 'custom');
    this.modPick.set((saved ?? d.ai_chat_modules.map(m => m.key)).filter(k => d.ai_modules_catalog.includes(k)));
    this.modErr.set(null);
    this.loading.set(false);
  }

  // ------------------------------------------------------------- prompts

  private edit(mut: (r: PromptRow[]) => void): void {
    if (!this.canManage()) return;
    const next = this.rows().map(r => ({ ...r }));
    mut(next);
    this.rows.set(next);
  }
  setRow(i: number, k: 'key' | 'text_en' | 'text_ar' | 'enabled', v: string | boolean): void {
    this.edit(r => { (r[i] as unknown as Record<string, unknown>)[k] = v; });
  }
  move(i: number, by: -1 | 1): void {
    this.edit(r => { const j = i + by; if (j >= 0 && j < r.length) [r[i], r[j]] = [r[j], r[i]]; });
    if (this.open() === i) this.open.set(i + by);
  }
  addPrompt(): void {
    this.edit(r => { r.push({ key: 'custom_', text_en: '', text_ar: '', enabled: true, isDefault: false, isNew: true }); });
  }
  remove(i: number): void { this.edit(r => { r.splice(i, 1); }); this.open.set(null); }
  isChanged(p: PromptRow): boolean {
    const was = this.data()?.prompts.find(x => x.key === p.key);
    return !!was?.customised || (!!was && (was.text_en !== p.text_en || was.text_ar !== p.text_ar));
  }
  err(k: string): string | null { return this.errors()[k] ?? null; }
  discard(): void { const d = this.data(); if (d) { this.rows.set(toRows(d.prompts)); this.errors.set({}); this.open.set(null); } }

  savePrompts(): void {
    const d = this.data();
    if (!d || this.saving() || !this.dirty()) return;
    const rows = this.rows();
    const e = validate(rows);
    this.errors.set(e);
    if (Object.keys(e).length) { this.openFirstError(); return; }
    const was = new Map(d.prompts.map(p => [p.key, p]));
    const body = rows.map(r => {
      const out: { key: string; text_en?: string; text_ar?: string; enabled: boolean } = { key: r.key.trim(), enabled: r.enabled };
      const old = was.get(r.key);
      // A default keeps its wording unless it was changed here; a custom one always sends both.
      if (!r.isDefault || !old || old.text_en !== r.text_en) out.text_en = r.text_en.trim();
      if (!r.isDefault || !old || old.text_ar !== r.text_ar) out.text_ar = r.text_ar.trim();
      return out;
    });
    this.saving.set(true);
    this.svc.saveDoctorPrompts(this.specialtyId(), body).subscribe({
      next: res => { this.saving.set(false); this.adopt(res); this.dialog.toast('success', 'hd.saved'); },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.errors.set(fe); this.openFirstError(); return; }
        this.fail(err);
      }
    });
  }

  /** A row with an error opens, so the message is visible. */
  private openFirstError(): void {
    const hit = Object.keys(this.errors()).map(k => /^prompts\.(\d+)\./.exec(k)).find(Boolean);
    if (hit) this.open.set(Number(hit[1]));
  }

  async resetPrompts(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.da.reset_title', text: 'hd.da.reset_text', confirmText: 'common.reset', danger: true });
    if (!ok) return;
    this.svc.resetDoctorPrompts(this.specialtyId()).subscribe({
      next: res => { this.adopt(res); this.dialog.toast('success', 'hd.saved'); },
      error: err => this.fail(err)
    });
  }

  // ------------------------------------------------------------- modules

  moduleName(key: string, label?: string): string {
    const k = 'hd.da.module.' + key;
    const t = this.i18n.translate(k);
    if (t !== k) return t;
    return label || this.data()?.ai_chat_modules.find(m => m.key === key)?.label || key;
  }
  toggleModule(m: string, on: boolean): void {
    this.modPick.set(on ? [...new Set([...this.modPick(), m])] : this.modPick().filter(x => x !== m));
  }

  saveModules(): void {
    if (this.saving()) return;
    const value = this.modMode() === 'default' ? null : [...this.modPick()];
    this.saving.set(true);
    this.modErr.set(null);
    this.svc.saveAiChatModules(this.specialtyId(), value).subscribe({
      next: () => { this.saving.set(false); this.dialog.toast('success', 'hd.saved'); this.load(); },
      error: err => {
        this.saving.set(false);
        const fe = hdFieldErrors(err);
        const hit = fe && Object.keys(fe).find(k => k.startsWith('ai_chat_modules'));
        if (hit) { this.modErr.set(fe![hit]); return; }
        this.fail(err);
      }
    });
  }
}

// ------------------------------------------------------------------ helpers

function toRows(list: HdDoctorPrompt[]): PromptRow[] {
  return list.map(p => ({ key: p.key, text_en: p.text_en ?? '', text_ar: p.text_ar ?? '', enabled: p.enabled !== false, isDefault: !!p.is_default, isNew: false }));
}
const strip = (r: PromptRow) => ({ key: r.key, text_en: r.text_en, text_ar: r.text_ar, enabled: r.enabled });

function validate(rows: PromptRow[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (rows.length > MAX_PROMPTS) e['prompts'] = 'hd.da.err.max';
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const k = r.key.trim();
    if (!r.isDefault) {
      if (!CUSTOM_KEY.test(k) || k.length < 8 || k.length > 64) e[`prompts.${i}.key`] = 'hd.da.err.key';
      if (!r.text_en.trim()) e[`prompts.${i}.text_en`] = 'hd.err.required';
      if (!r.text_ar.trim()) e[`prompts.${i}.text_ar`] = 'hd.err.required';
    }
    if (seen.has(k)) e[`prompts.${i}.key`] = 'hd.err.duplicate_key';
    seen.add(k);
  });
  return e;
}
