import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, PagedResult } from './api.service';

/**
 * The lists a provider's forms read from and can never write to. They used to
 * exist only as seeders, so adding one meant a deploy; now an admin maintains
 * them. All seven are the same table with different columns, so they share one
 * service and one screen driven by `OPTION_LISTS` below.
 */
export type OptionListKey =
  | 'doctor-specialties'
  | 'doctor-subspecialties'
  | 'doctor-request-types'
  | 'icu-specialty-groups'
  | 'icu-specialty-categories'
  | 'icu-specialties'
  | 'icu-team-roles'
  | 'mt-specialties'
  | 'mt-subspecialties'
  | 'insurance-providers';

export interface OptionRow {
  /**
   * The config names parent and roll-up fields as strings (`specialty_group_id`,
   * `subspecialties_count`), so rows are read by key as well as by property.
   */
  [key: string]: unknown;
  id: number;
  /**
   * The localized display value — it follows `Accept-Language` and is
   * read-only. The editable pair is `name_en` / `name_ar`.
   */
  name: string;
  name_en?: string;
  name_ar?: string;
  sort_order?: number;
  is_active?: boolean;
  /** ICU team roles: derived once from `name_en` and immutable afterwards. */
  code?: string;
  /** Doctor request types: the same idea as `code`, under another name. */
  key?: string;
  /** Doctor request types: one of the six the apps were built with. */
  is_system?: boolean;
  /** MT subspecialties: marks the free-text "Other" row. One per specialty. */
  is_other_option?: boolean;
  /**
   * Doctor specialties: true once the row has at least one subspecialty. It is
   * what decides whether the signup form draws the second dropdown at all, so
   * it is shown — but it is derived server-side and cannot be set.
   */
  has_subspecialties?: boolean;
  /**
   * ICU specialties: false on a row saved before a category became mandatory.
   * The app asks for leaves by category, so such a row is in this dashboard and
   * in no dropdown anywhere — which is why it is flagged rather than left to
   * look normal.
   */
  visible_to_apps?: boolean;
  // insurance
  logo?: string | null;
  logo_url?: string | null;
  marketplace_provider_id?: number | null;
  // parents, sent flat and also expanded
  specialty_group_id?: number | null;
  specialty_category_id?: number | null;
  specialty_id?: number | null;
  group?: OptionRow | null;
  category?: OptionRow | null;
  specialty?: OptionRow | null;
  // roll-ups the backend adds so the table can show "n items"
  categories_count?: number;
  specialties_count?: number;
  subspecialties_count?: number;
  created_at?: string;
}

/** A parent select above the table, doubling as a filter and a form field. */
export interface OptionListParent {
  /** Query and body field name, e.g. `specialty_group_id`. */
  field: string;
  /** Which list the choices come from. */
  from: OptionListKey;
  labelKey: string;
  /**
   * Narrows this select by another parent's value. ICU categories belong to a
   * group, and picking a category from a different group is a 422 — so the
   * category list is filtered by the chosen group rather than left to fail.
   */
  filteredBy?: string;
}

