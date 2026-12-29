import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorText } from '../../../../shared/utils/api-error.util';
import {
  ModuleGroup,
  Plan,
  PlanModule,
  PlanModuleCatalog,
  PLAN_TYPE_OPTIONS,
  PlansService,
  PlanType, discountedPrice, formatAmount } from '../../../../core/services/plans.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { LookupsService } from '../../../../core/services/lookups.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { I18nService } from '../../../../core/i18n/i18n.service';

interface ModuleRow {
  module_key: string;
  /**
   * The catalogue's display `name`, localized — NOT its `module_name`, which is
   * the raw stored text and renders as a bare key for any module that never got
   * a display name. The local field keeps the old spelling only because the save
   * payload uses it.
   */
  module_name: string;
  checked: boolean;
  description: string;
  /** The catalog's own `description` — what the switch does. Read-only help. */
  help: string;
  group: string;
  sortOrder: number;
  supportsLimit: boolean;
  limitUnit: string | null;
  /** `false` = the server never gates it, so the toggle would be a lie. */
  gateable: boolean;
  /** Shipped after this plan was last saved — nobody has decided on it yet. */
  isNew: boolean;
  limit: number | null;
}

interface ModuleSection {
  key: string;
  label: string;
  rows: { row: ModuleRow; index: number }[];
  includedCount: number;
  togglableCount: number;
}

/** Fallback bucket when the server predates `group` on the catalog. */
const UNGROUPED = '__ungrouped__';

@Component({
  selector: 'app-plans-add',
  standalone: true,
  imports: [CommonModule, CanManageDirective, FormsModule, TPipe],
  templateUrl: './plans-add.html',
  styleUrl: './plans-add.css'
})
export class PlansAdd {
  private location = inject(Location);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private svc = inject(PlansService);
  private dialog = inject(DialogService);
  private lookups = inject(LookupsService);
  private i18n = inject(I18nService);

  id = signal<number | null>(null);
  isEdit = computed(() => this.id() !== null);
  loading = signal(false);
  saving = signal(false);
  errorMessage = signal<string | null>(null);

  name = '';
  planType: PlanType | '' = '';
  status: 'active' | 'inactive' = 'active';
  price: number | null = null;
  months: number | null = null;
  /** A percentage, 0–100. Empty means no discount. */
  discount: number | null = null;
  description = '';
  /** Set from the loaded plan when editing; the backend owns it on create. */
  currency = signal('');
  /** Drives the "this takes effect immediately" warning before saving. */
  subscribersCount = signal(0);

  modules = signal<ModuleRow[]>([]);
  private groups = signal<ModuleGroup[]>([]);
  moduleSearch = signal('');

  /** Shared with the list's tab strip so a new plan type is one edit, not two. */
  /**
   * Filled from `/lookups/plan-types`. `PLAN_TYPE_OPTIONS` is the fallback for
   * an unreachable lookup, so the form still works offline of it — but the API
   * is the source of truth for both the labels and what may be created.
   */
  planTypes = signal<{ value: string; label: string }[]>(PLAN_TYPE_OPTIONS);