export interface OptionListConfig {
  key: OptionListKey;
  base: string;
  titleKey: string;
  /**
   * `false` = a single `name` field instead of the `name_en` / `name_ar` pair.
   * Only the insurance directory works that way.
   */
  bilingual: boolean;
  parents: OptionListParent[];
  /** First field present on a row is shown in the "items" column. */
  countFields?: string[];
  hasSortOrder: boolean;
  hasIsActive: boolean;
  hasLogo: boolean;
  /** Generated server-side from `name_en`; sending it back is a 422. */
  hasReadonlyCode: boolean;
  /** The row field holding that code. Default `code`. */
  codeField?: 'code' | 'key';
  hasIsOtherOption: boolean;
  /**
   * `is_other_option` is one-per-parent on the subspecialty lists and
   * one-per-table on doctor specialties. Only the wording differs, so the
   * hint is overridable rather than the behaviour.
   */
  otherOptionHintKey?: string;
  /** Show the derived `has_subspecialties` state, read-only. */
  hasSubspecialtiesFlag: boolean;
  /** Show the `visible_to_apps` warning column and its filter. */
  hasVisibilityFlag: boolean;
  /** A row with this `code` is a fallback the forms depend on — no delete. */
  protectedCode?: string;
  /**
   * Rows with `is_system: true` are built into the apps: they can be renamed
   * and switched off, never deleted. Marked in the table, no delete action.
   */
  hasSystemFlag?: boolean;
  /**
   * The endpoint returns the whole list (`per_page=all`, `meta.count`), not
   * pages. Fetched once and paged here.
   */
  fetchAll?: boolean;
  /** Extra hint under the two name fields. */
  nameHintKey?: string;
  /** Extra hint under the "active" checkbox: what switching off does. */
  activeHintKey?: string;
  /** Overrides the delete confirmation text. */
  deleteTextKey?: string;
  /**
   * Offer "deactivate instead" when a delete is refused for being in use. Only
   * meaningful where the row carries `is_active`, which providers that already
   * picked it keep rendering.
   */
  offerDeactivate: boolean;
}

export const OPTION_LISTS: Record<OptionListKey, OptionListConfig> = {
  // The doctor signup form reads these two before login. They existed only as a
  // seeder until now, which is why they had no screen.
  'doctor-specialties': {
    key: 'doctor-specialties',
    base: '/admin/doctor/specialties',
    titleKey: 'lists.doctor_specialties',
    bilingual: true,
    parents: [],
    countFields: ['subspecialties_count'],
    hasSortOrder: false,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: true,
    hasIsOtherOption: true,
    otherOptionHintKey: 'lists.other_option_hint_global',
    hasSubspecialtiesFlag: true,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  'doctor-subspecialties': {
    key: 'doctor-subspecialties',
    base: '/admin/doctor/subspecialties',
    titleKey: 'lists.doctor_subspecialties',
    bilingual: true,
    parents: [
      { field: 'specialty_id', from: 'doctor-specialties', labelKey: 'lists.specialty' }
    ],
    hasSortOrder: false,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: true,
    hasIsOtherOption: true,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  // What a patient can ask a doctor for (Home Visit, Appointment…). Fixed in
  // code until 2026-12-16; the six built-in ones keep their key forever. An
  // added type behaves like an Appointment request in every app.
  'doctor-request-types': {
    key: 'doctor-request-types',
    base: '/admin/doctor-request-types',
    titleKey: 'lists.doctor_request_types',
    bilingual: true,
    parents: [],
    hasSortOrder: true,
    hasIsActive: true,
    hasLogo: false,
    hasReadonlyCode: true,
    codeField: 'key',
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    hasSystemFlag: true,
    fetchAll: true,
    nameHintKey: 'lists.request_type_name_hint',
    activeHintKey: 'lists.request_type_active_hint',
    deleteTextKey: 'lists.request_type_delete_text',
    // A used type is refused with a plain `message`, no `in_use` map.
    offerDeactivate: true
  },
  'icu-specialty-groups': {
    key: 'icu-specialty-groups',
    base: '/admin/icu/specialty-groups',
    titleKey: 'lists.icu_groups',
    bilingual: true,
    parents: [],
    countFields: ['categories_count', 'specialties_count'],
    hasSortOrder: true,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: false,
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  'icu-specialty-categories': {
    key: 'icu-specialty-categories',
    base: '/admin/icu/specialty-categories',
    titleKey: 'lists.icu_categories',
    bilingual: true,
    parents: [
      { field: 'specialty_group_id', from: 'icu-specialty-groups', labelKey: 'lists.group' }
    ],
    countFields: ['specialties_count'],
    hasSortOrder: true,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: false,
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  'icu-specialties': {
    key: 'icu-specialties',
    base: '/admin/icu/specialties',
    titleKey: 'lists.icu_specialties',
    bilingual: true,
    parents: [
      { field: 'specialty_group_id', from: 'icu-specialty-groups', labelKey: 'lists.group' },
      {
        field: 'specialty_category_id',
        from: 'icu-specialty-categories',
        labelKey: 'lists.category',
        filteredBy: 'specialty_group_id'
      }
    ],
    hasSortOrder: true,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: false,
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: true,
    offerDeactivate: false
  },
  'icu-team-roles': {
    key: 'icu-team-roles',
    base: '/admin/icu/team-roles',
    titleKey: 'lists.icu_team_roles',
    bilingual: true,
    parents: [],
    hasSortOrder: true,
    hasIsActive: true,
    hasLogo: false,
    hasReadonlyCode: true,
    hasIsOtherOption: false,
    protectedCode: 'other',
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: true
  },
  'mt-specialties': {
    key: 'mt-specialties',
    base: '/admin/medical-tourism/specialties',
    titleKey: 'lists.mt_specialties',
    bilingual: true,
    parents: [],
    countFields: ['subspecialties_count'],
    hasSortOrder: true,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: false,
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  'mt-subspecialties': {
    key: 'mt-subspecialties',
    base: '/admin/medical-tourism/subspecialties',
    titleKey: 'lists.mt_subspecialties',
    bilingual: true,
    parents: [
      { field: 'specialty_id', from: 'mt-specialties', labelKey: 'lists.specialty' }
    ],
    hasSortOrder: true,
    hasIsActive: false,
    hasLogo: false,
    hasReadonlyCode: false,
    hasIsOtherOption: true,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: false
  },
  'insurance-providers': {
    key: 'insurance-providers',
    base: '/admin/insurance-providers',
    titleKey: 'lists.insurance',
    bilingual: false,
    parents: [],
    hasSortOrder: false,
    hasIsActive: true,
    hasLogo: true,
    hasReadonlyCode: false,
    hasIsOtherOption: false,
    hasSubspecialtiesFlag: false,
    hasVisibilityFlag: false,
    offerDeactivate: true
  }
};

export interface OptionListQuery {
  page?: number;
  per_page?: number | 'all';
  search?: string;
  [parentField: string]: unknown;
}

@Injectable({ providedIn: 'root' })
export class OptionListsService {
  private api = inject(ApiService);

  list(config: OptionListConfig, query: OptionListQuery = {}): Observable<PagedResult<OptionRow>> {
    return this.api.getPaged<OptionRow>(config.base, query);
  }

  /** Whole list, unpaginated — used to fill the parent selects. */
  all(config: OptionListConfig, query: OptionListQuery = {}): Observable<PagedResult<OptionRow>> {
    return this.list(config, { ...query, per_page: 'all' });
  }

  create(config: OptionListConfig, body: Record<string, unknown> | FormData): Observable<OptionRow> {
    return body instanceof FormData
      ? this.api.postMultipart<OptionRow>(config.base, body)
      : this.api.post<OptionRow>(config.base, body);
  }

  /**
   * Multipart cannot ride on `PUT`, so a row carrying a file is updated with
   * `POST <base>/{id}` — which the backend registers for exactly this reason.
   */
  update(
    config: OptionListConfig,
    id: number,
    body: Record<string, unknown> | FormData
  ): Observable<OptionRow> {
    return body instanceof FormData
      ? this.api.postMultipart<OptionRow>(`${config.base}/${id}`, body)
      : this.api.put<OptionRow>(`${config.base}/${id}`, body);
  }

  /** Retires a row without deleting it — it leaves every picker but survives. */
  setActive(config: OptionListConfig, id: number, isActive: boolean): Observable<OptionRow> {
    return this.api.patch<OptionRow>(`${config.base}/${id}`, { is_active: isActive });
  }

  delete(config: OptionListConfig, id: number): Observable<void> {
    return this.api.delete<void>(`${config.base}/${id}`);
  }
}