  /**
   * The catalog runs to ~18 keys per plan type, so it is grouped and
   * searchable. Sections keep the server's order; the search narrows rows and
   * drops sections that end up empty.
   */
  sections = computed<ModuleSection[]>(() => {
    const term = this.moduleSearch().trim().toLowerCase();
    const order = new Map(this.groups().map((g, i) => [g.key, g.sort_order ?? i]));
    const labels = new Map(this.groups().map(g => [g.key, g.label]));

    const byGroup = new Map<string, { row: ModuleRow; index: number }[]>();
    this.modules().forEach((row, index) => {
      if (term && !`${row.module_name} ${row.module_key}`.toLowerCase().includes(term)) return;
      const bucket = byGroup.get(row.group) ?? [];
      bucket.push({ row, index });
      byGroup.set(row.group, bucket);
    });

    return [...byGroup.entries()]
      .map(([key, rows]) => {
        rows.sort((a, b) => a.row.sortOrder - b.row.sortOrder);
        return {
          key,
          label: labels.get(key) ?? (key === UNGROUPED ? '' : key),
          rows,
          includedCount: rows.filter(r => r.row.checked).length,
          togglableCount: rows.filter(r => r.row.gateable).length
        };
      })
      .sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999));
  });

  newCount = computed(() => this.modules().filter(m => m.isNew).length);
  includedCount = computed(() => this.modules().filter(m => m.checked).length);
  /** True once the server starts sending groups — hides the section chrome otherwise. */
  hasGroups = computed(() => this.groups().length > 0);

  private loadPlanTypes(): void {
    this.lookups.planTypes().subscribe({
      next: rows => {
        const usable = rows
          // A type with no `sellable` is one the server has not classified yet.
          .filter(r => r.sellable !== false)
          .map(r => ({ value: String(r.id), label: r.label ?? r.name ?? String(r.id) }));
        if (usable.length) this.planTypes.set(usable);
      },
      // The constant is already in place; a failed lookup changes nothing.
      error: () => undefined
    });
  }

  constructor() {
    this.loadPlanTypes();
    const idParam = this.route.snapshot.paramMap.get('id');
    if (idParam) {
      const id = Number(idParam);
      this.id.set(id);
      this.load(id);
    }
  }

  /** Called from the template whenever the Plan Type dropdown changes. */
  onPlanTypeChange(next: PlanType | '') {
    this.planType = next;
    if (!next) {
      this.modules.set([]);
      this.groups.set([]);
      return;
    }
    // Preserve the admin's choices for keys that survive into the new catalog;
    // drop the rest, since the backend rejects unknown keys.
    const prev = new Map(this.modules().map(m => [m.module_key, m]));
    this.svc.modules(next).subscribe({
      next: res => {
        this.groups.set(res.groups);
        this.modules.set(res.items.map(c => this.toRow(c, undefined, prev.get(c.key))));
      },
      error: () => { this.modules.set([]); this.groups.set([]); }
    });
  }

  /**
   * Builds one editable row. `saved` is the plan's stored state (absent when
   * creating), `carried` is the admin's unsaved choice from a previous type.
   */
  private toRow(c: PlanModuleCatalog, saved?: PlanModule, carried?: ModuleRow): ModuleRow {
    const gateable = c.gateable !== false;
    const checked = !gateable
      ? true // always-on: the server serves it whatever the plan says
      : (saved ? saved.included : carried?.checked ?? c.default_included ?? false);

    return {
      module_key: c.key,
      module_name: c.name,
      checked,
      description: saved?.description ?? carried?.description ?? '',
      help: c.description ?? '',
      group: c.group || c.group_name || UNGROUPED,
      sortOrder: c.sort_order ?? 0,
      supportsLimit: c.supports_limit === true,
      limitUnit: c.limit_unit ?? null,
      gateable,
      isNew: this.isNewerThanSave(c.created_at),
      limit: saved?.limit ?? carried?.limit ?? null
    };
  }

  /** Saved modules missing from the catalog; re-sent unchanged on save. */
  private leftovers: PlanModule[] = [];
  /** The modules payload as loaded; an edit that leaves it alone omits `modules`. */
  private initialModules: string | null = null;

  /** These two split from one switch; old app versions read `ambulance` for both. */
  static readonly TRANSPORT_KEYS = ['ambulance', 'patient_transport'];
  isTransportKey(key: string): boolean { return PlansAdd.TRANSPORT_KEYS.includes(key); }

  /**
   * Every module, on and off, by `module_key` (the server replaces the whole
   * list). A limit goes back for every module that supports one, switched on or
   * not, or it is cleared.
   */
  private modulesPayload(): Partial<PlanModule>[] {
    return [
      ...this.modules().map(m => ({
        module_key: m.module_key,
        module_name: m.module_name,
        included: m.checked,
        description: m.description || null,
        limit: m.supportsLimit ? m.limit : null
      })),
      ...this.leftovers.map(m => ({
        module_key: m.module_key,
        module_name: m.module_name,
        included: m.included,
        description: m.description ?? null,
        limit: m.limit ?? null
      }))
    ];
  }

  /** A catalog entry added after this plan was last saved is unreviewed. */
  private savedAt: string | null = null;
  private isNewerThanSave(createdAt?: string | null): boolean {
    if (!createdAt || !this.savedAt || !this.isEdit()) return false;
    const added = Date.parse(createdAt);
    const saved = Date.parse(this.savedAt);
    return Number.isFinite(added) && Number.isFinite(saved) && added > saved;
  }

  private load(id: number) {
    this.loading.set(true);
    this.svc.get(id).subscribe({
      next: p => {
        this.name = p.name;
        this.planType = p.plan_type;
        this.status = p.status;
        this.price = Number(p.price);
        this.currency.set(p.currency ?? '');
        this.months = p.months;
        // `discount` arrives as the string "50.00" (or null); the input needs
        // the number. `discount_percent` is the API's own numeric copy.
        this.discount = Number(p.discount_percent ?? p.discount) || null;
        this.description = p.description ?? '';
        this.subscribersCount.set(p.subscribers_count ?? 0);
        this.savedAt = p.modules_saved_at ?? null;

        this.svc.modules(p.plan_type).subscribe({
          next: res => {
            this.groups.set(res.groups);
            // Matched by `module_key` only: `module_name` can still hold old text
            // ("Ambulance & Transfers"), and the switch shows the catalog `name`.
            const saved = new Map((p.modules ?? []).filter(m => m.module_key).map(m => [m.module_key, m]));
            const known = new Set(res.items.map(c => c.key));
            // Saved rows the catalog no longer lists go back as they were: sending
            // `modules` replaces the whole list, so leaving one out removes it.
            this.leftovers = (p.modules ?? []).filter(m => m.module_key && !known.has(m.module_key));
            this.modules.set(res.items.map(c => this.toRow(c, saved.get(c.key))));
            this.initialModules = JSON.stringify(this.modulesPayload());
            this.loading.set(false);
          },
          error: () => this.loading.set(false)
        });
      },
      error: () => this.loading.set(false)
    });
  }

  toggleModule(index: number) {
    const row = this.modules()[index];
    if (!row || !row.gateable) return; // always-on cannot be switched off
    const arr = [...this.modules()];
    arr[index] = { ...row, checked: !row.checked };
    this.modules.set(arr);
  }

  /** Bulk switch for one section — skips always-on rows, which never change. */
  setSection(section: ModuleSection, included: boolean) {
    const targets = new Set(section.rows.filter(r => r.row.gateable).map(r => r.index));
    if (!targets.size) return;
    this.modules.set(
      this.modules().map((row, i) => (targets.has(i) ? { ...row, checked: included } : row))
    );
  }

  updateModuleDescription(index: number, value: string) {
    const arr = [...this.modules()];
    arr[index] = { ...arr[index], description: value };
    this.modules.set(arr);
  }

  updateModuleLimit(index: number, value: string) {
    const parsed = value.trim() === '' ? null : Number(value);
    const arr = [...this.modules()];
    arr[index] = {
      ...arr[index],
      limit: parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null
    };
    this.modules.set(arr);
  }

  onSearch(value: string) { this.moduleSearch.set(value); }

  get checkedModules() { return this.modules().filter(m => m.checked); }

  goBack() { this.location.back(); }

  /**
   * Before / after while the admin types. Hidden without a price or with no
   * discount. Computed here because it has to follow the keyboard; the saved
   * plan shows the API's `final_price`.
   */
  discountPreview(): { before: string; after: string; saved: string; pct: number } | null {
    const price = Number(this.price);
    const pct = Math.min(Math.max(Number(this.discount) || 0, 0), 100);
    if (this.price === null || !Number.isFinite(price) || price <= 0 || pct === 0) return null;
    const after = discountedPrice(price, pct);
    const lang = this.i18n.lang();
    const cur = this.currency() || 'EGP';
    return {
      before: `${formatAmount(price, lang)} ${cur}`,
      after: `${formatAmount(after, lang)} ${cur}`,
      saved: `${formatAmount(price - after, lang)} ${cur}`,
      pct
    };
  }

  async save() {
    if (!this.name || !this.planType || this.price === null || this.months === null) {
      this.errorMessage.set('plans.required_fields');
      return;
    }
    // A cleared price used to go out as 0 and save the plan as free, with no
    // warning (plans 17, 20, 36 and 52–60 on production, 2026-10-14).
    if (!Number.isFinite(Number(this.price)) || Number(this.price) < 0) {
      this.errorMessage.set('plans.price_invalid');
      return;
    }
    if (this.discount !== null && (Number(this.discount) < 0 || Number(this.discount) > 100)) {
      this.errorMessage.set('plans.discount_invalid');
      return;
    }

    // Module changes reach current subscribers the moment this is written —
    // the backend reads the plan's rows live rather than snapshotting them.
    const subscribers = this.subscribersCount();
    if (this.isEdit() && subscribers > 0) {
      const ok = await this.dialog.confirm({
        title: 'plans.affects_subscribers_title',
        // The patient plan is the whole patient base, not a paying cohort.
        text: this.planType === 'patient' ? 'plans.affects_patients_text'
          : this.planType === 'tourist' ? 'plans.affects_tourists_text'
          : 'plans.affects_subscribers_text',
        params: { count: subscribers },
        icon: 'warning',
        confirmText: 'plans.save_changes'
      });
      if (!ok) return;
    }

    this.saving.set(true);
    this.errorMessage.set(null);

    const body: Partial<Plan> = {
      name: this.name,
      plan_type: this.planType as PlanType,
      status: this.status,
      price: Number(this.price),
      months: this.months ?? 1,
      discount: this.discount === null ? 0 : Number(this.discount),
      description: this.description
    };
    // Name, price or status only: `modules` is left out so no switch is touched.
    const modules = this.modulesPayload();
    const sameModules = this.isEdit() && this.initialModules !== null && JSON.stringify(modules) === this.initialModules;
    if (!sameModules) body.modules = modules as PlanModule[];

    const id = this.id();
    const req$ = id ? this.svc.update(id, body) : this.svc.create(body);
    req$.subscribe({
      next: () => {
        this.saving.set(false);
        this.router.navigate(['/dashboard/plans']);
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        // `message` on a 422 is the heading, "Validation failed", and on its own
        // it tells an admin nothing. The API does name the field — measured
        // 2026-10-14: a price of -100 answers `price: ["The price field must be
        // at least 0."]` and a discount of 150 explains that it is a percentage.
        // All of that was being thrown away.
        this.errorMessage.set(apiErrorText(err, 'dialog.try_again'));
      }
    });
  }
}
